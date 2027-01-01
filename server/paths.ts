import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Works both in dev (server/paths.ts) and prod (dist/server/paths.js)
export const ROOT_DIR = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../..' : '..'
);

export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const BIN_DIR = path.join(ROOT_DIR, 'bin');
export const PYTHON_DIR = path.join(ROOT_DIR, 'python');
export const PYTHON_ENV_DIR = path.join(PYTHON_DIR, '.venv');
export const PYTHON_WORKER_PATH = path.join(PYTHON_DIR, 'clipsai_worker.py');
export const DOWNLOADS_DIR = path.join(DATA_DIR, 'downloads');
export const CLIPS_DIR = path.join(DATA_DIR, 'clips');
export const TEMP_DIR = path.join(DATA_DIR, 'temp');
export const DB_PATH = path.join(DATA_DIR, 'autoclip.sqlite');
export const WEB_DIST_DIR = path.join(ROOT_DIR, 'dist', 'web');

export function ensureDirectories(): void {
  for (const dir of [DATA_DIR, BIN_DIR, DOWNLOADS_DIR, CLIPS_DIR, TEMP_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
