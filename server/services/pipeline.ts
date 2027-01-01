import fs from 'node:fs';
import path from 'node:path';
import {
  createClip,
  getChannel,
  getNextQueuedJob,
  getSettings,
  listClips,
  logActivity,
  markVideoSeen,
  updateJob,
} from '../db.js';
import { CLIPS_DIR, DOWNLOADS_DIR, TEMP_DIR } from '../paths.js';
import type { ClipCandidate, JobRecord, WordTimestamp } from '../types.js';
import {
  enrichClipsAiSegments,
  selectViralClips,
  transcribeWithGroq,
} from './ai.js';
import { generateWordByWordAss } from './captions.js';
import {
  getClipsAiStatus,
  runClipsAiFindClips,
  runClipsAiResize,
} from './clipsai.js';
import {
  cutRawClip,
  extractAudioForTranscription,
  finalizeVerticalShortWithCaptions,
  getMediaDuration,
  renderVerticalShort,
} from './ffmpeg.js';
import {
  downloadVideoAndSubtitles,
  fetchVideoMetadata,
  parseJson3Subtitles,
} from './ytdlp.js';

let workerRunning = false;

export function kickPipelineWorker(): void {
  if (workerRunning) return;
  void processQueueLoop();
}

async function processQueueLoop(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;

  try {
    while (true) {
      const nextJob = getNextQueuedJob();
      if (!nextJob) break;
      await runSingleJob(nextJob);
    }
  } finally {
    workerRunning = false;
  }
}

function computeNextScheduleSlot(intervalHours: number, offsetIndex: number): string {
  const scheduledClips = listClips('scheduled');
  let latestTs = Date.now();
  for (const c of scheduledClips) {
    if (c.scheduledFor) {
      const parsed = Date.parse(c.scheduledFor);
      if (Number.isFinite(parsed) && parsed > latestTs) {
        latestTs = parsed;
      }
    }
  }
  const gapMs = Math.max(1, intervalHours) * 60 * 60 * 1000;
  const baseMs =
    scheduledClips.length === 0 && offsetIndex === 0
      ? Date.now() + 10 * 60 * 1000
      : latestTs + gapMs * (offsetIndex === 0 ? 1 : offsetIndex + 1);
  return new Date(baseMs).toISOString();
}

