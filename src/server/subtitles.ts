import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  ChannelBadge,
  ChannelBadgePlatform,
  ChristmasEmojiKey,
  SubtitleBlock,
  SubtitleStyleId,
  SubtitleTranscriptionResult,
  SubtitleWord,
  VideoAspectRatio,
} from '../types.ts';

const execFileAsync = promisify(execFile);

const SUBTITLE_WORK_DIR = path.resolve('/tmp/creatorhub_subtitles');
fs.mkdirSync(SUBTITLE_WORK_DIR, { recursive: true });

export const GENERATED_CLIPS_DIR = path.resolve('/tmp/creatorhub_clips');
fs.mkdirSync(GENERATED_CLIPS_DIR, { recursive: true });

const SAFE_CLIP_KEY_REGEX = /^[a-zA-Z0-9_-]{8,96}\.mp4$/;

export function resolveGeneratedClipPath(clipKey: string | null | undefined): string | null {
  if (!clipKey || !SAFE_CLIP_KEY_REGEX.test(clipKey)) return null;
  const candidate = path.resolve(GENERATED_CLIPS_DIR, clipKey);
  if (!candidate.startsWith(GENERATED_CLIPS_DIR + path.sep)) return null;
  return candidate;
}

let cachedAi: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error(
      'Falta GEMINI_API_KEY en el servidor para transcribir el audio automáticamente.',
    );
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

const CHRISTMAS_EMOJI_KEYS: ChristmasEmojiKey[] = [
  'snowflake',
  'santa',
  'star',
  'heart',
  'tree',
  'gift',
];

// Vibrant high-contrast SVG artwork for the 6 Christmas emojis so FFmpeg librsvg renders crisp full-color overlays
const CHRISTMAS_EMOJI_SVGS: Record<ChristmasEmojiKey, string> = {
  snowflake: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <g fill="none" stroke="#E0F7FF" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
    <path d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101" stroke="#0B3D5E" stroke-width="16"/>
    <path d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101" stroke="#38BDF8" stroke-width="10"/>
    <path d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101" stroke="#FFFFFF" stroke-width="4.5"/>
    <path d="M50 24l14 12 14-12M50 104l14-12 14 12M24 50l12 14-12 14M104 50l-12 14 12 14" stroke="#E0F7FF" stroke-width="6"/>
  </g>
  <circle cx="64" cy="64" r="10" fill="#FFFFFF" stroke="#38BDF8" stroke-width="4"/>
</svg>`,
  santa: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <circle cx="64" cy="70" r="36" fill="#FFD1A9" stroke="#18181B" stroke-width="5"/>
  <path d="M26 56C28 24 56 12 92 22c12 4 18 16 14 28l-8 4-72 2z" fill="#EF4444" stroke="#18181B" stroke-width="5" stroke-linejoin="round"/>
  <circle cx="106" cy="48" r="11" fill="#FFFFFF" stroke="#18181B" stroke-width="4"/>
  <rect x="22" y="46" width="84" height="16" rx="8" fill="#FFFFFF" stroke="#18181B" stroke-width="4"/>
  <path d="M28 74c0 24 14 42 36 42s36-18 36-42c-10 8-22 10-36 10s-26-2-36-10z" fill="#FFFFFF" stroke="#18181B" stroke-width="4.5"/>
  <circle cx="51" cy="70" r="4.5" fill="#18181B"/>
  <circle cx="77" cy="70" r="4.5" fill="#18181B"/>
  <ellipse cx="64" cy="79" rx="7" ry="5" fill="#F87171"/>
  <path d="M44 86c8 7 32 7 40 0" fill="none" stroke="#E4E4E7" stroke-width="6" stroke-linecap="round"/>
</svg>`,
  star: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <polygon points="64,10 80,45 118,50 90,76 97,114 64,95 31,114 38,76 10,50 48,45" fill="#FFD600" stroke="#18181B" stroke-width="6" stroke-linejoin="round"/>
  <polygon points="64,22 76,49 105,53 84,72 89,101 64,87 39,101 44,72 23,53 52,49" fill="#FFF176"/>
  <circle cx="56" cy="54" r="6" fill="#FFFFFF" opacity="0.85"/>
</svg>`,
  heart: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <path d="M64 112S14 82 14 46c0-18 14-31 30-31 10 0 17 5 20 12 3-7 10-12 20-12 16 0 30 13 30 31 0 36-50 66-50 66z" fill="#FF1744" stroke="#18181B" stroke-width="6" stroke-linejoin="round"/>
  <path d="M36 36c-6 5-8 14-6 21" fill="none" stroke="#FF8A80" stroke-width="7" stroke-linecap="round"/>
</svg>`,
  tree: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="54" y="96" width="20" height="22" rx="4" fill="#92400E" stroke="#18181B" stroke-width="5"/>
  <polygon points="64,18 22,98 106,98" fill="#00C853" stroke="#18181B" stroke-width="6" stroke-linejoin="round"/>
  <polygon points="64,18 32,74 96,74" fill="#00E676" stroke="#18181B" stroke-width="5" stroke-linejoin="round"/>
  <polygon points="64,6 69,18 82,19 72,27 75,39 64,32 53,39 56,27 46,19 59,18" fill="#FFD600" stroke="#18181B" stroke-width="3.5" stroke-linejoin="round"/>
  <circle cx="52" cy="60" r="6" fill="#FF1744"/>
  <circle cx="76" cy="64" r="6" fill="#FFD600"/>
  <circle cx="46" cy="84" r="6" fill="#38BDF8"/>
  <circle cx="74" cy="86" r="6" fill="#FF1744"/>
  <circle cx="62" cy="76" r="5" fill="#FFFFFF"/>
</svg>`,
  gift: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="20" y="54" width="88" height="60" rx="8" fill="#EF4444" stroke="#18181B" stroke-width="6"/>
  <rect x="14" y="38" width="100" height="20" rx="6" fill="#DC2626" stroke="#18181B" stroke-width="6"/>
  <rect x="56" y="38" width="16" height="76" fill="#FFD600" stroke="#18181B" stroke-width="4"/>
  <path d="M64 38C46 38 34 28 38 18c4-9 18-6 26 14 8-20 22-23 26-14 4 10-8 20-26 20z" fill="#FFD600" stroke="#18181B" stroke-width="5" stroke-linejoin="round"/>
</svg>`,
};

const BUNDLED_FONTS_DIR = path.resolve(process.cwd(), 'src/server/fonts');

function buildAssFilterClause(assPath: string): string {
  const escapedAss = escapeFilterPath(assPath);
  if (fs.existsSync(BUNDLED_FONTS_DIR)) {
    const escapedFontsDir = escapeFilterPath(BUNDLED_FONTS_DIR);
    return `ass='${escapedAss}':fontsdir='${escapedFontsDir}'`;
  }
  return `ass='${escapedAss}'`;
}

async function ensureEmojiSvgAssets(): Promise<Record<ChristmasEmojiKey, string>> {
  const dir = path.join(SUBTITLE_WORK_DIR, 'emoji_svgs');
  await fsPromises.mkdir(dir, { recursive: true });
  const paths = {} as Record<ChristmasEmojiKey, string>;
  for (const key of CHRISTMAS_EMOJI_KEYS) {
    const filePath = path.join(dir, `${key}.svg`);
    if (!fs.existsSync(filePath)) {
      await fsPromises.writeFile(filePath, CHRISTMAS_EMOJI_SVGS[key], 'utf8');
    }
    paths[key] = filePath;
  }
  return paths;
}

