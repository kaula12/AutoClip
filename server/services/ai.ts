import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, ClipCandidate, WordTimestamp } from '../types.js';
import { splitAudioChunks } from './ffmpeg.js';

interface GroqWhisperResponse {
  text?: string;
  words?: Array<{ word?: string; start?: number; end?: number }>;
  segments?: Array<{ text?: string; start?: number; end?: number }>;
}

async function transcribeSingleChunkGroq(
  filePath: string,
  apiKey: string
): Promise<WordTimestamp[]> {
  const bytes = fs.readFileSync(filePath);
  const form = new FormData();
  form.append(
    'file',
    new Blob([bytes], { type: 'audio/mpeg' }),
    path.basename(filePath)
  );
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq Whisper error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as GroqWhisperResponse;
  if (Array.isArray(data.words) && data.words.length > 0) {
    return data.words
      .filter((w) => w.word && w.start !== undefined && w.end !== undefined)
      .map((w) => ({
        word: String(w.word).trim(),
        start: Number(w.start),
        end: Math.max(Number(w.start) + 0.08, Number(w.end)),
      }))
      .filter((w) => w.word.length > 0);
  }

  // Fallback: distribute segment words evenly
  const out: WordTimestamp[] = [];
  for (const seg of data.segments ?? []) {
    const tokens = (seg.text ?? '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || seg.start === undefined || seg.end === undefined) continue;
    const dur = Math.max(0.2, seg.end - seg.start);
    const step = dur / tokens.length;
    tokens.forEach((tok, idx) => {
      out.push({
        word: tok,
        start: seg.start! + idx * step,
        end: seg.start! + (idx + 1) * step,
      });
    });
  }
  return out;
}

export async function transcribeWithGroq(
  audioPath: string,
  workDir: string,
  apiKey: string
): Promise<WordTimestamp[]> {
  const stat = fs.statSync(audioPath);
  const MAX_BYTES = 22 * 1024 * 1024; // 22 MB safe threshold under Groq 25 MB limit

  if (stat.size <= MAX_BYTES) {
    return transcribeSingleChunkGroq(audioPath, apiKey);
  }

  const chunks = await splitAudioChunks(
    audioPath,
    path.join(workDir, 'audio_chunks'),
    1200
  );
  const allWords: WordTimestamp[] = [];
  for (const chunk of chunks) {
    const words = await transcribeSingleChunkGroq(chunk.filePath, apiKey);
    for (const w of words) {
      allWords.push({
        word: w.word,
        start: Number((w.start + chunk.offsetSec).toFixed(3)),
        end: Number((w.end + chunk.offsetSec).toFixed(3)),
      });
    }
  }
  return allWords;
}

function formatTranscriptForLLM(words: WordTimestamp[], maxChars = 48000): string {
  if (words.length === 0) return '';
  const blocks: string[] = [];
  let blockStart = words[0].start;
  let buf: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    buf.push(w.word);
    const blockLen = w.end - blockStart;
    if (blockLen >= 10 || i === words.length - 1) {
      blocks.push(`[${blockStart.toFixed(1)}s - ${w.end.toFixed(1)}s] ${buf.join(' ')}`);
      buf = [];
      if (i + 1 < words.length) {
        blockStart = words[i + 1].start;
      }
    }
  }

  let joined = blocks.join('\n');
  if (joined.length > maxChars) {
    joined = joined.slice(0, maxChars) + '\n[...transcript truncated...]';
  }
  return joined;
}

