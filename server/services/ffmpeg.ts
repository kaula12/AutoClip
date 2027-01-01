import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FramingMode } from '../types.js';

function runCmd(
  cmd: string,
  args: string[],
  cwd?: string
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ stdout, stderr, code: code ?? 1 }));
  });
}

export async function checkFfmpegStatus(): Promise<{
  available: boolean;
  version: string | null;
}> {
  try {
    const res = await runCmd('ffmpeg', ['-version']);
    if (res.code === 0) {
      const firstLine = res.stdout.split(/\r?\n/)[0] ?? 'ffmpeg';
      return { available: true, version: firstLine.trim() };
    }
    return { available: false, version: null };
  } catch {
    return { available: false, version: null };
  }
}

export async function getMediaDuration(filePath: string): Promise<number> {
  const res = await runCmd('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  if (res.code !== 0) return 0;
  const val = Number(res.stdout.trim());
  return Number.isFinite(val) ? val : 0;
}

/**
 * Extracts compact mono 16kHz 32kbps MP3 audio suitable for Groq Whisper (1 hour ≈ 14 MB).
 */
export async function extractAudioForTranscription(
  videoPath: string,
  outputAudioPath: string
): Promise<string> {
  const res = await runCmd('ffmpeg', [
    '-y',
    '-i',
    videoPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-b:a',
    '32k',
    outputAudioPath,
  ]);
  if (res.code !== 0) {
    throw new Error(`FFmpeg audio extraction failed: ${res.stderr.slice(-500)}`);
  }
  return outputAudioPath;
}

/**
 * Splits a large MP3 into fixed-duration chunks for APIs with file-size limits (e.g. Groq 25MB).
 */
export async function splitAudioChunks(
  audioPath: string,
  outputDir: string,
  chunkSeconds = 1200
): Promise<Array<{ filePath: string; offsetSec: number }>> {
  fs.mkdirSync(outputDir, { recursive: true });
  const pattern = path.join(outputDir, 'chunk_%03d.mp3');
  const res = await runCmd('ffmpeg', [
    '-y',
    '-i',
    audioPath,
    '-f',
    'segment',
    '-segment_time',
    String(chunkSeconds),
    '-c',
    'copy',
    pattern,
  ]);
  if (res.code !== 0) {
    throw new Error(`FFmpeg audio chunking failed: ${res.stderr.slice(-500)}`);
  }

  const files = fs
    .readdirSync(outputDir)
    .filter((f) => f.startsWith('chunk_') && f.endsWith('.mp3'))
    .sort();

  const chunks: Array<{ filePath: string; offsetSec: number }> = [];
  let offset = 0;
  for (const file of files) {
    const full = path.join(outputDir, file);
    const dur = await getMediaDuration(full);
    chunks.push({ filePath: full, offsetSec: offset });
    offset += dur;
  }
  return chunks;
}

export interface RenderShortOptions {
  sourceVideoPath: string;
  startSec: number;
  endSec: number;
  framingMode: FramingMode;
  assContent: string | null;
  outputVideoPath: string;
  outputThumbnailPath: string;
  workDir: string;
}

/**
 * Cuts [startSec, endSec], transforms to 1080x1920 9:16 vertical, burns in ASS
 * word-by-word captions, and generates a vertical thumbnail.
 */
export async function renderVerticalShort(opts: RenderShortOptions): Promise<void> {
  fs.mkdirSync(opts.workDir, { recursive: true });
  fs.mkdirSync(path.dirname(opts.outputVideoPath), { recursive: true });

  const duration = Math.max(5, Math.min(59.5, opts.endSec - opts.startSec));
  const assFilename = 'captions.ass';
  const hasCaptions = Boolean(opts.assContent && opts.assContent.trim().length > 0);

  if (hasCaptions && opts.assContent) {
    fs.writeFileSync(path.join(opts.workDir, assFilename), opts.assContent, 'utf-8');
  }

  let filterComplex: string;
  if (opts.framingMode === 'blurred_bg') {
    const base =
      '[0:v]split=2[bg][fg];' +
      '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:5,eq=brightness=-0.08[b];' +
      '[fg]scale=1080:-2[f];' +
      '[b][f]overlay=(W-w)/2:(H-h)/2,setsar=1';
    filterComplex = hasCaptions ? `${base},ass=${assFilename}[vout]` : `${base}[vout]`;
  } else {
    const base =
      '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1';
    filterComplex = hasCaptions ? `${base},ass=${assFilename}[vout]` : `${base}[vout]`;
  }

  // Running FFmpeg with cwd=opts.workDir lets `ass=captions.ass` avoid Windows drive-letter escaping bugs
  const args = [
    '-y',
    '-ss',
    opts.startSec.toFixed(3),
    '-i',
    opts.sourceVideoPath,
    '-t',
    duration.toFixed(3),
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-threads',
    '0',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    opts.outputVideoPath,
  ];

  const renderRes = await runCmd('ffmpeg', args, opts.workDir);
  if (renderRes.code !== 0) {
    throw new Error(`FFmpeg render failed: ${renderRes.stderr.slice(-700)}`);
  }

  // Capture crisp vertical thumbnail ~20% into the clip
  const thumbTime = Math.min(duration * 0.2, Math.max(0.5, duration - 0.5));
  await runCmd(
    'ffmpeg',
    [
      '-y',
      '-ss',
      thumbTime.toFixed(2),
      '-i',
      opts.outputVideoPath,
      '-vframes',
      '1',
      '-q:v',
      '3',
      opts.outputThumbnailPath,
    ],
    opts.workDir
  );
}

/**
 * Extracts a clean frame-accurate subclip so ClipsAI active-speaker resize only
 * runs on the 20-58s clip instead of the full hour-long source video.
 */
export async function cutRawClip(
  sourceVideoPath: string,
  startSec: number,
  endSec: number,
  outputPath: string
): Promise<string> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const duration = Math.max(5, Math.min(59.5, endSec - startSec));
  const res = await runCmd('ffmpeg', [
    '-y',
    '-ss',
    startSec.toFixed(3),
    '-i',
    sourceVideoPath,
    '-t',
    duration.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '19',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    outputPath,
  ]);
  if (res.code !== 0) {
    throw new Error(`FFmpeg cutRawClip failed: ${res.stderr.slice(-500)}`);
  }
  return outputPath;
}