async function ensureEmojiPngAssets(
  sizePx: number,
): Promise<Record<ChristmasEmojiKey, string>> {
  const safeSize = Math.max(48, Math.min(180, Math.round(sizePx / 2) * 2));
  const svgAssets = await ensureEmojiSvgAssets();
  const dir = path.join(SUBTITLE_WORK_DIR, `emoji_pngs_${safeSize}`);
  await fsPromises.mkdir(dir, { recursive: true });
  const paths = {} as Record<ChristmasEmojiKey, string>;
  await Promise.all(
    CHRISTMAS_EMOJI_KEYS.map(async (key) => {
      const pngPath = path.join(dir, `${key}.png`);
      if (!fs.existsSync(pngPath)) {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-i',
            svgAssets[key],
            '-vf',
            `scale=${safeSize}:${safeSize}:flags=lanczos,format=rgba`,
            '-frames:v',
            '1',
            pngPath,
          ],
          { maxBuffer: 4 * 1024 * 1024, timeout: 15_000 },
        );
      }
      paths[key] = pngPath;
    }),
  );
  return paths;
}

export interface VideoProbeInfo {
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

export async function probeVideoFile(videoPath: string): Promise<VideoProbeInfo> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_streams',
    '-show_format',
    videoPath,
  ]);
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      rotation?: string | number;
      side_data_list?: Array<{ rotation?: number }>;
      tags?: { rotate?: string };
    }>;
    format?: { duration?: string };
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const hasAudio = streams.some((s) => s.codec_type === 'audio');

  let width = Number(videoStream?.width ?? 1080) || 1080;
  let height = Number(videoStream?.height ?? 1920) || 1920;

  // Handle rotated vertical phone clips (90 / -90 / 270 deg)
  const rawRot =
    videoStream?.tags?.rotate ??
    videoStream?.side_data_list?.find((d) => typeof d.rotation === 'number')
      ?.rotation ??
    0;
  const rotAbs = Math.abs(Number(rawRot)) % 180;
  if (rotAbs === 90) {
    const tmp = width;
    width = height;
    height = tmp;
  }

  const durationSec = Math.max(0.5, Number(parsed.format?.duration ?? 0) || 10);
  return { width, height, durationSec, hasAudio };
}

function pickChristmasEmojiForBlock(
  words: SubtitleWord[],
  index: number,
): ChristmasEmojiKey {
  const joined = words
    .map((w) => w.word.toLowerCase())
    .join(' ');
  if (/nieve|fr[ií]o|hielo|invierno|congel/.test(joined)) return 'snowflake';
  if (/pap[aá]|santa|noel|navidad|nochebuena/.test(joined)) return 'santa';
  if (/estrella|brilla|top|mejor|incre[ií]ble|viral|oro/.test(joined)) return 'star';
  if (/amor|coraz[oó]n|quiero|ama|familia|feliz/.test(joined)) return 'heart';
  if (/[aá]rbol|pino|casa|fiesta|diciembre/.test(joined)) return 'tree';
  if (/regalo|dinero|premio|sorpresa|gratis|ganar/.test(joined)) return 'gift';
  return CHRISTMAS_EMOJI_KEYS[index % CHRISTMAS_EMOJI_KEYS.length];
}

export function groupWordsIntoBlocks(
  words: SubtitleWord[],
  maxWordsPerBlock = 3,
): SubtitleBlock[] {
  const cleanWords = words
    .map((w) => ({
      word: w.word.trim(),
      startSec: Math.max(0, Number(w.startSec) || 0),
      endSec: Math.max(0, Number(w.endSec) || 0),
    }))
    .filter((w) => w.word.length > 0);

  if (cleanWords.length === 0) return [];

  // Guarantee monotonically increasing non-zero word durations
  for (let i = 0; i < cleanWords.length; i++) {
    const cur = cleanWords[i];
    if (i > 0 && cur.startSec < cleanWords[i - 1].startSec) {
      cur.startSec = cleanWords[i - 1].endSec;
    }
    if (cur.endSec <= cur.startSec) {
      const nextStart = cleanWords[i + 1]?.startSec;
      cur.endSec =
        nextStart && nextStart > cur.startSec
          ? Math.min(cur.startSec + 0.35, nextStart)
          : cur.startSec + 0.28;
    }
  }

  const blocks: SubtitleBlock[] = [];
  let bucket: SubtitleWord[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const idx = blocks.length;
    blocks.push({
      id: `blk-${idx + 1}`,
      startSec: bucket[0].startSec,
      endSec: bucket[bucket.length - 1].endSec,
      words: bucket,
      emoji: pickChristmasEmojiForBlock(bucket, idx),
    });
    bucket = [];
  };

  for (let i = 0; i < cleanWords.length; i++) {
    const w = cleanWords[i];
    const prev = bucket[bucket.length - 1];
    const gap = prev ? w.startSec - prev.endSec : 0;
    const prevEndedSentence = prev ? /[.!?]$/.test(prev.word) : false;

    if (
      bucket.length >= maxWordsPerBlock ||
      (bucket.length >= 2 && (gap > 0.45 || prevEndedSentence))
    ) {
      flush();
    }
    bucket.push(w);
  }
  flush();

  return blocks;
}

