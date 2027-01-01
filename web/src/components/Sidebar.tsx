import React from 'react';
import {
  CalendarClock,
  Clapperboard,
  Film,
  Radio,
  Scissors,
  Settings,
  Youtube,
} from 'lucide-react';
import type { SystemStatus, TabId } from '../types';

interface SidebarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  status: SystemStatus | null;
}

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'studio', label: 'Studio', icon: Clapperboard },
  { id: 'clips', label: 'Clips Library', icon: Film },
  { id: 'channels', label: 'Channels', icon: Radio },
  { id: 'scheduler', label: 'Scheduler', icon: CalendarClock },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onSelectTab, status }) => {
  const quotaUsed = status?.stats.quota.unitsUsed ?? 0;
  const quotaLimit = status?.stats.quota.dailyLimit ?? 10000;
  const quotaPct = Math.min(100, Math.round((quotaUsed / quotaLimit) * 100));

  return (
    <aside className="w-64 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col justify-between min-h-screen sticky top-0">
      <div>
        {/* Brand */}
        <div className="px-5 py-5 border-b border-zinc-800/80 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 to-red-600 flex items-center justify-center shadow-lg shadow-rose-500/20">
            <Scissors className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="font-bold text-base tracking-tight text-white leading-none">
              AutoClip
            </div>
            <div className="text-xs text-zinc-400 mt-1">Free Shorts Studio</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badge =
              item.id === 'clips' && status?.stats.readyClips
                ? status.stats.readyClips
                : item.id === 'scheduler' && status?.stats.scheduledClips
                  ? status.stats.scheduledClips
                  : item.id === 'studio' && status?.stats.activeJobs
                    ? status.stats.activeJobs
                    : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-zinc-900 text-white border border-zinc-800 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900/60 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-4 h-4 ${active ? 'text-rose-400' : 'text-zinc-500'}`}
                  />
                  {item.label}
                </span>
                {badge !== null && badge > 0 && (
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                      item.id === 'studio'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-zinc-800 text-zinc-200'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Status Panel */}
      <div className="p-4 border-t border-zinc-800/80 space-y-3">
        {/* YouTube Status */}
        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          className="w-full text-left p-3 rounded-xl bg-zinc-900/80 border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Youtube
              className={`w-4 h-4 shrink-0 ${
                status?.youtubeConnected ? 'text-rose-500' : 'text-zinc-500'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-zinc-200 truncate">
                {status?.youtubeConnected
                  ? status.youtubeAccount?.channelTitle
                  : 'YouTube Not Connected'}
              </div>
              <div className="text-[11px] text-zinc-400">
                {status?.youtubeConnected
                  ? 'Ready to post Shorts'
                  : 'Click to connect in Settings'}
              </div>
            </div>
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                status?.youtubeConnected ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
          </div>
        </button>

        {/* Free Daily YouTube Quota */}
        <div className="px-1 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Free YT Quota</span>
            <span className="font-mono text-zinc-300">
              {status?.stats.quota.uploadsCount ?? 0}/6 uploads
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                quotaPct > 85 ? 'bg-amber-400' : 'bg-rose-500'
              }`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>

        {/* Toolchain Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
          <span
            className={`px-2 py-0.5 rounded-md border ${
              status?.ffmpeg.available
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                : 'bg-red-500/10 border-red-500/20 text-red-300'
            }`}
          >
            FFmpeg {status?.ffmpeg.available ? 'OK' : 'Missing'}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border ${
              status?.ytdlp.available
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/20 text-amber-300'
            }`}
          >
            yt-dlp {status?.ytdlp.available ? 'OK' : 'Setup'}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border ${
              status?.clipsai?.available
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                : 'bg-zinc-800 border-zinc-700 text-zinc-400'
            }`}
            title={
              status?.clipsai?.available
                ? `ClipsAI ${status.clipsai.clipsaiVersion ?? ''} (Python ${status.clipsai.pythonVersion ?? ''}, ${status.clipsai.deviceName})`
                : 'ClipsAI Python worker not installed'
            }
          >
            ClipsAI {status?.clipsai?.available ? 'OK' : 'Off'}
          </span>
        </div>
      </div>
    </aside>
  );
};
