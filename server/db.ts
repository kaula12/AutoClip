import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, ensureDirectories } from './paths.js';
import type {
  ActivityLogRecord,
  AppSettings,
  ChannelRecord,
  ClipRecord,
  ClipStatus,
  JobRecord,
  JobStatus,
  YouTubeAccountRecord,
} from './types.js';

ensureDirectories();

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL UNIQUE,
    channel_id TEXT,
    name TEXT NOT NULL,
    thumbnail_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    auto_publish INTEGER NOT NULL DEFAULT 0,
    clips_per_video INTEGER NOT NULL DEFAULT 3,
    min_viral_score INTEGER NOT NULL DEFAULT 75,
    last_checked_at TEXT,
    last_video_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS seen_videos (
    video_id TEXT PRIMARY KEY,
    channel_record_id INTEGER,
    title TEXT,
    seen_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    youtube_url TEXT NOT NULL,
    youtube_video_id TEXT,
    video_title TEXT,
    channel_name TEXT,
    channel_record_id INTEGER,
    duration_sec REAL,
    thumbnail_url TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    stage_message TEXT NOT NULL DEFAULT 'Queued for processing',
    clips_generated INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS clips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    source_video_id TEXT,
    source_title TEXT,
    title TEXT NOT NULL,
    hook TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    hashtags TEXT NOT NULL DEFAULT '[]',
    viral_score INTEGER NOT NULL DEFAULT 80,
    reason TEXT NOT NULL DEFAULT '',
    start_sec REAL NOT NULL,
    end_sec REAL NOT NULL,
    duration_sec REAL NOT NULL,
    file_path TEXT NOT NULL,
    file_name TEXT NOT NULL,
    thumbnail_file_name TEXT,
    status TEXT NOT NULL DEFAULT 'ready',
    scheduled_for TEXT,
    published_video_id TEXT,
    published_url TEXT,
    published_at TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS youtube_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    channel_thumbnail TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expiry_date INTEGER,
    connected_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS quota_usage (
    date_key TEXT PRIMARY KEY,
    units_used INTEGER NOT NULL DEFAULT 0,
    uploads_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL DEFAULT 'info',
    category TEXT NOT NULL DEFAULT 'system',
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

export const DEFAULT_SETTINGS: AppSettings = {
  clippingEngine: 'hybrid',
  clipsaiWhisperModel: 'base',
  huggingfaceToken: process.env.HUGGINGFACE_TOKEN ?? '',
  pythonExecutable: process.env.PYTHON_EXECUTABLE ?? '',
  aiProvider: 'auto',
  groqApiKey: process.env.GROQ_API_KEY ?? '',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  groqModel: 'llama-3.3-70b-versatile',
  geminiModel: 'gemini-2.5-flash',
  framingMode: 'center_crop',
  captionPreset: 'hormozi',
  captionFontSize: 72,
  clipsPerVideo: 3,
  minClipSeconds: 20,
  maxClipSeconds: 56,
  minViralScore: 72,
  autoMonitorEnabled: false,
  monitorIntervalMinutes: 30,
  autoPostEnabled: false,
  autoPostIntervalHours: 6,
  maxPostsPerDay: 4,
  defaultPrivacy: 'private',
  youtubeClientId: process.env.YOUTUBE_CLIENT_ID ?? '',
  youtubeClientSecret: process.env.YOUTUBE_CLIENT_SECRET ?? '',
  youtubeRedirectUri:
    process.env.YOUTUBE_REDIRECT_URI ?? 'http://localhost:3001/api/youtube/callback',
};

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, defaultVal] of Object.entries(DEFAULT_SETTINGS)) {
    const stored = map.get(key);
    if (stored === undefined) continue;
    if (typeof defaultVal === 'number') {
      const parsed = Number(stored);
      merged[key] = Number.isFinite(parsed) ? parsed : defaultVal;
    } else if (typeof defaultVal === 'boolean') {
      merged[key] = stored === 'true';
    } else {
      merged[key] = stored;
    }
  }
  return merged as unknown as AppSettings;
}