function alignPlainTextToDuration(
  plainText: string,
  durationSec: number,
): SubtitleWord[] {
  const tokens = plainText
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const weights = tokens.map((t) => Math.max(2, t.replace(/[^a-zA-Záéíóúñü0-9]/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const usableStart = Math.min(0.15, durationSec * 0.03);
  const usableSpan = Math.max(0.5, durationSec - usableStart * 2);

  let cursor = usableStart;
  return tokens.map((word, idx) => {
    const slice = (weights[idx] / totalWeight) * usableSpan;
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number(Math.min(durationSec, cursor + slice).toFixed(3));
    cursor += slice;
    return { word, startSec, endSec };
  });
}

export function alignPlainTextToBlocks(
  plainText: string,
  durationSec: number,
  maxWordsPerBlock = 3,
): SubtitleBlock[] {
  const words = alignPlainTextToDuration(plainText, Math.max(2, durationSec));
  return groupWordsIntoBlocks(words, maxWordsPerBlock);
}

function parseWordsFromJsonText(
  rawText: string | undefined,
  durationSec: number,
): SubtitleWord[] {
  if (!rawText) return [];
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as {
      words?: Array<{ word?: string; startSec?: number; endSec?: number }>;
    };
    if (!Array.isArray(parsed.words)) return [];
    return parsed.words
      .filter((w) => typeof w.word === 'string' && w.word.trim().length > 0)
      .map((w) => ({
        word: w.word!.trim(),
        startSec: Math.max(0, Math.min(durationSec, Number(w.startSec ?? 0) || 0)),
        endSec: Math.max(0, Math.min(durationSec, Number(w.endSec ?? 0) || 0)),
      }));
  } catch {
    return [];
  }
}

async function transcribeAudioSegmentWords(params: {
  audioPath: string;
  durationSec: number;
  offsetSec: number;
  ai: GoogleGenAI;
}): Promise<SubtitleWord[]> {
  const audioBytes = await fsPromises.readFile(params.audioPath);
  const audioPart = {
    inlineData: {
      mimeType: 'audio/mp3',
      data: audioBytes.toString('base64'),
    },
  };

  const wordSchema = {
    type: Type.OBJECT,
    properties: {
      words: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            startSec: { type: Type.NUMBER },
            endSec: { type: Type.NUMBER },
          },
          required: ['word', 'startSec', 'endSec'],
        },
      },
    },
    required: ['words'],
  };

  const timestampPrompt =
    `Transcribe este audio palabra por palabra en el idioma original (duración total de este tramo: ${params.durationSec.toFixed(2)} segundos). ` +
    `Devuelve JSON estricto con el array "words", donde cada objeto tiene "word" (una sola palabra, conservando tildes y puntuación natural), ` +
    `"startSec" (segundo exacto de inicio con decimales desde 0) y "endSec" (segundo exacto de fin con decimales), estrictamente sincronizados con la voz.`;

  let words: SubtitleWord[] = [];

  // Primary path: gemini-3.5-transcribe with tight timeout so chunks never hang
  try {
    const transcribeRes = await params.ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: { parts: [audioPart, { text: timestampPrompt }] },
      config: {
        responseMimeType: 'application/json',
        responseSchema: wordSchema,
        abortSignal: AbortSignal.timeout(32_000),
      },
    });
    words = parseWordsFromJsonText(transcribeRes.text, params.durationSec);
  } catch (primaryErr) {
    console.warn(
      'gemini-3.5-transcribe structured JSON attempt fell back:',
      primaryErr instanceof Error ? primaryErr.message : primaryErr,
    );
  }

  // Fallback 1: plain transcript + fast timestamp alignment
  if (words.length === 0) {
    let verbatimTranscript = '';
    try {
      const plainRes = await params.ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            audioPart,
            {
              text: 'Transcribe literalmente todo lo que se dice en este audio en su idioma original, sin comentarios extra.',
            },
          ],
        },
        config: {
          abortSignal: AbortSignal.timeout(25_000),
        },
      });
      verbatimTranscript = (plainRes.text ?? '').trim();
    } catch (plainErr) {
      console.warn(
        'gemini-3.5-transcribe plain attempt failed:',
        plainErr instanceof Error ? plainErr.message : plainErr,
      );
    }

    if (verbatimTranscript) {
      words = alignPlainTextToDuration(verbatimTranscript, params.durationSec);
    } else {
      for (const alignModel of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
        try {
          const alignRes = await params.ai.models.generateContent({
            model: alignModel,
            contents: {
              parts: [audioPart, { text: timestampPrompt }],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: wordSchema,
              abortSignal: AbortSignal.timeout(28_000),
            },
          });
          words = parseWordsFromJsonText(alignRes.text, params.durationSec);
          if (words.length > 0) break;
        } catch (alignErr) {
          console.warn(
            `${alignModel} word alignment failed:`,
            alignErr instanceof Error ? alignErr.message : alignErr,
          );
        }
      }
    }
  }

  // Shift timestamps by the chunk offset in the source video
  return words.map((w) => ({
    word: w.word,
    startSec: Number((w.startSec + params.offsetSec).toFixed(3)),
    endSec: Number((w.endSec + params.offsetSec).toFixed(3)),
  }));
}

export async function transcribeVideoAudioWordByWord(
  videoPath: string,
): Promise<SubtitleTranscriptionResult> {
  const probe = await probeVideoFile(videoPath);
  if (!probe.hasAudio) {
    throw new Error(
      'Este vídeo no contiene pista de audio para transcribir subtítulos.',
    );
  }

  const ai = getGeminiClient();
  const totalSec = Math.max(1, probe.durationSec);
  const CHUNK_SEC = 120; // 2-minute compact segments keep word-level JSON under token limits and respond fast
  const MAX_CHUNKS = 3; // Up to 3 peak windows sampled across long VODs without timing out

  const segmentPlans: Array<{ startSec: number; durationSec: number }> = [];
  if (totalSec <= CHUNK_SEC + 20) {
    segmentPlans.push({ startSec: 0, durationSec: totalSec });
  } else if (totalSec <= CHUNK_SEC * MAX_CHUNKS) {
    for (let s = 0; s < totalSec; s += CHUNK_SEC) {
      const dur = Math.min(CHUNK_SEC, totalSec - s);
      if (dur >= 4) segmentPlans.push({ startSec: s, durationSec: dur });
    }
  } else {
    // Long downloaded VOD: sample beginning, middle, and late peak windows
    const maxStart = Math.max(0, totalSec - CHUNK_SEC);
    const starts = [0, Math.round(maxStart * 0.42), Math.round(maxStart * 0.82)];
    for (const s of starts) {
      segmentPlans.push({ startSec: s, durationSec: CHUNK_SEC });
    }
  }

  const segmentWordLists = await Promise.all(
    segmentPlans.map(async (seg) => {
      const audioPath = path.join(
        SUBTITLE_WORK_DIR,
        `audio_${crypto.randomUUID()}.mp3`,
      );
      try {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-ss',
            seg.startSec.toFixed(2),
            '-i',
            videoPath,
            '-t',
            seg.durationSec.toFixed(2),
            '-map',
            '0:a:0?',
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-b:a',
            '24k',
            audioPath,
          ],
          { maxBuffer: 12 * 1024 * 1024, timeout: 45_000 },
        );

        const stat = await fsPromises.stat(audioPath);
        if (stat.size < 1024) return [];

        return await transcribeAudioSegmentWords({
          audioPath,
          durationSec: seg.durationSec,
          offsetSec: seg.startSec,
          ai,
        });
      } catch (segErr) {
        console.warn(
          `Audio segment ${seg.startSec}s transcription skipped:`,
          segErr instanceof Error ? segErr.message : segErr,
        );
        return [];
      } finally {
        await fsPromises.unlink(audioPath).catch(() => {});
      }
    }),
  );

  const allWords: SubtitleWord[] = segmentWordLists.flat();
  allWords.sort((a, b) => a.startSec - b.startSec);

  if (allWords.length === 0) {
    throw new Error(
      'No se detectó voz hablada en el audio del vídeo. Comprueba que tenga voz audible o inténtalo con otro archivo.',
    );
  }

  const blocks = groupWordsIntoBlocks(allWords, 3);
  return {
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    words: allWords,
    blocks,
  };
}

// ---------- ASS Subtitle Generation + FFmpeg Burn-in ----------

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100));
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, ' ');
}

function formatBlockWithLineBreak(
  words: SubtitleWord[],
  activeIndex: number,
  renderWord: (wordText: string, index: number, isActive: boolean) => string,
  preferTwoLines: boolean,
  preserveCase = false,
): string {
  const splitAt =
    preferTwoLines && words.length >= 3
      ? Math.ceil(words.length / 2)
      : words.length >= 4
        ? Math.ceil(words.length / 2)
        : -1;

  const rendered = words.map((w, idx) =>
    renderWord(
      escapeAssText(preserveCase ? w.word : w.word.toUpperCase()),
      idx,
      idx === activeIndex,
    ),
  );

  if (splitAt > 0 && splitAt < rendered.length) {
    return `${rendered.slice(0, splitAt).join(' ')}\\N${rendered.slice(splitAt).join(' ')}`;
  }
  return rendered.join(' ');
}

const CHRISTMAS_ASS_COLORS = [
  '&H0000D6FF&', // #FFD600 yellow (ASS uses BGR)
  '&H0076E600&', // #00E676 bright green
  '&H004417FF&', // #FF1744 vivid red
];

