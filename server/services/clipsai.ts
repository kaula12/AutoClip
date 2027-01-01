import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PYTHON_ENV_DIR, PYTHON_WORKER_PATH } from '../paths.js';
import type { WordTimestamp } from '../types.js';

export interface ClipsAiStatus {
  available: boolean;
  pythonExecutable: string | null;
  pythonVersion: string | null;
  clipsaiAvailable: boolean;
  clipsaiVersion: string | null;
  whisperxAvailable: boolean;
  ytdlpAvailable: boolean;
  ytdlpVersion: string | null;
  cudaAvailable: boolean;
  deviceName: string;
  errors: string[];
}

export interface ClipsAiSegment {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  transcript: string;
}

export function resolvePythonExecutable(override?: string): string | null {
  if (override && override.trim() && fs.existsSync(override.trim())) {
    return override.trim();
  }

  const candidates =
    process.platform === 'win32'
      ? [
          path.join(PYTHON_ENV_DIR, 'python.exe'),
          path.join(PYTHON_ENV_DIR, 'Scripts', 'python.exe'),
        ]
      : [
          path.join(PYTHON_ENV_DIR, 'bin', 'python'),
          path.join(PYTHON_ENV_DIR, 'bin', 'python3'),
        ];

  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }

  return null;
}

export function resolvePythonYtdlpExecutable(pythonOverride?: string): string | null {
  const pyExe = resolvePythonExecutable(pythonOverride);
  if (!pyExe) return null;
  const pyDir = path.dirname(pyExe);
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(pyDir, 'Scripts', 'yt-dlp.exe'),
          path.join(pyDir, 'yt-dlp.exe'),
        ]
      : [path.join(pyDir, 'yt-dlp')];

  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function runPythonWorker(
  pythonExe: string,
  args: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonExe, [PYTHON_WORKER_PATH, ...args], {
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        TOKENIZERS_PARALLELISM: 'false',
      },
    });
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

function parseLastJsonLine(stdout: string): Record<string, unknown> {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]) as Record<string, unknown>;
      } catch {
        // keep scanning upward
      }
    }
  }
  throw new Error(`ClipsAI worker did not emit JSON. Output: ${stdout.slice(-300)}`);
}

let cachedStatus: { ts: number; data: ClipsAiStatus } | null = null;

export async function getClipsAiStatus(
  pythonOverride?: string,
  forceRefresh = false
): Promise<ClipsAiStatus> {
  if (!forceRefresh && cachedStatus && Date.now() - cachedStatus.ts < 15000) {
    return cachedStatus.data;
  }

  const pyExe = resolvePythonExecutable(pythonOverride);
  if (!pyExe || !fs.existsSync(PYTHON_WORKER_PATH)) {
    const empty: ClipsAiStatus = {
      available: false,
      pythonExecutable: pyExe,
      pythonVersion: null,
      clipsaiAvailable: false,
      clipsaiVersion: null,
      whisperxAvailable: false,
      ytdlpAvailable: false,
      ytdlpVersion: null,
      cudaAvailable: false,
      deviceName: 'cpu',
      errors: [
        pyExe
          ? 'clipsai_worker.py missing'
          : 'Python ClipsAI environment (python/.venv) not found',
      ],
    };
    cachedStatus = { ts: Date.now(), data: empty };
    return empty;
  }

  try {
    const res = await runPythonWorker(pyExe, ['status']);
    const data = parseLastJsonLine(res.stdout);
    const status: ClipsAiStatus = {
      available: Boolean(data.clipsaiAvailable),
      pythonExecutable: pyExe,
      pythonVersion: data.pythonVersion ? String(data.pythonVersion) : null,
      clipsaiAvailable: Boolean(data.clipsaiAvailable),
      clipsaiVersion: data.clipsaiVersion ? String(data.clipsaiVersion) : null,
      whisperxAvailable: Boolean(data.whisperxAvailable),
      ytdlpAvailable: Boolean(data.ytdlpAvailable),
      ytdlpVersion: data.ytdlpVersion ? String(data.ytdlpVersion) : null,
      cudaAvailable: Boolean(data.cudaAvailable),
      deviceName: String(data.deviceName ?? 'cpu'),
      errors: Array.isArray(data.errors) ? data.errors.map(String) : [],
    };
    cachedStatus = { ts: Date.now(), data: status };
    return status;
  } catch (err) {
    const fallback: ClipsAiStatus = {
      available: false,
      pythonExecutable: pyExe,
      pythonVersion: null,
      clipsaiAvailable: false,
      clipsaiVersion: null,
      whisperxAvailable: false,
      ytdlpAvailable: false,
      ytdlpVersion: null,
      cudaAvailable: false,
      deviceName: 'cpu',
      errors: [err instanceof Error ? err.message : String(err)],
    };
    cachedStatus = { ts: Date.now(), data: fallback };
    return fallback;
  }
}

export async function runClipsAiFindClips(opts: {
  videoPath: string;
  minDuration: number;
  maxDuration: number;
  whisperModel?: string;
  pythonOverride?: string;
}): Promise<{ words: WordTimestamp[]; clips: ClipsAiSegment[]; device: string }> {
  const pyExe = resolvePythonExecutable(opts.pythonOverride);
  if (!pyExe) {
    throw new Error('ClipsAI Python environment is not installed at python/.venv.');
  }

  const res = await runPythonWorker(pyExe, [
    'find-clips',
    '--video',
    opts.videoPath,
    '--min-duration',
    String(opts.minDuration),
    '--max-duration',
    String(opts.maxDuration),
    '--whisper-model',
    opts.whisperModel || 'base',
    '--device',
    'auto',
  ]);

  let parsed: Record<string, unknown>;
  try {
    parsed = parseLastJsonLine(res.stdout);
  } catch {
    throw new Error(
      `ClipsAI find-clips failed (exit ${res.code}): ${res.stderr.slice(-600) || res.stdout.slice(-400)}`
    );
  }

  if (!parsed.ok) {
    throw new Error(String(parsed.error ?? 'ClipsAI find-clips failed'));
  }

  return {
    words: (parsed.words as WordTimestamp[]) ?? [],
    clips: (parsed.clips as ClipsAiSegment[]) ?? [],
    device: String(parsed.device ?? 'cpu'),
  };
}

export async function runClipsAiResize(opts: {
  inputPath: string;
  outputPath: string;
  huggingfaceToken: string;
  pythonOverride?: string;
}): Promise<{ outputPath: string; segmentCount: number }> {
  const pyExe = resolvePythonExecutable(opts.pythonOverride);
  if (!pyExe) {
    throw new Error('ClipsAI Python environment is not installed at python/.venv.');
  }
  if (!opts.huggingfaceToken.trim()) {
    throw new Error(
      'Hugging Face token is required for ClipsAI active-speaker 9:16 face tracking.'
    );
  }

  const res = await runPythonWorker(pyExe, [
    'resize',
    '--input',
    opts.inputPath,
    '--output',
    opts.outputPath,
    '--hf-token',
    opts.huggingfaceToken.trim(),
    '--device',
    'auto',
  ]);

  let parsed: Record<string, unknown>;
  try {
    parsed = parseLastJsonLine(res.stdout);
  } catch {
    throw new Error(
      `ClipsAI resize failed (exit ${res.code}): ${res.stderr.slice(-600) || res.stdout.slice(-400)}`
    );
  }

  if (!parsed.ok) {
    throw new Error(String(parsed.error ?? 'ClipsAI active-speaker resize failed'));
  }

  return {
    outputPath: String(parsed.outputPath ?? opts.outputPath),
    segmentCount: Number(parsed.segmentCount ?? 0),
  };
}
