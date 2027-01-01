import React, { useState } from 'react';
import { CalendarClock, Loader2, Play, RefreshCw, Save } from 'lucide-react';
import { api } from '../api';
import type { AppSettings, ClipItem, PrivacyStatus, SystemStatus } from '../types';

interface SchedulerPageProps {
  settings: AppSettings;
  status: SystemStatus | null;
  scheduledClips: ClipItem[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const SchedulerPage: React.FC<SchedulerPageProps> = ({
  settings,
  status,
  scheduledClips,
  onRefresh,
  onNotify,
}) => {
  const [form, setForm] = useState({
    autoMonitorEnabled: settings.autoMonitorEnabled,
    monitorIntervalMinutes: settings.monitorIntervalMinutes,
    autoPostEnabled: settings.autoPostEnabled,
    autoPostIntervalHours: settings.autoPostIntervalHours,
    maxPostsPerDay: settings.maxPostsPerDay,
    defaultPrivacy: settings.defaultPrivacy,
  });
  const [saving, setSaving] = useState(false);
  const [polling, setPolling] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.saveSettings(form);
      onNotify('Automation schedule saved!', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save schedule', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePollAll = async () => {
    setPolling(true);
    try {
      const res = await api.pollAllChannels();
      onNotify(
        `Checked ${res.channelsChecked} channel(s), queued ${res.videosQueued} new video(s).`,
        'success'
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Poll failed', 'error');
    } finally {
      setPolling(false);
    }
  };

  const handlePublishDue = async () => {
    setPublishing(true);
    try {
      const res = await api.publishDueClips();
      onNotify(
        res.uploaded > 0
          ? `Uploaded ${res.uploaded} due Short(s) to YouTube!`
          : 'No scheduled Shorts are due right now.',
        'success'
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Publish failed', 'error');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Auto-Scheduler</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Run AutoClip on autopilot: poll channels for new videos and auto-post Shorts within YouTube&apos;s free daily quota.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={polling}
            onClick={handlePollAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
            Poll Channels Now
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={handlePublishDue}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
          >
            {publishing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Run Due Uploads
          </button>
        </div>
      </div>

      {/* Automation Rules Card */}
      <div className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <label className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-sm font-semibold text-white">Auto-Monitor Channels</div>
              <p className="text-xs text-zinc-400 mt-1">
                Automatically poll enabled YouTube channels for new long-form videos.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.autoMonitorEnabled}
              onChange={(e) =>
                setForm({ ...form, autoMonitorEnabled: e.target.checked })
              }
              className="mt-1 h-4 w-4 accent-rose-500"
            />
          </label>

          <label className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-sm font-semibold text-white">Full Auto-Post Mode</div>
              <p className="text-xs text-zinc-400 mt-1">
                Automatically schedule &amp; upload high-scoring Shorts without manual approval.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.autoPostEnabled}
              onChange={(e) => setForm({ ...form, autoPostEnabled: e.target.checked })}
              className="mt-1 h-4 w-4 accent-rose-500"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Channel Poll Interval (mins)
            </label>
            <input
              type="number"
              min={5}
              max={1440}
              value={form.monitorIntervalMinutes}
              onChange={(e) =>
                setForm({ ...form, monitorIntervalMinutes: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Spacing Between Posts (hrs)
            </label>
            <input
              type="number"
              min={1}
              max={48}
              value={form.autoPostIntervalHours}
              onChange={(e) =>
                setForm({ ...form, autoPostIntervalHours: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Max Uploads / Day (Free max 6)
            </label>
            <input
              type="number"
              min={1}
              max={6}
              value={form.maxPostsPerDay}
              onChange={(e) =>
                setForm({ ...form, maxPostsPerDay: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Auto-Post Privacy
            </label>
            <select
              value={form.defaultPrivacy}
              onChange={(e) =>
                setForm({ ...form, defaultPrivacy: e.target.value as PrivacyStatus })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            >
              <option value="private">Private (Safe default)</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public (Go live immediately)</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-zinc-800/80">
          <div className="text-xs text-zinc-400">
            Today&apos;s YouTube API usage:{' '}
            <span className="text-zinc-200 font-mono">
              {status?.stats.quota.unitsUsed ?? 0} / {status?.stats.quota.dailyLimit ?? 10000} units
            </span>{' '}
            (1 Short upload = 1,600 units)
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Automation Rules'}
          </button>
        </div>
      </div>

      {/* Upcoming Scheduled Queue */}
      <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center gap-2">
          <CalendarClock className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-white">
            Upcoming Scheduled Shorts ({scheduledClips.length})
          </h2>
        </div>

        {scheduledClips.length === 0 ? (
          <div className="p-10 text-center text-zinc-500 text-sm">
            No Shorts currently scheduled. Schedule individual clips from the Clips Library or enable Full Auto-Post above.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {scheduledClips.map((clip) => (
              <div
                key={clip.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white truncate">
                    {clip.title}
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Viral Score {clip.viralScore}/100 • {Math.round(clip.durationSec)}s
                  </div>
                </div>
                <div className="text-xs font-mono text-sky-300 bg-sky-500/10 border border-sky-500/20 px-3 py-1.5 rounded-lg">
                  {clip.scheduledFor
                    ? new Date(clip.scheduledFor).toLocaleString()
                    : 'Pending'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
