import type { CaptionPreset, WordTimestamp } from '../types.js';

interface CaptionGroup {
  words: WordTimestamp[];
  start: number;
  end: number;
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Math.floor(clamped % 60);
  const centis = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, ' ');
}

function groupWords(words: WordTimestamp[]): CaptionGroup[] {
  const groups: CaptionGroup[] = [];
  let current: WordTimestamp[] = [];
  let charCount = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = current[current.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const prevEndsSentence = prev ? /[.!?]$/.test(prev.word) : false;

    const shouldBreak =
      current.length >= 3 ||
      (current.length >= 2 && charCount + w.word.length > 16) ||
      gap > 0.45 ||
      prevEndsSentence;

    if (shouldBreak && current.length > 0) {
      groups.push({
        words: current,
        start: current[0].start,
        end: current[current.length - 1].end,
      });
      current = [];
      charCount = 0;
    }

    current.push(w);
    charCount += w.word.length + 1;
  }

  if (current.length > 0) {
    groups.push({
      words: current,
      start: current[0].start,
      end: current[current.length - 1].end,
    });
  }

  return groups;
}

interface PresetPalette {
  baseColor: string;      // ASS &HAABBGGRR
  highlightColor: string; // ASS &HAABBGGRR
  outlineColor: string;
  backColor: string;
  uppercase: boolean;
  fontName: string;
}

const PRESETS: Record<Exclude<CaptionPreset, 'off'>, PresetPalette> = {
  hormozi: {
    baseColor: '&H00FFFFFF',      // Crisp white
    highlightColor: '&H0015CCFA', // Vibrant gold/yellow (#FACC15 in BGR)
    outlineColor: '&H00000000',   // Solid black border
    backColor: '&H80000000',      // Soft drop shadow
    uppercase: true,
    fontName: 'Arial Black',
  },
  neon_mint: {
    baseColor: '&H00FFFFFF',
    highlightColor: '&H0080DE4A', // Electric mint (#4ADE80 in BGR)
    outlineColor: '&H00000000',
    backColor: '&H80000000',
    uppercase: true,
    fontName: 'Arial Black',
  },
  clean_white: {
    baseColor: '&H00D4D4D8',      // Soft zinc
    highlightColor: '&H00FFFFFF', // Pure white active word
    outlineColor: '&H0009090B',
    backColor: '&H90000000',
    uppercase: false,
    fontName: 'Segoe UI',
  },
};

/**
 * Generates an ASS subtitle file with word-by-word active karaoke highlighting,
 * positioned inside the YouTube Shorts vertical safe zone (1080x1920).
 */
export function generateWordByWordAss(
  allWords: WordTimestamp[],
  clipStartSec: number,
  clipEndSec: number,
  preset: CaptionPreset,
  fontSize = 72
): string | null {
  if (preset === 'off') return null;

  const clipWords = allWords
    .filter((w) => w.end > clipStartSec && w.start < clipEndSec)
    .map((w) => ({
      word: w.word.trim(),
      start: Math.max(0, w.start - clipStartSec),
      end: Math.max(0.05, Math.min(clipEndSec - clipStartSec, w.end - clipStartSec)),
    }))
    .filter((w) => w.word.length > 0 && w.end > w.start);

  if (clipWords.length === 0) return null;

  const palette = PRESETS[preset];
  const groups = groupWords(clipWords);
  const clampedFontSize = Math.max(40, Math.min(110, Math.round(fontSize)));

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Viral,${palette.fontName},${clampedFontSize},${palette.baseColor},${palette.highlightColor},${palette.outlineColor},${palette.backColor},-1,0,0,0,100,100,1,0,1,7,3,2,70,70,420,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];

  for (const group of groups) {
    for (let activeIdx = 0; activeIdx < group.words.length; activeIdx++) {
      const activeWord = group.words[activeIdx];
      const nextWord = group.words[activeIdx + 1];
      const eventStart = activeWord.start;
      const eventEnd = nextWord
        ? Math.max(activeWord.end, Math.min(nextWord.start, activeWord.end + 0.15))
        : activeWord.end;

      if (eventEnd <= eventStart) continue;

      const renderedTokens = group.words.map((w, idx) => {
        const display = escapeAssText(
          palette.uppercase ? w.word.toUpperCase() : w.word
        );
        if (idx === activeIdx) {
          return `{\\c${palette.highlightColor}\\fscx110\\fscy110\\t(0,90,\\fscx100\\fscy100)}${display}{\\r}`;
        }
        return display;
      });

      const text = renderedTokens.join(' ');
      lines.push(
        `Dialogue: 0,${formatAssTime(eventStart)},${formatAssTime(eventEnd)},Viral,,0,0,0,,${text}`
      );
    }
  }

  return header + lines.join('\n') + '\n';
}
