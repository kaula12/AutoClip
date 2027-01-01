export type AIProvider = 'groq' | 'gemini' | 'auto';
export type ClippingEngine = 'hybrid' | 'clipsai' | 'cloud_ai';
export type FramingMode = 'center_crop' | 'blurred_bg' | 'clipsai_active_speaker';
export type CaptionPreset = 'hormozi' | 'neon_mint' | 'clean_white' | 'off';
export type PrivacyStatus = 'private' | 'unlisted' | 'public';

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'transcribing'
  | 'analyzing'
  | 'rendering'
  | 'completed'
  | 'failed';

export type ClipStatus =
  | 'ready'
  | 'scheduled'
  | 'uploading'
  | 'published'
  | 'rejected'
  | 'failed';

export interface WordTimestamp {
  word: string;
  start: number; // seconds
  end: number;   // seconds
}

export interface ClipCandidate {
  startSec: number;
  endSec: number;
  title: string;
  hook: string;
  description: string;
  hashtags: string[];
  viralScore: number;
  reason: string;
}

export interface AppSettings {
  clippingEngine: ClippingEngine;
  clipsaiWhisperModel: string;
  huggingfaceToken: string;
  pythonExecutable: string;
  aiProvider: AIProvider;
  groqApiKey: string;
  geminiApiKey: string;
  groqModel: string;
  geminiModel: string;
  framingMode: FramingMode;
  captionPreset: CaptionPreset;
  captionFontSize: number;
  clipsPerVideo: number;
  minClipSeconds: number;
  maxClipSeconds: number;
  minViralScore: number;
  autoMonitorEnabled: boolean;
  monitorIntervalMinutes: number;
  autoPostEnabled: boolean;
  autoPostIntervalHours: number;
  maxPostsPerDay: number;
  defaultPrivacy: PrivacyStatus;
  youtubeClientId: string;
  youtubeClientSecret: string;
  youtubeRedirectUri: string;
}

export interface ChannelRecord {
  id: number;
  url: string;
  channelId: string | null;
  name: string;
  thumbnailUrl: string | null;
  enabled: number;
  autoPublish: number;
  clipsPerVideo: number;
  minViralScore: number;
  lastCheckedAt: string | null;
  lastVideoId: string | null;
  createdAt: string;
}

export interface JobRecord {
  id: number;
  youtubeUrl: string;
  youtubeVideoId: string | null;
  videoTitle: string | null;
  channelName: string | null;
  channelRecordId: number | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  status: JobStatus;
  progress: number;
  stageMessage: string;
  clipsGenerated: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClipRecord {
  id: number;
  jobId: number;
  sourceVideoId: string | null;
  sourceTitle: string | null;
  title: string;
  hook: string;
  description: string;
  hashtags: string; // JSON string array
  viralScore: number;
  reason: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  filePath: string;
  fileName: string;
  thumbnailFileName: string | null;
  status: ClipStatus;
  scheduledFor: string | null;
  publishedVideoId: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface YouTubeAccountRecord {
  id: number;
  channelId: string;
  channelTitle: string;
  channelThumbnail: string | null;
  accessToken: string;
  refreshToken: string;
  expiryDate: number | null;
  connectedAt: string;
}

export interface ActivityLogRecord {
  id: number;
  level: 'info' | 'success' | 'warn' | 'error';
  category: string;
  message: string;
  createdAt: string;
}
