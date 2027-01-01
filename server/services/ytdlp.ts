import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR } from '../paths.js';
import type { WordTimestamp } from '../types.js';
import { resolvePythonYtdlpExecutable } from './clipsai.js';

const IS_WIN = process.platform === 'win32';
const LOCAL_YTDLP_PATH = path.join(BIN_DIR, IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');

let resolvedBinary: string | null = null;

function runProcess(
  cmd: string,
  args: string[],
  options?: {
    cwd?: string;
    onStdoutLine?: (line: string) => void;
    onStderrLine?: (line: string) => void;
  }
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: options?.cwd,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let outBuf = '';

    child.stdout.on('data', (d) => {
      const chunk = d.toString();
      stdout += chunk;
      if (options?.onStdoutLine) {
        outBuf += chunk;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) options.onStdoutLine(line.trim());
        }
      }
    });

    let errBuf = '';
    child.stderr.on('data', (d) => {
      const chunk = d.toString();
      stderr += chunk;
      if (options?.onStderrLine) {
        errBuf += chunk;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) options.onStderrLine(line.trim());
        }
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (outBuf.trim() && options?.onStdoutLine) {
        options.onStdoutLine(outBuf.trim());
      }
      if (errBuf.trim() && options?.onStderrLine) {
        options.onStderrLine(errBuf.trim());
      }
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

async function testBinary(bin: string): Promise<string | null> {
  try {
    const res = await runProcess(bin, ['--version']);
    if (res.code === 0 && res.stdout.trim()) {
      return res.stdout.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export async function getYtdlpStatus(): Promise<{
  available: boolean;
  path: string | null;
  version: string | null;
}> {
  // Prefer standalone yt-dlp binary (bundles modern Python, no Py 3.10 deprecation warning)
  if (fs.existsSync(LOCAL_YTDLP_PATH)) {
    const version = await testBinary(LOCAL_YTDLP_PATH);
    if (version) {
      resolvedBinary = LOCAL_YTDLP_PATH;
      return { available: true, path: LOCAL_YTDLP_PATH, version };
    }
  }
  const globalVersion = await testBinary('yt-dlp');
  if (globalVersion) {
    resolvedBinary = 'yt-dlp';
    return { available: true, path: 'yt-dlp', version: globalVersion };
  }
  const pyYtdlp = resolvePythonYtdlpExecutable();
  if (pyYtdlp) {
    const version = await testBinary(pyYtdlp);
    if (version) {
      resolvedBinary = pyYtdlp;
      return { available: true, path: pyYtdlp, version };
    }
  }
  return { available: false, path: null, version: null };
}

export async function ensureYtdlp(): Promise<string> {
  if (resolvedBinary) {
    const ok = await testBinary(resolvedBinary);
    if (ok) return resolvedBinary;
  }

  const status = await getYtdlpStatus();
  if (status.available && status.path) {
    return status.path;
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const downloadUrl = IS_WIN
    ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
    : process.platform === 'darwin'
      ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
      : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

  const res = await fetch(downloadUrl, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(
      `Failed to download yt-dlp binary (${res.status} ${res.statusText}). You can install yt-dlp manually and add it to PATH.`
    );
  }
  const arrayBuf = await res.arrayBuffer();
  fs.writeFileSync(LOCAL_YTDLP_PATH, Buffer.from(arrayBuf));
  if (!IS_WIN) {
    fs.chmodSync(LOCAL_YTDLP_PATH, 0o755);
  }

  const version = await testBinary(LOCAL_YTDLP_PATH);
  if (!version) {
    throw new Error('Downloaded yt-dlp binary failed verification.');
  }
  resolvedBinary = LOCAL_YTDLP_PATH;
  return LOCAL_YTDLP_PATH;
}

export interface VideoMetadata {
  id: string;
  title: string;
  channel: string;
  channelId: string | null;
  duration: number;
  thumbnail: string | null;
  webpageUrl: string;
}

export async function fetchVideoMetadata(url: string): Promise<VideoMetadata> {
  const bin = await ensureYtdlp();
  const res = await runProcess(bin, [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    url,
  ]);
  if (res.code !== 0) {
    throw new Error(`yt-dlp metadata failed: ${res.stderr.slice(-500) || 'Unknown error'}`);
  }
  const json = JSON.parse(res.stdout) as Record<string, unknown>;
  return {
    id: String(json.id ?? ''),
    title: String(json.title ?? 'Untitled Video'),
    channel: String(json.channel ?? json.uploader ?? 'Unknown Channel'),
    channelId: json.channel_id ? String(json.channel_id) : null,
    duration: Number(json.duration ?? 0),
    thumbnail: json.thumbnail ? String(json.thumbnail) : null,
    webpageUrl: String(json.webpage_url ?? url),
  };
}

export interface DownloadResult {
  videoPath: string;
  subtitlePath: string | null;
}

export async function downloadAudioOnly(
  url: string,
  outputDir: string,
  videoId: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  const bin = await ensureYtdlp();
  fs.mkdirSync(outputDir, { recursive: true });

  const outTemplate = path.join(outputDir, `${videoId}_audio.%(ext)s`);
  const handleProgressLine = (line: string) => {
    const m = line.match(/(\d+(?:\.\d+)?)%/);
    if (m && onProgress) {
      onProgress(Math.min(100, Math.round(Number(m[1]))));
    }
  };

  const res = await runProcess(
    bin,
    [
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '-N',
      '8',
      '--retries',
      '3',
      '--fragment-retries',
      '3',
      '-f',
      'ba[ext=m4a]/ba/bestaudio',
      '-o',
      outTemplate,
      url,
    ],
    {
      onStdoutLine: handleProgressLine,
      onStderrLine: handleProgressLine,
    }
  );

  const files = fs.readdirSync(outputDir);
  const audioFile = files.find(
    (f) => f.startsWith(`${videoId}_audio.`) && !f.endsWith('.part')
  );
  if (res.code !== 0 || !audioFile) {
    const cleanErr = res.stderr
      .split(/\r?\n/)
      .filter((l) => !/Deprecated Feature:/i.test(l))
      .join('\n')
      .trim();
    throw new Error(
      `yt-dlp audio download failed: ${cleanErr.slice(-500) || res.stdout.slice(-300)}`
    );
  }

  return path.join(outputDir, audioFile);
}

/**
 * Downloads ONLY a short time slice [padStart, padEnd] of a YouTube video (720p MP4)
 * using yt-dlp --download-sections. Turns a 1.5 GB hour-long download into a ~5 MB clip!
 */
export async function downloadVideoSection(
  url: string,
  startSec: number,
  endSec: number,
  outputDir: string,
  slug: string
): Promise<{ videoPath: string; actualStartOffset: number }> {
  const bin = await ensureYtdlp();
  fs.mkdirSync(outputDir, { recursive: true });

  const padStart = Math.max(0, Math.floor(startSec - 2));
  const padEnd = Math.ceil(endSec + 2);
  const outTemplate = path.join(outputDir, `${slug}.%(ext)s`);

  const res = await runProcess(bin, [
    '--no-playlist',
    '--no-warnings',
    '-N',
    '8',
    '--retries',
    '2',
    '--download-sections',
    `*${padStart}-${padEnd}`,
    '--force-keyframes-at-cuts',
    '-f',
    'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b',
    '--merge-output-format',
    'mp4',
    '-o',
    outTemplate,
    url,
  ]);

  const files = fs.readdirSync(outputDir);
  const videoFile = files.find(
    (f) => f.startsWith(`${slug}.`) && /\.(mp4|mkv|webm)$/i.test(f) && !f.endsWith('.part')
  );

  if (res.code !== 0 || !videoFile) {
    throw new Error(`Section download failed: ${res.stderr.slice(-400)}`);
  }

  return {
    videoPath: path.join(outputDir, videoFile),
    actualStartOffset: startSec - padStart,
  };
}

export async function downloadVideoAndSubtitles(
  url: string,
  outputDir: string,
  videoId: string,
  onProgress?: (pct: number) => void,
  options?: { skipSubtitles?: boolean; maxHeight?: number }
): Promise<DownloadResult> {
  const bin = await ensureYtdlp();
  fs.mkdirSync(outputDir, { recursive: true });

  const maxH = options?.maxHeight ?? 720;
  const outTemplate = path.join(outputDir, `${videoId}.%(ext)s`);

  // Step 1: Fast concurrent download (-N 8) capped at 720p (2.5-4x smaller & faster than 1080p)
  const videoArgs = [
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '-N',
    '8',
    '--retries',
    '3',
    '--fragment-retries',
    '3',
    '-f',
    `bv*[height<=${maxH}][ext=mp4]+ba[ext=m4a]/b[height<=${maxH}][ext=mp4]/bv*[height<=${maxH}]+ba/b`,
    '--merge-output-format',
    'mp4',
    '-o',
    outTemplate,
    url,
  ];

  const handleProgressLine = (line: string) => {
    const m = line.match(/(\d+(?:\.\d+)?)%/);
    if (m && onProgress) {
      onProgress(Math.min(100, Math.round(Number(m[1]))));
    }
  };

  const res = await runProcess(bin, videoArgs, {
    onStdoutLine: handleProgressLine,
    onStderrLine: handleProgressLine,
  });

  const filesAfterVideo = fs.readdirSync(outputDir);
  const videoFile = filesAfterVideo.find(
    (f) => f.startsWith(`${videoId}.`) && /\.(mp4|mkv|webm)$/i.test(f)
  );

  if (res.code !== 0 || !videoFile) {
    const cleanErr = res.stderr
      .split(/\r?\n/)
      .filter((l) => !/Deprecated Feature:/i.test(l))
      .join('\n')
      .trim();
    throw new Error(
      `yt-dlp download failed: ${cleanErr.slice(-600) || res.stdout.slice(-400)}`
    );
  }

  // Step 2: Best-effort subtitle download only when needed
  if (!options?.skipSubtitles) {
    try {
      await runProcess(bin, [
        '--no-playlist',
        '--no-warnings',
        '--skip-download',
        '--ignore-errors',
        '--write-auto-subs',
        '--write-subs',
        '--sub-lang',
        'en',
        '--sub-format',
        'json3',
        '-o',
        outTemplate,
        url,
      ]);
    } catch {
      // Optional fallback only
    }
  }

  const files = fs.readdirSync(outputDir);
  const subFile = files.find(
    (f) => f.startsWith(`${videoId}.`) && f.endsWith('.json3')
  );

  return {
    videoPath: path.join(outputDir, videoFile),
    subtitlePath: subFile ? path.join(outputDir, subFile) : null,
  };
}

export function parseJson3Subtitles(filePath: string): WordTimestamp[] {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw) as {
      events?: Array<{
        tStartMs?: number;
        dDurationMs?: number;
        segs?: Array<{ utf8?: string; tOffsetMs?: number }>;
      }>;
    };
    const words: WordTimestamp[] = [];
    const events = data.events ?? [];

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.segs || ev.tStartMs === undefined) continue;
      const evStartMs = ev.tStartMs;
      const evDurMs = ev.dDurationMs ?? 2500;
      const nextEvStartMs = events[i + 1]?.tStartMs ?? evStartMs + evDurMs;
      const evEndMs = Math.min(evStartMs + evDurMs, nextEvStartMs);

      const segEntries = ev.segs
        .map((seg) => ({
          text: (seg.utf8 ?? '').replace(/\s+/g, ' ').trim(),
          offsetMs: seg.tOffsetMs ?? 0,
        }))
        .filter((s) => s.text && !/^\[.*\]$/.test(s.text));

      for (let j = 0; j < segEntries.length; j++) {
        const seg = segEntries[j];
        const segStartMs = evStartMs + seg.offsetMs;
        const segEndMs =
          j + 1 < segEntries.length
            ? evStartMs + segEntries[j + 1].offsetMs
            : evEndMs;

        const tokens = seg.text.split(/\s+/).filter(Boolean);
        if (tokens.length === 0) continue;

        const totalMs = Math.max(120, segEndMs - segStartMs);
        const perTokenMs = totalMs / tokens.length;

        tokens.forEach((tok, idx) => {
          const wStart = (segStartMs + idx * perTokenMs) / 1000;
          const wEnd = (segStartMs + (idx + 1) * perTokenMs) / 1000;
          words.push({
            word: tok,
            start: Number(wStart.toFixed(3)),
            end: Number(Math.max(wStart + 0.08, wEnd).toFixed(3)),
          });
        });
      }
    }
    return words;
  } catch {
    return [];
  }
}

export interface ChannelInfo {
  channelId: string | null;
  name: string;
  thumbnailUrl: string | null;
  canonicalUrl: string;
}

export async function resolveChannelInfo(url: string): Promise<ChannelInfo> {
  const bin = await ensureYtdlp();
  const normalizedUrl = url.trim().replace(/\/+$/, '');
  const targetUrl =
    normalizedUrl.includes('/videos') || normalizedUrl.includes('playlist?list=')
      ? normalizedUrl
      : `${normalizedUrl}/videos`;

  const res = await runProcess(bin, [
    '--dump-single-json',
    '--flat-playlist',
    '--playlist-end',
    '1',
    '--no-warnings',
    targetUrl,
  ]);

  if (res.code !== 0) {
    throw new Error(`Could not resolve YouTube channel: ${res.stderr.slice(-400)}`);
  }

  const json = JSON.parse(res.stdout) as Record<string, unknown>;
  const thumbnails = Array.isArray(json.thumbnails)
    ? (json.thumbnails as Array<{ url?: string }>)
    : [];
  const thumb = thumbnails.at(-1)?.url ?? null;

  return {
    channelId: json.channel_id ? String(json.channel_id) : null,
    name: String(json.channel ?? json.uploader ?? json.title ?? 'YouTube Channel'),
    thumbnailUrl: thumb,
    canonicalUrl: normalizedUrl,
  };
}

export interface DiscoveredVideo {
  videoId: string;
  title: string;
  url: string;
  publishedAt?: string;
}

export async function fetchLatestChannelVideos(
  channelUrl: string,
  channelId: string | null
): Promise<DiscoveredVideo[]> {
  // Prefer free public YouTube RSS feed when channelId is known (instant, zero rate limits)
  if (channelId && channelId.startsWith('UC')) {
    try {
      const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
      const res = await fetch(feedUrl);
      if (res.ok) {
        const xml = await res.text();
        const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
        const results: DiscoveredVideo[] = [];
        for (const match of entries.slice(0, 10)) {
          const block = match[1];
          const idMatch = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
          const titleMatch = block.match(/<title>([^<]+)<\/title>/);
          const pubMatch = block.match(/<published>([^<]+)<\/published>/);
          if (!idMatch) continue;
          const videoId = idMatch[1].trim();
          const title = (titleMatch?.[1] ?? 'Untitled')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
          // Skip existing Shorts so we only clip long-form videos
          if (/#shorts\b/i.test(title)) continue;
          results.push({
            videoId,
            title,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            publishedAt: pubMatch?.[1],
          });
        }
        if (results.length > 0) return results;
      }
    } catch {
      // Fall back to yt-dlp flat-playlist below
    }
  }

  const bin = await ensureYtdlp();
  const baseUrl = channelUrl.replace(/\/+$/, '');
  const listUrl =
    baseUrl.includes('/videos') || baseUrl.includes('playlist?list=')
      ? baseUrl
      : `${baseUrl}/videos`;

  const res = await runProcess(bin, [
    '--dump-single-json',
    '--flat-playlist',
    '--playlist-end',
    '8',
    '--no-warnings',
    listUrl,
  ]);

  if (res.code !== 0) {
    throw new Error(`Channel poll failed: ${res.stderr.slice(-400)}`);
  }

  const json = JSON.parse(res.stdout) as {
    entries?: Array<{ id?: string; title?: string; duration?: number }>;
  };

  return (json.entries ?? [])
    .filter((e) => e.id && (e.duration === undefined || e.duration >= 65))
    .map((e) => ({
      videoId: String(e.id),
      title: String(e.title ?? 'Untitled'),
      url: `https://www.youtube.com/watch?v=${e.id}`,
    }));
}
