import { ensureYtdlp } from '../services/ytdlp.js';

async function main() {
  console.log('Ensuring yt-dlp binary is available...');
  const bin = await ensureYtdlp();
  console.log(`yt-dlp ready at: ${bin}`);
}

main().catch((err) => {
  console.error('Failed to setup yt-dlp:', err);
  process.exit(1);
});
