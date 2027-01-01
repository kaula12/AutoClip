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
  downloadAudioOnly,
  downloadVideoAndSubtitles,
  downloadVideoSection,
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

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function runSingleJob(job: JobRecord): Promise<void> {
  const settings = getSettings();
  const channel = job.channelRecordId ? getChannel(job.channelRecordId) : null;
  const desiredClips = channel?.clipsPerVideo ?? settings.clipsPerVideo;
  const minScore = channel?.minViralScore ?? settings.minViralScore;
  const autoPublish = Boolean(channel?.autoPublish || settings.autoPostEnabled);

  const jobWorkDir = path.join(TEMP_DIR, `job_${job.id}`);
  const downloadDir = path.join(DOWNLOADS_DIR, `job_${job.id}`);
  fs.mkdirSync(jobWorkDir, { recursive: true });

  try {
    updateJob(job.id, {
      status: 'downloading',
      progress: 5,
      stageMessage: 'Fetching YouTube video metadata...',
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
    });

    markVideoSeen(meta.id, job.channelRecordId, meta.title);

    const clipsAiStatus = await getClipsAiStatus(settings.pythonExecutable);
    const wantsClipsAi =
      settings.clippingEngine === 'clipsai' || settings.clippingEngine === 'hybrid';
    const useTurboAudioFirst =
      !wantsClipsAi && Boolean(settings.groqApiKey.trim());

    let fullVideoPath: string | null = null;
    let subtitlePath: string | null = null;
    let actualDuration = meta.duration;
    let words: WordTimestamp[] = [];
    let candidates: ClipCandidate[] = [];
    let providerUsed = 'local-fallback';

    // =========================================================================
    // FAST PATH (Turbo Mode): Download tiny audio-only -> Groq Whisper -> AI hooks
    // -> Download ONLY the selected 30-55s clip slices instead of the full video!
    // =========================================================================
    if (useTurboAudioFirst) {
      updateJob(job.id, {
        status: 'downloading',
        progress: 15,
        stageMessage: `Turbo mode: downloading audio track only for "${meta.title}"...`,
      });

      const rawAudioPath = await downloadAudioOnly(
        job.youtubeUrl,
        downloadDir,
        meta.id,
        (pct) => {
          updateJob(job.id, {
            progress: 15 + Math.round(pct * 0.15),
            stageMessage: `Turbo mode: downloading audio (${pct}%)...`,
          });
        }
      );

      if (actualDuration <= 0) {
        actualDuration = await getMediaDuration(rawAudioPath);
      }

      updateJob(job.id, {
        status: 'transcribing',
        progress: 35,
        stageMessage: 'Transcribing audio with Groq Whisper Turbo...',
      });

      const mp3Path = path.join(jobWorkDir, 'audio.mp3');
      await extractAudioForTranscription(rawAudioPath, mp3Path);
      words = await transcribeWithGroq(mp3Path, jobWorkDir, settings.groqApiKey.trim());
      logActivity(
        'info',
        'ai',
        `Turbo transcribed ${words.length} words via Groq Whisper for job #${job.id}`
      );

      updateJob(job.id, {
        status: 'analyzing',
        progress: 55,
        stageMessage: 'Finding viral Shorts hooks & SEO titles...',
      });

      const selected = await selectViralClips(
        words,
        { title: meta.title, channel: meta.channel, duration: actualDuration },
        settings,
        desiredClips
      );
      candidates = selected.clips;
      providerUsed = selected.providerUsed;
    } else {
      // =======================================================================
      // STANDARD / CLIPSAI PATH: Fast 720p concurrent download (-N 8)
      // =======================================================================
      updateJob(job.id, {
        status: 'downloading',
        progress: 14,
        stageMessage: `Downloading 720p video (8x concurrent) for "${meta.title}"...`,
      });

      const downloaded = await downloadVideoAndSubtitles(
        job.youtubeUrl,
        downloadDir,
        meta.id,
        (pct) => {
          updateJob(job.id, {
            progress: 14 + Math.round(pct * 0.22),
            stageMessage: `Downloading video (${pct}%)...`,
          });
        },
        {
          skipSubtitles: Boolean(settings.groqApiKey.trim() || (wantsClipsAi && clipsAiStatus.available)),
          maxHeight: 720,
        }
      );

      fullVideoPath = downloaded.videoPath;
      subtitlePath = downloaded.subtitlePath;
      actualDuration =
        meta.duration > 0 ? meta.duration : await getMediaDuration(fullVideoPath);

      if (wantsClipsAi && clipsAiStatus.available) {
        try {
          updateJob(job.id, {
            status: 'transcribing',
            progress: 40,
            stageMessage: `Running ClipsAI WhisperX (${settings.clipsaiWhisperModel}) & ClipFinder...`,
          });

          const clipsAiResult = await runClipsAiFindClips({
            videoPath: fullVideoPath,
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
            `ClipsAI engine failed (${clipsAiErr instanceof Error ? clipsAiErr.message : String(clipsAiErr)}), falling back to Cloud AI.`
          );
        }
      }

      if (candidates.length === 0) {
        updateJob(job.id, {
          status: 'transcribing',
          progress: 42,
          stageMessage: 'Generating word-level timestamps...',
        });

        if (words.length === 0 && settings.groqApiKey.trim()) {
          try {
            const audioPath = path.join(jobWorkDir, 'audio.mp3');
            await extractAudioForTranscription(fullVideoPath, audioPath);
            words = await transcribeWithGroq(audioPath, jobWorkDir, settings.groqApiKey.trim());
          } catch (whisperErr) {
            logActivity(
              'warn',
              'ai',
              `Groq Whisper failed (${whisperErr instanceof Error ? whisperErr.message : String(whisperErr)}), falling back to subtitles.`
            );
          }
        }

        if (words.length === 0 && subtitlePath) {
          words = parseJson3Subtitles(subtitlePath);
        }

        updateJob(job.id, {
          status: 'analyzing',
          progress: 58,
          stageMessage: 'Analyzing transcript for viral Shorts hooks...',
        });

        const selected = await selectViralClips(
          words,
          { title: meta.title, channel: meta.channel, duration: actualDuration },
          settings,
          desiredClips
        );
        candidates = selected.clips;
        providerUsed = selected.providerUsed;
      }
    }

    logActivity(
      'info',
      'ai',
      `Selected ${candidates.length} viral clip(s) via ${providerUsed} for "${meta.title}"`
    );

    // =========================================================================
    // STAGE 4: Parallel Section Download & Fast 9:16 Rendering + Burned Captions
    // =========================================================================
    updateJob(job.id, {
      status: 'rendering',
      progress: 65,
      stageMessage: `Downloading & rendering ${candidates.length} vertical Short(s) in parallel...`,
    });

    let fullVideoFallbackPromise: Promise<string> | null = null;
    const ensureFullVideoFallback = async (): Promise<string> => {
      if (fullVideoPath) return fullVideoPath;
      if (!fullVideoFallbackPromise) {
        fullVideoFallbackPromise = downloadVideoAndSubtitles(
          job.youtubeUrl,
          downloadDir,
          meta.id,
          undefined,
          { skipSubtitles: true, maxHeight: 720 }
        ).then((d) => {
          fullVideoPath = d.videoPath;
          return d.videoPath;
        });
      }
      return fullVideoFallbackPromise;
    };

    let renderedCount = 0;
    let scheduledOffset = 0;

    await runWithConcurrency(candidates, 2, async (cand, i) => {
      const clipSlug = `clip_j${job.id}_${i + 1}_${Date.now()}`;
      const fileName = `${clipSlug}.mp4`;
      const thumbFileName = `${clipSlug}.jpg`;
      const outputVideoPath = path.join(CLIPS_DIR, fileName);
      const outputThumbPath = path.join(CLIPS_DIR, thumbFileName);
      const clipWorkDir = path.join(jobWorkDir, `clip_${i + 1}`);
      fs.mkdirSync(clipWorkDir, { recursive: true });

      const clipDuration = Math.max(5, Math.min(58, cand.endSec - cand.startSec));

      // Acquire clip video source: either fast section slice or full video
      let sourcePath: string;
      let renderStartSec: number;
      let renderEndSec: number;

      if (fullVideoPath) {
        sourcePath = fullVideoPath;
        renderStartSec = cand.startSec;
        renderEndSec = cand.endSec;
      } else {
        try {
          const section = await downloadVideoSection(
            job.youtubeUrl,
            cand.startSec,
            cand.endSec,
            clipWorkDir,
            `slice_${i + 1}`
          );
          sourcePath = section.videoPath;
          renderStartSec = section.actualStartOffset;
          renderEndSec = section.actualStartOffset + clipDuration;
        } catch {
          // Graceful fallback to full 720p download if section cut is unsupported
          sourcePath = await ensureFullVideoFallback();
          renderStartSec = cand.startSec;
          renderEndSec = cand.endSec;
        }
      }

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
          const rawClipPath = path.join(clipWorkDir, 'raw_clip.mp4');
          const speakerVerticalPath = path.join(clipWorkDir, 'active_speaker_9x16.mp4');
          await cutRawClip(sourcePath, renderStartSec, renderEndSec, rawClipPath);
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
          sourceVideoPath: sourcePath,
          startSec: renderStartSec,
          endSec: renderEndSec,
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
        durationSec: Number(clipDuration.toFixed(2)),
        filePath: outputVideoPath,
        fileName,
        thumbnailFileName: fs.existsSync(outputThumbPath) ? thumbFileName : null,
        status: qualifiesAutoSchedule ? 'scheduled' : 'ready',
        scheduledFor,
      });

      renderedCount++;
      const stepProgress =
        65 + Math.round((renderedCount / Math.max(1, candidates.length)) * 33);
      updateJob(job.id, {
        progress: stepProgress,
        clipsGenerated: renderedCount,
        stageMessage: `Rendered ${renderedCount}/${candidates.length} vertical Short(s)...`,
      });
    });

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