/**
 * Scales an already-vertical ClipsAI active-speaker video to exact 1080x1920,
 * burns in word-by-word ASS captions, and extracts a vertical thumbnail.
 */
export async function finalizeVerticalShortWithCaptions(opts: {
  verticalVideoPath: string;
  assContent: string | null;
  outputVideoPath: string;
  outputThumbnailPath: string;
  workDir: string;
}): Promise<void> {
  fs.mkdirSync(opts.workDir, { recursive: true });
  fs.mkdirSync(path.dirname(opts.outputVideoPath), { recursive: true });

  const assFilename = 'captions.ass';
  const hasCaptions = Boolean(opts.assContent && opts.assContent.trim().length > 0);
  if (hasCaptions && opts.assContent) {
    fs.writeFileSync(path.join(opts.workDir, assFilename), opts.assContent, 'utf-8');
  }

  const vf = hasCaptions
    ? `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,ass=${assFilename}`
    : 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1';

  const res = await runCmd(
    'ffmpeg',
    [
      '-y',
      '-i',
      opts.verticalVideoPath,
      '-vf',
      vf,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-threads',
      '0',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '30',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      opts.outputVideoPath,
    ],
    opts.workDir
  );

  if (res.code !== 0) {
    throw new Error(`FFmpeg finalizeVerticalShort failed: ${res.stderr.slice(-600)}`);
  }

  const duration = await getMediaDuration(opts.outputVideoPath);
  const thumbTime = Math.min(Math.max(0.5, duration * 0.2), Math.max(0.5, duration - 0.5));
  await runCmd(
    'ffmpeg',
    [
      '-y',
      '-ss',
      thumbTime.toFixed(2),
      '-i',
      opts.outputVideoPath,
      '-vframes',
      '1',
      '-q:v',
      '3',
      opts.outputThumbnailPath,
    ],
    opts.workDir
  );
}
