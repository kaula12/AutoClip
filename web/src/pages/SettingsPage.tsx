import React, { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Save,
  Sparkles,
  Subtitles,
  Unlink,
  Youtube,
} from 'lucide-react';
import { api } from '../api';
import type {
  AIProvider,
  AppSettings,
  CaptionPreset,
  ClippingEngine,
  FramingMode,
  SystemStatus,
} from '../types';

interface SettingsPageProps {
  settings: AppSettings;
  status: SystemStatus | null;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const CAPTION_PRESETS: Array<{
  id: CaptionPreset;
  name: string;
  sample: React.ReactNode;
}> = [
  {
    id: 'hormozi',
    name: 'Hormozi Pop',
    sample: (
      <span className="font-black tracking-tight text-sm uppercase">
        <span className="text-white">THIS </span>
        <span className="text-yellow-400">WORKS</span>
        <span className="text-white"> FAST</span>
      </span>
    ),
  },
  {
    id: 'neon_mint',
    name: 'Neon Mint',
    sample: (
      <span className="font-black tracking-tight text-sm uppercase">
        <span className="text-white">WATCH </span>
        <span className="text-emerald-400">THIS</span>
      </span>
    ),
  },
  {
    id: 'clean_white',
    name: 'Clean Bold',
    sample: (
      <span className="font-bold text-sm">
        <span className="text-zinc-400">Wait for </span>
        <span className="text-white">the twist</span>
      </span>
    ),
  },
  {
    id: 'off',
    name: 'No Captions',
    sample: <span className="text-xs text-zinc-500">Clean video only</span>,
  },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  status,
  onRefresh,
  onNotify,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<'groq' | 'gemini' | null>(null);
  const [connectingYt, setConnectingYt] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.saveSettings(form);
      onNotify('Settings saved successfully!', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestAi = async (provider: 'groq' | 'gemini') => {
    setTesting(provider);
    try {
      const res = await api.testAi(
        provider,
        provider === 'groq' ? form.groqApiKey : form.geminiApiKey,
        provider === 'groq' ? form.groqModel : form.geminiModel
      );
      onNotify(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test failed', 'error');
    } finally {
      setTesting(null);
    }
  };

  const handleConnectYouTube = async () => {
    setConnectingYt(true);
    try {
      // Save credentials first so backend uses the latest Client ID & Secret
      await api.saveSettings({
        youtubeClientId: form.youtubeClientId,
        youtubeClientSecret: form.youtubeClientSecret,
        youtubeRedirectUri: form.youtubeRedirectUri,
      });
      const { url } = await api.getYouTubeAuthUrl();
      window.open(url, 'autoclip_yt_oauth', 'width=560,height=680');
      onNotify('Complete Google sign-in in the popup window.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'OAuth start failed', 'error');
    } finally {
      setConnectingYt(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    await api.disconnectYouTube();
    onNotify('Disconnected YouTube account', 'success');
    onRefresh();
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Settings &amp; Free Setup</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Configure free Groq/Gemini AI keys, 9:16 caption styling, and your YouTube Shorts OAuth connection.
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save All Settings
        </button>
      </div>

      {/* Section 1: Clipping Engine (ClipsAI + Free Cloud AI) */}
      <section className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-rose-400" />
            <div>
              <h2 className="text-base font-semibold text-white">Clipping Engine (ClipsAI + Free Cloud AI)</h2>
              <p className="text-xs text-zinc-400">
                Combine local open-source ClipsAI (WhisperX + TextTiling + Active-Speaker Face Tracking) with free Groq or Gemini viral SEO scoring.
              </p>
            </div>
          </div>
          {status?.clipsai && (
            <span
              className={`text-xs px-3 py-1 rounded-full border font-medium ${
                status.clipsai.available
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-zinc-800 border-zinc-700 text-zinc-400'
              }`}
            >
              {status.clipsai.available
                ? `ClipsAI Ready (Py ${status.clipsai.pythonVersion} • ${status.clipsai.cudaAvailable ? 'CUDA' : 'CPU'})`
                : 'ClipsAI Python Worker Not Detected'}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Clipping Engine Mode
            </label>
            <select
              value={form.clippingEngine}
              onChange={(e) =>
                setForm({ ...form, clippingEngine: e.target.value as ClippingEngine })
              }
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            >
              <option value="cloud_ai">Turbo Cloud AI (Fastest — Audio-First + Clip Slices)</option>
              <option value="hybrid">Hybrid (ClipsAI Local + Groq/Gemini Viral SEO — Slower CPU)</option>
              <option value="clipsai">ClipsAI Local Only (100% Offline WhisperX — Slowest CPU)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              ClipsAI WhisperX Model
            </label>
            <select
              value={form.clipsaiWhisperModel}
              onChange={(e) =>
                setForm({ ...form, clipsaiWhisperModel: e.target.value })
              }
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            >
              <option value="tiny">tiny (Fastest CPU)</option>
              <option value="base">base (Balanced CPU)</option>
              <option value="small">small (Higher Accuracy)</option>
              <option value="medium">medium (Heavy CPU / GPU)</option>
              <option value="large-v2">large-v2 (Best, GPU recommended)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Preferred Cloud AI Provider
            </label>
            <select
              value={form.aiProvider}
              onChange={(e) =>
                setForm({ ...form, aiProvider: e.target.value as AIProvider })
              }
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            >
              <option value="auto">Auto (Gemini → Groq fallback)</option>
              <option value="groq">Groq (GPT-OSS 120B + Whisper)</option>
              <option value="gemini">Google Gemini (2.5 Flash)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Groq Model
            </label>
            <input
              value={form.groqModel}
              onChange={(e) => setForm({ ...form, groqModel: e.target.value })}
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Gemini Model
            </label>
            <input
              value={form.geminiModel}
              onChange={(e) => setForm({ ...form, geminiModel: e.target.value })}
              className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Groq Key */}
          <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                Groq API Key (Free Whisper + Llama)
              </span>
              <a
                href="https://console.groq.com/keys"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-rose-400 hover:underline inline-flex items-center gap-1"
              >
                Get free key <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="gsk_..."
                value={form.groqApiKey}
                onChange={(e) => setForm({ ...form, groqApiKey: e.target.value })}
                className="flex-1 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white font-mono"
              />
              <button
                type="button"
                disabled={testing === 'groq'}
                onClick={() => handleTestAi('groq')}
                className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {testing === 'groq' ? 'Testing...' : 'Test'}
              </button>
            </div>
          </div>

          {/* Gemini Key */}
          <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-sky-400" />
                Google Gemini API Key (Free Tier)
              </span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-rose-400 hover:underline inline-flex items-center gap-1"
              >
                Get free key <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="AIza..."
                value={form.geminiApiKey}
                onChange={(e) => setForm({ ...form, geminiApiKey: e.target.value })}
                className="flex-1 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white font-mono"
              />
              <button
                type="button"
                disabled={testing === 'gemini'}
                onClick={() => handleTestAi('gemini')}
                className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {testing === 'gemini' ? 'Testing...' : 'Test'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 9:16 Video & Word-by-Word Captions */}
      <section className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-5">
        <div className="flex items-center gap-2.5">
          <Subtitles className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-base font-semibold text-white">9:16 Framing &amp; Word-by-Word Captions</h2>
            <p className="text-xs text-zinc-400">
              Burned directly into every rendered 1080×1920 MP4 using FFmpeg + ASS karaoke timing.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {CAPTION_PRESETS.map((p) => {
            const active = form.captionPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setForm({ ...form, captionPreset: p.id })}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-zinc-950 border-rose-500 ring-1 ring-rose-500/40'
                    : 'bg-zinc-950/60 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="h-9 flex items-center">{p.sample}</div>
                <div className="text-xs font-medium text-zinc-300 mt-2">{p.name}</div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              9:16 Framing Mode
            </label>
            <select
              value={form.framingMode}
              onChange={(e) =>
                setForm({ ...form, framingMode: e.target.value as FramingMode })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            >
              <option value="center_crop">Full-Screen 9:16 Crop</option>
              <option value="clipsai_active_speaker">ClipsAI Active-Speaker Face Tracking</option>
              <option value="blurred_bg">16:9 + Blurred Ambient BG</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Caption Font Size ({form.captionFontSize}px)
            </label>
            <input
              type="range"
              min={48}
              max={96}
              value={form.captionFontSize}
              onChange={(e) =>
                setForm({ ...form, captionFontSize: Number(e.target.value) })
              }
              className="w-full accent-rose-500 mt-2"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Default Clips / Video
            </label>
            <input
              type="number"
              min={1}
              max={8}
              value={form.clipsPerVideo}
              onChange={(e) =>
                setForm({ ...form, clipsPerVideo: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Min Length (sec)
            </label>
            <input
              type="number"
              min={10}
              max={45}
              value={form.minClipSeconds}
              onChange={(e) =>
                setForm({ ...form, minClipSeconds: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Max Length (sec, ≤58)
            </label>
            <input
              type="number"
              min={20}
              max={58}
              value={form.maxClipSeconds}
              onChange={(e) =>
                setForm({ ...form, maxClipSeconds: Number(e.target.value) })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
          </div>
        </div>

        {/* Hugging Face Token for ClipsAI Active-Speaker Resize */}
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
              Free Hugging Face Token (Required for ClipsAI Active-Speaker Face Tracking)
            </span>
            <a
              href="https://huggingface.co/settings/tokens"
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-rose-400 hover:underline inline-flex items-center gap-1"
            >
              Get free HF token <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <input
            type="password"
            placeholder="hf_..."
            value={form.huggingfaceToken}
            onChange={(e) =>
              setForm({ ...form, huggingfaceToken: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white font-mono"
          />
          <p className="text-[11px] text-zinc-500">
            Accept the free Pyannote model terms on Hugging Face (`pyannote/speaker-diarization-3.1` &amp; `pyannote/segmentation-3.0`) to unlock automatic active-speaker camera tracking.
          </p>
        </div>
      </section>

      {/* Section 3: YouTube Shorts OAuth 2.0 */}
      <section className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Youtube className="w-5 h-5 text-rose-500" />
            <div>
              <h2 className="text-base font-semibold text-white">YouTube Shorts Auto-Uploader (OAuth 2.0)</h2>
              <p className="text-xs text-zinc-400">
                Uses the official free YouTube Data API v3 (10,000 free units/day ≈ 6 Shorts/day).
              </p>
            </div>
          </div>

          {status?.youtubeConnected && status.youtubeAccount ? (
            <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-semibold text-emerald-200">
                Connected: {status.youtubeAccount.channelTitle}
              </span>
              <button
                type="button"
                onClick={handleDisconnectYouTube}
                className="text-xs text-zinc-400 hover:text-red-300 inline-flex items-center gap-1 ml-2 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                Disconnect
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={connectingYt}
              onClick={handleConnectYouTube}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {connectingYt ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Youtube className="w-4 h-4" />
              )}
              Connect YouTube Channel
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Google OAuth Client ID
            </label>
            <input
              placeholder="xxxx.apps.googleusercontent.com"
              value={form.youtubeClientId}
              onChange={(e) => setForm({ ...form, youtubeClientId: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Google OAuth Client Secret
            </label>
            <input
              type="password"
              placeholder="GOCSPX-..."
              value={form.youtubeClientSecret}
              onChange={(e) =>
                setForm({ ...form, youtubeClientSecret: e.target.value })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Authorized Redirect URI
            </label>
            <input
              value={form.youtubeRedirectUri}
              onChange={(e) =>
                setForm({ ...form, youtubeRedirectUri: e.target.value })
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white font-mono"
            />
          </div>
        </div>

        {/* Built-in Free Setup Guide */}
        <details className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 text-xs text-zinc-400">
          <summary className="cursor-pointer font-semibold text-zinc-200">
            Free 2-minute Google Cloud YouTube API Setup Guide
          </summary>
          <ol className="list-decimal list-inside space-y-1.5 mt-3 leading-relaxed">
            <li>
              Go to{' '}
              <a
                href="https://console.cloud.google.com/"
                target="_blank"
                rel="noreferrer"
                className="text-rose-400 hover:underline"
              >
                Google Cloud Console
              </a>{' '}
              and create a free project (e.g., &quot;AutoClip&quot;).
            </li>
            <li>
              Open <strong>APIs &amp; Services → Library</strong>, search for{' '}
              <strong>YouTube Data API v3</strong>, and click <strong>Enable</strong>.
            </li>
            <li>
              Open <strong>OAuth consent screen</strong> → choose <strong>External</strong> → add your own Google email under <strong>Test users</strong>.
            </li>
            <li>
              Open <strong>Credentials → Create Credentials → OAuth client ID → Web application</strong>.
            </li>
            <li>
              Under <strong>Authorized redirect URIs</strong>, add:{' '}
              <code className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-200">
                http://localhost:3001/api/youtube/callback
              </code>
            </li>
            <li>
              Paste the Client ID &amp; Client Secret above, click{' '}
              <strong>Connect YouTube Channel</strong>, and authorize!
            </li>
          </ol>
        </details>
      </section>
    </div>
  );
};