async function runSingleJob(job: JobRecord): Promise<void> {
  const settings = getSettings();
  const channel = job.channelRecordId ? getChannel(job.channelRecordId) : null;
  const desiredClips = channel?.clipsPerVideo ?? settings.clipsPerVideo;
  const minScore = channel?.minViralScore ?? settings.minViralScore;
  const autoPublish = Boolean(channel?.autoPublish || settings.autoPostEnabled);

  const jobWorkDir = path.join(TEMP_DIR, `job_${job.id}`);
  fs.mkdirSync(jobWorkDir, { recursive: true });

  try {
    updateJob(job.id, {
      status: 'downloading',
      progress: 5,
      stageMessage: 'Fetching YouTube video metadata via yt-dlp...',
    });
    logActivity('info', 'pipeline', `Starting job #${job.id} for ${job.youtubeUrl}`);

    const meta = await fetchVideoMetadata(job.youtubeUrl);
    updateJob(job.id, {
      youtubeVideoId: meta.id,
      videoTitle: meta.title,
      channelName: meta.channel,
      durationSec: meta.duration,
      thumbnailUrl: meta.thumbnail ?? undefined,
      progress: 12,
      stageMessage: `Downloading "${meta.title}" via yt-dlp...`,
    });

    markVideoSeen(meta.id, job.channelRecordId, meta.title);

    const downloadDir = path.join(DOWNLOADS_DIR, `job_${job.id}`);
    const downloaded = await downloadVideoAndSubtitles(
      job.youtubeUrl,
      downloadDir,
      meta.id,
      (pct) => {
        const mapped = 12 + Math.round(pct * 0.23);
        updateJob(job.id, {
          progress: mapped,
          stageMessage: `Downloading video (${pct}%)...`,
        });
      }
    );

    const actualDuration =
      meta.duration > 0 ? meta.duration : await getMediaDuration(downloaded.videoPath);

    // Check ClipsAI engine availability
    const clipsAiStatus = await getClipsAiStatus(settings.pythonExecutable);
    const wantsClipsAi =
      settings.clippingEngine === 'clipsai' || settings.clippingEngine === 'hybrid';

    let words: WordTimestamp[] = [];
    let candidates: ClipCandidate[] = [];
    let providerUsed = 'local-fallback';

    // --- Stage 2 & 3: Transcription + Clip Selection ---
    if (wantsClipsAi && clipsAiStatus.available) {
      try {
        updateJob(job.id, {
          status: 'transcribing',
          progress: 40,
          stageMessage: `Running ClipsAI WhisperX (${settings.clipsaiWhisperModel}) & ClipFinder...`,
        });

        const clipsAiResult = await runClipsAiFindClips({
          videoPath: downloaded.videoPath,
          minDuration: settings.minClipSeconds,
          maxDuration: Math.min(58, settings.maxClipSeconds),
          whisperModel: settings.clipsaiWhisperModel,
          pythonOverride: settings.pythonExecutable,
        });

        words = clipsAiResult.words;
        logActivity(
          'info',
          'clipsai',
          `ClipsAI transcribed ${words.length} words and found ${clipsAiResult.clips.length} topic clip(s) on ${clipsAiResult.device}`
        );

        if (clipsAiResult.clips.length > 0) {
          updateJob(job.id, {
            status: 'analyzing',
            progress: 58,
            stageMessage:
              settings.clippingEngine === 'hybrid'
                ? 'Ranking ClipsAI segments & generating viral Shorts SEO...'
                : 'Finalizing ClipsAI segments...',
          });

          const enriched = await enrichClipsAiSegments(
            clipsAiResult.clips,
            { title: meta.title, channel: meta.channel, duration: actualDuration },
            settings,
            desiredClips
          );
          candidates = enriched.clips;
          providerUsed = enriched.providerUsed;
        }
      } catch (clipsAiErr) {
        logActivity(
          'warn',
          'clipsai',
          `ClipsAI engine failed (${clipsAiErr instanceof Error ? clipsAiErr.message : String(clipsAiErr)}), falling back to Cloud AI / captions.`
        );
      }
    }

    // Fallback or explicit Cloud AI path
    if (candidates.length === 0) {
      updateJob(job.id, {
        status: 'transcribing',
        progress: 42,
        stageMessage: 'Generating word-level timestamps...',
      });

      if (words.length === 0 && settings.groqApiKey.trim()) {
        try {
          updateJob(job.id, {
            progress: 45,
            stageMessage: 'Extracting audio & transcribing with Groq Whisper...',
          });
          const audioPath = path.join(jobWorkDir, 'audio.mp3');
          await extractAudioForTranscription(downloaded.videoPath, audioPath);
          words = await transcribeWithGroq(audioPath, jobWorkDir, settings.groqApiKey.trim());
          logActivity(
            'info',
            'ai',
            `Transcribed ${words.length} words via Groq Whisper for job #${job.id}`
          );
        } catch (whisperErr) {
          logActivity(
            'warn',
            'ai',
            `Groq Whisper failed (${whisperErr instanceof Error ? whisperErr.message : String(whisperErr)}), falling back to YouTube subtitles.`
          );
        }
      }

      if (words.length === 0 && downloaded.subtitlePath) {
        words = parseJson3Subtitles(downloaded.subtitlePath);
        if (words.length > 0) {
          logActivity(
            'info',
            'pipeline',
            `Loaded ${words.length} word timestamps from YouTube captions`
          );
        }
      }

      updateJob(job.id, {
        status: 'analyzing',
        progress: 58,
        stageMessage: 'Analyzing transcript for viral Shorts hooks...',
      });

      const selected = await selectViralClips(
        words,
        {
          title: meta.title,
          channel: meta.channel,
          duration: actualDuration,
        },
        settings,
        desiredClips
      );
      candidates = selected.clips;
      providerUsed = selected.providerUsed;
    }

    logActivity(
      'info',
      'ai',
      `Selected ${candidates.length} viral clip(s) via ${providerUsed} for "${meta.title}"`
    );

    // --- Stage 4: 9:16 Vertical Rendering (ClipsAI Active-Speaker or FFmpeg) + Word-by-Word Captions ---
    updateJob(job.id, {
      status: 'rendering',
      progress: 68,
      stageMessage: `Rendering ${candidates.length} vertical Short(s) with captions...`,
    });

    let renderedCount = 0;
    let scheduledOffset = 0;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const clipSlug = `clip_j${job.id}_${i + 1}_${Date.now()}`;
      const fileName = `${clipSlug}.mp4`;
      const thumbFileName = `${clipSlug}.jpg`;
      const outputVideoPath = path.join(CLIPS_DIR, fileName);
      const outputThumbPath = path.join(CLIPS_DIR, thumbFileName);
      const clipWorkDir = path.join(jobWorkDir, `clip_${i + 1}`);

      const stepProgress =
        68 + Math.round(((i + 0.2) / Math.max(1, candidates.length)) * 30);
      updateJob(job.id, {
        progress: stepProgress,
        stageMessage: `Rendering Short ${i + 1}/${candidates.length}: "${cand.title.slice(0, 40)}"`,
      });

      const assContent = generateWordByWordAss(
        words,
        cand.startSec,
        cand.endSec,
        settings.captionPreset,
        settings.captionFontSize
      );

      let renderedWithActiveSpeaker = false;
      if (
        settings.framingMode === 'clipsai_active_speaker' &&
        clipsAiStatus.available &&
        settings.huggingfaceToken.trim()
      ) {
        try {
          updateJob(job.id, {
            stageMessage: `ClipsAI active-speaker 9:16 tracking on Short ${i + 1}/${candidates.length}...`,
          });
          const rawClipPath = path.join(clipWorkDir, 'raw_clip.mp4');
          const speakerVerticalPath = path.join(clipWorkDir, 'active_speaker_9x16.mp4');
          await cutRawClip(downloaded.videoPath, cand.startSec, cand.endSec, rawClipPath);
          await runClipsAiResize({
            inputPath: rawClipPath,
            outputPath: speakerVerticalPath,
            huggingfaceToken: settings.huggingfaceToken,
            pythonOverride: settings.pythonExecutable,
          });
          await finalizeVerticalShortWithCaptions({
            verticalVideoPath: speakerVerticalPath,
            assContent,
            outputVideoPath,
            outputThumbnailPath: outputThumbPath,
            workDir: clipWorkDir,
          });
          renderedWithActiveSpeaker = true;
          logActivity(
            'success',
            'clipsai',
            `Applied ClipsAI active-speaker 9:16 framing to Short #${i + 1}`
          );
        } catch (resizeErr) {
          logActivity(
            'warn',
            'clipsai',
            `Active-speaker crop fallback to center_crop: ${resizeErr instanceof Error ? resizeErr.message : String(resizeErr)}`
          );
        }
      }

      if (!renderedWithActiveSpeaker) {
        const fallbackMode =
          settings.framingMode === 'blurred_bg' ? 'blurred_bg' : 'center_crop';
        await renderVerticalShort({
          sourceVideoPath: downloaded.videoPath,
          startSec: cand.startSec,
          endSec: cand.endSec,
          framingMode: fallbackMode,
          assContent,
          outputVideoPath,
          outputThumbnailPath: outputThumbPath,
          workDir: clipWorkDir,
        });
      }

      const qualifiesAutoSchedule = autoPublish && cand.viralScore >= minScore;
      const scheduledFor = qualifiesAutoSchedule
        ? computeNextScheduleSlot(settings.autoPostIntervalHours, scheduledOffset++)
        : null;

      createClip({
        jobId: job.id,
        sourceVideoId: meta.id,
        sourceTitle: meta.title,
        title: cand.title,
        hook: cand.hook,
        description: cand.description,
        hashtags: cand.hashtags,
        viralScore: cand.viralScore,
        reason: cand.reason,
        startSec: cand.startSec,
        endSec: cand.endSec,
        durationSec: Number((cand.endSec - cand.startSec).toFixed(2)),
        filePath: outputVideoPath,
        fileName,
        thumbnailFileName: fs.existsSync(outputThumbPath) ? thumbFileName : null,
        status: qualifiesAutoSchedule ? 'scheduled' : 'ready',
        scheduledFor,
      });

      renderedCount++;
      updateJob(job.id, { clipsGenerated: renderedCount });
    }

    updateJob(job.id, {
      status: 'completed',
      progress: 100,
      stageMessage: `Generated ${renderedCount} vertical Short(s) via ${providerUsed}`,
      clipsGenerated: renderedCount,
      errorMessage: null,
    });

    logActivity(
      'success',
      'pipeline',
      `Completed job #${job.id}: rendered ${renderedCount} Short(s) from "${meta.title}"`
    );

    fs.rmSync(downloadDir, { recursive: true, force: true });
    fs.rmSync(jobWorkDir, { recursive: true, force: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateJob(job.id, {
      status: 'failed',
      stageMessage: 'Processing failed',
      errorMessage: message.slice(0, 800),
    });
    logActivity('error', 'pipeline', `Job #${job.id} failed: ${message}`);
    fs.rmSync(jobWorkDir, { recursive: true, force: true });
  }
}
