import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Radio,
  Sparkles,
  Terminal,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { ActivityLog, JobRecord, SystemStatus, TabId } from '../types';

interface StudioPageProps {
  status: SystemStatus | null;
  jobs: JobRecord[];
  logs: ActivityLog[];
  onRefresh: () => void;
  onNavigate: (tab: TabId) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_BADGE: Record<JobRecord['status'], string> = {
  queued: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  downloading: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  transcribing: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  analyzing: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  rendering: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  failed: 'bg-red-500/15 text-red-300 border-red-500/30',
};

export const StudioPage: React.FC<StudioPageProps> = ({
  status,
  jobs,
  logs,
  onRefresh,
  onNavigate,
  onNotify,
}) => {
  const [url, setUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [installingYtdlp, setInstallingYtdlp] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      await api.createJob(url.trim());
      setUrl('');
      onNotify('Video queued! AutoClip is generating vertical Shorts.', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to queue video', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupYtdlp = async () => {
    setInstallingYtdlp(true);
    try {
      await api.setupYtdlp();
      onNotify('yt-dlp downloaded and ready!', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download yt-dlp', 'error');
    } finally {
      setInstallingYtdlp(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Creator Studio</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Paste any YouTube video URL to automatically extract viral 9:16 Shorts with burned-in word-by-word captions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('clips')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm font-medium text-zinc-200 transition-colors cursor-pointer"
        >
          View Clips Library
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Setup Banners */}
      {status && (!status.ytdlp.available || !status.aiConfigured) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {!status.ytdlp.available && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Download className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-amber-200">
                    yt-dlp binary needed
                  </div>
                  <p className="text-xs text-amber-200/75 mt-0.5">
                    One click downloads the official standalone yt-dlp into this project.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={installingYtdlp}
                onClick={handleSetupYtdlp}
                className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {installingYtdlp ? 'Installing...' : 'Install yt-dlp'}
              </button>
            </div>
          )}

          {!status.aiConfigured && (
            <div className="p-4 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-zinc-100">
                    Add a Free Groq or Gemini API Key
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Unlocks AI viral hook ranking, Whisper word-level captions, and SEO titles (100% free tier).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="shrink-0 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-medium text-xs transition-colors cursor-pointer"
              >
                Configure AI
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Clip Hero Card */}
      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-2xl bg-gradient-to-br from-zinc-900 via-zinc-900 to-rose-950/20 border border-zinc-800 shadow-xl"
      >
        <label htmlFor="yt-url-input" className="block text-sm font-semibold text-zinc-200 mb-2">
          Paste YouTube Video URL
        </label>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            id="yt-url-input"
            type="url"
            required
            placeholder="https://www.youtube.com/watch?v=..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 px-4 py-3 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500/50 focus:border-rose-500"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition-colors shadow-lg shadow-rose-600/20 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            {submitting ? 'Queuing...' : 'Generate Viral Shorts'}
          </button>
        </div>
        <p className="text-xs text-zinc-400 mt-3">
          Automatically downloads up to 1080p, transcribes word-level timings, selects top viral moments, crops 9:16, and burns animated captions.
        </p>
      </form>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800/90">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Ready to Review</span>
            <Film className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-2">
            {status?.stats.readyClips ?? 0}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {status?.stats.totalClips ?? 0} total generated
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800/90">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Published Shorts</span>
            <UploadCloud className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-2">
            {status?.stats.publishedClips ?? 0}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {status?.stats.scheduledClips ?? 0} scheduled next
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800/90">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Monitored Channels</span>
            <Radio className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-2">
            {status?.stats.activeChannels ?? 0}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {status?.scheduler.autoMonitorEnabled ? 'Auto-poll active' : 'Manual poll mode'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800/90">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Active Jobs</span>
            <Sparkles className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-2">
            {status?.stats.activeJobs ?? 0}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {status?.scheduler.autoPostEnabled ? 'Auto-post ON' : 'Review mode ON'}
          </div>
        </div>
      </div>

      {/* Pipeline Jobs + Activity Logs */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Jobs Queue */}
        <div className="xl:col-span-2 rounded-2xl bg-zinc-900/70 border border-zinc-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Clipping Pipeline Queue</h2>
            <span className="text-xs text-zinc-400">{jobs.length} recent jobs</span>
          </div>

          {jobs.length === 0 ? (
            <div className="p-10 text-center text-zinc-500 text-sm">
              No videos processed yet. Paste a YouTube URL above to generate your first Shorts!
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/70">
              {jobs.slice(0, 10).map((job) => {
                const isRunning = !['completed', 'failed'].includes(job.status);
                return (
                  <div key={job.id} className="p-4 flex flex-col gap-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-zinc-100 truncate">
                          {job.videoTitle || job.youtubeUrl}
                        </div>
                        <div className="text-xs text-zinc-400 mt-0.5 flex items-center gap-2">
                          <span>#{job.id}</span>
                          {job.channelName && <span>• {job.channelName}</span>}
                          <span>• {job.stageMessage}</span>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border font-medium capitalize shrink-0 ${STATUS_BADGE[job.status]}`}
                      >
                        {isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                        {job.status === 'completed' && <CheckCircle2 className="w-3 h-3" />}
                        {job.status === 'failed' && <XCircle className="w-3 h-3" />}
                        {job.status}
                      </span>
                    </div>

                    {isRunning && (
                      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all duration-300"
                          style={{ width: `${Math.max(4, job.progress)}%` }}
                        />
                      </div>
                    )}

                    {job.errorMessage && (
                      <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="break-all">{job.errorMessage}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Activity Feed */}
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-zinc-800 flex items-center gap-2">
            <Terminal className="w-4 h-4 text-zinc-400" />
            <h2 className="text-sm font-semibold text-white">Live Activity</h2>
          </div>
          <div className="p-3 space-y-2 max-h-[420px] overflow-y-auto font-mono text-xs">
            {logs.length === 0 ? (
              <div className="p-6 text-center text-zinc-500">No events logged yet.</div>
            ) : (
              logs.slice(0, 30).map((log) => (
                <div
                  key={log.id}
                  className="p-2.5 rounded-lg bg-zinc-950/80 border border-zinc-800/70"
                >
                  <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-1">
                    <span className="uppercase tracking-wider text-zinc-400">
                      {log.category}
                    </span>
                    <span>{new Date(log.createdAt + 'Z').toLocaleTimeString()}</span>
                  </div>
                  <div
                    className={
                      log.level === 'error'
                        ? 'text-red-300'
                        : log.level === 'success'
                          ? 'text-emerald-300'
                          : log.level === 'warn'
                            ? 'text-amber-300'
                            : 'text-zinc-300'
                    }
                  >
                    {log.message}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
