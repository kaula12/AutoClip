# AutoClip — Free AI YouTube Auto-Clipper & Shorts Auto-Poster

Turn any long-form YouTube video or monitored YouTube channel into **9:16 vertical YouTube Shorts** with **burned-in animated word-by-word captions**, **AI viral hook detection**, **SEO titles & hashtags**, and **automated YouTube Shorts uploading** — 100% free and self-hosted.

---

## Features

- **YouTube URL & Channel Auto-Monitoring**: Paste any YouTube video URL, or add YouTube channels (`@handle` / `/channel/...`) to automatically detect new uploads via free YouTube RSS feeds.
- **100% Free AI Viral Moment Detection**: Supports **Groq Free Tier** (`whisper-large-v3-turbo` word-level transcription + `llama-3.3-70b-versatile`) and **Google Gemini Free Tier** (`gemini-2.5-flash`), plus YouTube `json3` word-timed captions and a local fallback.
- **9:16 Vertical Rendering + Word-by-Word Burned Captions**: FFmpeg renders crisp `1080x1920` H.264 Shorts (`Center Crop` or `Blurred Ambient Background`) with animated karaoke-style `.ass` captions (**Hormozi Pop**, **Neon Mint**, **Clean Bold**, or **Off**).
- **Creator Studio Web Dashboard**: Preview rendered 9:16 Shorts right in your browser, edit SEO titles/descriptions/hashtags, approve & publish with 1 click, or enable **Full Auto-Post**.
- **Official Free YouTube Shorts Auto-Uploader**: Built-in OAuth 2.0 connection using the free YouTube Data API v3 (10,000 free quota units/day ≈ 6 Shorts/day), with daily quota protection and scheduled posting cadence.
- **Zero-Friction Local Stack**: Runs on Node.js 22+ (native `node:sqlite`), FFmpeg, and auto-downloaded `yt-dlp`.

---

## Prerequisites

- **Node.js 22+** (`node -v`)
- **FFmpeg** installed and on your `PATH` (`ffmpeg -version`)
- `yt-dlp` is downloaded automatically by AutoClip (`npm run setup:ytdlp` or 1-click button in the dashboard).

---

## Quick Start

```bash
git clone https://github.com/kaula12/AutoClip.git
cd AutoClip
npm install
npm run setup:ytdlp
npm run dev
```

Open the Web Dashboard at **http://localhost:5173** (API runs on `http://localhost:3001`).

For production mode (single server serving both API and built UI):

```bash
npm run build
npm start
```

Then open **http://localhost:3001**.

---

## Free API Setup (Inside the Dashboard Settings)

1. **Free AI Keys (Groq and/or Gemini)**
   - **Groq (Recommended for word-by-word Whisper + Llama 3.3)**: Get a free key at [console.groq.com/keys](https://console.groq.com/keys).
   - **Google Gemini (Free Tier)**: Get a free key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
   - Paste either or both in **Settings → Free AI Viral Moment Engine** and click **Test**.

2. **Free YouTube Shorts Auto-Upload (OAuth 2.0)**
   - Create a free project in [Google Cloud Console](https://console.cloud.google.com/).
   - Enable **YouTube Data API v3**.
   - Configure **OAuth consent screen** (External) and add your Google account under **Test users**.
   - Create **OAuth client ID (Web application)** with Authorized Redirect URI:
     ```
     http://localhost:3001/api/youtube/callback
     ```
   - Paste the **Client ID** and **Client Secret** into **Settings → YouTube Shorts Auto-Uploader** and click **Connect YouTube Channel**.

---

## Project Structure

```text
AutoClip/
├── server/
│   ├── index.ts                 # Express API + static media & production UI server
│   ├── db.ts                    # Native node:sqlite schema & data access
│   ├── paths.ts                 # Workspace data/clips/bin directory management
│   ├── scripts/ensureYtdlp.ts   # Standalone yt-dlp binary installer
│   └── services/
│       ├── ytdlp.ts             # Video/subtitle downloader & free RSS channel poller
│       ├── ai.ts                # Groq Whisper + Groq Llama / Gemini viral clip selector
│       ├── captions.ts          # Word-by-word animated ASS subtitle generator
│       ├── ffmpeg.ts            # Audio extraction, 9:16 crop/blur & burned-caption renderer
│       ├── youtube.ts           # YouTube Data API v3 OAuth 2.0 Shorts uploader
│       ├── pipeline.ts          # End-to-end async job queue worker
│       └── scheduler.ts         # Cron channel monitor & scheduled Shorts publisher
└── web/
    └── src/
        ├── App.tsx              # Dashboard shell & live polling
        ├── components/Sidebar.tsx
        └── pages/               # Studio, Clips Library, Channels, Scheduler, Settings
```

---

## License

MIT