function wrapTitleLines(raw: string, maxCharsPerLine = 26): string {
  // Strip variation selectors/complex unicode that ASS Linux fonts miss, keep clean readable text
  const clean = raw
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\uFE0F/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 68);
  if (!clean) return '';
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxCharsPerLine) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= 2) break;
    }
  }
  if (current && lines.length < 2) {
    lines.push(current);
  }
  return lines.map((l) => escapeAssText(l)).join('\\N');
}

function buildAssContent(params: {
  style: Exclude<SubtitleStyleId, 'none'>;
  blocks: SubtitleBlock[];
  width: number;
  height: number;
  titleBannerText?: string;
  squareInVertical?: boolean;
}): { assText: string; emojiAnchorY: number } {
  const {
    style,
    blocks,
    width,
    height,
    titleBannerText,
    squareInVertical = false,
  } = params;
  const isSquare =
    !squareInVertical &&
    Math.abs(width - height) / Math.max(width, height, 1) <= 0.12;
  const isVertical = !squareInVertical && !isSquare && height > width;
  const baseFontSize = Math.round(
    squareInVertical
      ? Math.max(44, width * 0.064)
      : isSquare
        ? Math.max(52, width * 0.068)
        : isVertical
          ? Math.max(54, width * 0.082)
          : Math.max(46, height * 0.085),
  );
  const compactFontSize = Math.round(baseFontSize * 0.86);
  const titleFontSize = Math.round(
    squareInVertical
      ? Math.max(28, width * 0.042)
      : isSquare
        ? Math.max(28, width * 0.042)
        : isVertical
          ? Math.max(30, width * 0.048)
          : Math.max(28, height * 0.048),
  );
  // In 1:1-inside-9:16 mode: top bar 0..16.9%, 1:1 video 16.9%..73.1%, bottom bar 73.1%..100%.
  // Keep title in the top bar and subtitles + logo cleanly in the bottom bar so NOTHING covers the video.
  const posX = Math.round(width / 2);
  const posY = squareInVertical
    ? Math.round(height * 0.815)
    : style === 'podcast_editorial' || style === 'podcast_studio'
      ? Math.round(height * 0.58)
      : Math.round(height * 0.5);
  const titlePosY = squareInVertical
    ? Math.round(height * 0.125)
    : Math.round(height * 0.165);

  // Position Christmas emoji directly above the subtitle block (below the 1:1 edge in squareInVertical)
  const emojiAnchorY = squareInVertical
    ? Math.round(height * 0.755)
    : Math.max(
        Math.round(height * 0.14),
        Math.round(posY - baseFontSize * 2.05),
      );

  // Exact static TTF font families bundled in src/server/fonts so libass NEVER falls back or shifts glyphs
  const isNunitoStyle = style === 'neon_green' || style === 'lyrics_karaoke';
  const strokeSize = isNunitoStyle || style === 'lyrics_apple'
    ? Math.max(3, Math.round(baseFontSize * 0.055))
    : Math.max(5, Math.round(baseFontSize * 0.11));
  const shadowSize = isNunitoStyle
    ? 0
    : Math.max(3, Math.round(baseFontSize * 0.065));

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: TitleBox,Montserrat Black,${titleFontSize},&H00111111,&H00111111,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,0,0,3,16,0,5,36,36,36,1`,
  ];

  if (style === 'hormozi_cyan') {
    lines.push(
      `Style: Base,Montserrat Black,${baseFontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,0,0,0,0,100,100,1,0,1,${strokeSize},${shadowSize},5,40,40,40,1`,
    );
  } else if (style === 'neon_green') {
    const glowBord = Math.max(10, Math.round(baseFontSize * 0.22));
    lines.push(
      `Style: NeonHalo,Nunito Black,${baseFontSize},&H4014FF39,&H4014FF39,&H2541FF00,&H00000000,0,0,0,0,100,100,2,0,1,${glowBord},0,5,40,40,40,1`,
    );
    lines.push(
      `Style: NeonCore,Nunito Black,${baseFontSize},&H00F0FFF2,&H00F0FFF2,&H0041FF00,&H00000000,0,0,0,0,100,100,2,0,1,${strokeSize},0,5,40,40,40,1`,
    );
  } else if (style === 'podcast_studio') {
    lines.push(
      `Style: PodStudio,Plus Jakarta Sans ExtraBold,${compactFontSize},&H00FAFAFA,&H00FAFAFA,&H3812100E,&H3812100E,0,0,0,0,100,100,0,0,3,16,0,5,44,44,40,1`,
    );
  } else if (style === 'podcast_highlight') {
    lines.push(
      `Style: PodHighlight,Montserrat Black,${baseFontSize},&H00FFFFFF,&H00FFFFFF,&H00121216,&H88000000,0,0,0,0,100,100,1,0,1,${strokeSize},${shadowSize},5,40,40,40,1`,
    );
  } else if (style === 'podcast_editorial') {
    lines.push(
      `Style: PodMinimal,Plus Jakarta Sans ExtraBold,${compactFontSize},&H00FFFFFF,&H00FFFFFF,&H0009090B,&H80000000,0,0,0,0,100,100,0,0,1,${Math.max(3, Math.round(compactFontSize * 0.06))},${Math.max(3, Math.round(compactFontSize * 0.06))},5,48,48,40,1`,
    );
  } else if (style === 'lyrics_karaoke') {
    const glowBord = Math.max(10, Math.round(compactFontSize * 0.22));
    lines.push(
      `Style: LyricHalo,Nunito Black,${compactFontSize},&H48AC3CFF,&H48AC3CFF,&H309948EC,&H00000000,0,0,0,0,100,100,1,0,1,${glowBord},0,5,40,40,40,1`,
    );
    lines.push(
      `Style: LyricCore,Nunito Black,${compactFontSize},&H00FFF0FA,&H00FFF0FA,&H009948EC,&H00000000,0,0,0,0,100,100,1,0,1,${strokeSize},0,5,40,40,40,1`,
    );
  } else if (style === 'lyrics_apple') {
    lines.push(
      `Style: LyricApple,Outfit,${compactFontSize},&H00FFFFFF,&H00FFFFFF,&H25000000,&H75000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(compactFontSize * 0.045))},${Math.max(3, Math.round(compactFontSize * 0.065))},5,48,48,40,1`,
    );
  } else if (style === 'lyrics_gold') {
    const glowBord = Math.max(9, Math.round(baseFontSize * 0.18));
    lines.push(
      `Style: GoldHalo,Montserrat ExtraBold,${baseFontSize},&H5524BFFB,&H5524BFFB,&H400B9EF5,&H00000000,0,-1,0,0,100,100,1,0,1,${glowBord},0,5,40,40,40,1`,
    );
    lines.push(
      `Style: GoldCore,Montserrat ExtraBold,${baseFontSize},&H00FEF9EE,&H00FEF9EE,&H000B0B10,&H90000000,0,-1,0,0,100,100,1,0,1,${Math.max(4, Math.round(baseFontSize * 0.09))},${shadowSize},5,40,40,40,1`,
    );
  } else {
    lines.push(
      `Style: XmasBase,Montserrat Black,${baseFontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H88000000,0,0,0,0,100,100,1,0,1,${strokeSize},${shadowSize},5,40,40,40,1`,
    );
  }

  lines.push(
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  );

  // 5-second top title box (only 0:00 -> 0:05 in upper safe area, never covering faces/subtitles)
  if (titleBannerText) {
    const wrappedTitle = wrapTitleLines(titleBannerText);
    if (wrappedTitle) {
      lines.push(
        `Dialogue: 2,0:00:00.00,0:00:05.00,TitleBox,,0,0,0,,{\\an5\\pos(${posX},${titlePosY})\\fad(150,350)}${wrappedTitle}`,
      );
    }
  }

  let globalWordIdx = 0;

  for (const block of blocks) {
    if (!block.words || block.words.length === 0) continue;
    const blockStart = Math.max(0, block.startSec);
    const blockEnd = Math.max(blockStart + 0.12, block.endSec);

    if (style === 'neon_green') {
      const haloText = formatBlockWithLineBreak(block.words, -1, (w) => w, false);
      lines.push(
        `Dialogue: 0,${formatAssTime(blockStart)},${formatAssTime(blockEnd)},NeonHalo,,0,0,0,,{\\an5\\pos(${posX},${posY})\\blur16\\alpha&H60&}${haloText}`,
      );
    } else if (style === 'lyrics_karaoke') {
      const haloText = formatBlockWithLineBreak(block.words, -1, (w) => w, true);
      lines.push(
        `Dialogue: 0,${formatAssTime(blockStart)},${formatAssTime(blockEnd)},LyricHalo,,0,0,0,,{\\an5\\pos(${posX},${posY})\\blur15\\alpha&H62&}${haloText}`,
      );
    } else if (style === 'lyrics_gold') {
      const haloText = formatBlockWithLineBreak(block.words, -1, (w) => w, true);
      lines.push(
        `Dialogue: 0,${formatAssTime(blockStart)},${formatAssTime(blockEnd)},GoldHalo,,0,0,0,,{\\an5\\pos(${posX},${posY})\\blur14\\alpha&H68&}${haloText}`,
      );
    }

    // Per-word synchronized slices WITHOUT mid-line \r resets (prevents font/glyph/position shifts!)
    for (let wi = 0; wi < block.words.length; wi++) {
      const w = block.words[wi];
      const nextWord = block.words[wi + 1];
      const sliceStart = Math.max(blockStart, w.startSec);
      const rawEnd = nextWord
        ? Math.max(w.endSec, nextWord.startSec)
        : Math.max(w.endSec, blockEnd);
      const sliceEnd = Math.min(blockEnd, Math.max(sliceStart + 0.04, rawEnd));

      const startStr = formatAssTime(sliceStart);
      const endStr = formatAssTime(sliceEnd);

      if (style === 'hormozi_cyan') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, _idx, isActive) =>
            isActive
              ? `{\\1c&H00FFE500&\\fscx114\\fscy114\\t(0,85,\\fscx106\\fscy106)}${upper}{\\1c&H00FFFFFF&\\fscx100\\fscy100}`
              : upper,
          block.words.length >= 4,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},Base,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else if (style === 'neon_green') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, _idx, isActive) =>
            isActive
              ? `{\\1c&H0014FF39&\\fscx112\\fscy112\\t(0,85,\\fscx105\\fscy105)}${upper}{\\1c&H00F0FFF2&\\fscx100\\fscy100}`
              : upper,
          false,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},NeonCore,,0,0,0,,{\\an5\\pos(${posX},${posY})\\blur1.5}${text}`,
        );
      } else if (style === 'podcast_studio') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (wordText, idx, isActive) => {
            if (isActive) {
              return `{\\1c&H0015CCFA&}${wordText}{\\1c&H00FAFAFA&}`;
            }
            if (idx > wi) {
              return `{\\1c&H00B8B8C2&}${wordText}{\\1c&H00FAFAFA&}`;
            }
            return wordText;
          },
          true,
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},PodStudio,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else if (style === 'podcast_highlight') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, _idx, isActive) =>
            isActive
              ? `{\\1c&H001673F9&\\fscx112\\fscy112\\t(0,85,\\fscx105\\fscy105)}${upper}{\\1c&H00FFFFFF&\\fscx100\\fscy100}`
              : upper,
          block.words.length >= 4,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},PodHighlight,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else if (style === 'podcast_editorial') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (wordText, idx, isActive) => {
            if (isActive) {
              return `{\\1c&H00FFFFFF&\\alpha&H00&}${wordText}{\\alpha&H00&}`;
            }
            if (idx > wi) {
              return `{\\alpha&H85&}${wordText}{\\alpha&H00&}`;
            }
            return wordText;
          },
          true,
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},PodMinimal,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else if (style === 'lyrics_karaoke') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, idx, isActive) => {
            if (isActive) {
              return `{\\1c&H00AC3CFF&\\alpha&H00&\\fscx112\\fscy112\\t(0,90,\\fscx105\\fscy105)}${upper}{\\1c&H00FFF0FA&\\alpha&H00&\\fscx100\\fscy100}`;
            }
            if (idx < wi) {
              return `{\\1c&H00E8CFFB&\\alpha&H00&}${upper}{\\1c&H00FFF0FA&}`;
            }
            return `{\\alpha&H65&}${upper}{\\alpha&H00&}`;
          },
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},LyricCore,,0,0,0,,{\\an5\\pos(${posX},${posY})\\blur1}${text}`,
        );
      } else if (style === 'lyrics_apple') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (wordText, idx, isActive) => {
            if (isActive) {
              return `{\\1c&H00FFFFFF&\\alpha&H00&}${wordText}{\\alpha&H00&}`;
            }
            if (idx < wi) {
              return `{\\1c&H00F4F4F5&\\alpha&H00&}${wordText}{\\alpha&H00&}`;
            }
            return `{\\alpha&H90&}${wordText}{\\alpha&H00&}`;
          },
          true,
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},LyricApple,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else if (style === 'lyrics_gold') {
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, idx, isActive) => {
            if (isActive) {
              return `{\\1c&H0024BFFB&\\fscx112\\fscy112\\t(0,90,\\fscx105\\fscy105)}${upper}{\\1c&H00FEF9EE&\\fscx100\\fscy100}`;
            }
            if (idx < wi) {
              return `{\\1c&H00C7E6FE&}${upper}{\\1c&H00FEF9EE&}`;
            }
            return upper;
          },
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},GoldCore,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      } else {
        const colorCode =
          CHRISTMAS_ASS_COLORS[globalWordIdx % CHRISTMAS_ASS_COLORS.length];
        const text = formatBlockWithLineBreak(
          block.words,
          wi,
          (upper, _idx, isActive) =>
            isActive
              ? `{\\1c${colorCode}\\fscx114\\fscy114\\t(0,85,\\fscx106\\fscy106)}${upper}{\\1c&H00FFFFFF&\\fscx100\\fscy100}`
              : upper,
          true,
        );
        lines.push(
          `Dialogue: 1,${startStr},${endStr},XmasBase,,0,0,0,,{\\an5\\pos(${posX},${posY})}${text}`,
        );
      }

      globalWordIdx++;
    }
  }

  return { assText: lines.join('\n'), emojiAnchorY };
}

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function escapeXmlText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getPlatformLogoSvgInner(platform: ChannelBadgePlatform): string {
  switch (platform) {
    case 'youtube':
      return `<path d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58 2.78 2.78 0 0 0 1.95 1.96C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.96A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58Z" fill="#FF0000"/><path d="M9.75 15.02L15.5 12L9.75 8.98v6.04Z" fill="#FFFFFF"/>`;
    case 'twitch':
      return `<path d="M4.2 2L2 5.7V20h5.2v2.4l2.7-2.4h3.9l6.2-6.2V2H4.2z" fill="#9146FF"/><path d="M18.2 12.8l-3 3h-4l-2.5 2.4v-2.4H5.4V4h12.8v8.8z" fill="#FFFFFF"/><rect x="13.8" y="6.8" width="1.8" height="4.8" rx="0.4" fill="#9146FF"/><rect x="9.6" y="6.8" width="1.8" height="4.8" rx="0.4" fill="#9146FF"/>`;
    case 'kick':
      return `<rect x="1.5" y="1.5" width="21" height="21" rx="4.5" fill="#0B0E0F" stroke="#53FC18" stroke-width="1.5"/><path d="M6.2 5.2h3.9v4.1h1.5V7.4h2.1V5.2h4.1v4.4h-2v2h-2v1h2v2h2v4.2h-4.1v-2.1h-2.1v-2h-1.5v4.1H6.2V5.2z" fill="#53FC18"/>`;
    case 'tiktok':
      return `<path d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z" fill="#25F4EE" transform="translate(-0.7,-0.5)"/><path d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z" fill="#FE2C55" transform="translate(0.7,0.5)"/><path d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z" fill="#FFFFFF"/>`;
    case 'instagram':
      return `<rect x="2" y="2" width="20" height="20" rx="5.5" fill="#E1306C"/><rect x="5.5" y="5.5" width="13" height="13" rx="3.6" fill="none" stroke="#FFFFFF" stroke-width="1.7"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="#FFFFFF" stroke-width="1.7"/><circle cx="16.1" cy="7.9" r="1.1" fill="#FFFFFF"/>`;
    case 'facebook':
      return `<circle cx="12" cy="12" r="10.5" fill="#1877F2"/><path d="M15.4 12.8l.4-2.7h-2.6V8.3c0-.7.4-1.5 1.5-1.5h1.2V4.5s-1.1-.2-2.1-.2c-2.2 0-3.6 1.3-3.6 3.7v2.1H7.8v2.7h2.4v6.7c.5.1 1 .1 1.5.1s1 0 1.5-.1v-6.7h2.2z" fill="#FFFFFF"/>`;
  }
}

