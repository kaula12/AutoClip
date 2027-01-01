import cron, { type ScheduledTask } from 'node-cron';
import {
  createJob,
  getDueScheduledClips,
  getSettings,
  getTodayQuota,
  getYouTubeAccount,
  isVideoSeen,
  listChannels,
  logActivity,
  markVideoSeen,
  updateChannel,
} from '../db.js';
import type { ChannelRecord } from '../types.js';
import { kickPipelineWorker } from './pipeline.js';
import { fetchLatestChannelVideos } from './ytdlp.js';
import { uploadClipToYouTubeShorts } from './youtube.js';

let monitorTask: ScheduledTask | null = null;
let publisherTask: ScheduledTask | null = null;
let lastMonitorRunAt: string | null = null;
let lastPublisherRunAt: string | null = null;
let isPollingChannels = false;
let isPublishingScheduled = false;

export function getSchedulerStatus() {
  const settings = getSettings();
  return {
    autoMonitorEnabled: settings.autoMonitorEnabled,
    monitorIntervalMinutes: settings.monitorIntervalMinutes,
    autoPostEnabled: settings.autoPostEnabled,
    autoPostIntervalHours: settings.autoPostIntervalHours,
    maxPostsPerDay: settings.maxPostsPerDay,
    lastMonitorRunAt,
    lastPublisherRunAt,
    isPollingChannels,
    isPublishingScheduled,
  };
}

export async function pollSingleChannel(
  channel: ChannelRecord,
  options?: { seedOnly?: boolean }
): Promise<{ queued: number; checked: number }> {
  const videos = await fetchLatestChannelVideos(channel.url, channel.channelId);
  let queued = 0;

  if (options?.seedOnly) {
    // On first add, mark existing backlog as seen so we don't flood the queue with 10 old videos
    for (const v of videos) {
      markVideoSeen(v.videoId, channel.id, v.title);
    }
    updateChannel(channel.id, {
      lastCheckedAt: new Date().toISOString(),
      lastVideoId: videos[0]?.videoId ?? channel.lastVideoId ?? undefined,
    });
    return { queued: 0, checked: videos.length };
  }

  // Queue up to 2 brand-new videos per poll cycle
  for (const v of videos) {
    if (isVideoSeen(v.videoId)) continue;
    markVideoSeen(v.videoId, channel.id, v.title);
    if (queued < 2) {
      createJob(v.url, channel.id);
      queued++;
      logActivity(
        'info',
        'monitor',
        `Discovered new video on "${channel.name}": ${v.title}`
      );
    }
  }

  updateChannel(channel.id, {
    lastCheckedAt: new Date().toISOString(),
    lastVideoId: videos[0]?.videoId ?? channel.lastVideoId ?? undefined,
  });

  if (queued > 0) {
    kickPipelineWorker();
  }

  return { queued, checked: videos.length };
}

export async function pollAllEnabledChannels(): Promise<{
  channelsChecked: number;
  videosQueued: number;
}> {
  if (isPollingChannels) return { channelsChecked: 0, videosQueued: 0 };
  isPollingChannels = true;
  lastMonitorRunAt = new Date().toISOString();

  let channelsChecked = 0;
  let videosQueued = 0;

  try {
    const channels = listChannels().filter((c) => c.enabled === 1);
    for (const channel of channels) {
      try {
        const res = await pollSingleChannel(channel);
        channelsChecked++;
        videosQueued += res.queued;
      } catch (err) {
        logActivity(
          'error',
          'monitor',
          `Failed polling channel "${channel.name}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  } finally {
    isPollingChannels = false;
  }

  return { channelsChecked, videosQueued };
}

export async function processDueScheduledClips(): Promise<{ uploaded: number }> {
  if (isPublishingScheduled) return { uploaded: 0 };
  isPublishingScheduled = true;
  lastPublisherRunAt = new Date().toISOString();

  let uploaded = 0;
  try {
    const settings = getSettings();
    const account = getYouTubeAccount();
    if (!account) return { uploaded: 0 };

    const dueClips = getDueScheduledClips();
    for (const clip of dueClips) {
      const quota = getTodayQuota();
      if (quota.uploadsCount >= settings.maxPostsPerDay) {
        logActivity(
          'warn',
          'scheduler',
          `Daily upload cap (${settings.maxPostsPerDay}) reached; deferring clip #${clip.id}`
        );
        break;
      }
      if (quota.unitsUsed + 1600 > quota.dailyLimit) {
        logActivity('warn', 'scheduler', 'YouTube API daily quota full; deferring scheduled uploads.');
        break;
      }

      try {
        await uploadClipToYouTubeShorts(clip);
        uploaded++;
      } catch {
        // Error already logged & stored on clip
      }
    }
  } finally {
    isPublishingScheduled = false;
  }

  return { uploaded };
}

export function startScheduler(): void {
  stopScheduler();

  // Run every 5 minutes to check if channel poll interval elapsed
  let lastPollMs = 0;
  monitorTask = cron.schedule('*/5 * * * *', async () => {
    const settings = getSettings();
    if (!settings.autoMonitorEnabled) return;
    const intervalMs = Math.max(5, settings.monitorIntervalMinutes) * 60 * 1000;
    if (Date.now() - lastPollMs >= intervalMs) {
      lastPollMs = Date.now();
      await pollAllEnabledChannels();
    }
  });

  // Check for due scheduled Shorts every 2 minutes
  publisherTask = cron.schedule('*/2 * * * *', async () => {
    await processDueScheduledClips();
  });

  logActivity('info', 'scheduler', 'Background channel monitor and auto-publisher initialized');
}

export function stopScheduler(): void {
  monitorTask?.stop();
  publisherTask?.stop();
  monitorTask = null;
  publisherTask = null;
}
