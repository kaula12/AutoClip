import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  createChannel,
  createJob,
  deleteChannel,
  deleteClip,
  disconnectYouTubeAccount,
  getChannel,
  getClip,
  getDashboardStats,
  getJob,
  getSettings,
  getYouTubeAccount,
  listActivityLogs,
  listChannels,
  listClips,
  listJobs,
  logActivity,
  resetInterruptedJobs,
  saveSettings,
  updateChannel,
  updateClip,
} from './db.js';
import { CLIPS_DIR, WEB_DIST_DIR, ensureDirectories } from './paths.js';
import { testAiProvider } from './services/ai.js';
import { getClipsAiStatus } from './services/clipsai.js';
import { checkFfmpegStatus } from './services/ffmpeg.js';
import { kickPipelineWorker } from './services/pipeline.js';
import {
  getSchedulerStatus,
  pollAllEnabledChannels,
  pollSingleChannel,
  processDueScheduledClips,
  startScheduler,
} from './services/scheduler.js';
import {
  ensureYtdlp,
  getYtdlpStatus,
  resolveChannelInfo,
} from './services/ytdlp.js';
import {
  getYouTubeAuthUrl,
  handleYouTubeOAuthCallback,
  uploadClipToYouTubeShorts,
} from './services/youtube.js';

ensureDirectories();
resetInterruptedJobs();

const app = express();
const PORT = Number(process.env.PORT ?? 3001);

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Serve rendered clips and thumbnails statically with range support for video scrubbing
app.use('/media', express.static(CLIPS_DIR));

// --- Health & System Status ---
app.get('/api/status', async (_req, res) => {
  const settings = getSettings();
  const [ffmpeg, ytdlp, clipsai] = await Promise.all([
    checkFfmpegStatus(),
    getYtdlpStatus(),
    getClipsAiStatus(settings.pythonExecutable),
  ]);
  const ytAccount = getYouTubeAccount();

  res.json({
    ffmpeg,
    ytdlp,
    clipsai,
    stats: getDashboardStats(),
    scheduler: getSchedulerStatus(),
    aiConfigured: Boolean(
      settings.groqApiKey.trim() ||
        settings.geminiApiKey.trim() ||
        clipsai.available
    ),
    youtubeConnected: Boolean(ytAccount),
    youtubeAccount: ytAccount
      ? {
          channelId: ytAccount.channelId,
          channelTitle: ytAccount.channelTitle,
          channelThumbnail: ytAccount.channelThumbnail,
          connectedAt: ytAccount.connectedAt,
        }
      : null,
  });
});

