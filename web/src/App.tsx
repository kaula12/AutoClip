import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from './api';
import { Sidebar } from './components/Sidebar';
import { ChannelsPage } from './pages/ChannelsPage';
import { ClipsPage } from './pages/ClipsPage';
import { SchedulerPage } from './pages/SchedulerPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudioPage } from './pages/StudioPage';
import type {
  ActivityLog,
  AppSettings,
  ChannelItem,
  ClipItem,
  JobRecord,
  SystemStatus,
  TabId,
} from './types';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('studio');
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(
    null
  );

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [st, setRes, jRes, cRes, chRes, lRes] = await Promise.all([
        api.getStatus(),
        api.getSettings(),
        api.getJobs(),
        api.getClips('all'),
        api.getChannels(),
        api.getLogs(),
      ]);
      setStatus(st);
      setSettings(setRes.settings);
      setJobs(jRes.jobs);
      setClips(cRes.clips);
      setChannels(chRes.channels);
      setLogs(lRes.logs);
    } catch {
      // Server may still be starting up
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Listen for OAuth popup completion
  useEffect(() => {
    const handler = (ev: MessageEvent) => {
      if (ev.data?.type === 'AUTOCLIP_YT_CONNECTED') {
        notify('YouTube channel connected successfully!', 'success');
        void refreshAll();
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [notify, refreshAll]);

  // Auto-poll every 2.5s while jobs are actively processing, otherwise every 15s
  useEffect(() => {
    const hasActive = (status?.stats.activeJobs ?? 0) > 0;
    const interval = setInterval(() => {
      void refreshAll();
    }, hasActive ? 2500 : 15000);
    return () => clearInterval(interval);
  }, [status?.stats.activeJobs, refreshAll]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex">
      <Sidebar activeTab={activeTab} onSelectTab={setActiveTab} status={status} />

      <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-7xl mx-auto">
        {activeTab === 'studio' && (
          <StudioPage
            status={status}
            jobs={jobs}
            logs={logs}
            onRefresh={() => void refreshAll()}
            onNavigate={setActiveTab}
            onNotify={notify}
          />
        )}

        {activeTab === 'clips' && (
          <ClipsPage
            clips={clips}
            youtubeConnected={Boolean(status?.youtubeConnected)}
            defaultPrivacy={settings?.defaultPrivacy ?? 'private'}
            onRefresh={() => void refreshAll()}
            onNotify={notify}
          />
        )}

        {activeTab === 'channels' && (
          <ChannelsPage
            channels={channels}
            onRefresh={() => void refreshAll()}
            onNotify={notify}
          />
        )}

        {activeTab === 'scheduler' && settings && (
          <SchedulerPage
            settings={settings}
            status={status}
            scheduledClips={clips.filter((c) => c.status === 'scheduled')}
            onRefresh={() => void refreshAll()}
            onNotify={notify}
          />
        )}

        {activeTab === 'settings' && settings && (
          <SettingsPage
            settings={settings}
            status={status}
            onRefresh={() => void refreshAll()}
            onNotify={notify}
          />
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-2xl text-sm font-medium ${
            toast.type === 'error'
              ? 'bg-red-950/95 border-red-500/40 text-red-200'
              : 'bg-zinc-900/95 border-emerald-500/40 text-emerald-200'
          }`}
        >
          {toast.type === 'error' ? (
            <XCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
