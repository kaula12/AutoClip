import type {
  ActivityLog,
  AppSettings,
  ChannelItem,
  ClipItem,
  JobRecord,
  PrivacyStatus,
  SystemStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getStatus: () => request<SystemStatus>('/api/status'),
  setupYtdlp: () => request<{ ok: boolean; version?: string }>('/api/system/setup-ytdlp', { method: 'POST' }),
  getLogs: () => request<{ logs: ActivityLog[] }>('/api/logs'),

  getJobs: () => request<{ jobs: JobRecord[] }>('/api/jobs'),
  createJob: (url: string) =>
    request<{ job: JobRecord }>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  getClips: (status = 'all') =>
    request<{ clips: ClipItem[] }>(`/api/clips?status=${encodeURIComponent(status)}`),
  updateClip: (
    id: number,
    patch: {
      title?: string;
      description?: string;
      hashtags?: string[];
      status?: 'ready' | 'scheduled' | 'rejected';
      scheduledFor?: string | null;
    }
  ) =>
    request<{ clip: ClipItem }>(`/api/clips/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  publishClip: (id: number, privacyStatus?: PrivacyStatus) =>
    request<{ ok: boolean; videoId: string; url: string }>(`/api/clips/${id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ privacyStatus }),
    }),
  scheduleClip: (id: number, scheduledFor: string) =>
    request<{ clip: ClipItem }>(`/api/clips/${id}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ scheduledFor }),
    }),
  deleteClip: (id: number) =>
    request<{ ok: boolean }>(`/api/clips/${id}`, { method: 'DELETE' }),

  getChannels: () => request<{ channels: ChannelItem[] }>('/api/channels'),
  addChannel: (payload: {
    url: string;
    autoPublish: boolean;
    clipsPerVideo: number;
    minViralScore: number;
    clipLatestNow: boolean;
  }) =>
    request<{ channel: ChannelItem }>('/api/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateChannel: (
    id: number,
    patch: {
      enabled?: boolean;
      autoPublish?: boolean;
      clipsPerVideo?: number;
      minViralScore?: number;
    }
  ) =>
    request<{ channel: ChannelItem }>(`/api/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  pollChannel: (id: number) =>
    request<{ ok: boolean; queued: number; checked: number }>(`/api/channels/${id}/poll`, {
      method: 'POST',
    }),
  deleteChannel: (id: number) =>
    request<{ ok: boolean }>(`/api/channels/${id}`, { method: 'DELETE' }),

  pollAllChannels: () =>
    request<{ ok: boolean; channelsChecked: number; videosQueued: number }>(
      '/api/scheduler/poll-now',
      { method: 'POST' }
    ),
  publishDueClips: () =>
    request<{ ok: boolean; uploaded: number }>('/api/scheduler/publish-due', {
      method: 'POST',
    }),

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),
  saveSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  testAi: (provider: 'groq' | 'gemini', apiKey: string, model: string) =>
    request<{ ok: boolean; message: string }>('/api/settings/test-ai', {
      method: 'POST',
      body: JSON.stringify({ provider, apiKey, model }),
    }),

  getYouTubeAuthUrl: () => request<{ url: string }>('/api/youtube/auth-url'),
  disconnectYouTube: () =>
    request<{ ok: boolean }>('/api/youtube/disconnect', { method: 'POST' }),
};