export function saveSettings(partial: Partial<AppSettings>): AppSettings {
  const stmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  for (const [key, value] of Object.entries(partial)) {
    if (value === undefined) continue;
    stmt.run(key, String(value));
  }
  return getSettings();
}

export function logActivity(
  level: 'info' | 'success' | 'warn' | 'error',
  category: string,
  message: string
): void {
  db.prepare(
    'INSERT INTO activity_logs (level, category, message) VALUES (?, ?, ?)'
  ).run(level, category, message);
  // Keep latest 300 logs
  db.prepare(
    'DELETE FROM activity_logs WHERE id NOT IN (SELECT id FROM activity_logs ORDER BY id DESC LIMIT 300)'
  ).run();
}

export function listActivityLogs(limit = 60): ActivityLogRecord[] {
  const rows = db
    .prepare(
      'SELECT id, level, category, message, created_at as createdAt FROM activity_logs ORDER BY id DESC LIMIT ?'
    )
    .all(limit) as unknown as ActivityLogRecord[];
  return rows;
}

// --- Channels ---
function mapChannel(row: Record<string, unknown>): ChannelRecord {
  return {
    id: Number(row.id),
    url: String(row.url),
    channelId: row.channel_id ? String(row.channel_id) : null,
    name: String(row.name),
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
    enabled: Number(row.enabled),
    autoPublish: Number(row.auto_publish),
    clipsPerVideo: Number(row.clips_per_video),
    minViralScore: Number(row.min_viral_score),
    lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
    lastVideoId: row.last_video_id ? String(row.last_video_id) : null,
    createdAt: String(row.created_at),
  };
}