function buildChannelBadgesOverlaySvg(
  badges: ChannelBadge[],
  videoWidth: number,
): string {
  const safeW = Math.max(360, videoWidth);
  const scale = safeW / 720;
  const rowH = Math.round(44 * scale);
  const iconSize = Math.round(30 * scale);
  const fontSize = Math.round(24 * scale);
  const padX = Math.round(6 * scale);
  const gapX = Math.round(22 * scale);
  const gapY = Math.round(10 * scale);
  const strokeW = Math.max(2, Math.round(3.5 * scale));
  const maxRowW = Math.round(safeW * 0.92);

  type BadgeItem = { badge: ChannelBadge; width: number };
  const items: BadgeItem[] = badges.slice(0, 6).map((badge) => {
    const cleanText = badge.handle.trim().slice(0, 32);
    const estTextW = Math.round(cleanText.length * fontSize * 0.6);
    const itemW = Math.min(
      maxRowW,
      Math.max(
        Math.round(90 * scale),
        padX * 2 + iconSize + Math.round(10 * scale) + estTextW,
      ),
    );
    return { badge: { ...badge, handle: cleanText }, width: itemW };
  });

  // Pack items into centered horizontal rows
  const rows: BadgeItem[][] = [];
  let currentRow: BadgeItem[] = [];
  let currentRowW = 0;

  for (const item of items) {
    const addW = currentRow.length === 0 ? item.width : gapX + item.width;
    if (currentRow.length > 0 && currentRowW + addW > maxRowW) {
      rows.push(currentRow);
      currentRow = [item];
      currentRowW = item.width;
    } else {
      currentRow.push(item);
      currentRowW += addW;
    }
  }
  if (currentRow.length > 0) rows.push(currentRow);

  const totalH =
    rows.length * rowH +
    Math.max(0, rows.length - 1) * gapY +
    Math.round(18 * scale);
  const svgParts: string[] = [];

  rows.forEach((row, rowIdx) => {
    const rowW =
      row.reduce((sum, r) => sum + r.width, 0) +
      Math.max(0, row.length - 1) * gapX;
    let cursorX = Math.round((safeW - rowW) / 2);
    const y = Math.round(8 * scale) + rowIdx * (rowH + gapY);

    for (const item of row) {
      const iconX = cursorX + padX;
      const iconY = y + Math.round((rowH - iconSize) / 2);
      const iconScale = (iconSize / 24).toFixed(4);
      const textX = iconX + iconSize + Math.round(10 * scale);
      const textY = y + Math.round(rowH * 0.68);

      svgParts.push(
        `<g filter="url(#badgeShadow)" transform="translate(${iconX},${iconY}) scale(${iconScale})">${getPlatformLogoSvgInner(item.badge.platform)}</g>` +
          `<text x="${textX}" y="${textY}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${fontSize}" font-weight="800" fill="#FFFFFF" stroke="#000000" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke fill" filter="url(#badgeShadow)">${escapeXmlText(item.badge.handle)}</text>`,
      );
      cursorX += item.width + gapX;
    }
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${totalH}" viewBox="0 0 ${safeW} ${totalH}"><defs><filter id="badgeShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${Math.max(1, Math.round(2 * scale))}" stdDeviation="${Math.max(1.5, Math.round(2.5 * scale))}" flood-color="#000000" flood-opacity="0.95"/></filter></defs>${svgParts.join('')}</svg>`;
}

export async function burnSubtitlesIntoMp4(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  style: Exclude<SubtitleStyleId, 'none'>;
  blocks: SubtitleBlock[];
  titleBannerText?: string;
  channelBadges?: ChannelBadge[];
  targetAspectRatio?: VideoAspectRatio;
  squareInVertical?: boolean;
  trim?: {
    startSec: number;
    durationSec: number;
    preFilter: string;
    targetWidth: number;
    targetHeight: number;
  };
}): Promise<{ outputPath: string; sizeBytes: number }> {
  const probe = params.trim ? null : await probeVideoFile(params.inputVideoPath);
  const alreadyFramedSquareInVertical = Boolean(params.squareInVertical);
  const shouldFrameSquareInVertical =
    !params.trim &&
    !alreadyFramedSquareInVertical &&
    params.targetAspectRatio === '1:1';
  const effectiveSquareInVertical =
    alreadyFramedSquareInVertical || shouldFrameSquareInVertical;

  const targetWidth = params.trim
    ? params.trim.targetWidth
    : shouldFrameSquareInVertical
      ? 720
      : probe!.width;
  const targetHeight = params.trim
    ? params.trim.targetHeight
    : shouldFrameSquareInVertical
      ? 1280
      : probe!.height;
  // 1:1 square (720x720) placed inside 9:16 (720x1280) at y=216 (16.875%):
  const preCropFilter = params.trim
    ? `${params.trim.preFilter},`
    : shouldFrameSquareInVertical
      ? `scale=720:720:force_original_aspect_ratio=increase,crop=720:720:x='(iw-ow)/2':y='(ih-oh)*0.24',pad=720:1280:0:216:color=black,setsar=1,`
      : '';
  const inputTrimArgs = params.trim
    ? [
        '-ss',
        Math.max(0, params.trim.startSec).toFixed(3),
        '-i',
        params.inputVideoPath,
        '-t',
        Math.max(1, params.trim.durationSec).toFixed(3),
      ]
    : ['-i', params.inputVideoPath];

  const { assText, emojiAnchorY } = buildAssContent({
    style: params.style,
    blocks: params.blocks,
    width: targetWidth,
    height: targetHeight,
    titleBannerText: params.titleBannerText,
    squareInVertical: effectiveSquareInVertical,
  });

  const assPath = path.join(
    SUBTITLE_WORK_DIR,
    `subs_${crypto.randomUUID()}.ass`,
  );
  await fsPromises.writeFile(assPath, assText, 'utf8');

  const validBadges = Array.isArray(params.channelBadges)
    ? params.channelBadges
        .filter((b) => b && b.platform && b.handle?.trim())
        .slice(0, 6)
    : [];
  let badgesSvgPath: string | null = null;
  if (validBadges.length > 0) {
    badgesSvgPath = path.join(
      SUBTITLE_WORK_DIR,
      `badges_${crypto.randomUUID()}.svg`,
    );
    await fsPromises.writeFile(
      badgesSvgPath,
      buildChannelBadgesOverlaySvg(validBadges, targetWidth),
      'utf8',
    );
  }

  try {
    const assClause = buildAssFilterClause(assPath);
    const badgeBottomPad = effectiveSquareInVertical
      ? Math.max(48, Math.round(targetHeight * 0.068))
      : Math.max(64, Math.round(targetHeight * 0.16));

    if (params.style !== 'christmas_dynamic' && !badgesSvgPath) {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          ...inputTrimArgs,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          `${preCropFilter}${assClause}`,
          '-c:v',
          'libx264',
          '-preset',
          'superfast',
          '-crf',
          '22',
          '-threads',
          '2',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          params.outputVideoPath,
        ],
        { maxBuffer: 20 * 1024 * 1024, timeout: 150_000 },
      );
    } else if (params.style !== 'christmas_dynamic' && badgesSvgPath) {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          ...inputTrimArgs,
          '-i',
          badgesSvgPath,
          '-filter_complex',
          `[0:v]${preCropFilter}${assClause}[v0];[v0][1:v]overlay=x=0:y=H-h-${badgeBottomPad}[vout]`,
          '-map',
          '[vout]',
          '-map',
          '0:a:0?',
          '-c:v',
          'libx264',
          '-preset',
          'superfast',
          '-crf',
          '22',
          '-threads',
          '2',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          params.outputVideoPath,
        ],
        { maxBuffer: 24 * 1024 * 1024, timeout: 150_000 },
      );
    } else {
      // Fast Christmas Dynamic: cached pre-rasterized PNG emojis (decoded ONCE, zero eval=frame SVG loop!)
      const blocksByEmoji = new Map<
        ChristmasEmojiKey,
        Array<{ start: number; end: number }>
      >();

      for (const blk of params.blocks) {
        if (!blk.words || blk.words.length === 0) continue;
        const key: ChristmasEmojiKey = CHRISTMAS_EMOJI_KEYS.includes(blk.emoji)
          ? blk.emoji
          : 'snowflake';
        const list = blocksByEmoji.get(key) ?? [];
        list.push({
          start: Math.max(0, blk.startSec),
          end: Math.max(blk.startSec + 0.15, blk.endSec),
        });
        blocksByEmoji.set(key, list);
      }

      const emojiEntries = Array.from(blocksByEmoji.entries());
      const baseEmojiPx = effectiveSquareInVertical
        ? Math.max(52, Math.min(72, Math.round(targetWidth * 0.082)))
        : Math.max(
            72,
            Math.min(168, Math.round(Math.min(targetWidth, targetHeight) * 0.13)),
          );
      const emojiPngAssets =
        emojiEntries.length > 0 ? await ensureEmojiPngAssets(baseEmojiPx) : null;

      const ffmpegArgs: string[] = ['-y', ...inputTrimArgs];
      for (const [key] of emojiEntries) {
        ffmpegArgs.push('-i', emojiPngAssets![key]);
      }

      let badgeInputIdx = -1;
      if (badgesSvgPath) {
        badgeInputIdx = emojiEntries.length + 1;
        ffmpegArgs.push('-i', badgesSvgPath);
      }

      const filterSteps: string[] = [`[0:v]${preCropFilter}${assClause}[v0]`];
      let prevLabel = 'v0';

      emojiEntries.forEach(([_key, intervals], idx) => {
        const inputIdx = idx + 1;
        const enableExpr = intervals
          .map((iv) => `between(t,${iv.start.toFixed(3)},${iv.end.toFixed(3)})`)
          .join('+');
        const nextLabel = `v${idx + 1}`;
        filterSteps.push(
          `[${prevLabel}][${inputIdx}:v]overlay=x='(W-w)/2':y='${emojiAnchorY}-h/2+6*sin(3.4*t)':eof_action=repeat:shortest=0:enable='${enableExpr}'[${nextLabel}]`,
        );
        prevLabel = nextLabel;
      });

      if (badgeInputIdx >= 0) {
        const finalLabel = 'vbadges';
        filterSteps.push(
          `[${prevLabel}][${badgeInputIdx}:v]overlay=x=0:y=H-h-${badgeBottomPad}[${finalLabel}]`,
        );
        prevLabel = finalLabel;
      }

      ffmpegArgs.push(
        '-filter_complex',
        filterSteps.join(';'),
        '-map',
        `[${prevLabel}]`,
        '-map',
        '0:a:0?',
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-crf',
        '22',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        params.outputVideoPath,
      );

      await execFileAsync('ffmpeg', ffmpegArgs, {
        maxBuffer: 32 * 1024 * 1024,
        timeout: 150_000,
      });
    }

    const stat = await fsPromises.stat(params.outputVideoPath);
    return { outputPath: params.outputVideoPath, sizeBytes: stat.size };
  } finally {
    await fsPromises.unlink(assPath).catch(() => {});
    if (badgesSvgPath) {
      await fsPromises.unlink(badgesSvgPath).catch(() => {});
    }
  }
}

