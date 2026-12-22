import { GoogleGenAI, MediaResolution, ThinkingLevel, Type } from '@google/genai';
import type {
  ScriptFormatTone,
  SubtitleBlock,
  SubtitleWord,
  VideoSourcePlatform,
} from '../types.ts';
import {
  alignPlainTextToBlocks,
  groupWordsIntoBlocks,
} from './subtitles.ts';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
]);

const ALLOWED_TWITCH_HOSTS = new Set([
  'twitch.tv',
  'www.twitch.tv',
  'm.twitch.tv',
  'clips.twitch.tv',
]);

const ALLOWED_KICK_HOSTS = new Set(['kick.com', 'www.kick.com']);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const TWITCH_VOD_ID_REGEX = /^\d{5,20}$/;
const TWITCH_CLIP_SLUG_REGEX = /^[a-zA-Z0-9_-]{3,120}$/;
const TWITCH_CHANNEL_REGEX = /^[a-zA-Z0-9_]{2,40}$/;
const KICK_CHANNEL_REGEX = /^[a-zA-Z0-9_-]{2,40}$/;
const KICK_CLIP_ID_REGEX = /^[a-zA-Z0-9_-]{4,80}$/;
const KICK_VOD_ID_REGEX = /^[a-zA-Z0-9-]{6,80}$/;

const TWITCH_RESERVED_PATHS = new Set([
  'directory',
  'downloads',
  'jobs',
  'p',
  'settings',
  'search',
  'login',
  'signup',
  'turbo',
  'wallet',
  'inventory',
  'subscriptions',
  'drops',
]);

const KICK_RESERVED_PATHS = new Set([
  'categories',
  'following',
  'browse',
  'search',
  'auth',
  'dashboard',
  'transactions',
  'terms-of-service',
  'privacy-policy',
]);

export interface ParsedVideoSource {
  platform: VideoSourcePlatform;
  kind: 'video' | 'vod' | 'clip' | 'channel';
  videoId: string;
  channel: string | null;
  canonicalUrl: string;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
  } else {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      candidate = vParam;
    } else {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        (segments[0] === 'shorts' ||
          segments[0] === 'embed' ||
          segments[0] === 'live')
      ) {
        candidate = segments[1];
      }
    }
  }

  if (!candidate || !VIDEO_ID_REGEX.test(candidate)) {
    return null;
  }

  return candidate;
}

export function parseVideoSourceUrl(rawUrl: string): ParsedVideoSource | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const ytId = extractYouTubeVideoId(trimmed);
  if (ytId) {
    return {
      platform: 'youtube',
      kind: 'video',
      videoId: ytId,
      channel: null,
      canonicalUrl: `https://www.youtube.com/watch?v=${ytId}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  // Twitch: clips.twitch.tv/<slug>, twitch.tv/<channel>/clip/<slug>, twitch.tv/videos/<id>, twitch.tv/<channel>
  if (ALLOWED_TWITCH_HOSTS.has(host)) {
    if (host === 'clips.twitch.tv') {
      const slug = segments[0];
      if (slug && TWITCH_CLIP_SLUG_REGEX.test(slug)) {
        return {
          platform: 'twitch',
          kind: 'clip',
          videoId: `twitch_clip_${slug}`,
          channel: null,
          canonicalUrl: `https://clips.twitch.tv/${slug}`,
        };
      }
      return null;
    }

    if (segments[0] === 'videos' && segments[1] && TWITCH_VOD_ID_REGEX.test(segments[1])) {
      return {
        platform: 'twitch',
        kind: 'vod',
        videoId: `twitch_vod_${segments[1]}`,
        channel: null,
        canonicalUrl: `https://www.twitch.tv/videos/${segments[1]}`,
      };
    }

    if (
      segments.length >= 3 &&
      segments[1] === 'clip' &&
      TWITCH_CHANNEL_REGEX.test(segments[0]) &&
      TWITCH_CLIP_SLUG_REGEX.test(segments[2])
    ) {
      return {
        platform: 'twitch',
        kind: 'clip',
        videoId: `twitch_clip_${segments[2]}`,
        channel: segments[0],
        canonicalUrl: `https://www.twitch.tv/${segments[0]}/clip/${segments[2]}`,
      };
    }

    if (
      segments.length >= 1 &&
      TWITCH_CHANNEL_REGEX.test(segments[0]) &&
      !TWITCH_RESERVED_PATHS.has(segments[0].toLowerCase())
    ) {
      return {
        platform: 'twitch',
        kind: 'channel',
        videoId: `twitch_ch_${segments[0].toLowerCase()}`,
        channel: segments[0],
        canonicalUrl: `https://www.twitch.tv/${segments[0]}`,
      };
    }

    return null;
  }

  // Kick: kick.com/<channel>/clips/<id>, kick.com/<channel>?clip=<id>, kick.com/<channel>/videos/<uuid>, kick.com/video/<uuid>, kick.com/<channel>
  if (ALLOWED_KICK_HOSTS.has(host)) {
    const clipQuery = parsed.searchParams.get('clip');
    if (
      clipQuery &&
      KICK_CLIP_ID_REGEX.test(clipQuery) &&
      segments[0] &&
      KICK_CHANNEL_REGEX.test(segments[0]) &&
      !KICK_RESERVED_PATHS.has(segments[0].toLowerCase())
    ) {
      return {
        platform: 'kick',
        kind: 'clip',
        videoId: `kick_clip_${clipQuery}`,
        channel: segments[0],
        canonicalUrl: `https://kick.com/${segments[0]}/clips/${clipQuery}`,
      };
    }

    if (
      segments[0] === 'video' &&
      segments[1] &&
      KICK_VOD_ID_REGEX.test(segments[1])
    ) {
      return {
        platform: 'kick',
        kind: 'vod',
        videoId: `kick_vod_${segments[1]}`,
        channel: null,
        canonicalUrl: `https://kick.com/video/${segments[1]}`,
      };
    }

    if (
      segments.length >= 3 &&
      segments[1] === 'clips' &&
      KICK_CHANNEL_REGEX.test(segments[0]) &&
      KICK_CLIP_ID_REGEX.test(segments[2])
    ) {
      return {
        platform: 'kick',
        kind: 'clip',
        videoId: `kick_clip_${segments[2]}`,
        channel: segments[0],
        canonicalUrl: `https://kick.com/${segments[0]}/clips/${segments[2]}`,
      };
    }

    if (
      segments.length >= 3 &&
      segments[1] === 'videos' &&
      KICK_CHANNEL_REGEX.test(segments[0]) &&
      KICK_VOD_ID_REGEX.test(segments[2])
    ) {
      return {
        platform: 'kick',
        kind: 'vod',
        videoId: `kick_vod_${segments[2]}`,
        channel: segments[0],
        canonicalUrl: `https://kick.com/${segments[0]}/videos/${segments[2]}`,
      };
    }

    if (
      segments.length >= 1 &&
      KICK_CHANNEL_REGEX.test(segments[0]) &&
      !KICK_RESERVED_PATHS.has(segments[0].toLowerCase())
    ) {
      return {
        platform: 'kick',
        kind: 'channel',
        videoId: `kick_ch_${segments[0].toLowerCase()}`,
        channel: segments[0],
        canonicalUrl: `https://kick.com/${segments[0]}`,
      };
    }

    return null;
  }

  return null;
}

export interface ExtractedVideoSourceInfo {
  platform: VideoSourcePlatform;
  kind: 'video' | 'vod' | 'clip' | 'channel';
  videoId: string;
  canonicalUrl: string;
  title: string;
  author: string | null;
  thumbnail: string | null;
  description: string;
  transcript: string;
  durationSeconds: number | null;
}

export type ExtractedYouTubeInfo = ExtractedVideoSourceInfo;