function buildClipPrompt(
  videoTitle: string,
  channelName: string,
  durationSec: number,
  transcriptText: string,
  settings: AppSettings,
  desiredClips: number
): string {
  return `You are an elite viral YouTube Shorts producer and editor.
Analyze the timestamped transcript below and extract the ${desiredClips} highest-retention, most shareable standalone moments for YouTube Shorts.

VIDEO METADATA:
- Title: ${videoTitle}
- Channel: ${channelName}
- Total Duration: ${Math.round(durationSec)} seconds

STRICT RULES:
1. Return between 1 and ${desiredClips} non-overlapping clips.
2. Each clip duration MUST be between ${settings.minClipSeconds} and ${Math.min(58, settings.maxClipSeconds)} seconds (strictly under 59 seconds for YouTube Shorts!).
3. Every clip MUST start on a strong hook or complete sentence (never mid-sentence) and end cleanly on a punchline, revelation, or resolved thought.
4. Title must be punchy, curiosity-driven, under 85 characters, and end with #Shorts.
5. Description must be 2–3 engaging lines summarizing the takeaway with relevant hashtags including #Shorts.
6. Provide 5 to 8 lowercase hashtags without spaces (e.g. ["#shorts", "#podcast", "#mindset"]).
7. Score each clip's viral potential honestly from 1 to 100 based on hook strength, emotional spike, clarity, and standalone replay value.

Return ONLY valid JSON with this exact schema (no markdown fences, no commentary):
{
  "clips": [
    {
      "startSec": 12.4,
      "endSec": 54.8,
      "title": "Why 99% of People Miss This Simple Habit #Shorts",
      "hook": "The exact opening hook line",
      "description": "Short engaging description for YouTube Shorts.",
      "hashtags": ["#shorts", "#productivity", "#tips"],
      "viralScore": 88,
      "reason": "Strong contrarian opener with clear payoff."
    }
  ]
}

TIMESTAMPED TRANSCRIPT:
${transcriptText}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('AI response did not contain valid JSON');
  }
}

async function callGroqChat(
  prompt: string,
  apiKey: string,
  model: string
): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: model || 'llama-3.3-70b-versatile',
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You output strictly valid JSON matching the requested schema.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Groq LLM error (${res.status}): ${text.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

async function callGeminiChat(
  prompt: string,
  apiKey: string,
  model: string
): Promise<string> {
  const targetModel = model || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${text.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

function sanitizeCandidates(
  rawClips: unknown[],
  durationSec: number,
  settings: AppSettings,
  desiredClips: number
): ClipCandidate[] {
  const maxDur = Math.min(58, Math.max(15, settings.maxClipSeconds));
  const minDur = Math.max(10, Math.min(maxDur - 5, settings.minClipSeconds));

  const valid: ClipCandidate[] = [];

  for (const item of rawClips) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    let startSec = Number(obj.startSec);
    let endSec = Number(obj.endSec);

    if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) continue;
    startSec = Math.max(0, Math.min(startSec, Math.max(0, durationSec - minDur)));
    endSec = Math.min(durationSec, Math.max(startSec + minDur, endSec));
    if (endSec - startSec > maxDur) {
      endSec = startSec + maxDur;
    }
    if (endSec - startSec < 8) continue;

    // Avoid heavy overlap with already-picked clips
    const overlaps = valid.some(
      (v) => Math.min(v.endSec, endSec) - Math.max(v.startSec, startSec) > 5
    );
    if (overlaps) continue;

    let title = String(obj.title ?? 'Must-Watch Highlight #Shorts').trim();
    if (!/#shorts\b/i.test(title)) {
      title = `${title.slice(0, 88)} #Shorts`;
    }
    title = title.slice(0, 98);

    const rawTags = Array.isArray(obj.hashtags)
      ? obj.hashtags.map((t) => String(t).trim()).filter(Boolean)
      : ['#shorts'];
    const normalizedTags = Array.from(
      new Set([
        '#shorts',
        ...rawTags.map((t) => (t.startsWith('#') ? t : `#${t}`).replace(/\s+/g, '')),
      ])
    ).slice(0, 10);

    const viralScore = Math.max(
      1,
      Math.min(100, Math.round(Number(obj.viralScore ?? 80)))
    );

    valid.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      title,
      hook: String(obj.hook ?? '').trim().slice(0, 200),
      description: String(obj.description ?? title).trim().slice(0, 1500),
      hashtags: normalizedTags,
      viralScore,
      reason: String(obj.reason ?? 'High-engagement highlight').trim().slice(0, 300),
    });
  }

  return valid.sort((a, b) => b.viralScore - a.viralScore).slice(0, desiredClips);
}

/**
 * Local fallback heuristic when no AI API key is configured yet.
 * Selects evenly-spaced high-word-density speech windows so users can still test rendering immediately.
 */
