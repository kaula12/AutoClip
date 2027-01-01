export type TabId = 'studio' | 'clips' | 'channels' | 'scheduler' | 'settings';

export type AIProvider = 'groq' | 'gemini' | 'auto';
export type ClippingEngine = 'hybrid' | 'clipsai' | 'cloud_ai';
export type FramingMode = 'center_crop' | 'blurred_bg' | 'clipsai_active_speaker';
export type CaptionPreset = 'hormozi' | 'neon_mint' | 'clean_white' | 'off';
export type PrivacyStatus = 'private' | 'unlisted' | 'public';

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

export interface SystemStatus {
  ffmpeg: { available: boolean; version: string | null };
  ytdlp: { available: boolean; path: string | null; version: string | null };
  clipsai: {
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
  };
  stats: {
    totalClips: number;
    readyClips: number;
    scheduledClips: number;
    publishedClips: number;
    activeChannels: number;
    activeJobs: number;
    quota: {
      dateKey: string;
      unitsUsed: number;
      uploadsCount: number;
      dailyLimit: number;
    };
  };
  scheduler: {
    autoMonitorEnabled: boolean;
    monitorIntervalMinutes: number;
    autoPostEnabled: boolean;
    autoPostIntervalHours: number;
    maxPostsPerDay: number;
    lastMonitorRunAt: string | null;
    lastPublisherRunAt: string | null;
    isPollingChannels: boolean;
    isPublishingScheduled: boolean;
  };
  aiConfigured: boolean;
  youtubeConnected: boolean;
  youtubeAccount: {
    channelId: string;
    channelTitle: string;
    channelThumbnail: string | null;
    connectedAt: string;
  } | null;
}

export interface JobRecord {
  id: number;
  youtubeUrl: string;
  youtubeVideoId: string | null;
  videoTitle: string | null;
  channelName: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  status:
    | 'queued'
    | 'downloading'
    | 'transcribing'
    | 'analyzing'
    | 'rendering'
    | 'completed'
    | 'failed';
  progress: number;
  stageMessage: string;
  clipsGenerated: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClipItem {
  id: number;
  jobId: number;
  sourceVideoId: string | null;
  sourceTitle: string | null;
  title: string;
  hook: string;
  description: string;
  hashtagsList: string[];
  viralScore: number;
  reason: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  fileName: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  status: 'ready' | 'scheduled' | 'uploading' | 'published' | 'rejected' | 'failed';
  scheduledFor: string | null;
  publishedVideoId: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface ChannelItem {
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

export interface ActivityLog {
  id: number;
  level: 'info' | 'success' | 'warn' | 'error';
  category: string;
  message: string;
  createdAt: string;
}