export interface ExtractedSongInfo {
  videoId: string;
  canonicalUrl: string;
  title: string;
  artist: string | null;
  thumbnail: string;
  durationSeconds: number | null;
  description: string;
  lyricsOrTranscript: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTag(html: string, key: string): string | null {
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
      'i',
    ),
  ];
  for (const regex of patterns) {
    const match = html.match(regex);
    if (match?.[1]) {
      const cleaned = decodeHtmlEntities(match[1]);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

function sanitizeHttpsImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

const BROWSER_HEADERS = {
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

export async function extractYouTubeVideoContext(
  videoId: string,
): Promise<ExtractedVideoSourceInfo> {
  if (!VIDEO_ID_REGEX.test(videoId)) {
    throw new Error('ID de vídeo de YouTube inválido.');
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const fallbackThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  let title = `Vídeo de YouTube (${videoId})`;
  let author: string | null = null;
  let thumbnail = fallbackThumb;
  let description = '';
  let transcript = '';
  let durationSeconds: number | null = null;

  // 1. Official YouTube oEmbed endpoint (strict youtube.com host + validated 11-char ID)
  try {
    const oembedRes = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (oembedRes.ok) {
      const oembed = (await oembedRes.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      if (oembed.title) title = oembed.title;
      if (oembed.author_name) author = oembed.author_name;
      const safeThumb = sanitizeHttpsImageUrl(oembed.thumbnail_url);
      if (safeThumb) thumbnail = safeThumb;
    }
  } catch (err) {
    console.warn('YouTube oEmbed lookup failed, continuing with watch page:', err);
  }

  // 2. Watch page metadata + duration + caption track extraction (strict youtube.com URL)
  try {
    const pageRes = await fetch(canonicalUrl, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(10000),
    });

    if (pageRes.ok) {
      const html = await pageRes.text();

      const lengthMatch = html.match(/"lengthSeconds":"(\d+)"/);
      if (lengthMatch?.[1]) {
        const parsedSec = Number(lengthMatch[1]);
        if (Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec < 86400) {
          durationSeconds = parsedSec;
        }
      }

      const descMatch = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
      if (descMatch?.[1]) {
        try {
          description = JSON.parse(`"${descMatch[1]}"`) as string;
        } catch {
          description = descMatch[1];
        }
      }

      const captionsMatch = html.match(
        /"captionTracks":(\[[\s\S]*?\])(?:,"audioTracks"|,"translationLanguages"|\})/,
      );
      if (captionsMatch?.[1]) {
        try {
          const tracks = JSON.parse(captionsMatch[1]) as Array<{
            baseUrl?: string;
            languageCode?: string;
          }>;
          const preferred =
            tracks.find((t) => t.languageCode?.startsWith('es')) ||
            tracks.find((t) => t.languageCode?.startsWith('en')) ||
            tracks[0];

          if (preferred?.baseUrl) {
            const trackUrl = new URL(preferred.baseUrl);
            if (
              trackUrl.protocol === 'https:' &&
              (trackUrl.hostname === 'www.youtube.com' ||
                trackUrl.hostname === 'youtube.com')
            ) {
              const capRes = await fetch(trackUrl.toString(), {
                signal: AbortSignal.timeout(8000),
              });
              if (capRes.ok) {
                const xml = await capRes.text();
                const segments = Array.from(
                  xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g),
                ).map((m) => decodeHtmlEntities(m[1]));
                transcript = segments.join(' ').slice(0, 12000);
              }
            }
          }
        } catch (capErr) {
          console.warn('Caption track parse failed:', capErr);
        }
      }
    }
  } catch (err) {
    console.warn('YouTube watch page extraction failed:', err);
  }

  return {
    platform: 'youtube',
    kind: 'video',
    videoId,
    canonicalUrl,
    title,
    author,
    thumbnail,
    description: description.slice(0, 3000),
    transcript,
    durationSeconds,
  };
}

async function extractTwitchVideoContext(
  parsed: ParsedVideoSource,
): Promise<ExtractedVideoSourceInfo> {
  const kindLabel =
    parsed.kind === 'clip'
      ? 'Clip de Twitch'
      : parsed.kind === 'vod'
        ? 'VOD de Twitch'
        : 'Directo de Twitch';

  let title = parsed.channel ? `${kindLabel} de ${parsed.channel}` : kindLabel;
  let author: string | null = parsed.channel;
  let thumbnail: string | null = null;
  let description = '';
  let durationSeconds: number | null = null;

  // Strictly fetch the canonical validated twitch.tv or clips.twitch.tv URL
  try {
    const res = await fetch(parsed.canonicalUrl, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(9000),
    });
    if (res.ok) {
      const html = await res.text();
      const ogTitle = extractMetaTag(html, 'og:title');
      const ogDesc =
        extractMetaTag(html, 'og:description') ||
        extractMetaTag(html, 'description');
      const ogImage = sanitizeHttpsImageUrl(extractMetaTag(html, 'og:image'));

      if (ogTitle && ogTitle.toLowerCase() !== 'twitch') {
        title = ogTitle.replace(/\s*-\s*Twitch$/i, '').trim();
      }
      if (ogDesc) {
        description = ogDesc;
      }
      if (ogImage) {
        thumbnail = ogImage;
      }

      // Extract JSON-LD metadata when available (author, duration, description)
      const ldMatches = html.matchAll(
        /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
      );
      for (const m of ldMatches) {
        try {
          const parsedLd = JSON.parse(m[1]) as unknown;
          const entries = Array.isArray(parsedLd) ? parsedLd : [parsedLd];
          for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const obj = entry as Record<string, unknown>;
            if (typeof obj['name'] === 'string' && obj['name'].trim()) {
              title = obj['name'].trim();
            }
            if (typeof obj['description'] === 'string' && obj['description'].trim()) {
              description = obj['description'].trim();
            }
            const thumb = obj['thumbnailUrl'];
            if (typeof thumb === 'string') {
              const safe = sanitizeHttpsImageUrl(thumb);
              if (safe) thumbnail = safe;
            } else if (Array.isArray(thumb) && typeof thumb[0] === 'string') {
              const safe = sanitizeHttpsImageUrl(thumb[0]);
              if (safe) thumbnail = safe;
            }
            const authorObj = obj['author'];
            if (
              authorObj &&
              typeof authorObj === 'object' &&
              typeof (authorObj as Record<string, unknown>)['name'] === 'string'
            ) {
              author = ((authorObj as Record<string, unknown>)['name'] as string).trim();
            }
          }
        } catch {
          // Ignore malformed ld+json blocks
        }
      }
    }
  } catch (err) {
    console.warn('Twitch metadata extraction fallback:', err);
  }

  return {
    platform: 'twitch',
    kind: parsed.kind,
    videoId: parsed.videoId,
    canonicalUrl: parsed.canonicalUrl,
    title,
    author,
    thumbnail,
    description: description.slice(0, 3000),
    transcript: '',
    durationSeconds,
  };
}