function heuristicFallbackClips(
  words: WordTimestamp[],
  videoTitle: string,
  durationSec: number,
  settings: AppSettings,
  desiredClips: number
): ClipCandidate[] {
  const targetLen = Math.min(
    55,
    Math.max(settings.minClipSeconds, Math.round((settings.minClipSeconds + settings.maxClipSeconds) / 2))
  );
  const effectiveDuration = Math.max(durationSec, words.at(-1)?.end ?? targetLen);

  if (effectiveDuration <= targetLen + 5) {
    return [
      {
        startSec: 0,
        endSec: Number(Math.min(58, effectiveDuration).toFixed(2)),
        title: `${videoTitle.slice(0, 82)} #Shorts`,
        hook: words.slice(0, 10).map((w) => w.word).join(' '),
        description: `Highlight from "${videoTitle}"\n\n#shorts #clips`,
        hashtags: ['#shorts', '#clips', '#highlights'],
        viralScore: 76,
        reason: 'Full highlight segment (configure free Groq or Gemini API key for AI hook ranking).',
      },
    ];
  }

  const count = Math.min(desiredClips, Math.max(1, Math.floor(effectiveDuration / (targetLen + 5))));
  const candidates: ClipCandidate[] = [];
  const usable = effectiveDuration - targetLen;

  for (let i = 0; i < count; i++) {
    const startSec = Number(((usable * (i + 0.5)) / count).toFixed(2));
    const endSec = Number(Math.min(effectiveDuration, startSec + targetLen).toFixed(2));
    const snippet = words
      .filter((w) => w.start >= startSec && w.start <= startSec + 8)
      .map((w) => w.word)
      .join(' ');
    candidates.push({
      startSec,
      endSec,
      title: `${videoTitle.slice(0, 74)} (Part ${i + 1}) #Shorts`,
      hook: snippet || `Highlight #${i + 1}`,
      description: `Top moment from "${videoTitle}".\n\n#shorts #highlights`,
      hashtags: ['#shorts', '#highlights', '#viral'],
      viralScore: 74 - i * 2,
      reason: 'Speech-density fallback window (add a free Groq or Gemini API key in Settings for AI selection).',
    });
  }
  return candidates;
}

