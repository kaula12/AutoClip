import React, { useState } from 'react';
import { Loader2, Plus, Radio, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ChannelItem } from '../types';

interface ChannelsPageProps {
  channels: ChannelItem[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ChannelsPage: React.FC<ChannelsPageProps> = ({
  channels,
  onRefresh,
  onNotify,
}) => {
  const [url, setUrl] = useState('');
  const [clipsPerVideo, setClipsPerVideo] = useState(3);
  const [minViralScore, setMinViralScore] = useState(75);
  const [autoPublish, setAutoPublish] = useState(false);
  const [clipLatestNow, setClipLatestNow] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pollingId, setPollingId] = useState<number | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setAdding(true);
    try {
      await api.addChannel({
        url: url.trim(),
        clipsPerVideo,
        minViralScore,
        autoPublish,
        clipLatestNow,
      });
      setUrl('');
      onNotify('YouTube channel added to monitor!', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add channel', 'error');
    } finally {
      setAdding(false);
    }
  };

  const handlePoll = async (ch: ChannelItem) => {
    setPollingId(ch.id);
    try {
      const res = await api.pollChannel(ch.id);
      onNotify(
        res.queued > 0
          ? `Found ${res.queued} new video(s) on ${ch.name} — queued for clipping!`
          : `Checked ${ch.name}: no new uploads yet.`,
        'success'
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Poll failed', 'error');
    } finally {
      setPollingId(null);
    }
  };

  const toggleField = async (
    ch: ChannelItem,
    field: 'enabled' | 'autoPublish'
  ) => {
    try {
      await api.updateChannel(ch.id, {
        [field]: field === 'enabled' ? ch.enabled === 0 : ch.autoPublish === 0,
      });
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleDelete = async (ch: ChannelItem) => {
    if (!confirm(`Stop monitoring "${ch.name}"?`)) return;
    try {
      await api.deleteChannel(ch.id);
      onNotify('Channel removed', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Monitored Channels</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          AutoClip checks these YouTube channels via free RSS feeds and automatically clips every new long-form upload.
        </p>
      </div>

      {/* Add Channel Form */}
      <form
        onSubmit={handleAdd}
        className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-4"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-6">
            <label htmlFor="ch-url" className="block text-xs font-medium text-zinc-300 mb-1.5">
              YouTube Channel URL or @handle
            </label>
            <input
              id="ch-url"
              type="url"
              required
              placeholder="https://www.youtube.com/@MrBeast"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="ch-clips" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Clips / Video
            </label>
            <input
              id="ch-clips"
              type="number"
              min={1}
              max={8}
              value={clipsPerVideo}
              onChange={(e) => setClipsPerVideo(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="ch-score" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Min Viral Score
            </label>
            <input
              id="ch-score"
              type="number"
              min={1}
              max={100}
              value={minViralScore}
              onChange={(e) => setMinViralScore(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={adding}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add Channel
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPublish}
              onChange={(e) => setAutoPublish(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-950 accent-rose-500"
            />
            Auto-schedule clips scoring above threshold
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={clipLatestNow}
              onChange={(e) => setClipLatestNow(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-950 accent-rose-500"
            />
            Immediately queue latest video on add
          </label>
        </div>
      </form>

      {/* Channel List */}
      {channels.length === 0 ? (
        <div className="p-12 rounded-2xl bg-zinc-900/50 border border-zinc-800 text-center text-zinc-400 text-sm">
          No monitored channels yet. Add any YouTube creator or podcast channel above to auto-clip their uploads.
        </div>
      ) : (
        <div className="space-y-3">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                {ch.thumbnailUrl ? (
                  <img
                    src={ch.thumbnailUrl}
                    alt={ch.name}
                    className="w-11 h-11 rounded-full object-cover border border-zinc-700"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-zinc-800 flex items-center justify-center">
                    <Radio className="w-5 h-5 text-zinc-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{ch.name}</div>
                  <div className="text-xs text-zinc-400 truncate max-w-md">{ch.url}</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {ch.clipsPerVideo} clips/video • Min score {ch.minViralScore} •{' '}
                    {ch.lastCheckedAt
                      ? `Last checked ${new Date(ch.lastCheckedAt).toLocaleString()}`
                      : 'Never checked'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => toggleField(ch, 'enabled')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    ch.enabled
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                  }`}
                >
                  {ch.enabled ? 'Monitoring ON' : 'Paused'}
                </button>

                <button
                  type="button"
                  onClick={() => toggleField(ch, 'autoPublish')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    ch.autoPublish
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                  }`}
                >
                  {ch.autoPublish ? 'Auto-Post ON' : 'Review Mode'}
                </button>

                <button
                  type="button"
                  disabled={pollingId === ch.id}
                  onClick={() => handlePoll(ch)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${pollingId === ch.id ? 'animate-spin' : ''}`}
                  />
                  Check Now
                </button>

                <button
                  type="button"
                  onClick={() => handleDelete(ch)}
                  aria-label="Remove channel"
                  className="p-2 rounded-lg bg-zinc-800 hover:bg-red-500/20 hover:text-red-300 text-zinc-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
