import React, { useState } from 'react';
import {
  CalendarClock,
  Check,
  Download,
  ExternalLink,
  Flame,
  Loader2,
  Pencil,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ClipItem, PrivacyStatus } from '../types';

interface ClipsPageProps {
  clips: ClipItem[];
  youtubeConnected: boolean;
  defaultPrivacy: PrivacyStatus;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const FILTERS = ['all', 'ready', 'scheduled', 'published', 'failed'] as const;

export const ClipsPage: React.FC<ClipsPageProps> = ({
  clips,
  youtubeConnected,
  defaultPrivacy,
  onRefresh,
  onNotify,
}) => {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [editing, setEditing] = useState<ClipItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTags, setEditTags] = useState('');
  const [publishingId, setPublishingId] = useState<number | null>(null);
  const [privacyChoice, setPrivacyChoice] = useState<PrivacyStatus>(defaultPrivacy);
  const [scheduleClipTarget, setScheduleClipTarget] = useState<ClipItem | null>(null);
  const [scheduleDateTime, setScheduleDateTime] = useState('');

  const filtered = filter === 'all' ? clips : clips.filter((c) => c.status === filter);

  const openEdit = (clip: ClipItem) => {
    setEditing(clip);
    setEditTitle(clip.title);
    setEditDesc(clip.description);
    setEditTags(clip.hashtagsList.join(' '));
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      const hashtags = editTags
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
      await api.updateClip(editing.id, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        hashtags,
      });
      onNotify('Clip metadata updated', 'success');
      setEditing(null);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update clip', 'error');
    }
  };

  const handlePublishNow = async (clip: ClipItem) => {
    if (!youtubeConnected) {
      onNotify('Connect your YouTube account in Settings before uploading.', 'error');
      return;
    }
    setPublishingId(clip.id);
    try {
      const res = await api.publishClip(clip.id, privacyChoice);
      onNotify(`Published to YouTube Shorts! (${res.videoId})`, 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setPublishingId(null);
    }
  };

  const openScheduleModal = (clip: ClipItem) => {
    const dt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const localIso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setScheduleDateTime(localIso);
    setScheduleClipTarget(clip);
  };

  const confirmSchedule = async () => {
    if (!scheduleClipTarget || !scheduleDateTime) return;
    try {
      await api.scheduleClip(
        scheduleClipTarget.id,
        new Date(scheduleDateTime).toISOString()
      );
      onNotify('Clip scheduled for automatic Shorts upload!', 'success');
      setScheduleClipTarget(null);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to schedule clip', 'error');
    }
  };

  const handleDelete = async (clip: ClipItem) => {
    if (!confirm(`Delete "${clip.title}" and its rendered MP4?`)) return;
    try {
      await api.deleteClip(clip.id);
      onNotify('Clip deleted', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Clips Library</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Preview your vertical 9:16 Shorts, tweak SEO titles/hashtags, schedule, or publish straight to YouTube.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="upload-privacy" className="text-xs text-zinc-400">
            Upload privacy:
          </label>
          <select
            id="upload-privacy"
            value={privacyChoice}
            onChange={(e) => setPrivacyChoice(e.target.value as PrivacyStatus)}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
          >
            <option value="private">Private (Safe test)</option>
            <option value="unlisted">Unlisted</option>
            <option value="public">Public (Live Shorts)</option>
          </select>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => {
          const count =
            f === 'all' ? clips.length : clips.filter((c) => c.status === f).length;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-medium capitalize transition-colors cursor-pointer ${
                filter === f
                  ? 'bg-rose-600 text-white'
                  : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
              }`}
            >
              {f} ({count})
            </button>
          );
        })}
      </div>

      {/* Clips Grid */}
      {filtered.length === 0 ? (
        <div className="p-14 rounded-2xl bg-zinc-900/50 border border-zinc-800 text-center text-zinc-400 text-sm">
          No clips in this filter yet. Generate clips from the Studio tab or monitor a channel!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {filtered.map((clip) => (
            <div
              key={clip.id}
              className="rounded-2xl bg-zinc-900/80 border border-zinc-800 overflow-hidden flex flex-col"
            >
              {/* 9:16 Video Preview */}
              <div className="relative bg-black aspect-[9/16] max-h-[420px] w-full flex items-center justify-center overflow-hidden">
                <video
                  src={clip.videoUrl}
                  poster={clip.thumbnailUrl ?? undefined}
                  controls
                  preload="metadata"
                  className="h-full w-full object-contain bg-black"
                />
                <div className="absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-950/85 backdrop-blur border border-zinc-700/80 text-xs font-bold">
                  <Flame
                    className={`w-3.5 h-3.5 ${
                      clip.viralScore >= 85
                        ? 'text-emerald-400'
                        : clip.viralScore >= 70
                          ? 'text-amber-400'
                          : 'text-zinc-400'
                    }`}
                  />
                  <span className="text-white">{clip.viralScore}</span>
                  <span className="text-zinc-400 font-normal">/100</span>
                </div>
                <div className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-zinc-950/85 text-[11px] font-mono text-zinc-200 border border-zinc-800">
                  {Math.round(clip.durationSec)}s
                </div>
              </div>

              {/* Metadata & Actions */}
              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-md ${
                        clip.status === 'published'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : clip.status === 'scheduled'
                            ? 'bg-sky-500/15 text-sky-300'
                            : clip.status === 'failed'
                              ? 'bg-red-500/15 text-red-300'
                              : 'bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      {clip.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEdit(clip)}
                      className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit SEO
                    </button>
                  </div>

                  <h3 className="text-sm font-semibold text-white leading-snug line-clamp-2">
                    {clip.title}
                  </h3>
                  {clip.reason && (
                    <p className="text-xs text-zinc-400 line-clamp-2">{clip.reason}</p>
                  )}

                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {clip.hashtagsList.slice(0, 5).map((tag) => (
                      <span
                        key={tag}
                        className="text-[11px] text-rose-300/90 bg-rose-500/10 px-2 py-0.5 rounded-md"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  {clip.scheduledFor && clip.status === 'scheduled' && (
                    <div className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/20 px-2.5 py-1.5 rounded-lg">
                      Scheduled: {new Date(clip.scheduledFor).toLocaleString()}
                    </div>
                  )}

                  {clip.errorMessage && (
                    <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 px-2.5 py-1.5 rounded-lg break-words">
                      {clip.errorMessage}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="pt-2 border-t border-zinc-800/80 flex items-center gap-2">
                  {clip.status === 'published' && clip.publishedUrl ? (
                    <a
                      href={clip.publishedUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open on YouTube
                    </a>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={publishingId === clip.id}
                        onClick={() => handlePublishNow(clip)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {publishingId === clip.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <UploadCloud className="w-3.5 h-3.5" />
                        )}
                        {publishingId === clip.id ? 'Uploading...' : 'Post Short'}
                      </button>

                      <button
                        type="button"
                        onClick={() => openScheduleModal(clip)}
                        title="Schedule upload"
                        aria-label="Schedule upload"
                        className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors cursor-pointer"
                      >
                        <CalendarClock className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  <a
                    href={clip.videoUrl}
                    download={clip.fileName}
                    title="Download MP4"
                    aria-label="Download MP4"
                    className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                  </a>

                  <button
                    type="button"
                    onClick={() => handleDelete(clip)}
                    title="Delete clip"
                    aria-label="Delete clip"
                    className="p-2 rounded-xl bg-zinc-800 hover:bg-red-500/20 hover:text-red-300 text-zinc-400 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-zinc-900 border border-zinc-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Edit Short SEO Metadata</h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Title (include #Shorts, max 100 chars)
                </label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  maxLength={100}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Description
                </label>
                <textarea
                  rows={4}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Hashtags (space separated)
                </label>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Modal */}
      {scheduleClipTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Schedule Short Upload</h3>
              <button
                type="button"
                onClick={() => setScheduleClipTarget(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">{scheduleClipTarget.title}</p>
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Publish Date & Time (Local)
              </label>
              <input
                type="datetime-local"
                value={scheduleDateTime}
                onChange={(e) => setScheduleDateTime(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setScheduleClipTarget(null)}
                className="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmSchedule}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Schedule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