export interface LocalFaceCue {
  atSec: number;
  cropX: number; // 18..82 horizontal percentage of the frame where the speaker's face is located
}

export async function detectFaceFramingCuesFromLocalVideo(params: {
  inputVideoPath: string;
  startSec: number;
  endSec: number;
}): Promise<LocalFaceCue[]> {
  const safeStart = Math.max(0, Number(params.startSec) || 0);
  const clipDuration = Math.max(
    4,
    (Number(params.endSec) || safeStart + 30) - safeStart,
  );
  const framesDir = path.join(
    SUBTITLE_WORK_DIR,
    `frames_${crypto.randomUUID().replace(/-/g, '')}`,
  );
  await fsPromises.mkdir(framesDir, { recursive: true });

  try {
    // Sample up to 16 compact 240px-wide JPEG keyframes evenly across the clip for fast camera-cut detection
    const maxFrames = 16;
    const stepSec = Math.max(2, Math.ceil(clipDuration / maxFrames));
    const fpsExpr = `1/${stepSec}`;

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        safeStart.toFixed(3),
        '-i',
        params.inputVideoPath,
        '-t',
        clipDuration.toFixed(3),
        '-vf',
        `fps=${fpsExpr},scale=240:-2`,
        '-q:v',
        '8',
        path.join(framesDir, 'frame_%03d.jpg'),
      ],
      { maxBuffer: 12 * 1024 * 1024, timeout: 45_000 },
    );

    const files = (await fsPromises.readdir(framesDir))
      .filter((f) => f.endsWith('.jpg'))
      .sort()
      .slice(0, maxFrames);

    if (files.length === 0) {
      return [{ atSec: 0, cropX: 50 }];
    }

    const parts: Array<
      | { inlineData: { mimeType: string; data: string } }
      | { text: string }
    > = [];

    for (let i = 0; i < files.length; i++) {
      const buf = await fsPromises.readFile(path.join(framesDir, files[i]));
      const sec = Math.min(Math.floor(clipDuration - 1), i * stepSec);
      parts.push({ text: `Fotograma en ${sec}s:` });
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: buf.toString('base64'),
        },
      });
    }

    parts.push({
      text: `Estos son fotogramas reales del clip verticalizado (0s a ${Math.round(clipDuration)}s, cada ${stepSec}s).
Detecta dónde está la CARA de la persona principal/hablante en cada cambio de plano y devuelve "cues" con:
- "atSec": segundo relativo (entero >= 0, empezando en 0)
- "cropX": posición horizontal exacta de la cara (18=izq, 50=centro, 82=der). En planos dobles de podcast nunca dejes 50 si el centro está vacío; enfoca la cara izquierda (~24-34) o derecha (~66-76). En primeros planos individuales centra en la cara (~45-55).`,
    });

    const ai = getGeminiClient();
    const localModelChain = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;
    let rawJsonText = '{}';
    let lastLocalErr: unknown;

    for (const model of localModelChain) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: parts,
          config: {
            systemInstruction:
              'Eres un motor de detección facial 9:16. Analizas fotogramas reales etiquetados por segundo y devuelves coordenadas horizontales cropX (18-82) exactas en JSON.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                cues: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      atSec: { type: Type.NUMBER },
                      cropX: { type: Type.INTEGER },
                    },
                    required: ['atSec', 'cropX'],
                  },
                },
              },
              required: ['cues'],
            },
          },
        });
        rawJsonText = (response.text ?? '{}').trim();
        lastLocalErr = undefined;
        break;
      } catch (err) {
        lastLocalErr = err;
        console.warn(`Local face detection failed on ${model}, trying fallback:`, err);
      }
    }
    if (lastLocalErr) throw lastLocalErr;

    const parsed = JSON.parse(rawJsonText) as {
      cues?: Array<{ atSec?: number; cropX?: number }>;
    };
    const raw = Array.isArray(parsed.cues) ? parsed.cues : [];
    const cleaned: LocalFaceCue[] = raw
      .filter((c) => Number.isFinite(Number(c.atSec)) && Number.isFinite(Number(c.cropX)))
      .map((c) => ({
        atSec: Math.max(
          0,
          Math.min(clipDuration - 0.5, Math.round(Number(c.atSec) * 10) / 10),
        ),
        cropX: Math.max(18, Math.min(82, Math.round(Number(c.cropX)))),
      }))
      .sort((a, b) => a.atSec - b.atSec);

    if (cleaned.length === 0) return [{ atSec: 0, cropX: 50 }];
    if (cleaned[0].atSec !== 0) {
      cleaned.unshift({ atSec: 0, cropX: cleaned[0].cropX });
    }
    return cleaned;
  } catch (err) {
    console.warn('detectFaceFramingCuesFromLocalVideo fallback:', err);
    return [{ atSec: 0, cropX: 50 }];
  } finally {
    await fsPromises.rm(framesDir, { recursive: true, force: true }).catch(() => {});
  }
}