async function extractKickVideoContext(
  parsed: ParsedVideoSource,
): Promise<ExtractedVideoSourceInfo> {
  const kindLabel =
    parsed.kind === 'clip'
      ? 'Clip de Kick'
      : parsed.kind === 'vod'
        ? 'VOD de Kick'
        : 'Directo de Kick';

  let title = parsed.channel ? `${kindLabel} de ${parsed.channel}` : kindLabel;
  let author: string | null = parsed.channel;
  let thumbnail: string | null = null;
  let description = '';
  let durationSeconds: number | null = null;

  // 1. Try Kick public JSON API endpoints (constructed strictly from validated IDs/slugs)
  try {
    let apiEndpoint: string | null = null;
    if (parsed.kind === 'clip' && parsed.videoId.startsWith('kick_clip_')) {
      const clipId = parsed.videoId.slice('kick_clip_'.length);
      if (KICK_CLIP_ID_REGEX.test(clipId)) {
        apiEndpoint = `https://kick.com/api/v2/clips/${encodeURIComponent(clipId)}`;
      }
    } else if (parsed.kind === 'vod' && parsed.videoId.startsWith('kick_vod_')) {
      const vodId = parsed.videoId.slice('kick_vod_'.length);
      if (KICK_VOD_ID_REGEX.test(vodId)) {
        apiEndpoint = `https://kick.com/api/v1/video/${encodeURIComponent(vodId)}`;
      }
    } else if (parsed.channel && KICK_CHANNEL_REGEX.test(parsed.channel)) {
      apiEndpoint = `https://kick.com/api/v2/channels/${encodeURIComponent(parsed.channel)}`;
    }

    if (apiEndpoint) {
      const apiRes = await fetch(apiEndpoint, {
        headers: {
          ...BROWSER_HEADERS,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (apiRes.ok) {
        const data = (await apiRes.json()) as Record<string, unknown>;
        if (parsed.kind === 'clip') {
          const clipObj = (data['clip'] ?? data) as Record<string, unknown>;
          if (typeof clipObj['title'] === 'string' && clipObj['title'].trim()) {
            title = clipObj['title'].trim();
          }
          if (typeof clipObj['duration'] === 'number' && clipObj['duration'] > 0) {
            durationSeconds = Math.round(clipObj['duration']);
          }
          const thumb = sanitizeHttpsImageUrl(
            typeof clipObj['thumbnail_url'] === 'string'
              ? clipObj['thumbnail_url']
              : null,
          );
          if (thumb) thumbnail = thumb;

          const ch = clipObj['channel'] as Record<string, unknown> | undefined;
          const cat = clipObj['category'] as Record<string, unknown> | undefined;
          if (ch && typeof ch['username'] === 'string') {
            author = ch['username'];
          }
          const parts: string[] = [];
          if (cat && typeof cat['name'] === 'string') {
            parts.push(`Categoría: ${cat['name']}`);
          }
          if (typeof clipObj['views'] === 'number') {
            parts.push(`Vistas del clip: ${clipObj['views']}`);
          }
          if (parts.length > 0) {
            description = parts.join(' · ');
          }
        } else if (parsed.kind === 'vod') {
          const livestream = data['livestream'] as Record<string, unknown> | undefined;
          if (
            livestream &&
            typeof livestream['session_title'] === 'string' &&
            livestream['session_title'].trim()
          ) {
            title = livestream['session_title'].trim();
          }
          if (typeof data['duration'] === 'number' && data['duration'] > 0) {
            durationSeconds = Math.round(
              data['duration'] > 100000 ? data['duration'] / 1000 : data['duration'],
            );
          }
          const thumbObj = livestream?.['thumbnail'] as Record<string, unknown> | undefined;
          const thumb = sanitizeHttpsImageUrl(
            typeof thumbObj?.['src'] === 'string'
              ? thumbObj['src']
              : typeof livestream?.['thumbnail'] === 'string'
                ? livestream['thumbnail']
                : null,
          );
          if (thumb) thumbnail = thumb;

          const channelObj = livestream?.['channel'] as Record<string, unknown> | undefined;
          if (channelObj && typeof channelObj['slug'] === 'string') {
            author = channelObj['slug'];
          }
          const cats = Array.isArray(livestream?.['categories'])
            ? (livestream['categories'] as Array<Record<string, unknown>>)
                .map((c) => (typeof c['name'] === 'string' ? c['name'] : ''))
                .filter(Boolean)
            : [];
          if (cats.length > 0) {
            description = `Categorías del directo en Kick: ${cats.join(', ')}`;
          }
        } else {
          const livestream = data['livestream'] as Record<string, unknown> | null | undefined;
          const userObj = data['user'] as Record<string, unknown> | undefined;
          if (userObj && typeof userObj['username'] === 'string') {
            author = userObj['username'];
          }
          if (
            livestream &&
            typeof livestream['session_title'] === 'string' &&
            livestream['session_title'].trim()
          ) {
            title = livestream['session_title'].trim();
          } else if (author) {
            title = `Canal de Kick: ${author}`;
          }
          if (userObj && typeof userObj['bio'] === 'string' && userObj['bio'].trim()) {
            description = userObj['bio'].trim();
          }
          const thumb = sanitizeHttpsImageUrl(
            typeof userObj?.['profile_pic'] === 'string'
              ? userObj['profile_pic']
              : null,
          );
          if (thumb) thumbnail = thumb;
        }
      }
    }
  } catch (err) {
    console.warn('Kick API lookup fallback:', err);
  }

  // 2. Fallback OpenGraph scrape if API did not return full metadata
  if (!thumbnail || !description) {
    try {
      const pageRes = await fetch(parsed.canonicalUrl, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const ogTitle = extractMetaTag(html, 'og:title');
        const ogDesc =
          extractMetaTag(html, 'og:description') ||
          extractMetaTag(html, 'description');
        const ogImage = sanitizeHttpsImageUrl(extractMetaTag(html, 'og:image'));
        if (ogTitle && !ogTitle.toLowerCase().includes('just a moment')) {
          title = ogTitle.replace(/\s*\|\s*Kick$/i, '').trim();
        }
        if (!description && ogDesc) {
          description = ogDesc;
        }
        if (!thumbnail && ogImage) {
          thumbnail = ogImage;
        }
      }
    } catch {
      // Gracefully continue with parsed channel/clip info
    }
  }

  return {
    platform: 'kick',
    kind: parsed.kind,
    videoId: parsed.videoId,
    canonicalUrl: parsed.canonicalUrl,
    title,
    author,
    thumbnail,
    description: description.slice(0, 3000),
    transcript: '',
    durationSeconds,
  };
}

export async function extractVideoSourceContext(
  parsed: ParsedVideoSource,
): Promise<ExtractedVideoSourceInfo> {
  if (parsed.platform === 'youtube') {
    return extractYouTubeVideoContext(parsed.videoId);
  }
  if (parsed.platform === 'twitch') {
    return extractTwitchVideoContext(parsed);
  }
  return extractKickVideoContext(parsed);
}

export async function extractSongContextFromYouTube(
  songVideoId: string,
): Promise<ExtractedSongInfo> {
  const info = await extractYouTubeVideoContext(songVideoId);
  return {
    videoId: info.videoId,
    canonicalUrl: info.canonicalUrl,
    title: info.title,
    artist: info.author,
    thumbnail: info.thumbnail ?? `https://i.ytimg.com/vi/${songVideoId}/hqdefault.jpg`,
    durationSeconds: info.durationSeconds,
    description: info.description,
    lyricsOrTranscript: info.transcript,
  };
}

const FORMAT_TONE_GUIDANCE: Record<
  ScriptFormatTone,
  { label: string; instructions: string }
> = {
  short_60s: {
    label: 'Short 60s',
    instructions:
      'Guion vertical de máximo 60 segundos (~130-160 palabras). Ritmo ultrarrápido, frases cortas con cortes visuales, retención máxima desde el segundo 0.',
  },
  long_video: {
    label: 'Vídeo largo',
    instructions:
      'Guion estructurado para vídeo largo de YouTube (6-10 minutos). Incluye introducción clara, bloques temáticos con transiciones naturales, desarrollo profundo y cierre memorable.',
  },
  educational_history: {
    label: 'Educativo/Historia',
    instructions:
      'Narrativa educativa o histórica con storytelling envolvente, contexto claro, datos precisos, giro narrativo y conclusión reflexiva.',
  },
  dynamic: {
    label: 'Dinámico',
    instructions:
      'Estilo conversacional, energético y cercano, ideal para creadores modernos. Combina ritmo ágil, preguntas retóricas y puntos clave accionables.',
  },
};

const PLATFORM_DISPLAY: Record<VideoSourcePlatform, string> = {
  youtube: 'YouTube',
  twitch: 'Twitch',
  kick: 'Kick',
  upload: 'Vídeo MP4',
};

export interface GeneratedScriptPayload {
  viralScore: number;
  viralScoreReason: string;
  viralTitle: string;
  hook: string;
  body: string;
  cta: string;
  description: string;
  hashtags: string;
  songSegmentLabel: string | null;
  songStartSec: number | null;
  songSyncNotes: string | null;
  clipStartSec: number;
  clipEndSec: number;
  clipSubtitleBlocks: SubtitleBlock[];
}

function formatDurationLabel(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs} segundos`;
  if (secs === 0) return mins === 1 ? '1 minuto' : `${mins} minutos`;
  return `${mins} min ${secs} s`;
}

function formatMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const KEYWORD_DM_CTA_REGEX =
  /[^.!?\n]*\b(?:escribe|comenta|pon|deja)\b[^.!?\n]{0,50}\b(?:te lo paso|te lo env[ií]o|te lo mando|te paso|te mando|te env[ií]o|por dm|al privado|el enlace|la gu[ií]a|el link)\b[^.!?\n]*[.!?]?/gi;

function sanitizeNoKeywordDmText(text: string, fallback = ''): string {
  const cleaned = text
    .replace(KEYWORD_DM_CTA_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || fallback;
}

const EMOJI_DETECT_REGEX = /\p{Extended_Pictographic}/u;

function ensureTitleHasSticker(title: string, fallbackIndex: number): string {
  const clean = sanitizeNoKeywordDmText(title).trim();
  if (!clean) return `🔥 Clip viral #${fallbackIndex + 1}`;
  if (EMOJI_DETECT_REGEX.test(clean)) return clean;
  const stickers = ['🔥', '🤯', '⚡', '🎯', '🎙️', '😱'];
  return `${stickers[fallbackIndex % stickers.length]} ${clean}`;
}

function ensureDescriptionHasSticker(desc: string): string {
  const clean = sanitizeNoKeywordDmText(desc).trim();
  if (!clean) return '🔥 ¿Tú qué opinas sobre este momento? Déjalo en comentarios.';
  if (EMOJI_DETECT_REGEX.test(clean)) return clean;
  return `🔥 ${clean}`;
}

export async function generateOriginalClipsWithGemini(params: {
  video: ExtractedVideoSourceInfo;
  song?: ExtractedSongInfo | null;
  extraContext?: string;
  formatTone: ScriptFormatTone;
  clipDurationSeconds: number;
  clipCount: number;
}): Promise<GeneratedScriptPayload[]> {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada en el servidor. Revisa Settings > Secrets.',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const safeDuration = Math.min(120, Math.max(30, Math.round(params.clipDurationSeconds)));
  const safeCount = Math.min(10, Math.max(1, Math.round(params.clipCount)));
  const minWords = Math.round(safeDuration * 2.2);
  const maxWords = Math.round(safeDuration * 2.65);
  const durationLabel = formatDurationLabel(safeDuration);

  const tone = FORMAT_TONE_GUIDANCE[params.formatTone];
  const platformName = PLATFORM_DISPLAY[params.video.platform];

  const sourceContext = [
    `Plataforma de origen: ${platformName} (${params.video.kind})`,
    `Título del contenido de referencia: ${params.video.title}`,
    params.video.author ? `Creador / Streamer original: ${params.video.author}` : '',
    params.video.durationSeconds
      ? `Duración aproximada del origen: ${formatMmSs(params.video.durationSeconds)}`
      : '',
    params.video.description
      ? `Descripción / metadatos extraídos:\n${params.video.description}`
      : '',
    params.video.transcript
      ? `Transcripción extraída:\n${params.video.transcript}`
      : `No había transcripción pública disponible en ${platformName}; apóyate en el título, creador, metadatos y estilo de directos/clips de ${platformName} para crear guiones y momentos virales de altísimo impacto.`,
    params.extraContext?.trim()
      ? `Notas adicionales del creador sobre el momento o enfoque deseado:\n${params.extraContext.trim().slice(0, 1200)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const hasSong = Boolean(params.song);
  const songDurationSec = params.song?.durationSeconds ?? 195;

  const songSection = params.song
    ? `\n\nCANCIÓN DE YOUTUBE PARA SINCRONIZAR LOS CLIPS:
- Título de la canción: ${params.song.title}
- Artista / Canal: ${params.song.artist ?? 'Desconocido'}
- Duración aproximada de la canción: ${formatMmSs(songDurationSec)} (${songDurationSec} segundos)
${params.song.description ? `- Descripción / info de la canción:\n${params.song.description.slice(0, 1200)}` : ''}
${params.song.lyricsOrTranscript ? `- Letra / transcripción detectada:\n${params.song.lyricsOrTranscript.slice(0, 2500)}` : ''}

REGLAS OBLIGATORIAS DE SINCRONIZACIÓN MUSICAL:
1. Cada clip debe diseñarse específicamente para sonar y encajar con una parte concreta y diferente de esta canción (por ejemplo: Clip 1 con el estribillo o drop principal, Clip 2 con el build-up / subida de tensión, Clip 3 con la intro atmosférica o verso rápido, Clip 4 con el puente emocional o segundo drop, etc.) de forma que el creador pueda aprovechar CUALQUIER parte de la canción.
2. En "songStartSec", indica el segundo exacto de inicio dentro de la canción (entero entre 0 y ${Math.max(10, songDurationSec - 15)}). Si generas varios clips, reparte los segundos de inicio a lo largo de distintas secciones de la canción.
3. En "songSegmentLabel", escribe un resumen corto y claro del tramo musical, por ejemplo: "0:48 – 1:18 · Drop principal" o "0:12 – 0:42 · Build-up de tensión".
4. En "songSyncNotes", da instrucciones precisas de edición al beat: en qué segundo cortar el plano, dónde meter el giro narrativo para coincidir con el beat/drop, cómo modular la energía de la voz sobre la música y qué ritmo de cortes usar.`
    : '';

  const countInstruction =
    safeCount === 1
      ? `Genera exactamente 1 clip/guion 100% original en español basado en este contenido de ${platformName}.`
      : `Genera exactamente ${safeCount} clips/guiones 100% originales y distintos entre sí en español basados en este contenido de ${platformName} (cada clip debe abordar un ángulo, momento, reacción o punto clave diferente, sin repetir ganchos ni títulos).`;

  const scoreInstruction = `PUNTUACIÓN DE CALIDAD Y VIRALIDAD (1 a 100):
- Evalúa honestamente cada clip del 1 al 100 en "viralScore" según: fuerza del gancho en los primeros 3 segundos, potencial real de retención completa, claridad emocional/sorpresa${hasSong ? ' y qué tan bien encaja el ritmo del clip con la sección elegida de la canción' : ''}.
- Diferencia las notas de forma realista entre clips (por ejemplo: 92 para un clip sobresaliente, 83 para uno muy sólido, 71 para un ángulo más de nicho), sin repetir siempre el mismo número.
- Explica en 1-2 frases directas en "viralScoreReason" por qué obtuvo exactamente esa puntuación.`;

  const itemProperties: Record<string, unknown> = {
    viralScore: {
      type: Type.INTEGER,
      description:
        'Puntuación honesta de calidad y potencial viral del clip entre 1 y 100.',
    },
    viralScoreReason: {
      type: Type.STRING,
      description:
        'Explicación breve en español (1-2 frases) de por qué el clip recibe esa puntuación de 1 a 100.',
    },
    viralTitle: {
      type: Type.STRING,
      description:
        'Título viral atractivo optimizado para CTR en español con 1 o 2 stickers/emojis relevantes (ej. 🔥, 😱, 🤯, ⚡, 🎙️, 🎯).',
    },
    clipStartSec: {
      type: Type.INTEGER,
      description:
        'Segundo exacto de inicio dentro del vídeo original donde comienza este clip viral (entero >= 0).',
    },
    clipEndSec: {
      type: Type.INTEGER,
      description:
        'Segundo exacto de fin dentro del vídeo original donde termina este clip viral (entero > clipStartSec).',
    },
    spokenTranscript: {
      type: Type.STRING,
      description:
        'Transcripción literal y natural de lo que se dice exactamente en el vídeo durante el tramo [clipStartSec, clipEndSec] para mostrar como subtítulos sincronizados en el centro del clip.',
    },
    hook: {
      type: Type.STRING,
      description:
        'Gancho de los primeros 0 a 5 segundos listo para decir a cámara o abrir el clip.',
    },
    body: {
      type: Type.STRING,
      description:
        'Cuerpo completo del guion/clip calibrado a la duración en segundos elegida, claro para locutar o editar.',
    },
    cta: {
      type: Type.STRING,
      description:
        'Llamada a la acción orgánica (pregunta de opinión, debate o seguir la cuenta). PROHIBIDO poner "escribe X y te lo paso/mando/envío".',
    },
    description: {
      type: Type.STRING,
      description:
        'Descripción optimizada en español con stickers/emojis relevantes (🔥, 👇, 💡, 🎙️, ⚡) para YouTube, TikTok e Instagram. PROHIBIDO poner "escribe tal palabra y te lo paso".',
    },
    hashtags: {
      type: Type.STRING,
      description:
        'Entre 5 y 8 hashtags relevantes separados por espacios (ej. #clips #twitch #shorts).',
    },
  };

  const requiredFields = [
    'viralScore',
    'viralScoreReason',
    'viralTitle',
    'clipStartSec',
    'clipEndSec',
    'spokenTranscript',
    'hook',
    'body',
    'cta',
    'description',
    'hashtags',
  ];

  if (hasSong) {
    itemProperties['songSegmentLabel'] = {
      type: Type.STRING,
      description:
        'Etiqueta corta del tramo de la canción que mejor encaja con este clip, ej. "0:45 – 1:15 · Drop principal".',
    };
    itemProperties['songStartSec'] = {
      type: Type.INTEGER,
      description:
        'Segundo exacto de inicio dentro de la canción de YouTube (entero >= 0).',
    };
    itemProperties['songSyncNotes'] = {
      type: Type.STRING,
      description:
        'Indicaciones concretas de edición y ritmo para sincronizar los cortes, el gancho y el clímax con esa parte de la canción.',
    };
    requiredFields.push('songSegmentLabel', 'songStartSec', 'songSyncNotes');
  }

  const clipTimingInstruction = `EXTRACCIÓN REAL DE CLIPS Y SUBTÍTULOS:
- Mira/analiza el vídeo real y selecciona los ${safeCount} momentos MÁS VIRALES y distintos entre sí (sin solapar rangos de segundos).
- Para cada clip, devuelve "clipStartSec" y "clipEndSec" (segundos reales exactos dentro del vídeo original, con una duración aproximada de ${safeDuration} segundos, o ajustada si el vídeo total es más corto).
- En "spokenTranscript", escribe exactamente lo que se dice en el audio del vídeo durante ese tramo [clipStartSec, clipEndSec] para mostrarlo como subtítulos en el centro del vídeo.

REGLAS OBLIGATORIAS DE ESTILO Y COPY:
- Incluye siempre stickers/emojis llamativos y coherentes (🔥, 😱, 🤯, ⚡, 🎙️, 💡, 🎯, 👇) tanto en "viralTitle" (1-2 emojis) como en "description" (2-4 emojis).
- PROHIBICIÓN ABSOLUTA: NUNCA pongas frases del estilo "escribe [PALABRA] y te lo paso", "comenta [PALABRA] y te mando/envío el enlace/guía/DM" ni ningún CTA de palabra clave en ningún campo (cta, description, hook o body). Usa solo cierres naturales de opinión, debate o seguimiento.`;

  const promptText = `${countInstruction}

Duración objetivo por cada clip: ${durationLabel} (${safeDuration} segundos exactos de ritmo/locución, aproximadamente entre ${minWords} y ${maxWords} palabras totales entre gancho, cuerpo y CTA).
Formato y tono elegido: ${tone.label}
Indicaciones del formato: ${tone.instructions}

${clipTimingInstruction}

${scoreInstruction}

Material fuente:
${sourceContext}${songSection}`;

  const modelConfig = {
    systemInstruction:
      'Eres un editor viral y director de clips senior (estilo OpusClip) para creadores de contenido en español (YouTube Shorts, TikTok, Instagram Reels, Twitch y Kick). Identificas los tramos exactos más virales del vídeo real (clipStartSec y clipEndSec), transcribes con fidelidad lo que se habla en cada clip para los subtítulos centrales, evalúas con criterio real cada clip del 1 al 100, incluyes stickers/emojis en títulos y descripciones, y NUNCA usas CTAs spam de "escribe tal palabra y te lo paso/envío". Responde exclusivamente en español y devuelve el JSON solicitado.',
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        clips: {
          type: Type.ARRAY,
          description: `Lista con exactamente ${safeCount} clips/guiones originales.`,
          items: {
            type: Type.OBJECT,
            properties: itemProperties,
            required: requiredFields,
          },
        },
      },
      required: ['clips'],
    },
  };

  const callClipModels = async (contents: unknown) =>
    generateContentWithQuotaFallback(ai, {
      models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      contents,
      config: modelConfig,
      timeoutMs: 55_000,
    });

  let response: Awaited<ReturnType<typeof ai.models.generateContent>>;

  // For YouTube URLs, pass the real YouTube video directly via fileData.fileUri so Gemini watches & listens to the actual video!
  if (params.video.platform === 'youtube') {
    try {
      response = await callClipModels([
        { fileData: { fileUri: params.video.canonicalUrl } },
        { text: promptText },
      ]);
    } catch (videoUriErr) {
      if (isGeminiQuotaError(videoUriErr)) {
        throw videoUriErr;
      }
      console.warn(
        'Gemini direct YouTube video fileUri analysis fell back to metadata mode:',
        videoUriErr instanceof Error ? videoUriErr.message : videoUriErr,
      );
      response = await callClipModels(promptText);
    }
  } else {
    response = await callClipModels(promptText);
  }

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini devolvió una respuesta vacía al generar los clips.');
  }

  type RawGeneratedClip = Partial<GeneratedScriptPayload> & {
    spokenTranscript?: string;
  };
  let parsed: { clips?: RawGeneratedClip[] };
  try {
    parsed = JSON.parse(rawText) as {
      clips?: RawGeneratedClip[];
    };
  } catch (err) {
    console.error('Failed to parse Gemini JSON output:', rawText);
    throw new Error('No se pudieron interpretar los guiones generados por Gemini.', {
      cause: err,
    });
  }

  const clips = Array.isArray(parsed.clips) ? parsed.clips.slice(0, safeCount) : [];
  if (clips.length === 0) {
    throw new Error('Gemini no devolvió ningún clip utilizable.');
  }

  const maxSongStart = Math.max(0, songDurationSec - 10);
  const videoTotalDur = params.video.durationSeconds;

  const normalized: GeneratedScriptPayload[] = clips.map((clip, idx) => {
    const rawScore = Number(clip.viralScore);
    const viralScore = Number.isFinite(rawScore)
      ? Math.min(100, Math.max(1, Math.round(rawScore)))
      : 78;

    const rawStart = Number(clip.songStartSec);
    const songStartSec =
      hasSong && Number.isFinite(rawStart)
        ? Math.min(maxSongStart, Math.max(0, Math.round(rawStart)))
        : hasSong
          ? 0
          : null;

    let clipStartSec = Number.isFinite(Number(clip.clipStartSec))
      ? Math.max(0, Math.round(Number(clip.clipStartSec)))
      : idx * Math.max(15, Math.min(safeDuration, 45));
    let clipEndSec = Number.isFinite(Number(clip.clipEndSec))
      ? Math.round(Number(clip.clipEndSec))
      : clipStartSec + safeDuration;

    if (videoTotalDur && videoTotalDur > 5) {
      if (clipStartSec >= videoTotalDur - 3) {
        clipStartSec = Math.max(0, Math.floor((idx * videoTotalDur) / Math.max(1, safeCount)));
      }
      if (clipEndSec <= clipStartSec + 3 || clipEndSec > videoTotalDur) {
        clipEndSec = Math.min(videoTotalDur, clipStartSec + safeDuration);
      }
    } else if (clipEndSec <= clipStartSec + 3) {
      clipEndSec = clipStartSec + safeDuration;
    }

    const actualSpan = Math.max(5, clipEndSec - clipStartSec);
    const spoken =
      (clip.spokenTranscript || '').trim() ||
      [clip.hook, clip.body, clip.cta].filter(Boolean).join(' ').trim();
    const clipSubtitleBlocks = alignPlainTextToBlocks(spoken, actualSpan, 3);

    return {
      viralScore,
      viralScoreReason:
        (clip.viralScoreReason || '').trim() ||
        'Evaluado por fuerza del gancho, ritmo y retención.',
      viralTitle: ensureTitleHasSticker(clip.viralTitle || '', idx),
      hook: sanitizeNoKeywordDmText(clip.hook || ''),
      body: sanitizeNoKeywordDmText(clip.body || ''),
      cta: sanitizeNoKeywordDmText(
        clip.cta || '',
        '¿Tú qué opinas? Déjalo en comentarios y síguenos para más clips.',
      ),
      description: ensureDescriptionHasSticker(clip.description || ''),
      hashtags: (clip.hashtags || '').trim(),
      songSegmentLabel: hasSong
        ? (clip.songSegmentLabel || '').trim() ||
          `${formatMmSs(songStartSec ?? 0)} – ${formatMmSs((songStartSec ?? 0) + safeDuration)}`
        : null,
      songStartSec,
      songSyncNotes: hasSong ? (clip.songSyncNotes || '').trim() || null : null,
      clipStartSec,
      clipEndSec,
      clipSubtitleBlocks,
    };
  });

  // Sort from highest viralScore to lowest so the strongest clip appears first
  normalized.sort((a, b) => b.viralScore - a.viralScore);

  return normalized;
}

export async function generateViralClipPlansFromTranscript(params: {
  videoTitle: string;
  durationSec: number;
  words: SubtitleWord[];
  formatTone: ScriptFormatTone;
  clipDurationSeconds: number;
  clipCount: number;
  extraContext?: string;
}): Promise<GeneratedScriptPayload[]> {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada en el servidor. Revisa Settings > Secrets.',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const safeTotal = Math.max(5, params.durationSec);
  const safeDuration = Math.min(
    Math.round(safeTotal),
    Math.min(120, Math.max(10, Math.round(params.clipDurationSeconds))),
  );
  const safeCount = Math.min(5, Math.max(1, Math.round(params.clipCount)));
  const tone = FORMAT_TONE_GUIDANCE[params.formatTone];

  // Build compact timestamped transcript lines (~10 words per chunk) so Gemini picks exact real cut points
  const timedLines: string[] = [];
  for (let i = 0; i < params.words.length; i += 10) {
    const chunk = params.words.slice(i, i + 10);
    if (chunk.length === 0) continue;
    const s = Math.floor(chunk[0].startSec);
    const e = Math.ceil(chunk[chunk.length - 1].endSec);
    timedLines.push(`[${s}s-${e}s] ${chunk.map((w) => w.word).join(' ')}`);
  }

  const response = await generateContentWithQuotaFallback(ai, {
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    contents: `Analiza esta transcripción real con timestamps de un vídeo de ${Math.round(safeTotal)} segundos titulado "${params.videoTitle}" y extrae los ${safeCount} mejores clips virales reales (sin solapar segmentos cuando la duración del vídeo lo permita).

Duración objetivo por clip: ~${safeDuration} segundos (si el vídeo total dura menos de ${safeDuration}s, usa el rango completo más potente).
Estilo/Tono: ${tone.label} — ${tone.instructions}
${params.extraContext ? `Indicaciones extra del creador: ${params.extraContext.slice(0, 800)}` : ''}

REGLAS OBLIGATORIAS:
- Añade siempre 1-2 stickers/emojis relevantes (🔥, 😱, 🤯, ⚡, 🎙️, 💡, 🎯, 👇) en "viralTitle" y 2-4 emojis en "description".
- PROHIBICIÓN ABSOLUTA: NUNCA escribas "escribe [PALABRA] y te lo paso", "comenta [PALABRA] y te envío/mando..." ni ningún CTA de palabra clave/DM en ningún campo. Usa únicamente CTAs naturales de opinión o seguimiento.

TRANSCRIPCIÓN REAL CON SEGUNDOS:
${timedLines.join('\n').slice(0, 16000)}`,
    config: {
      systemInstruction:
        'Eres un editor viral experto en sacar clips cortos (TikTok, Shorts, Reels) desde vídeos largos. Elige los tramos exactos [clipStartSec, clipEndSec] más impactantes dentro de los segundos reales de la transcripción, evalúa cada clip del 1 al 100 y redacta título viral con emojis/stickers, gancho, resumen del cuerpo, CTA orgánico (NUNCA "escribe tal palabra y te lo paso"), descripción con emojis/stickers y hashtags en español.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          clips: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                clipStartSec: { type: Type.INTEGER },
                clipEndSec: { type: Type.INTEGER },
                viralScore: { type: Type.INTEGER },
                viralScoreReason: { type: Type.STRING },
                viralTitle: { type: Type.STRING },
                hook: { type: Type.STRING },
                body: { type: Type.STRING },
                cta: { type: Type.STRING },
                description: { type: Type.STRING },
                hashtags: { type: Type.STRING },
              },
              required: [
                'clipStartSec',
                'clipEndSec',
                'viralScore',
                'viralScoreReason',
                'viralTitle',
                'hook',
                'body',
                'cta',
                'description',
                'hashtags',
              ],
            },
          },
        },
        required: ['clips'],
      },
    },
    timeoutMs: 55_000,
  });

  const rawText = (response.text ?? '').trim();
  const parsed = JSON.parse(rawText) as {
    clips?: Array<Partial<GeneratedScriptPayload>>;
  };
  const rawClips = Array.isArray(parsed.clips) ? parsed.clips.slice(0, safeCount) : [];
  if (rawClips.length === 0) {
    throw new Error('No se pudieron detectar momentos virales en el vídeo.');
  }

  const normalized: GeneratedScriptPayload[] = rawClips.map((clip, idx) => {
    let start = Number.isFinite(Number(clip.clipStartSec))
      ? Math.max(0, Math.min(Math.floor(safeTotal - 4), Math.round(Number(clip.clipStartSec))))
      : Math.floor((idx * safeTotal) / safeCount);
    let end = Number.isFinite(Number(clip.clipEndSec))
      ? Math.min(Math.ceil(safeTotal), Math.round(Number(clip.clipEndSec)))
      : Math.min(Math.ceil(safeTotal), start + safeDuration);

    if (end <= start + 3) {
      end = Math.min(Math.ceil(safeTotal), start + safeDuration);
    }
    if (end <= start + 2) {
      start = 0;
      end = Math.ceil(safeTotal);
    }

    // Slice the REAL word-by-word timestamps inside [start, end] and shift relative to 0s!
    const slicedWords: SubtitleWord[] = params.words
      .filter((w) => w.endSec >= start && w.startSec <= end)
      .map((w) => ({
        word: w.word,
        startSec: Number(Math.max(0, w.startSec - start).toFixed(3)),
        endSec: Number(Math.max(0.05, Math.min(end - start, w.endSec - start)).toFixed(3)),
      }));

    const blocks =
      slicedWords.length > 0
        ? groupWordsIntoBlocks(slicedWords, 3)
        : alignPlainTextToBlocks(
            [clip.hook, clip.body, clip.cta].filter(Boolean).join(' '),
            Math.max(5, end - start),
            3,
          );

    const rawScore = Number(clip.viralScore);
    const viralScore = Number.isFinite(rawScore)
      ? Math.min(100, Math.max(1, Math.round(rawScore)))
      : 82;

    return {
      viralScore,
      viralScoreReason:
        (clip.viralScoreReason || '').trim() ||
        'Momento seleccionado automáticamente por intensidad y retención.',
      viralTitle: ensureTitleHasSticker(clip.viralTitle || '', idx),
      hook: sanitizeNoKeywordDmText(clip.hook || ''),
      body: sanitizeNoKeywordDmText(clip.body || ''),
      cta: sanitizeNoKeywordDmText(
        clip.cta || '',
        '¿Qué piensas de esto? Cuéntalo en comentarios.',
      ),
      description: ensureDescriptionHasSticker(clip.description || ''),
      hashtags: (clip.hashtags || '').trim(),
      songSegmentLabel: null,
      songStartSec: null,
      songSyncNotes: null,
      clipStartSec: start,
      clipEndSec: end,
      clipSubtitleBlocks: blocks,
    };
  });

  normalized.sort((a, b) => b.viralScore - a.viralScore);
  return normalized;
}

export interface DetectedFaceCue {
  atSec: number;
  cropX: number; // 18..82 horizontal percentage of the 16:9 frame where the active speaker's face is located
  side: 'left' | 'center' | 'right';
  note?: string;
}

function normalizeDetectedFaceCues(
  rawCues: Array<{
    atSec?: number;
    cropX?: number;
    side?: string;
    note?: string;
  }>,
  startSec: number,
  endSec: number,
  duration: number,
): DetectedFaceCue[] {
  const cleaned: DetectedFaceCue[] = [];

  for (const item of rawCues.slice(0, 32)) {
    const rawAt = Number(item.atSec);
    if (!Number.isFinite(rawAt)) continue;
    // Handle case where model returned absolute seconds instead of relative seconds
    const rawRel =
      rawAt >= startSec && rawAt <= endSec && startSec > 5
        ? rawAt - startSec
        : rawAt;
    const relSec = Math.round(rawRel * 10) / 10;
    const clampedAt = Math.max(0, Math.min(Math.max(1, duration - 0.5), relSec));

    const rawX = Number(item.cropX);
    const cropX = Number.isFinite(rawX)
      ? Math.max(18, Math.min(82, Math.round(rawX)))
      : item.side === 'left'
        ? 28
        : item.side === 'right'
          ? 72
          : 50;

    const side: 'left' | 'center' | 'right' =
      cropX <= 38 ? 'left' : cropX >= 62 ? 'right' : 'center';

    const note =
      typeof item.note === 'string' ? item.note.trim().slice(0, 64) : undefined;

    cleaned.push({ atSec: clampedAt, cropX, side, note });
  }

  cleaned.sort((a, b) => a.atSec - b.atSec);

  // Deduplicate cuts within 0.4s of each other and drop redundant identical framing
  const deduped: DetectedFaceCue[] = [];
  for (const cue of cleaned) {
    const last = deduped[deduped.length - 1];
    if (last && Math.abs(cue.atSec - last.atSec) <= 0.4) {
      deduped[deduped.length - 1] = cue;
    } else if (last && Math.abs(cue.cropX - last.cropX) <= 4) {
      continue;
    } else {
      deduped.push(cue);
    }
  }

  if (deduped.length === 0) {
    return [{ atSec: 0, cropX: 50, side: 'center', note: 'Encuadre centrado' }];
  }
  if (deduped[0].atSec !== 0) {
    deduped.unshift({ ...deduped[0], atSec: 0 });
  }

  return deduped;
}

const faceFramingCache = new Map<
  string,
  { cues: DetectedFaceCue[]; expiresAt: number }
>();
const FACE_FRAMING_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const modelQuotaCooldownUntil = new Map<string, number>();
const MODEL_QUOTA_COOLDOWN_MS = 15 * 60 * 1000; // 15 min cooldown after 429

function isGeminiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('rate-limits')
  );
}

async function generateContentWithQuotaFallback(
  ai: GoogleGenAI,
  opts: {
    models: readonly string[];
    contents: unknown;
    config: Record<string, unknown>;
    timeoutMs: number;
  },
): Promise<Awaited<ReturnType<typeof ai.models.generateContent>>> {
  const now = Date.now();
  // Prefer models NOT currently in 429 cooldown so subsequent clips skip straight to the available pool
  const orderedModels = [
    ...opts.models.filter((m) => (modelQuotaCooldownUntil.get(m) ?? 0) <= now),
    ...opts.models.filter((m) => (modelQuotaCooldownUntil.get(m) ?? 0) > now),
  ];

  let lastError: unknown;
  let sawQuotaError = false;

  for (let i = 0; i < orderedModels.length; i++) {
    const model = orderedModels[i];
    try {
      const mergedConfig: Record<string, unknown> = {
        ...opts.config,
        abortSignal: AbortSignal.timeout(opts.timeoutMs),
      };
      if (model === 'gemini-3.5-flash-lite') {
        delete mergedConfig['thinkingConfig'];
      }
      return await ai.models.generateContent({
        model,
        contents: opts.contents as never,
        config: mergedConfig as never,
      });
    } catch (err) {
      lastError = err;
      if (isGeminiQuotaError(err)) {
        sawQuotaError = true;
        modelQuotaCooldownUntil.set(model, Date.now() + MODEL_QUOTA_COOLDOWN_MS);
        console.warn(`Gemini quota reached on ${model}, falling back to next model...`);
        continue;
      }
      // On non-quota error, try fallback model if available
      if (i < orderedModels.length - 1) {
        console.warn(`Gemini error on ${model}, trying fallback model:`, err);
        continue;
      }
      throw err;
    }
  }

  if (sawQuotaError) {
    throw new Error(
      'Se ha alcanzado temporalmente el límite diario gratuito de Gemini en los modelos disponibles. Espera a que se reinicie la cuota o selecciona una clave API con facturación activada en Settings → Secrets.',
    );
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('No se pudo completar la generación con IA.');
}

export async function detectFaceFramingCuesWithGemini(params: {
  youtubeUrl: string;
  clipStartSec: number;
  clipEndSec: number;
  onProgress?: (percent: number, stage: string) => void;
}): Promise<DetectedFaceCue[]> {
  const emit = (percent: number, stage: string) => {
    try {
      params.onProgress?.(Math.max(1, Math.min(100, Math.round(percent))), stage);
    } catch {
      // ignore progress callback errors
    }
  };

  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }

  const parsed = parseVideoSourceUrl(params.youtubeUrl);
  if (!parsed || parsed.platform !== 'youtube') {
    throw new Error('Solo se puede analizar encuadre visual en vídeos de YouTube.');
  }

  const startSec = Math.max(0, Math.round(params.clipStartSec));
  const endSec = Math.max(startSec + 4, Math.round(params.clipEndSec));
  const duration = endSec - startSec;

  const cacheKey = `v2:${parsed.videoId}:${startSec}:${endSec}`;
  const cached = faceFramingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.cues.length > 0) {
    emit(45, 'Recuperando encuadre facial ya analizado para este clip...');
    emit(95, 'Aplicando coordenadas de cara 9:16...');
    return cached.cues;
  }

  emit(8, `Preparando tramo ${formatMmSs(startSec)} – ${formatMmSs(endSec)}...`);

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const cuesSchema = {
    type: Type.OBJECT,
    properties: {
      cues: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            atSec: {
              type: Type.NUMBER,
              description: `Segundo relativo exacto con décimas (ej. 0, 4.2, 11.5) desde el inicio del clip (0 a ${Math.max(1, duration - 0.5)}).`,
            },
            cropX: {
              type: Type.INTEGER,
              description:
                'Posición horizontal X exacta del centro de la cara del hablante en el fotograma 16:9 (18=extremo izquierdo, 50=centro exacto, 82=extremo derecho).',
            },
            side: {
              type: Type.STRING,
              description: 'Uno de: "left", "center" o "right".',
            },
            note: {
              type: Type.STRING,
              description:
                'Nota muy corta del plano (ej. "Primer plano invitado", "Plano doble izq.", "Plano doble der.").',
            },
          },
          required: ['atSec', 'cropX', 'side'],
        },
      },
    },
    required: ['cues'],
  };

  const buildClipVideoPart = () => ({
    fileData: {
      fileUri: parsed.canonicalUrl,
    },
    videoMetadata: {
      startOffset: `${startSec}s`,
      endOffset: `${endSec}s`,
      fps: 1,
    },
  });

  const visualPrompt = `Analiza visualmente este clip de vídeo de ${duration} segundos (tramo original ${formatMmSs(startSec)} a ${formatMmSs(endSec)}) a 1 fotograma por segundo.
Tu objetivo es generar cortes secos INSTANTÁNEOS (sin barridos ni retraso) en vertical 9:16 tipo OpusClip AI Reframe para mantener SIEMPRE la cara de quien habla centrada justo en el momento exacto en que cambia la cámara o empieza a hablar la otra persona.

REGLAS CRÍTICAS DE PRECISIÓN Y SINCRONIZACIÓN:
1. Revisa el vídeo desde 0.0s hasta ${duration}s y detecta CADA cambio real de cámara/perspectiva y CADA cambio de hablante.
2. SIN RETRASO: devuelve "atSec" como segundo RELATIVO exacto con décimas (ej. 0, 3.5, 9.2, 14.8; empezando siempre en 0). Marca el instante EXACTO en que entra el plano nuevo o empieza a hablar la otra persona — si dudas entre dos décimas, adelántalo 0.2s–0.3s para que el corte seco nunca llegue tarde.
3. Mide con precisión la coordenada horizontal "cropX" (18 a 82) del CENTRO DE LA CARA del hablante en el fotograma horizontal 16:9:
   - Primer plano individual (1 sola persona en pantalla): mide exactamente dónde está su cabeza (normalmente cropX entre 44 y 56, side: "center"; si está descentrada a un lado en su plano individual, usa 38 o 62 según corresponda).
   - Plano general / doble de podcast (2 personas en mesa o sofá): NUNCA pongas cropX = 50 (eso enfoca la mesa vacía entre ambos).
     * Cuando habla la persona de la IZQUIERDA: mide el centro exacto de su cara (normalmente cropX entre 22 y 34, side: "left").
     * Cuando habla la persona de la DERECHA: mide el centro exacto de su cara (normalmente cropX entre 66 y 78, side: "right").
   - Plano de 3 personas: enfoca a la que está hablando (izquierda ~22, centro ~50, derecha ~78).
4. Cada cambio será un CORTE SECO inmediato (la cámara no se desplaza, cambia de golpe), así que clava el segundo exacto del cambio y no inventes cambios cuando sigue hablando la misma persona en el mismo plano.`;

  // Use gemini-3.5-flash-lite first (separate, higher free-tier daily quota + fast vision),
  // falling back to gemini-4-hydrogen if needed — single pass saves 50% quota per clip.
  const modelChain = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;

  const generateWithFallback = async (
    contents: unknown[],
    systemInstruction: string,
    timeoutMs: number,
    includeMediaResolution: boolean,
  ): Promise<DetectedFaceCue[]> => {
    let lastError: unknown;
    let sawQuotaError = false;

    for (let i = 0; i < modelChain.length; i++) {
      const model = modelChain[i];
      try {
        const config: Record<string, unknown> = {
          systemInstruction,
          abortSignal: AbortSignal.timeout(timeoutMs),
          responseMimeType: 'application/json',
          responseSchema: cuesSchema,
        };
        if (includeMediaResolution) {
          config['mediaResolution'] = MediaResolution.MEDIA_RESOLUTION_LOW;
        }
        if (model === 'gemini-4-hydrogen') {
          config['thinkingConfig'] = { thinkingLevel: ThinkingLevel.LOW };
        }

        const response = await ai.models.generateContent({
          model,
          contents: contents as never,
          config: config as never,
        });

        const rawText = (response.text ?? '').trim();
        const parsedJson = JSON.parse(rawText) as {
          cues?: Array<{
            atSec?: number;
            cropX?: number;
            side?: string;
            note?: string;
          }>;
        };
        return normalizeDetectedFaceCues(
          Array.isArray(parsedJson.cues) ? parsedJson.cues : [],
          startSec,
          endSec,
          duration,
        );
      } catch (err) {
        lastError = err;
        if (isGeminiQuotaError(err)) {
          sawQuotaError = true;
          console.warn(`Auto-cara quota exceeded on ${model}, trying fallback model...`);
          if (i < modelChain.length - 1) {
            emit(42, 'Cuota temporal alcanzada, cambiando automáticamente a modelo alternativo...');
          }
          continue;
        }
        // Non-quota error (e.g. YouTube video indexing timeout): try next model or bubble up
        console.warn(`Auto-cara error on ${model}:`, err);
        if (i < modelChain.length - 1) continue;
      }
    }

    if (sawQuotaError) {
      throw new Error(
        'Se ha alcanzado el límite diario gratuito de la API de Gemini para Auto-cara. Espera a que se reinicie la cuota o selecciona una clave API con facturación activada en Settings → Secrets para ampliar el límite.',
      );
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('No se pudo analizar el encuadre facial del vídeo.');
  };

  // Fast real-frame fallback using YouTube's official storyboard thumbnails if direct video indexing times out
  const runYouTubeFramesFallback = async (): Promise<DetectedFaceCue[]> => {
    emit(64, 'Fase rápida · Analizando capturas reales del vídeo...');
    const frameUrls = [
      `https://i.ytimg.com/vi/${parsed.videoId}/hq1.jpg`,
      `https://i.ytimg.com/vi/${parsed.videoId}/hq2.jpg`,
      `https://i.ytimg.com/vi/${parsed.videoId}/hq3.jpg`,
      `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
    ];

    const frameParts: Array<
      | { inlineData: { mimeType: string; data: string } }
      | { text: string }
    > = [];

    const fetched = await Promise.all(
      frameUrls.map(async (url, idx) => {
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
          if (!r.ok) return null;
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 1500) return null;
          return { idx, data: buf.toString('base64') };
        } catch {
          return null;
        }
      }),
    );

    for (const f of fetched) {
      if (!f) continue;
      frameParts.push({ text: `Captura ${f.idx + 1} del vídeo:` });
      frameParts.push({
        inlineData: { mimeType: 'image/jpeg', data: f.data },
      });
    }

    if (frameParts.length === 0) {
      return [{ atSec: 0, cropX: 50, side: 'center', note: 'Encuadre centrado' }];
    }

    frameParts.push({
      text: `Analiza estas capturas reales del vídeo para dirigir un clip de ${duration} segundos en vertical 9:16.
- Si es un plano de 1 sola persona centrada, devuelve un cue centrado en su cara (cropX ~46-54).
- Si es un plano doble de podcast con 2 personas a izquierda y derecha, mide exactamente dónde está la cara izquierda (ej. 24-32) y la cara derecha (ej. 68-76) y crea una secuencia natural de cambios de plano cubriendo de 0s a ${duration}s sin enfocar nunca el hueco vacío del centro.`,
    });

    return generateWithFallback(
      frameParts,
      'Eres un detector de caras 9:16. Mides la posición horizontal exacta cropX (18-82) de las caras visibles en las capturas reales del vídeo y devuelves JSON válido.',
      16_000,
      false,
    );
  };

  emit(18, 'IA escaneando fotogramas, caras y cambios de cámara...');
  let finalCues: DetectedFaceCue[];

  try {
    finalCues = await generateWithFallback(
      [buildClipVideoPart(), { text: visualPrompt }],
      'Eres un director de fotografía y motor de detección facial 9:16 de alta precisión (estilo OpusClip AI Reframe). Observas el tramo real del vídeo y devuelves coordenadas exactas cropX (18-82) y segundos de corte precisos en JSON.',
      38_000,
      true,
    );
  } catch (err) {
    // If all models hit quota limits, do NOT burn more quota on thumbnails — surface the clean message directly
    if (isGeminiQuotaError(err)) {
      throw err;
    }
    console.warn('Direct YouTube video face scan fallback to real frames:', err);
    finalCues = await runYouTubeFramesFallback();
  }

  emit(94, 'Calibrando recorte vertical 9:16 y guardando cambios de cámara...');

  if (faceFramingCache.size >= 100) {
    const oldestKey = faceFramingCache.keys().next().value;
    if (oldestKey) faceFramingCache.delete(oldestKey);
  }
  faceFramingCache.set(cacheKey, {
    cues: finalCues,
    expiresAt: Date.now() + FACE_FRAMING_CACHE_TTL_MS,
  });

  return finalCues;
}



