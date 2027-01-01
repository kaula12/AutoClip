import fs from 'node:fs';
import {
  getSettings,
  getTodayQuota,
  getYouTubeAccount,
  logActivity,
  recordQuotaUsage,
  saveYouTubeAccount,
  updateClip,
} from '../db.js';
import type { ClipRecord, PrivacyStatus } from '../types.js';

let cachedGoogle: typeof import('googleapis').google | null = null;

async function getGoogle() {
  if (!cachedGoogle) {
    const mod = await import('googleapis');
    cachedGoogle = mod.google;
  }
  return cachedGoogle;
}

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

async function createOAuth2Client() {
  const settings = getSettings();
  if (!settings.youtubeClientId.trim() || !settings.youtubeClientSecret.trim()) {
    throw new Error(
      'YouTube OAuth Client ID and Client Secret are required. Add them in Settings first.'
    );
  }
  const google = await getGoogle();
  return new google.auth.OAuth2(
    settings.youtubeClientId.trim(),
    settings.youtubeClientSecret.trim(),
    settings.youtubeRedirectUri.trim() || 'http://localhost:3001/api/youtube/callback'
  );
}

export async function getYouTubeAuthUrl(): Promise<string> {
  const oauth2Client = await createOAuth2Client();
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
  });
}

export async function handleYouTubeOAuthCallback(code: string): Promise<{
  channelId: string;
  channelTitle: string;
}> {
  const oauth2Client = await createOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const google = await getGoogle();
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  const channelRes = await youtube.channels.list({
    part: ['snippet'],
    mine: true,
  });

  const channel = channelRes.data.items?.[0];
  if (!channel || !channel.id) {
    throw new Error('Could not find a YouTube channel on the signed-in Google account.');
  }

  const channelTitle = channel.snippet?.title ?? 'My YouTube Channel';
  const channelThumbnail =
    channel.snippet?.thumbnails?.default?.url ??
    channel.snippet?.thumbnails?.medium?.url ??
    null;

  saveYouTubeAccount({
    channelId: channel.id,
    channelTitle,
    channelThumbnail,
    accessToken: tokens.access_token ?? '',
    refreshToken: tokens.refresh_token ?? '',
    expiryDate: tokens.expiry_date ?? null,
  });

  recordQuotaUsage(1, false);
  logActivity('success', 'youtube', `Connected YouTube channel "${channelTitle}"`);

  return { channelId: channel.id, channelTitle };
}

export async function uploadClipToYouTubeShorts(
  clip: ClipRecord,
  overridePrivacy?: PrivacyStatus
): Promise<{ videoId: string; url: string }> {
  const account = getYouTubeAccount();
  if (!account) {
    throw new Error('No YouTube account connected. Connect your channel in Settings.');
  }

  const settings = getSettings();
  const quota = getTodayQuota();
  if (quota.unitsUsed + 1600 > quota.dailyLimit) {
    throw new Error(
      `Daily free YouTube API quota limit reached (${quota.unitsUsed}/${quota.dailyLimit} units used today). Try again after midnight PT.`
    );
  }

  if (!fs.existsSync(clip.filePath)) {
    throw new Error(`Rendered clip file not found on disk: ${clip.filePath}`);
  }

  const oauth2Client = await createOAuth2Client();
  oauth2Client.setCredentials({
    access_token: account.accessToken,
    refresh_token: account.refreshToken,
    expiry_date: account.expiryDate ?? undefined,
  });

  oauth2Client.on('tokens', (newTokens) => {
    if (newTokens.access_token) {
      saveYouTubeAccount({
        channelId: account.channelId,
        channelTitle: account.channelTitle,
        channelThumbnail: account.channelThumbnail,
        accessToken: newTokens.access_token,
        refreshToken: newTokens.refresh_token ?? account.refreshToken,
        expiryDate: newTokens.expiry_date ?? account.expiryDate,
      });
    }
  });

  updateClip(clip.id, { status: 'uploading', errorMessage: null });

  try {
    const google = await getGoogle();
    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(clip.hashtags) as string[];
      tags = parsed
        .map((t) => t.replace(/^#/, '').trim())
        .filter(Boolean)
        .slice(0, 15);
    } catch {
      tags = ['shorts'];
    }
    if (!tags.some((t) => t.toLowerCase() === 'shorts')) {
      tags.unshift('shorts');
    }

    let title = clip.title.trim();
    if (!/#shorts\b/i.test(title)) {
      title = `${title.slice(0, 90)} #Shorts`;
    }
    title = title.slice(0, 100);

    const hashtagLine = tags.map((t) => `#${t}`).join(' ');
    const description = clip.description.includes('#')
      ? clip.description
      : `${clip.description}\n\n${hashtagLine}`;

    const privacyStatus = overridePrivacy ?? settings.defaultPrivacy ?? 'private';

    const res = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title,
          description: description.slice(0, 4900),
          tags,
          categoryId: '22', // People & Blogs (broadly compatible for Shorts)
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        mimeType: 'video/mp4',
        body: fs.createReadStream(clip.filePath),
      },
    });

    const videoId = res.data.id;
    if (!videoId) {
      throw new Error('YouTube API did not return a video ID.');
    }

    const shortsUrl = `https://youtube.com/shorts/${videoId}`;
    recordQuotaUsage(1600, true);
    updateClip(clip.id, {
      status: 'published',
      publishedVideoId: videoId,
      publishedUrl: shortsUrl,
      publishedAt: new Date().toISOString(),
      errorMessage: null,
    });

    logActivity(
      'success',
      'youtube',
      `Published Short "${title}" (${privacyStatus}) -> ${shortsUrl}`
    );

    return { videoId, url: shortsUrl };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateClip(clip.id, {
      status: 'failed',
      errorMessage: message.slice(0, 500),
    });
    logActivity('error', 'youtube', `Failed to upload clip #${clip.id}: ${message}`);
    throw err;
  }
}