function buildDynamicCropXExpression(cues: LocalFaceCue[]): string {
  const valid = cues
    .filter((c) => Number.isFinite(c.atSec) && Number.isFinite(c.cropX))
    .sort((a, b) => a.atSec - b.atSec);

  if (valid.length === 0) {
    return '(iw-ow)/2';
  }

  const exprForCropX = (cropX: number) => {
    const frac = (Math.max(18, Math.min(82, cropX)) / 100).toFixed(3);
    return `min(max(iw*${frac}-ow/2,0),iw-ow)`;
  };

  if (valid.length === 1) {
    return exprForCropX(valid[0].cropX);
  }

  // Build nested FFmpeg if(lt(t, nextAt), curExpr, ...) from back to front
  let expr = exprForCropX(valid[valid.length - 1].cropX);
  for (let i = valid.length - 2; i >= 0; i--) {
    const nextAt = Math.max(0.1, valid[i + 1].atSec).toFixed(2);
    const curExpr = exprForCropX(valid[i].cropX);
    expr = `if(lt(t,${nextAt}),${curExpr},${expr})`;
  }
  return expr;
}

export async function cutVerticalClipWithSubtitles(params: {
  inputVideoPath: string;
  startSec: number;
  endSec: number;
  subtitleStyle: SubtitleStyleId;
  blocks: SubtitleBlock[];
  titleText?: string;
  podcastFocus?: boolean;
  cameraCues?: LocalFaceCue[];
  channelBadges?: ChannelBadge[];
  aspectRatio?: '9:16' | '1:1';
}): Promise<{ clipKey: string; outputPath: string; sizeBytes: number }> {
  const safeStart = Math.max(0, Number(params.startSec) || 0);
  const clipDuration = Math.max(2, (Number(params.endSec) || safeStart + 30) - safeStart);
  const clipKey = `clip_${crypto.randomUUID().replace(/-/g, '')}.mp4`;
  const outputPath = path.join(GENERATED_CLIPS_DIR, clipKey);

  // Single-pass cut + reframe + subtitles + title + badges (2.5x faster than double re-encoding!)
  const isSquareInVertical = params.aspectRatio === '1:1';
  const hasRealCues = Array.isArray(params.cameraCues) && params.cameraCues.length > 0;
  const xExpr = hasRealCues
    ? buildDynamicCropXExpression(params.cameraCues!)
    : '(iw-ow)/2';
  const cropFilter = isSquareInVertical
    ? `scale=720:720:force_original_aspect_ratio=increase,crop=720:720:x='${xExpr}':y='(ih-oh)*0.24',pad=720:1280:0:216:color=black,setsar=1`
    : `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280:x='${xExpr}':y='(ih-oh)*0.24',setsar=1`;

  const hasSubtitles =
    params.subtitleStyle !== 'none' && params.blocks.length > 0;
  const hasTitleBox = Boolean(params.titleText?.trim());
  const hasChannelBadges =
    Array.isArray(params.channelBadges) && params.channelBadges.length > 0;
  const shouldBurnOverlay = hasSubtitles || hasTitleBox || hasChannelBadges;

  if (shouldBurnOverlay) {
    await burnSubtitlesIntoMp4({
      inputVideoPath: params.inputVideoPath,
      outputVideoPath: outputPath,
      style:
        params.subtitleStyle !== 'none'
          ? (params.subtitleStyle as Exclude<SubtitleStyleId, 'none'>)
          : 'hormozi_cyan',
      blocks: hasSubtitles ? params.blocks : [],
      titleBannerText: params.titleText,
      channelBadges: params.channelBadges,
      squareInVertical: isSquareInVertical,
      trim: {
        startSec: safeStart,
        durationSec: clipDuration,
        preFilter: cropFilter,
        targetWidth: 720,
        targetHeight: 1280,
      },
    });
  } else {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        safeStart.toFixed(3),
        '-i',
        params.inputVideoPath,
        '-t',
        clipDuration.toFixed(3),
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        cropFilter,
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-crf',
        '22',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      { maxBuffer: 24 * 1024 * 1024, timeout: 120_000 },
    );
  }

  const stat = await fsPromises.stat(outputPath);
  return { clipKey, outputPath, sizeBytes: stat.size };
}