export async function selectViralClips(
  words: WordTimestamp[],
  meta: { title: string; channel: string; duration: number },
  settings: AppSettings,
  desiredClips: number
): Promise<{ clips: ClipCandidate[]; providerUsed: string }> {
  const hasGroq = Boolean(settings.groqApiKey.trim());
  const hasGemini = Boolean(settings.geminiApiKey.trim());
  const transcriptText = formatTranscriptForLLM(words);

  if (!transcriptText || (!hasGroq && !hasGemini)) {
    return {
      clips: heuristicFallbackClips(words, meta.title, meta.duration, settings, desiredClips),
      providerUsed: 'local-fallback',
    };
  }

  const prompt = buildClipPrompt(
    meta.title,
    meta.channel,
    meta.duration,
    transcriptText,
    settings,
    desiredClips
  );

  const tryProviders: Array<'groq' | 'gemini'> = [];
  if (settings.aiProvider === 'groq') {
    if (hasGroq) tryProviders.push('groq');
    if (hasGemini) tryProviders.push('gemini');
  } else if (settings.aiProvider === 'gemini') {
    if (hasGemini) tryProviders.push('gemini');
    if (hasGroq) tryProviders.push('groq');
  } else {
    if (hasGemini) tryProviders.push('gemini');
    if (hasGroq) tryProviders.push('groq');
  }

  let lastError: Error | null = null;
  for (const provider of tryProviders) {
    try {
      const raw =
        provider === 'groq'
          ? await callGroqChat(prompt, settings.groqApiKey.trim(), settings.groqModel)
          : await callGeminiChat(prompt, settings.geminiApiKey.trim(), settings.geminiModel);

      const parsed = extractJsonObject(raw);
      const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];
      const sanitized = sanitizeCandidates(rawClips, meta.duration, settings, desiredClips);
      if (sanitized.length > 0) {
        return { clips: sanitized, providerUsed: provider };
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // Fallback gracefully so a transient AI error doesn't waste the downloaded video
  if (lastError) {
    console.warn('[AutoClip AI] Provider failed, falling back:', lastError.message);
  }
  return {
    clips: heuristicFallbackClips(words, meta.title, meta.duration, settings, desiredClips),
    providerUsed: 'local-fallback',
  };
}

export async function enrichClipsAiSegments(
  segments: Array<{
    startSec: number;
    endSec: number;
    durationSec: number;
    transcript: string;
  }>,
  meta: { title: string; channel: string; duration: number },
  settings: AppSettings,
  desiredClips: number
): Promise<{ clips: ClipCandidate[]; providerUsed: string }> {
  const usableSegments = segments
    .filter((s) => s.endSec - s.startSec >= 10 && s.endSec - s.startSec <= 59)
    .slice(0, 15);

  if (usableSegments.length === 0) {
    return { clips: [], providerUsed: 'clipsai-local' };
  }

  const localFallback = (): ClipCandidate[] =>
    usableSegments.slice(0, desiredClips).map((seg, i) => {
      const firstLine = seg.transcript.split(/[.!?]/)[0]?.trim() || meta.title;
      const shortTitle =
        firstLine.length > 18
          ? `${firstLine.slice(0, 82)} #Shorts`
          : `${meta.title.slice(0, 74)} (Clip ${i + 1}) #Shorts`;
      return {
        startSec: seg.startSec,
        endSec: Math.min(seg.startSec + 58, seg.endSec),
        title: shortTitle,
        hook: firstLine.slice(0, 160),
        description: `${seg.transcript.slice(0, 260)}\n\nFrom: ${meta.title}\n#shorts #clips`,
        hashtags: ['#shorts', '#clips', '#highlights'],
        viralScore: Math.max(70, 86 - i * 3),
        reason: 'Segmented locally by ClipsAI TextTiling topic-boundary detector.',
      };
    });

  const hasGroq = Boolean(settings.groqApiKey.trim());
  const hasGemini = Boolean(settings.geminiApiKey.trim());

  if (settings.clippingEngine === 'clipsai' || (!hasGroq && !hasGemini)) {
    return { clips: localFallback(), providerUsed: 'clipsai-local' };
  }

  const segListText = usableSegments
    .map(
      (s, i) =>
        `[Candidate ${i}] (${s.startSec.toFixed(1)}s - ${s.endSec.toFixed(1)}s, ${Math.round(s.durationSec)}s): ${s.transcript.slice(0, 700)}`
    )
    .join('\n\n');

  const prompt = `You are a viral YouTube Shorts producer.
ClipsAI already extracted these semantically complete candidate segments from "${meta.title}" by ${meta.channel}.
Pick the best ${desiredClips} candidates, keep their exact startSec and endSec, rank their viralScore (1-100), and write click-worthy YouTube Shorts SEO titles (under 85 chars ending in #Shorts), hooks, descriptions, and 5-8 hashtags.

Return ONLY valid JSON:
{
  "clips": [
    {
      "startSec": 10.0,
      "endSec": 48.0,
      "title": "Punchy Title #Shorts",
      "hook": "Opening hook line",
      "description": "2-line engaging Shorts description with hashtags",
      "hashtags": ["#shorts", "#topic"],
      "viralScore": 89,
      "reason": "Why this ClipsAI segment will perform well"
    }
  ]
}

CANDIDATE SEGMENTS:
${segListText}`;

  const tryProviders: Array<'groq' | 'gemini'> = [];
  if (settings.aiProvider === 'groq') {
    if (hasGroq) tryProviders.push('groq');
    if (hasGemini) tryProviders.push('gemini');
  } else {
    if (hasGemini) tryProviders.push('gemini');
    if (hasGroq) tryProviders.push('groq');
  }

  for (const provider of tryProviders) {
    try {
      const raw =
        provider === 'groq'
          ? await callGroqChat(prompt, settings.groqApiKey.trim(), settings.groqModel)
          : await callGeminiChat(prompt, settings.geminiApiKey.trim(), settings.geminiModel);
      const parsed = extractJsonObject(raw);
      const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];
      const sanitized = sanitizeCandidates(rawClips, meta.duration, settings, desiredClips);
      if (sanitized.length > 0) {
        return { clips: sanitized, providerUsed: `clipsai+${provider}` };
      }
    } catch (err) {
      console.warn('[AutoClip Hybrid AI] Enrichment failed:', err);
    }
  }

  return { clips: localFallback(), providerUsed: 'clipsai-local' };
}

export async function testAiProvider(
  provider: 'groq' | 'gemini',
  apiKey: string,
  model?: string
): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) {
    return { ok: false, message: 'API key is empty.' };
  }
  try {
    if (provider === 'groq') {
      const out = await callGroqChat(
        'Reply with JSON: {"status":"ok"}',
        apiKey.trim(),
        model || 'llama-3.3-70b-versatile'
      );
      return { ok: true, message: `Groq connected successfully (${out.slice(0, 60)})` };
    } else {
      const out = await callGeminiChat(
        'Reply with JSON: {"status":"ok"}',
        apiKey.trim(),
        model || 'gemini-2.5-flash'
      );
      return { ok: true, message: `Gemini connected successfully (${out.slice(0, 60)})` };
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