export function listChannels(): ChannelRecord[] {
  const rows = db
    .prepare('SELECT * FROM channels ORDER BY id DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapChannel);
}

export function getChannel(id: number): ChannelRecord | null {
  const row = db
    .prepare('SELECT * FROM channels WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapChannel(row) : null;
}

export function createChannel(data: {
  url: string;
  channelId: string | null;
  name: string;
  thumbnailUrl: string | null;
  autoPublish?: boolean;
  clipsPerVideo?: number;
  minViralScore?: number;
}): ChannelRecord {
  const res = db
    .prepare(
      `INSERT INTO channels (url, channel_id, name, thumbnail_url, enabled, auto_publish, clips_per_video, min_viral_score)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      data.url,
      data.channelId,
      data.name,
      data.thumbnailUrl,
      data.autoPublish ? 1 : 0,
      data.clipsPerVideo ?? 3,
      data.minViralScore ?? 75
    );
  return getChannel(Number(res.lastInsertRowid))!;
}

export function updateChannel(
  id: number,
  patch: Partial<{
    enabled: boolean;
    autoPublish: boolean;
    clipsPerVideo: number;
    minViralScore: number;
    lastCheckedAt: string;
    lastVideoId: string;
    channelId: string;
    name: string;
  }>
): ChannelRecord | null {
  const sets: string[] = [];
  const params: Array<string | number> = [];

  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.autoPublish !== undefined) {
    sets.push('auto_publish = ?');
    params.push(patch.autoPublish ? 1 : 0);
  }
  if (patch.clipsPerVideo !== undefined) {
    sets.push('clips_per_video = ?');
    params.push(patch.clipsPerVideo);
  }
  if (patch.minViralScore !== undefined) {
    sets.push('min_viral_score = ?');
    params.push(patch.minViralScore);
  }
  if (patch.lastCheckedAt !== undefined) {
    sets.push('last_checked_at = ?');
    params.push(patch.lastCheckedAt);
  }
  if (patch.lastVideoId !== undefined) {
    sets.push('last_video_id = ?');
    params.push(patch.lastVideoId);
  }
  if (patch.channelId !== undefined) {
    sets.push('channel_id = ?');
    params.push(patch.channelId);
  }
  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(patch.name);
  }

  if (sets.length === 0) return getChannel(id);
  params.push(id);
  db.prepare(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getChannel(id);
}

export function deleteChannel(id: number): void {
  db.prepare('DELETE FROM channels WHERE id = ?').run(id);
}

export function isVideoSeen(videoId: string): boolean {
  const row = db
    .prepare('SELECT video_id FROM seen_videos WHERE video_id = ?')
    .get(videoId);
  return Boolean(row);
}

export function markVideoSeen(
  videoId: string,
  channelRecordId: number | null,
  title: string
): void {
  db.prepare(
    'INSERT OR IGNORE INTO seen_videos (video_id, channel_record_id, title) VALUES (?, ?, ?)'
  ).run(videoId, channelRecordId, title);
}

// --- Jobs ---
function mapJob(row: Record<string, unknown>): JobRecord {
  return {
    id: Number(row.id),
    youtubeUrl: String(row.youtube_url),
    youtubeVideoId: row.youtube_video_id ? String(row.youtube_video_id) : null,
    videoTitle: row.video_title ? String(row.video_title) : null,
    channelName: row.channel_name ? String(row.channel_name) : null,
    channelRecordId:
      row.channel_record_id !== null && row.channel_record_id !== undefined
        ? Number(row.channel_record_id)
        : null,
    durationSec:
      row.duration_sec !== null && row.duration_sec !== undefined
        ? Number(row.duration_sec)
        : null,
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
    status: String(row.status) as JobStatus,
    progress: Number(row.progress),
    stageMessage: String(row.stage_message),
    clipsGenerated: Number(row.clips_generated),
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listJobs(limit = 50): JobRecord[] {
  const rows = db
    .prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapJob);
}

export function getJob(id: number): JobRecord | null {
  const row = db
    .prepare('SELECT * FROM jobs WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapJob(row) : null;
}

export function createJob(
  youtubeUrl: string,
  channelRecordId: number | null = null
): JobRecord {
  const res = db
    .prepare(
      `INSERT INTO jobs (youtube_url, channel_record_id, status, progress, stage_message)
       VALUES (?, ?, 'queued', 0, 'Queued for processing')`
    )
    .run(youtubeUrl, channelRecordId);
  return getJob(Number(res.lastInsertRowid))!;
}

export function updateJob(
  id: number,
  patch: Partial<{
    youtubeVideoId: string;
    videoTitle: string;
    channelName: string;
    durationSec: number;
    thumbnailUrl: string;
    status: JobStatus;
    progress: number;
    stageMessage: string;
    clipsGenerated: number;
    errorMessage: string | null;
  }>
): JobRecord | null {
  const mapping: Record<string, string> = {
    youtubeVideoId: 'youtube_video_id',
    videoTitle: 'video_title',
    channelName: 'channel_name',
    durationSec: 'duration_sec',
    thumbnailUrl: 'thumbnail_url',
    status: 'status',
    progress: 'progress',
    stageMessage: 'stage_message',
    clipsGenerated: 'clips_generated',
    errorMessage: 'error_message',
  };

  const sets: string[] = ["updated_at = datetime('now')"];
  const params: Array<string | number | null> = [];

  for (const [k, col] of Object.entries(mapping)) {
    const val = (patch as Record<string, unknown>)[k];
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      params.push(val as string | number | null);
    }
  }
  params.push(id);
  db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getJob(id);
}

export function getNextQueuedJob(): JobRecord | null {
  const row = db
    .prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id ASC LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  return row ? mapJob(row) : null;
}

export function resetInterruptedJobs(): void {
  db.prepare(
    `UPDATE jobs SET status = 'failed', error_message = 'Server restarted while processing', updated_at = datetime('now')
     WHERE status IN ('downloading', 'transcribing', 'analyzing', 'rendering')`
  ).run();
}

// --- Clips ---
function mapClip(row: Record<string, unknown>): ClipRecord {
  return {
    id: Number(row.id),
    jobId: Number(row.job_id),
    sourceVideoId: row.source_video_id ? String(row.source_video_id) : null,
    sourceTitle: row.source_title ? String(row.source_title) : null,
    title: String(row.title),
    hook: String(row.hook),
    description: String(row.description),
    hashtags: String(row.hashtags),
    viralScore: Number(row.viral_score),
    reason: String(row.reason),
    startSec: Number(row.start_sec),
    endSec: Number(row.end_sec),
    durationSec: Number(row.duration_sec),
    filePath: String(row.file_path),
    fileName: String(row.file_name),
    thumbnailFileName: row.thumbnail_file_name
      ? String(row.thumbnail_file_name)
      : null,
    status: String(row.status) as ClipStatus,
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null,
    publishedVideoId: row.published_video_id
      ? String(row.published_video_id)
      : null,
    publishedUrl: row.published_url ? String(row.published_url) : null,
    publishedAt: row.published_at ? String(row.published_at) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listClips(status?: string): ClipRecord[] {
  const rows = status && status !== 'all'
    ? (db
        .prepare('SELECT * FROM clips WHERE status = ? ORDER BY id DESC')
        .all(status) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM clips ORDER BY id DESC')
        .all() as Array<Record<string, unknown>>);
  return rows.map(mapClip);
}

export function getClip(id: number): ClipRecord | null {
  const row = db
    .prepare('SELECT * FROM clips WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapClip(row) : null;
}

export function createClip(data: {
  jobId: number;
  sourceVideoId: string | null;
  sourceTitle: string | null;
  title: string;
  hook: string;
  description: string;
  hashtags: string[];
  viralScore: number;
  reason: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  filePath: string;
  fileName: string;
  thumbnailFileName: string | null;
  status?: ClipStatus;
  scheduledFor?: string | null;
}): ClipRecord {
  const res = db
    .prepare(
      `INSERT INTO clips (
        job_id, source_video_id, source_title, title, hook, description, hashtags,
        viral_score, reason, start_sec, end_sec, duration_sec, file_path, file_name,
        thumbnail_file_name, status, scheduled_for
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      data.jobId,
      data.sourceVideoId,
      data.sourceTitle,
      data.title,
      data.hook,
      data.description,
      JSON.stringify(data.hashtags),
      data.viralScore,
      data.reason,
      data.startSec,
      data.endSec,
      data.durationSec,
      data.filePath,
      data.fileName,
      data.thumbnailFileName,
      data.status ?? 'ready',
      data.scheduledFor ?? null
    );
  return getClip(Number(res.lastInsertRowid))!;
}

export function updateClip(
  id: number,
  patch: Partial<{
    title: string;
    hook: string;
    description: string;
    hashtags: string[];
    status: ClipStatus;
    scheduledFor: string | null;
    publishedVideoId: string | null;
    publishedUrl: string | null;
    publishedAt: string | null;
    errorMessage: string | null;
  }>
): ClipRecord | null {
  const sets: string[] = ["updated_at = datetime('now')"];
  const params: Array<string | number | null> = [];

  if (patch.title !== undefined) {
    sets.push('title = ?');
    params.push(patch.title);
  }
  if (patch.hook !== undefined) {
    sets.push('hook = ?');
    params.push(patch.hook);
  }
  if (patch.description !== undefined) {
    sets.push('description = ?');
    params.push(patch.description);
  }
  if (patch.hashtags !== undefined) {
    sets.push('hashtags = ?');
    params.push(JSON.stringify(patch.hashtags));
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.scheduledFor !== undefined) {
    sets.push('scheduled_for = ?');
    params.push(patch.scheduledFor);
  }
  if (patch.publishedVideoId !== undefined) {
    sets.push('published_video_id = ?');
    params.push(patch.publishedVideoId);
  }
  if (patch.publishedUrl !== undefined) {
    sets.push('published_url = ?');
    params.push(patch.publishedUrl);
  }
  if (patch.publishedAt !== undefined) {
    sets.push('published_at = ?');
    params.push(patch.publishedAt);
  }
  if (patch.errorMessage !== undefined) {
    sets.push('error_message = ?');
    params.push(patch.errorMessage);
  }

  params.push(id);
  db.prepare(`UPDATE clips SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getClip(id);
}

export function deleteClip(id: number): void {
  db.prepare('DELETE FROM clips WHERE id = ?').run(id);
}

export function getDueScheduledClips(): ClipRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM clips
       WHERE status = 'scheduled' AND scheduled_for IS NOT NULL AND datetime(scheduled_for) <= datetime('now')
       ORDER BY datetime(scheduled_for) ASC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapClip);
}

// --- YouTube Account ---
export function getYouTubeAccount(): YouTubeAccountRecord | null {
  const row = db
    .prepare('SELECT * FROM youtube_account WHERE id = 1')
    .get() as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: Number(row.id),
    channelId: String(row.channel_id),
    channelTitle: String(row.channel_title),
    channelThumbnail: row.channel_thumbnail ? String(row.channel_thumbnail) : null,
    accessToken: String(row.access_token),
    refreshToken: String(row.refresh_token),
    expiryDate: row.expiry_date !== null && row.expiry_date !== undefined ? Number(row.expiry_date) : null,
    connectedAt: String(row.connected_at),
  };
}

export function saveYouTubeAccount(data: {
  channelId: string;
  channelTitle: string;
  channelThumbnail: string | null;
  accessToken: string;
  refreshToken: string;
  expiryDate: number | null;
}): void {
  db.prepare(
    `INSERT INTO youtube_account (id, channel_id, channel_title, channel_thumbnail, access_token, refresh_token, expiry_date, connected_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
       channel_id = excluded.channel_id,
       channel_title = excluded.channel_title,
       channel_thumbnail = excluded.channel_thumbnail,
       access_token = excluded.access_token,
       refresh_token = CASE WHEN excluded.refresh_token != '' THEN excluded.refresh_token ELSE youtube_account.refresh_token END,
       expiry_date = excluded.expiry_date,
       connected_at = datetime('now')`
  ).run(
    data.channelId,
    data.channelTitle,
    data.channelThumbnail,
    data.accessToken,
    data.refreshToken,
    data.expiryDate
  );
}

export function disconnectYouTubeAccount(): void {
  db.prepare('DELETE FROM youtube_account WHERE id = 1').run();
}

// --- Daily YouTube API Quota tracking (10,000 free units/day; 1 upload = 1,600 units) ---
function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getTodayQuota(): {
  dateKey: string;
  unitsUsed: number;
  uploadsCount: number;
  dailyLimit: number;
} {
  const key = todayKey();
  const row = db
    .prepare('SELECT units_used, uploads_count FROM quota_usage WHERE date_key = ?')
    .get(key) as { units_used: number; uploads_count: number } | undefined;
  return {
    dateKey: key,
    unitsUsed: row?.units_used ?? 0,
    uploadsCount: row?.uploads_count ?? 0,
    dailyLimit: 10000,
  };
}

export function recordQuotaUsage(units: number, isUpload = false): void {
  const key = todayKey();
  db.prepare(
    `INSERT INTO quota_usage (date_key, units_used, uploads_count)
     VALUES (?, ?, ?)
     ON CONFLICT(date_key) DO UPDATE SET
       units_used = units_used + excluded.units_used,
       uploads_count = uploads_count + excluded.uploads_count`
  ).run(key, units, isUpload ? 1 : 0);
}

export function getDashboardStats() {
  const totalClips = (
    db.prepare('SELECT COUNT(*) as c FROM clips').get() as { c: number }
  ).c;
  const readyClips = (
    db.prepare("SELECT COUNT(*) as c FROM clips WHERE status = 'ready'").get() as { c: number }
  ).c;
  const scheduledClips = (
    db.prepare("SELECT COUNT(*) as c FROM clips WHERE status = 'scheduled'").get() as { c: number }
  ).c;
  const publishedClips = (
    db.prepare("SELECT COUNT(*) as c FROM clips WHERE status = 'published'").get() as { c: number }
  ).c;
  const activeChannels = (
    db.prepare('SELECT COUNT(*) as c FROM channels WHERE enabled = 1').get() as { c: number }
  ).c;
  const activeJobs = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM jobs WHERE status IN ('queued', 'downloading', 'transcribing', 'analyzing', 'rendering')"
      )
      .get() as { c: number }
  ).c;

  return {
    totalClips,
    readyClips,
    scheduledClips,
    publishedClips,
    activeChannels,
    activeJobs,
    quota: getTodayQuota(),
  };
}