app.post('/api/system/setup-ytdlp', async (_req, res) => {
  try {
    const binPath = await ensureYtdlp();
    const status = await getYtdlpStatus();
    logActivity('success', 'system', `yt-dlp ready (${status.version ?? 'installed'})`);
    res.json({ ok: true, ...status, path: binPath });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get('/api/logs', (_req, res) => {
  res.json({ logs: listActivityLogs(80) });
});

// --- Jobs (Manual YouTube URL clipping) ---
app.get('/api/jobs', (_req, res) => {
  res.json({ jobs: listJobs(50) });
});

app.post('/api/jobs', (req, res) => {
  const schema = z.object({
    url: z.string().url('Enter a valid YouTube video URL'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid URL' });
    return;
  }

  const job = createJob(parsed.data.url.trim(), null);
  logActivity('info', 'jobs', `Queued video for clipping: ${parsed.data.url.trim()}`);
  kickPipelineWorker();
  res.status(201).json({ job });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = getJob(Number(req.params.id));
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  res.json({ job });
});

// --- Clips ---
app.get('/api/clips', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const clips = listClips(status).map((c) => ({
    ...c,
    hashtagsList: (() => {
      try {
        return JSON.parse(c.hashtags) as string[];
      } catch {
        return ['#shorts'];
      }
    })(),
    videoUrl: `/media/${encodeURIComponent(c.fileName)}`,
    thumbnailUrl: c.thumbnailFileName
      ? `/media/${encodeURIComponent(c.thumbnailFileName)}`
      : null,
  }));
  res.json({ clips });
});

app.patch('/api/clips/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = getClip(id);
  if (!existing) {
    res.status(404).json({ error: 'Clip not found' });
    return;
  }

  const schema = z.object({
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(4900).optional(),
    hashtags: z.array(z.string()).optional(),
    status: z.enum(['ready', 'scheduled', 'rejected']).optional(),
    scheduledFor: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payload' });
    return;
  }

  const updated = updateClip(id, parsed.data);
  res.json({ clip: updated });
});

app.post('/api/clips/:id/publish', async (req, res) => {
  const id = Number(req.params.id);
  const clip = getClip(id);
  if (!clip) {
    res.status(404).json({ error: 'Clip not found' });
    return;
  }
  const privacy =
    req.body?.privacyStatus === 'public' ||
    req.body?.privacyStatus === 'unlisted' ||
    req.body?.privacyStatus === 'private'
      ? req.body.privacyStatus
      : undefined;

  try {
    const result = await uploadClipToYouTubeShorts(clip, privacy);
    res.json({ ok: true, ...result, clip: getClip(id) });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post('/api/clips/:id/schedule', (req, res) => {
  const id = Number(req.params.id);
  const clip = getClip(id);
  if (!clip) {
    res.status(404).json({ error: 'Clip not found' });
    return;
  }
  const scheduledFor =
    typeof req.body?.scheduledFor === 'string' && req.body.scheduledFor.trim()
      ? new Date(req.body.scheduledFor).toISOString()
      : new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const updated = updateClip(id, {
    status: 'scheduled',
    scheduledFor,
    errorMessage: null,
  });
  logActivity('info', 'scheduler', `Scheduled clip #${id} for ${scheduledFor}`);
  res.json({ clip: updated });
});

app.delete('/api/clips/:id', (req, res) => {
  const id = Number(req.params.id);
  const clip = getClip(id);
  if (!clip) {
    res.status(404).json({ error: 'Clip not found' });
    return;
  }
  try {
    if (fs.existsSync(clip.filePath)) fs.unlinkSync(clip.filePath);
    if (clip.thumbnailFileName) {
      const thumbPath = path.join(CLIPS_DIR, clip.thumbnailFileName);
      if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
    }
  } catch {
    // Ignore file delete issues
  }
  deleteClip(id);
  res.json({ ok: true });
});

// --- Monitored Channels ---
app.get('/api/channels', (_req, res) => {
  res.json({ channels: listChannels() });
});

app.post('/api/channels', async (req, res) => {
  const schema = z.object({
    url: z.string().url('Enter a valid YouTube channel URL'),
    autoPublish: z.boolean().optional(),
    clipsPerVideo: z.number().int().min(1).max(10).optional(),
    minViralScore: z.number().int().min(1).max(100).optional(),
    clipLatestNow: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid channel URL' });
    return;
  }

  try {
    const info = await resolveChannelInfo(parsed.data.url);
    const channel = createChannel({
      url: info.canonicalUrl,
      channelId: info.channelId,
      name: info.name,
      thumbnailUrl: info.thumbnailUrl,
      autoPublish: parsed.data.autoPublish ?? false,
      clipsPerVideo: parsed.data.clipsPerVideo ?? 3,
      minViralScore: parsed.data.minViralScore ?? 75,
    });

    // Seed seen_videos so existing history doesn't flood queue, unless user asked to clip latest immediately
    await pollSingleChannel(channel, { seedOnly: !parsed.data.clipLatestNow });
    logActivity('success', 'monitor', `Added monitored channel "${channel.name}"`);
    res.status(201).json({ channel: getChannel(channel.id) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.patch('/api/channels/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = getChannel(id);
  if (!existing) {
    res.status(404).json({ error: 'Channel not found' });
    return;
  }
  const updated = updateChannel(id, {
    enabled: typeof req.body.enabled === 'boolean' ? req.body.enabled : undefined,
    autoPublish:
      typeof req.body.autoPublish === 'boolean' ? req.body.autoPublish : undefined,
    clipsPerVideo:
      typeof req.body.clipsPerVideo === 'number' ? req.body.clipsPerVideo : undefined,
    minViralScore:
      typeof req.body.minViralScore === 'number' ? req.body.minViralScore : undefined,
  });
  res.json({ channel: updated });
});

app.post('/api/channels/:id/poll', async (req, res) => {
  const id = Number(req.params.id);
  const channel = getChannel(id);
  if (!channel) {
    res.status(404).json({ error: 'Channel not found' });
    return;
  }
  try {
    const result = await pollSingleChannel(channel);
    res.json({ ok: true, ...result, channel: getChannel(id) });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.delete('/api/channels/:id', (req, res) => {
  deleteChannel(Number(req.params.id));
  res.json({ ok: true });
});

// --- Scheduler Controls ---
app.post('/api/scheduler/poll-now', async (_req, res) => {
  const result = await pollAllEnabledChannels();
  res.json({ ok: true, ...result });
});

app.post('/api/scheduler/publish-due', async (_req, res) => {
  const result = await processDueScheduledClips();
  res.json({ ok: true, ...result });
});

// --- Settings ---
app.get('/api/settings', (_req, res) => {
  res.json({ settings: getSettings() });
});

app.put('/api/settings', (req, res) => {
  const updated = saveSettings(req.body ?? {});
  logActivity('info', 'settings', 'Updated AutoClip configuration');
  res.json({ settings: updated });
});

app.post('/api/settings/test-ai', async (req, res) => {
  const provider = req.body?.provider === 'groq' ? 'groq' : 'gemini';
  const settings = getSettings();
  const key =
    typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()
      ? req.body.apiKey.trim()
      : provider === 'groq'
        ? settings.groqApiKey
        : settings.geminiApiKey;
  const model =
    typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : provider === 'groq'
        ? settings.groqModel
        : settings.geminiModel;

  const result = await testAiProvider(provider, key, model);
  res.json(result);
});

// --- YouTube OAuth 2.0 ---
app.get('/api/youtube/auth-url', async (_req, res) => {
  try {
    const url = await getYouTubeAuthUrl();
    res.json({ url });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get('/api/youtube/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) {
    res.status(400).send('Missing OAuth authorization code.');
    return;
  }
  try {
    const account = await handleYouTubeOAuthCallback(code);
    res.send(`<!doctype html>
<html>
<head><title>YouTube Connected — AutoClip</title></head>
<body style="font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">
  <div style="background:#18181b;border:1px solid #27272a;border-radius:16px;padding:32px;max-width:420px;text-align:center">
    <h2 style="margin:0 0 8px;color:#4ade80">YouTube Channel Connected</h2>
    <p style="color:#a1a1aa;margin:0 0 20px">Signed in as <strong style="color:#fff">${account.channelTitle.replace(/</g, '&lt;')}</strong>. You can close this tab and return to AutoClip.</p>
    <script>
      if (window.opener) {
        window.opener.postMessage({ type: 'AUTOCLIP_YT_CONNECTED' }, '*');
        setTimeout(() => window.close(), 1200);
      } else {
        setTimeout(() => { window.location.href = '/'; }, 1500);
      }
    </script>
  </div>
</body>
</html>`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).send(`OAuth callback failed: ${msg}`);
  }
});

app.post('/api/youtube/disconnect', (_req, res) => {
  disconnectYouTubeAccount();
  logActivity('info', 'youtube', 'Disconnected YouTube account');
  res.json({ ok: true });
});

// Serve built React dashboard in production
if (fs.existsSync(WEB_DIST_DIR)) {
  app.use(express.static(WEB_DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) {
      next();
      return;
    }
    res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`\n  AutoClip Studio Server running at http://localhost:${PORT}\n`);
  startScheduler();
  kickPipelineWorker();
});
