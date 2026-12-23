import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ExternalVideoProviderId = 'apify' | 'cobalt' | 'rapidapi' | 'custom';

export interface ExternalVideoApiStatus {
  configured: boolean;
  provider: ExternalVideoProviderId | null;
}

const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024; // 500 MB safety cap
const FETCH_TIMEOUT_MS = 120_000;

function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  const family = net.isIP(clean);
  if (family === 4) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = clean.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export async function assertSafePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('La URL de vídeo no es válida.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Solo se permiten enlaces HTTP/HTTPS.');
  }
  const hostname = parsed.hostname.trim().toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Host de vídeo no permitido.');
  }
  if (net.isIP(hostname) !== 0) {
    if (isPrivateIpAddress(hostname)) {
      throw new Error('Dirección IP no permitida.');
    }
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('No se pudo resolver el dominio del vídeo.');
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error('La dirección resuelta del vídeo no es pública.');
    }
  }
  return parsed;
}

function getRapidApiKey(): string {
  const candidates = [
    process.env['RAPIDAPI_KEY'],
    process.env['RAPID_API_KEY'],
    process.env['X_RAPIDAPI_KEY'],
    process.env['X-RapidAPI-Key'],
    process.env['x-rapidapi-key'],
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      const cleaned = val
        .trim()
        .replace(/^['"`]+|['"`]+$/g, '')
        .replace(/^x-rapidapi-key\s*:\s*/i, '')
        .replace(/^['"`]+|['"`]+$/g, '')
        .trim();
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function isValidServiceUrl(raw: string | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.');
  } catch {
    return false;
  }
}

function normalizeRapidApiHost(raw: string | undefined): string {
  if (!raw || !raw.trim()) return '';
  let candidate = raw.trim();
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).hostname;
    } catch {
      return '';
    }
  } else {
    candidate = candidate.split('/')[0] || '';
  }
  candidate = candidate.trim().toLowerCase();
  // Must contain a dot (rejects accidentally pasted 11-char YouTube video IDs like UxxajLWwzqY)
  if (!candidate.includes('.') || candidate.includes(' ')) return '';
  return candidate;
}

function getApifyToken(): string {
  const candidates = [
    process.env['APIFY_API_TOKEN'],
    process.env['APIFY_TOKEN'],
    process.env['APIFY_API_KEY'],
    process.env['APIFY_KEY'],
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      const cleaned = val
        .trim()
        .replace(/^['"`]+|['"`]+$/g, '')
        .replace(/^(?:APIFY_API_TOKEN|APIFY_TOKEN|APIFY_API_KEY|APIFY_KEY|token)\s*=\s*/i, '')
        .replace(/^Bearer\s+/i, '')
        .replace(/^['"`]+|['"`]+$/g, '')
        .replace(/\s+/g, '')
        .trim();
      if (cleaned) return cleaned;
    }
  }
  return '';
}

export function getExternalVideoApiStatus(): ExternalVideoApiStatus {
  // Always prefer the user's own self-hosted worker or Cobalt over slower third-party actors
  if (isValidServiceUrl(process.env['CLIP_DOWNLOADER_API_URL'])) {
    return { configured: true, provider: 'custom' };
  }
  if (isValidServiceUrl(process.env['COBALT_API_URL'])) {
    return { configured: true, provider: 'cobalt' };
  }
  if (getApifyToken()) {
    return { configured: true, provider: 'apify' };
  }
  if (getRapidApiKey()) {
    return { configured: true, provider: 'rapidapi' };
  }
  return { configured: false, provider: null };
}

function extractFirstHttpUrl(obj: unknown, depth = 0): string | null {
  if (depth > 4 || !obj) return null;
  if (typeof obj === 'string') {
    if (/^https?:\/\/\S+/i.test(obj.trim())) {
      return obj.trim();
    }
    return null;
  }
  if (Array.isArray(obj)) {
    // Prefer entries marked mp4 / 720p / 1080p when scanning arrays of formats
    const scored = [...obj].sort((a, b) => {
      const sa = JSON.stringify(a || '').toLowerCase();
      const sb = JSON.stringify(b || '').toLowerCase();
      const score = (s: string) =>
        (s.includes('mp4') ? 4 : 0) +
        (s.includes('720') ? 3 : 0) +
        (s.includes('1080') ? 2 : 0) +
        (s.includes('audio') && !s.includes('noaudio') ? 2 : 0);
      return score(sb) - score(sa);
    });
    for (const item of scored) {
      const found = extractFirstHttpUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === 'object') {
    const rec = obj as Record<string, unknown>;
    const priorityKeys = [
      'url',
      'downloadUrl',
      'download_url',
      'mp4Url',
      'mp4_url',
      'videoUrl',
      'video_url',
      'link',
      'dlink',
      'fileUrl',
      'streamUrl',
      'data',
      'result',
      'formats',
      'links',
      'videos',
      'items',
    ];
    for (const key of priorityKeys) {
      if (key in rec) {
        const found = extractFirstHttpUrl(rec[key], depth + 1);
        if (found) return found;
      }
    }
    for (const [key, val] of Object.entries(rec)) {
      if (key.toLowerCase().includes('thumb') || key.toLowerCase().includes('image')) {
        continue;
      }
      const found = extractFirstHttpUrl(val, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

interface MediaFormatEntry {
  url?: unknown;
  downloadUrl?: unknown;
  mimeType?: unknown;
  qualityLabel?: unknown;
  quality?: unknown;
  height?: unknown;
  itag?: unknown;
  audioQuality?: unknown;
}

function getFormatUrl(entry: MediaFormatEntry): string | null {
  const candidate =
    typeof entry.url === 'string'
      ? entry.url
      : typeof entry.downloadUrl === 'string'
        ? entry.downloadUrl
        : '';
  const trimmed = candidate.trim();
  return /^https?:\/\/\S+/i.test(trimmed) ? trimmed : null;
}

function parseResolutionHeight(entry: MediaFormatEntry): number {
  if (typeof entry.height === 'number' && Number.isFinite(entry.height)) {
    return entry.height;
  }
  const label = `${String(entry.qualityLabel || '')} ${String(entry.quality || '')}`;
  const match = label.match(/(\d{3,4})p/i);
  if (match) return Number(match[1]) || 0;
  return 0;
}

function pickRapidApiStreams(json: unknown): {
  muxedUrl: string | null;
  videoOnlyUrl: string | null;
  audioOnlyUrl: string | null;
} {
  const empty = { muxedUrl: null, videoOnlyUrl: null, audioOnlyUrl: null };
  if (!json || typeof json !== 'object') return empty;

  const rec = json as Record<string, unknown>;
  const rawFormats = Array.isArray(rec['formats']) ? (rec['formats'] as MediaFormatEntry[]) : [];
  const rawAdaptive = Array.isArray(rec['adaptiveFormats'])
    ? (rec['adaptiveFormats'] as MediaFormatEntry[])
    : [];

  // 1. Prefer muxed progressive MP4 (contains both video & audio)
  const muxedCandidates = rawFormats
    .map((f) => {
      const url = getFormatUrl(f);
      if (!url) return null;
      const mime = String(f.mimeType || '').toLowerCase();
      if (mime && !mime.startsWith('video/')) return null;
      const h = parseResolutionHeight(f);
      const isMp4 = mime.includes('mp4') || Number(f.itag) === 22 || Number(f.itag) === 18;
      const score = (isMp4 ? 100 : 0) + (h === 720 ? 50 : h === 1080 ? 45 : h === 480 ? 25 : h === 360 ? 20 : h > 0 ? 10 : 0);
      return { url, h, score };
    })
    .filter((x): x is { url: string; h: number; score: number } => Boolean(x))
    .sort((a, b) => b.score - a.score);

  // 2. Also inspect adaptiveFormats for HD (720p/1080p) H.264 video-only + audio-only
  const videoOnlyCandidates = rawAdaptive
    .map((f) => {
      const url = getFormatUrl(f);
      if (!url) return null;
      const mime = String(f.mimeType || '').toLowerCase();
      if (!mime.startsWith('video/')) return null;
      const h = parseResolutionHeight(f);
      if (h > 1080) return null; // avoid huge 4K downloads on server cap
      const isMp4 = mime.includes('video/mp4');
      const isH264 = mime.includes('avc1');
      const score =
        (isMp4 ? 100 : 0) +
        (isH264 ? 40 : 0) +
        (h === 720 ? 50 : h === 1080 ? 48 : h === 480 ? 25 : h === 360 ? 15 : 5);
      return { url, h, score };
    })
    .filter((x): x is { url: string; h: number; score: number } => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const audioOnlyCandidates = rawAdaptive
    .map((f) => {
      const url = getFormatUrl(f);
      if (!url) return null;
      const mime = String(f.mimeType || '').toLowerCase();
      if (!mime.startsWith('audio/')) return null;
      const isM4a = mime.includes('audio/mp4') || mime.includes('mp4a');
      const aq = String(f.audioQuality || '').toLowerCase();
      const score = (isM4a ? 100 : 0) + (aq.includes('medium') ? 30 : aq.includes('high') ? 25 : 10);
      return { url, score };
    })
    .filter((x): x is { url: string; score: number } => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const bestMuxed = muxedCandidates[0] ?? null;
  const bestVideoOnly = videoOnlyCandidates[0] ?? null;
  const bestAudioOnly = audioOnlyCandidates[0] ?? null;

  // Use HD adaptive video+audio if muxed is missing OR stuck at <= 360p while adaptive >= 720p is available
  if (bestMuxed && (bestMuxed.h >= 720 || !bestVideoOnly || !bestAudioOnly || bestVideoOnly.h < 720)) {
    return { muxedUrl: bestMuxed.url, videoOnlyUrl: null, audioOnlyUrl: null };
  }
  if (bestVideoOnly && bestAudioOnly) {
    return { muxedUrl: bestMuxed?.url ?? null, videoOnlyUrl: bestVideoOnly.url, audioOnlyUrl: bestAudioOnly.url };
  }
  return {
    muxedUrl: bestMuxed?.url ?? null,
    videoOnlyUrl: null,
    audioOnlyUrl: null,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
): Promise<{ status: number; ok: boolean; json: unknown; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json, rawText };
  } finally {
    clearTimeout(timer);
  }
}

async function downloadRemoteVideoToFile(
  remoteUrl: string,
  outputDir: string,
  extraHeaders?: Record<string, string>,
  onProgress?: (receivedBytes: number, totalBytes: number) => void,
): Promise<string> {
  const safeUrl = await assertSafePublicHttpUrl(remoteUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const tmpPath = path.join(outputDir, `ext_${crypto.randomUUID()}.mp4`);

  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*',
        ...(extraHeaders ?? {}),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      if (
        res.status === 403 &&
        safeUrl.hostname.toLowerCase().includes('googlevideo.com')
      ) {
        throw new Error(
          'El enlace temporal de YouTube (googlevideo.com) está bloqueado por IP (HTTP 403). ytstream firma los enlaces para su propia IP en Alemania; suscríbete al plan gratuito de "YouTube Info & Download API" (youtube-info-download-api.p.rapidapi.com) en tu misma cuenta de RapidAPI para obtener descargas MP4 sin bloqueo de IP.',
        );
      }
      throw new Error(
        `El servicio externo devolvió HTTP ${res.status} al descargar el vídeo.`,
      );
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('El vídeo supera el límite máximo permitido (500 MB).');
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error(
        'La API externa devolvió una página o JSON en lugar del archivo MP4.',
      );
    }

    if (!res.body) {
      throw new Error('Respuesta vacía al descargar el vídeo.');
    }

    let bytesReceived = 0;
    let lastReportAt = 0;
    const nodeStream = Readable.fromWeb(
      res.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
    );
    nodeStream.on('data', (chunk: Buffer) => {
      bytesReceived += chunk.length;
      if (bytesReceived > MAX_DOWNLOAD_BYTES) {
        nodeStream.destroy(
          new Error('El vídeo supera el límite máximo permitido (500 MB).'),
        );
        return;
      }
      if (onProgress) {
        const now = Date.now();
        if (now - lastReportAt > 350) {
          lastReportAt = now;
          onProgress(bytesReceived, contentLength);
        }
      }
    });

    await pipeline(nodeStream, fs.createWriteStream(tmpPath));
    const stat = await fsPromises.stat(tmpPath);
    if (stat.size < 8192) {
      throw new Error('El archivo descargado está vacío o dañado.');
    }
    return tmpPath;
  } catch (err) {
    await fsPromises.unlink(tmpPath).catch(() => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function buildFfmpegHeadersArg(extraHeaders?: Record<string, string>): string {
  const merged: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ...(extraHeaders ?? {}),
  };
  return (
    Object.entries(merged)
      .filter(([, v]) => typeof v === 'string' && v.trim())
      .map(([k, v]) => `${k.replace(/[\r\n:]/g, '')}: ${v.replace(/[\r\n]/g, '')}`)
      .join('\r\n') + '\r\n'
  );
}

async function probeMediaDurationSec(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { maxBuffer: 2 * 1024 * 1024, timeout: 15_000 },
    );
    const d = Number(stdout.trim());
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch {
    return 0;
  }
}

async function sliceRemoteVideoSegmentToFile(params: {
  remoteUrl: string;
  audioRemoteUrl?: string | null;
  outputDir: string;
  startSec: number;
  endSec: number;
  extraHeaders?: Record<string, string>;
}): Promise<{ filePath: string; trimmedOffsetSec: number }> {
  const safeVideoUrl = await assertSafePublicHttpUrl(params.remoteUrl);
  const safeAudioUrl = params.audioRemoteUrl
    ? await assertSafePublicHttpUrl(params.audioRemoteUrl)
    : null;

  const clipSpan = Math.max(2, Math.min(240, params.endSec - params.startSec));
  const sliceBase = Math.max(0, Math.floor((params.startSec - 1.5) * 10) / 10);
  const sliceDuration = Math.min(245, clipSpan + 3.0);
  const outPath = path.join(params.outputDir, `ext_slice_${crypto.randomUUID()}.mp4`);
  const headersArg = buildFfmpegHeadersArg(params.extraHeaders);

  const args: string[] = [
    '-y',
    '-loglevel',
    'error',
    '-rw_timeout',
    '25000000',
    '-reconnect',
    '1',
    '-reconnect_streamed',
    '1',
    '-reconnect_delay_max',
    '5',
    '-headers',
    headersArg,
    '-ss',
    sliceBase.toFixed(3),
    '-i',
    safeVideoUrl.toString(),
  ];

  if (safeAudioUrl) {
    args.push(
      '-rw_timeout',
      '25000000',
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
      '-headers',
      headersArg,
      '-ss',
      sliceBase.toFixed(3),
      '-i',
      safeAudioUrl.toString(),
      '-map',
      '0:v:0',
      '-map',
      '1:a:0?',
    );
  }

  args.push(
    '-t',
    sliceDuration.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outPath,
  );

  try {
    await execFileAsync('ffmpeg', args, {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 70_000,
    });
    const stat = await fsPromises.stat(outPath);
    if (stat.size < 20_000) {
      throw new Error('Tramo remoto demasiado pequeño o vacío.');
    }
    const dur = await probeMediaDurationSec(outPath);
    if (dur < 1.0) {
      throw new Error('Tramo remoto sin duración válida.');
    }
    return { filePath: outPath, trimmedOffsetSec: sliceBase };
  } catch (err) {
    await fsPromises.unlink(outPath).catch(() => {});
    throw err;
  }
}

async function fetchRemoteVideoSmart(params: {
  remoteUrl: string;
  audioRemoteUrl?: string | null;
  outputDir: string;
  startSec: number;
  endSec: number;
  extraHeaders?: Record<string, string>;
  onProgress?: (percent: number, label: string) => void;
  sourceLabel?: string;
}): Promise<{ filePath: string; trimmedOffsetSec: number }> {
  const canSlice =
    Number.isFinite(params.startSec) &&
    Number.isFinite(params.endSec) &&
    params.endSec > params.startSec &&
    params.endSec - params.startSec <= 240;

  if (canSlice) {
    try {
      const span = Math.round(params.endSec - params.startSec);
      params.onProgress?.(
        38,
        `Extrayendo solo tu tramo de ${span}s (sin bajar el vídeo entero)...`,
      );
      const sliced = await sliceRemoteVideoSegmentToFile({
        remoteUrl: params.remoteUrl,
        audioRemoteUrl: params.audioRemoteUrl,
        outputDir: params.outputDir,
        startSec: params.startSec,
        endSec: params.endSec,
        extraHeaders: params.extraHeaders,
      });
      const stat = await fsPromises.stat(sliced.filePath).catch(() => null);
      const mb = stat ? (stat.size / (1024 * 1024)).toFixed(1) : '?';
      params.onProgress?.(54, `Tramo listo (${mb} MB). Montando clip...`);
      return sliced;
    } catch (sliceErr) {
      console.warn(
        'Direct FFmpeg remote slice failed, falling back to full download:',
        sliceErr instanceof Error ? sliceErr.message : sliceErr,
      );
    }
  }

  // Fallback: full file download (capped at MAX_DOWNLOAD_BYTES)
  const labelPrefix = params.sourceLabel ? ` (${params.sourceLabel})` : '';
  const filePath = await downloadRemoteVideoToFile(
    params.remoteUrl,
    params.outputDir,
    params.extraHeaders,
    (received, total) => {
      if (total > 0) {
        const frac = Math.min(1, received / total);
        const mbRec = (received / (1024 * 1024)).toFixed(1);
        const mbTot = (total / (1024 * 1024)).toFixed(1);
        params.onProgress?.(
          Math.round(36 + frac * 20),
          `Descargando fuente${labelPrefix} (${mbRec} / ${mbTot} MB)...`,
        );
      } else {
        const mbRec = (received / (1024 * 1024)).toFixed(1);
        params.onProgress?.(44, `Descargando fuente${labelPrefix} (${mbRec} MB)...`);
      }
    },
  );
  return { filePath, trimmedOffsetSec: 0 };
}

async function resolveWithCobalt(sourceUrl: string): Promise<string> {
  const baseUrl = (process.env['COBALT_API_URL'] || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('COBALT_API_URL no está configurado.');
  }
  await assertSafePublicHttpUrl(baseUrl);

  const apiKey = (process.env['COBALT_API_KEY'] || '').trim();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Api-Key ${apiKey}` } : {}),
  };

  const resp = await fetchJsonWithTimeout(`${baseUrl}/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      url: sourceUrl,
      videoQuality: '720',
      youtubeVideoCodec: 'h264',
      downloadMode: 'auto',
      filenameStyle: 'basic',
    }),
  });

  if (!resp.ok || !resp.json || typeof resp.json !== 'object') {
    throw new Error(
      `La API de Cobalt respondió con error (HTTP ${resp.status}). Revisa COBALT_API_URL y COBALT_API_KEY.`,
    );
  }
  const data = resp.json as { status?: string; url?: string; error?: { code?: string } };
  if (data.status === 'error') {
    throw new Error(
      `Cobalt no pudo obtener el vídeo (${data.error?.code || 'error desconocido'}).`,
    );
  }
  if (!data.url || typeof data.url !== 'string') {
    throw new Error('Cobalt no devolvió una URL de descarga MP4 válida.');
  }
  return data.url;
}

async function resolveWithCustomApi(params: {
  sourceUrl: string;
  sourceVideoId?: string;
  startSec: number;
  endSec: number;
  outputDir: string;
}): Promise<{
  localPath?: string;
  trimmedOffsetSec?: number;
  directUrl?: string;
  directHeaders?: Record<string, string>;
}> {
  const endpoint = (process.env['CLIP_DOWNLOADER_API_URL'] || '').trim();
  if (!endpoint) {
    throw new Error('CLIP_DOWNLOADER_API_URL no está configurado.');
  }
  await assertSafePublicHttpUrl(endpoint);

  const rawApiKey = (process.env['CLIP_DOWNLOADER_API_KEY'] || '').trim();
  const apiKey = rawApiKey
    .replace(/^CLIP_DOWNLOADER_API_KEY\s*=\s*/i, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();
  const headers: Record<string, string> = {
    Accept: 'application/json, video/mp4',
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        url: params.sourceUrl,
        videoId: params.sourceVideoId || '',
        startSec: params.startSec,
        endSec: params.endSec,
        format: 'mp4',
        quality: '720',
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 401) {
        throw new Error(
          apiKey
            ? 'Tu worker de Render rechazó CLIP_DOWNLOADER_API_KEY (HTTP 401). Copia el valor exacto de CLIP_DOWNLOADER_API_KEY en Render → Environment y pégalo idéntico en AI Studio → Secrets (sin espacios ni comillas).'
            : 'Tu worker de Render pide clave (HTTP 401), pero CLIP_DOWNLOADER_API_KEY está vacío en AI Studio → Secrets.',
        );
      }
      throw new Error(
        `El servicio de descarga respondió HTTP ${res.status}${errText ? `: ${errText.slice(0, 700)}` : ''}`,
      );
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // If the custom worker streams raw MP4 bytes directly back
    if (contentType.includes('video/') || contentType.includes('application/octet-stream')) {
      if (!res.body) throw new Error('El worker devolvió un stream vacío.');
      const tmpPath = path.join(params.outputDir, `ext_${crypto.randomUUID()}.mp4`);
      try {
        let bytesReceived = 0;
        const nodeStream = Readable.fromWeb(
          res.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
        );
        nodeStream.on('data', (chunk: Buffer) => {
          bytesReceived += chunk.length;
          if (bytesReceived > MAX_DOWNLOAD_BYTES) {
            nodeStream.destroy(new Error('El vídeo supera el límite de 260 MB.'));
          }
        });
        await pipeline(nodeStream, fs.createWriteStream(tmpPath));
        const rawOffset = Number(res.headers.get('x-clip-offset-sec') || 0);
        const trimmedOffsetSec =
          Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
        return { localPath: tmpPath, trimmedOffsetSec };
      } catch (err) {
        await fsPromises.unlink(tmpPath).catch(() => {});
        throw err;
      }
    }

    // Otherwise expect JSON containing a downloadable MP4 URL
    const json = (await res.json().catch(() => null)) as unknown;
    const directUrl = extractFirstHttpUrl(json);
    if (!directUrl) {
      throw new Error(
        'La API externa no devolvió una URL MP4 válida en su respuesta JSON.',
      );
    }
    return { directUrl };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveWithAsyncDownloadApi(params: {
  sourceUrl: string;
  apiKey: string;
  host: string;
}): Promise<{ notSubscribed?: boolean; directUrl?: string }> {
  const startUrl = `https://${params.host}/ajax/download.php?format=720&url=${encodeURIComponent(params.sourceUrl)}`;
  await assertSafePublicHttpUrl(startUrl);
  const startResp = await fetchJsonWithTimeout(startUrl, {
    method: 'GET',
    headers: {
      'x-rapidapi-key': params.apiKey,
      'x-rapidapi-host': params.host,
      Accept: 'application/json',
    },
  });

  if (
    startResp.status === 403 &&
    /not subscribed/i.test(startResp.rawText)
  ) {
    return { notSubscribed: true };
  }
  if (!startResp.ok || !startResp.json || typeof startResp.json !== 'object') {
    throw new Error(
      `La API de descarga devolvió HTTP ${startResp.status}. Revisa tu suscripción en ${params.host}.`,
    );
  }

  const startData = startResp.json as {
    success?: boolean | number;
    progress_url?: string;
    download_url?: string;
    message?: string;
  };
  if (typeof startData.download_url === 'string' && /^https?:\/\//i.test(startData.download_url)) {
    return { directUrl: startData.download_url };
  }
  if (!startData.progress_url || typeof startData.progress_url !== 'string') {
    throw new Error(
      startData.message || 'La API no devolvió URL de progreso para preparar el MP4.',
    );
  }

  await assertSafePublicHttpUrl(startData.progress_url);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const pollResp = await fetchJsonWithTimeout(startData.progress_url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!pollResp.ok || !pollResp.json || typeof pollResp.json !== 'object') {
      continue;
    }
    const pData = pollResp.json as {
      success?: boolean | number;
      progress?: number;
      download_url?: string;
      text?: string;
    };
    if (
      typeof pData.download_url === 'string' &&
      /^https?:\/\//i.test(pData.download_url) &&
      (Number(pData.success) === 1 || pData.success === true || Number(pData.progress) >= 1000)
    ) {
      return { directUrl: pData.download_url };
    }
  }
  throw new Error('Tiempo de espera agotado preparando el archivo MP4 en la API externa.');
}

async function resolveWithRapidApi(params: {
  sourceUrl: string;
  sourceVideoId?: string;
}): Promise<{
  directUrl?: string;
  videoOnlyUrl?: string;
  audioOnlyUrl?: string;
  headers?: Record<string, string>;
}> {
  const apiKey = getRapidApiKey();
  if (!apiKey) {
    throw new Error('RAPIDAPI_KEY no está configurado.');
  }
  const explicitHost = normalizeRapidApiHost(process.env['RAPIDAPI_YOUTUBE_HOST']);
  const rawCustomTemplate = (process.env['RAPIDAPI_YOUTUBE_ENDPOINT'] || '').trim();
  const customTemplate = isValidServiceUrl(
    rawCustomTemplate.replace(/\{(?:url|videoId|cgeo)\}/g, 'test'),
  )
    ? rawCustomTemplate
    : '';
  const geo = (process.env['RAPIDAPI_YOUTUBE_GEO'] || 'US').trim().toUpperCase();
  const lang = (process.env['RAPIDAPI_YOUTUBE_LANG'] || '').trim();

  // Prefer youtube-info-download-api.p.rapidapi.com (managed non-IP-locked MP4 URLs)
  if (!customTemplate && (!explicitHost || explicitHost === 'youtube-info-download-api.p.rapidapi.com')) {
    const asyncRes = await resolveWithAsyncDownloadApi({
      sourceUrl: params.sourceUrl,
      apiKey,
      host: 'youtube-info-download-api.p.rapidapi.com',
    });
    if (asyncRes.directUrl) {
      return { directUrl: asyncRes.directUrl };
    }
    if (explicitHost === 'youtube-info-download-api.p.rapidapi.com') {
      throw new Error(
        'No estás suscrito a youtube-info-download-api.p.rapidapi.com en RapidAPI. Activa el plan gratuito y vuelve a intentarlo.',
      );
    }
  }

  const host = explicitHost || 'ytstream-download-youtube-videos.p.rapidapi.com';

  // Extract 11-char YouTube video ID if caller only provided sourceUrl
  let resolvedVideoId = (params.sourceVideoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(resolvedVideoId)) {
    const match = params.sourceUrl.match(
      /(?:youtu\.be\/|youtube\.com\/(?:watch\?.*?v=|shorts\/|live\/|embed\/))([a-zA-Z0-9_-]{11})/,
    );
    if (match?.[1]) {
      resolvedVideoId = match[1];
    }
  }

  let requestUrl: string;
  if (customTemplate) {
    requestUrl = customTemplate
      .replace(/\{url\}/g, encodeURIComponent(params.sourceUrl))
      .replace(/\{videoId\}/g, encodeURIComponent(resolvedVideoId))
      .replace(/\{cgeo\}/g, encodeURIComponent(geo));
  } else if (/^[a-zA-Z0-9_-]{11}$/.test(resolvedVideoId)) {
    const qp = new URLSearchParams({ id: resolvedVideoId });
    if (/^[A-Z]{2}$/.test(geo)) qp.set('cgeo', geo);
    if (lang) qp.set('lang', lang);
    requestUrl = `https://${host}/dl?${qp.toString()}`;
  } else {
    const qp = new URLSearchParams({ url: params.sourceUrl });
    if (/^[A-Z]{2}$/.test(geo)) qp.set('cgeo', geo);
    requestUrl = `https://${host}/dl?${qp.toString()}`;
  }

  await assertSafePublicHttpUrl(requestUrl);
  const resp = await fetchJsonWithTimeout(requestUrl, {
    method: 'GET',
    headers: {
      'x-rapidapi-key': apiKey,
      'x-rapidapi-host': host,
      Accept: 'application/json',
    },
  });

  if (!resp.ok) {
    const apiMsg =
      resp.json && typeof resp.json === 'object' && 'message' in resp.json
        ? String((resp.json as { message?: unknown }).message || '').trim().slice(0, 140)
        : '';
    throw new Error(
      `RapidAPI (${host}) respondió HTTP ${resp.status}${apiMsg ? `: ${apiMsg}` : ''}. Revisa tu suscripción en esa API y que RAPIDAPI_KEY contenga solo la clave (sin comillas ni "x-rapidapi-key:").`,
    );
  }

  const streams = pickRapidApiStreams(resp.json);
  if (streams.videoOnlyUrl && streams.audioOnlyUrl) {
    return {
      directUrl: streams.muxedUrl ?? undefined,
      videoOnlyUrl: streams.videoOnlyUrl,
      audioOnlyUrl: streams.audioOnlyUrl,
    };
  }
  if (streams.muxedUrl) {
    return { directUrl: streams.muxedUrl };
  }

  const directUrl = extractFirstHttpUrl(resp.json);
  if (!directUrl) {
    throw new Error(
      'RapidAPI no devolvió un enlace MP4 descargable para este vídeo.',
    );
  }
  return { directUrl };
}

/**
 * Fetches a source video file from the configured external download API
 * (Cobalt, custom worker/Apify endpoint, or RapidAPI) into a temporary MP4 file.
 * Caller is responsible for deleting the returned file path.
 */
function extractBestApifyMediaUrl(items: unknown, sourceUrl: string): string | null {
  const blockedHosts = ['youtube.com', 'youtu.be', 'twitch.tv', 'kick.com', 'ytimg.com', 'jtvnw.net'];
  const preferredKeys = [
    'downloadedFileUrl',
    'downloaded_file_url',
    'directUrl',
    'direct_url',
    'download_url',
    'downloadUrl',
    'downloadLink',
    'download_link',
    'signedUrl',
    'signed_url',
    'video_url',
    'videoUrl',
    'mediaUrl',
    'media_url',
    'mp4Url',
    'mp4_url',
    'fileUrl',
    'file_url',
    'streamUrl',
    'stream_url',
    'kvStoreUrl',
    'storageUrl',
    'publicUrl',
    'downloadFiles',
    'url',
  ];

  const isLikelyMediaUrl = (u: string): boolean => {
    try {
      const parsed = new URL(u);
      const h = parsed.hostname.toLowerCase();
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      if (u.trim() === sourceUrl.trim()) return false;
      if (/\.(?:jpg|jpeg|png|webp|gif|svg|json|vtt|srt|m3u8|mpd)(?:\?|$)/i.test(parsed.pathname)) {
        return false;
      }
      if (
        h.includes('apify.com') ||
        h.includes('amazonaws.com') ||
        h.includes('googleapis.com') ||
        h.includes('digitaloceanspaces.com') ||
        h.includes('blob.core.windows.net') ||
        /\.mp4(?:\?|$)/i.test(parsed.pathname)
      ) {
        return true;
      }
      if (blockedHosts.some((b) => h === b || h.endsWith(`.${b}`))) return false;
      return true;
    } catch {
      return false;
    }
  };

  const candidates: Array<{ url: string; score: number }> = [];
  const walk = (node: unknown, keyName: string, depth: number) => {
    if (depth > 5 || !node) return;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (/^https?:\/\/\S+/i.test(trimmed) && isLikelyMediaUrl(trimmed)) {
        const lowerKey = keyName.toLowerCase();
        const lowerUrl = trimmed.toLowerCase();
        const score =
          (lowerUrl.includes('.mp4') ? 80 : 0) +
          (lowerUrl.includes('api.apify.com/v2/key-value-stores') ? 75 : 0) +
          (lowerKey.includes('direct') ? 55 : 0) +
          (lowerKey.includes('download') ? 50 : 0) +
          (lowerKey.includes('video') || lowerKey.includes('mp4') ? 40 : 0) +
          (lowerKey.includes('media') || lowerKey.includes('file') || lowerKey.includes('storage') || lowerKey.includes('signed') ? 30 : 0) +
          (lowerUrl.includes('720') ? 10 : lowerUrl.includes('1080') ? 8 : 0);
        candidates.push({ url: trimmed, score });
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, keyName, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      for (const pk of preferredKeys) {
        if (pk in rec) walk(rec[pk], pk, depth + 1);
      }
      for (const [k, v] of Object.entries(rec)) {
        if (preferredKeys.includes(k)) continue;
        const lk = k.toLowerCase();
        if (lk.includes('thumb') || lk.includes('image') || lk.includes('avatar') || lk.includes('cover')) {
          continue;
        }
        walk(v, k, depth + 1);
      }
    }
  };

  walk(items, '', 0);
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.url ?? null;
}

function extractApifyStorageKey(items: unknown): string | null {
  if (!items) return null;
  const arr = Array.isArray(items) ? items : [items];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    for (const k of ['storageKey', 'storage_key', 'kvStoreKey', 'recordKey', 'fileKey']) {
      const val = rec[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  }
  return null;
}

function extractApifyErrorSummary(items: unknown): string {
  const arr = Array.isArray(items) ? items : items ? [items] : [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    for (const k of ['error', 'errorMessage', 'message', 'reason', 'details', 'statusMessage']) {
      const val = rec[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim().slice(0, 200);
      }
    }
  }
  return '';
}

async function fetchApifyLogTail(runId: string, authHeaders: Record<string, string>): Promise<string> {
  if (!runId) return '';
  try {
    const res = await fetchJsonWithTimeout(`https://api.apify.com/v2/logs/${encodeURIComponent(runId)}`, {
      method: 'GET',
      headers: { ...authHeaders, Accept: 'text/plain' },
    });
    if (!res.ok || !res.rawText) return '';
    const lines = res.rawText
      .split(/\r?\n/)
      .map((l) => l.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, '').trim())
      .filter((l) => l && !/we value your feedback|console\.apify\.com\/actors|pulling container image/i.test(l));
    const interesting = lines.filter((l) => /error|fail|warn|blocked|private|unavailable|sign in|403|404|429|limit|credit|quota|skip|found|saved|upload/i.test(l));
    const picked = (interesting.length > 0 ? interesting : lines).slice(-4);
    return picked.join(' | ').slice(0, 260);
  } catch {
    return '';
  }
}

async function runSingleApifyActor(params: {
  actorId: string;
  inputPayload: Record<string, unknown>;
  sourceUrl: string;
  token: string;
}): Promise<{ directUrl: string; headers?: Record<string, string> }> {
  const { actorId, inputPayload, sourceUrl, token } = params;
  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };

  const runEndpoint = `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/runs?waitForFinish=25`;
  await assertSafePublicHttpUrl(runEndpoint);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  try {
    const startRes = await fetch(runEndpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(inputPayload),
      signal: controller.signal,
    });
    const startRaw = await startRes.text();
    let startJson: unknown = null;
    try {
      startJson = JSON.parse(startRaw);
    } catch {
      startJson = null;
    }

    if (!startRes.ok) {
      const apiMsg =
        startJson && typeof startJson === 'object' && 'error' in startJson
          ? String((startJson as { error?: { message?: unknown } }).error?.message || '').slice(0, 160)
          : startRaw.slice(0, 140);
      if (startRes.status === 401) {
        const formatHint = !token.startsWith('apify_api_')
          ? ' El valor guardado NO empieza por "apify_api_" (parece que pegaste el User ID u otro campo).'
          : ' El token empieza por "apify_api_", pero Apify lo rechaza (puede estar incompleto, caducado o revocado).';
        throw new Error(
          `Apify rechazó tu APIFY_API_TOKEN (HTTP 401).${formatHint} Crea uno nuevo en console.apify.com → Settings → API & Integrations → Personal API tokens → "Create a new token" y pégalo entero en Secretos.`,
        );
      }
      throw new Error(
        `Apify (${actorId}) respondió HTTP ${startRes.status}${apiMsg ? `: ${apiMsg}` : ''}. Revisa tu APIFY_API_TOKEN y que tengas créditos activos en apify.com.`,
      );
    }

    let runData =
      startJson && typeof startJson === 'object' && 'data' in startJson
        ? ((startJson as { data?: Record<string, unknown> }).data ?? null)
        : null;
    const runId = typeof runData?.['id'] === 'string' ? runData['id'] : '';

    // Poll once briefly if the actor is still finishing past waitForFinish
    for (let i = 0; i < 1 && runId && (runData?.['status'] === 'RUNNING' || runData?.['status'] === 'READY'); i += 1) {
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetchJsonWithTimeout(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`, {
        method: 'GET',
        headers: authHeaders,
      });
      if (pollRes.ok && pollRes.json && typeof pollRes.json === 'object' && 'data' in pollRes.json) {
        runData = (pollRes.json as { data?: Record<string, unknown> }).data ?? runData;
      }
    }

    const runStatus = typeof runData?.['status'] === 'string' ? runData['status'] : 'UNKNOWN';
    const datasetId = typeof runData?.['defaultDatasetId'] === 'string' ? runData['defaultDatasetId'] : '';
    const kvStoreId = typeof runData?.['defaultKeyValueStoreId'] === 'string' ? runData['defaultKeyValueStoreId'] : '';
    const rawStatusMsg = typeof runData?.['statusMessage'] === 'string' ? runData['statusMessage'].trim() : '';
    const statusMsg = /we value your feedback/i.test(rawStatusMsg) ? '' : rawStatusMsg.slice(0, 180);

    let datasetItems: unknown[] = [];
    if (datasetId) {
      const dsRes = await fetchJsonWithTimeout(
        `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&limit=10`,
        { method: 'GET', headers: authHeaders },
      );
      if (dsRes.ok && Array.isArray(dsRes.json)) {
        datasetItems = dsRes.json;
      }
    }

    const attachApifyAuthIfNeeded = (url: string): { directUrl: string; headers?: Record<string, string> } => {
      try {
        const h = new URL(url).hostname.toLowerCase();
        if (h.includes('api.apify.com')) {
          return { directUrl: url, headers: { Authorization: `Bearer ${token}` } };
        }
      } catch {
        // ignore parse error
      }
      return { directUrl: url };
    };

    // 1. Check direct media URL in dataset items
    const datasetUrl = extractBestApifyMediaUrl(datasetItems, sourceUrl);
    if (datasetUrl) {
      return attachApifyAuthIfNeeded(datasetUrl);
    }

    // 2. Check explicit storageKey inside dataset items against defaultKeyValueStoreId
    const storageKey = extractApifyStorageKey(datasetItems);
    if (storageKey && kvStoreId) {
      const kvUrl = `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(kvStoreId)}/records/${encodeURIComponent(storageKey)}`;
      return { directUrl: kvUrl, headers: { Authorization: `Bearer ${token}` } };
    }

    // 3. Scan defaultKeyValueStoreId keys for any uploaded video record (excluding INPUT / metadata JSON)
    let kvKeyNames: string[] = [];
    if (kvStoreId) {
      const keysRes = await fetchJsonWithTimeout(
        `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(kvStoreId)}/keys?limit=30`,
        { method: 'GET', headers: authHeaders },
      );
      if (keysRes.ok && keysRes.json && typeof keysRes.json === 'object' && 'data' in keysRes.json) {
        const items = (keysRes.json as { data?: { items?: Array<{ key?: string }> } }).data?.items;
        if (Array.isArray(items)) {
          kvKeyNames = items.map((x) => String(x?.key || '')).filter(Boolean);
          const videoKey = kvKeyNames.find((k) => {
            const lk = k.toLowerCase();
            if (lk === 'input' || lk === 'output' || lk.endsWith('.json') || lk.endsWith('.txt') || lk.endsWith('.log')) {
              return false;
            }
            return lk.includes('.mp4') || lk.includes('.webm') || lk.includes('.mov') || lk.startsWith('video') || lk.includes('clip');
          });
          if (videoKey) {
            const kvUrl = `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(kvStoreId)}/records/${encodeURIComponent(videoKey)}`;
            return { directUrl: kvUrl, headers: { Authorization: `Bearer ${token}` } };
          }
        }
      }
    }

    // Abort still-running actor so it doesn't keep consuming Apify free credits
    if (runId && (runStatus === 'RUNNING' || runStatus === 'READY')) {
      fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}/abort`, {
        method: 'POST',
        headers: authHeaders,
      }).catch(() => {});
    }

    // 4. Build an informative error message including the tail of the run log
    const itemErr = extractApifyErrorSummary(datasetItems);
    const logTail = await fetchApifyLogTail(runId, authHeaders);
    const firstItemKeys =
      datasetItems[0] && typeof datasetItems[0] === 'object'
        ? Object.keys(datasetItems[0] as Record<string, unknown>).slice(0, 12).join(', ')
        : '';
    const detailParts = [
      `estado=${runStatus}`,
      itemErr ? `detalle="${itemErr}"` : statusMsg ? `mensaje="${statusMsg}"` : '',
      firstItemKeys ? `campos=[${firstItemKeys}]` : 'dataset vacío',
      logTail ? `log="${logTail}"` : '',
    ].filter(Boolean);

    throw new Error(
      `Apify (${actorId}) terminó sin devolver enlace MP4 (${detailParts.join(' · ')}).`,
    );
  } finally {
    clearTimeout(timer);
  }
}

function buildYouTubeApifyPayload(actorId: string, sourceUrl: string): Record<string, unknown> {
  if (actorId.includes('coder2077~')) {
    return {
      urls: [sourceUrl],
      format: '720p',
    };
  }
  if (actorId.includes('marielise.dev~')) {
    return {
      urls: [{ url: sourceUrl }],
      quality: '720',
      format: 'default',
      residentialProxyMode: 'fallback',
    };
  }
  if (actorId.includes('dami_studio~')) {
    return {
      urls: [sourceUrl],
      quality: '720',
      audioOnly: false,
      subtitles: false,
      maxVideos: 1,
      videoCodec: 'h264',
      fastStart: true,
    };
  }
  if (actorId.includes('rover-omniscraper~')) {
    return {
      url: sourceUrl,
      quality: '720',
      downloadMode: 'auto',
      videoCodec: 'h264',
      youtubeHLS: false,
    };
  }
  if (actorId.includes('titan_network~')) {
    return {
      startUrls: [sourceUrl],
      outputType: 'media',
      quality: '720',
      format: 'mp4',
      storageType: 'apify',
    };
  }
  if (actorId.includes('memo23~')) {
    return {
      videoUrls: [sourceUrl],
      quality: '720p',
      format: 'mp4',
      storageType: 'apify',
      storeInKVStore: true,
    };
  }
  if (actorId.includes('streamers~')) {
    return {
      videos: [{ url: sourceUrl }],
      storeInKVStore: true,
      preferredQuality: '720p',
      preferredFormat: 'mp4',
    };
  }
  return {
    startUrls: [sourceUrl],
    quality: '720',
    storageType: 'apify',
  };
}

const apifyResolvedUrlCache = new Map<
  string,
  {
    directUrl: string;
    headers?: Record<string, string>;
    shortName: string;
    expiresAt: number;
  }
>();

async function fetchWithApify(
  sourceUrl: string,
  outputDir: string,
  startSec: number,
  endSec: number,
  onProgress?: (percent: number, label: string) => void,
): Promise<{ filePath: string; provider: ExternalVideoProviderId; trimmedOffsetSec: number }> {
  const token = getApifyToken();
  if (!token) {
    throw new Error('APIFY_API_TOKEN no está configurado.');
  }

  // Fast path: reuse resolved media URL across multiple clips from the same video
  const cached = apifyResolvedUrlCache.get(sourceUrl);
  if (cached && cached.expiresAt > Date.now()) {
    try {
      onProgress?.(18, `Reutilizando vídeo ya obtenido (${cached.shortName})...`);
      const smart = await fetchRemoteVideoSmart({
        remoteUrl: cached.directUrl,
        outputDir,
        startSec,
        endSec,
        extraHeaders: cached.headers,
        onProgress,
        sourceLabel: cached.shortName,
      });
      return {
        filePath: smart.filePath,
        provider: 'apify',
        trimmedOffsetSec: smart.trimmedOffsetSec,
      };
    } catch {
      apifyResolvedUrlCache.delete(sourceUrl);
    }
  }

  let hostname = '';
  try {
    hostname = new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    throw new Error('La URL del vídeo no es válida.');
  }

  let candidates: Array<{ actorId: string; inputPayload: Record<string, unknown> }>;
  if (hostname.includes('kick.com')) {
    const actorId = (process.env['APIFY_KICK_ACTOR'] || 'parsebird~kick-video-downloader')
      .trim()
      .replace('/', '~');
    candidates = [
      {
        actorId,
        inputPayload: {
          startUrls: [{ url: sourceUrl }],
          quality: '720p60',
        },
      },
      {
        actorId: 'getascraper~kick-video-downloader',
        inputPayload: {
          mode: 'directUrls',
          directUrls: [sourceUrl],
          quality: '720p',
          maxItems: 1,
          proxyConfiguration: { useApifyProxy: true },
        },
      },
      {
        actorId: 'rover-omniscraper~media-downloader-actor',
        inputPayload: {
          url: sourceUrl,
          quality: '720',
          downloadMode: 'auto',
          videoCodec: 'h264',
        },
      },
    ];
  } else if (hostname.includes('twitch.tv')) {
    const customTwitchActor = (process.env['APIFY_TWITCH_ACTOR'] || '').trim().replace('/', '~');
    candidates = customTwitchActor
      ? [
          {
            actorId: customTwitchActor,
            inputPayload: customTwitchActor.includes('rover-omniscraper~')
              ? { url: sourceUrl, quality: '720', downloadMode: 'auto', videoCodec: 'h264' }
              : { video_url: sourceUrl, video_quality: 'high', max_comments: 0 },
          },
        ]
      : [
          {
            actorId: 'rover-omniscraper~media-downloader-actor',
            inputPayload: {
              url: sourceUrl,
              quality: '720',
              downloadMode: 'auto',
              videoCodec: 'h264',
            },
          },
          {
            actorId: 'agentx~all-video-scraper',
            inputPayload: {
              video_url: sourceUrl,
              video_quality: 'high',
              max_comments: 0,
            },
          },
        ];
  } else {
    const customActor = (process.env['APIFY_YOUTUBE_ACTOR'] || '').trim().replace('/', '~');
    candidates = customActor
      ? [{ actorId: customActor, inputPayload: buildYouTubeApifyPayload(customActor, sourceUrl) }]
      : [
          { actorId: 'coder2077~youtube-video-downloader', inputPayload: { urls: [sourceUrl], format: '720p' } },
          { actorId: 'marielise.dev~youtube-video-downloader', inputPayload: buildYouTubeApifyPayload('marielise.dev~youtube-video-downloader', sourceUrl) },
          { actorId: 'rover-omniscraper~media-downloader-actor', inputPayload: buildYouTubeApifyPayload('rover-omniscraper~media-downloader-actor', sourceUrl) },
        ];
  }

  const errors: string[] = [];
  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx];
    const shortName = candidate.actorId.split('~')[0] || candidate.actorId;
    let tmpPath: string | null = null;
    try {
      onProgress?.(
        10 + idx * 8,
        idx === 0
          ? `Solicitando enlace MP4 en Apify (${shortName})...`
          : `Reintentando con respaldo Apify (${shortName})...`,
      );
      const resolved = await runSingleApifyActor({
        actorId: candidate.actorId,
        inputPayload: candidate.inputPayload,
        sourceUrl,
        token,
      });
      const smart = await fetchRemoteVideoSmart({
        remoteUrl: resolved.directUrl,
        outputDir,
        startSec,
        endSec,
        extraHeaders: resolved.headers,
        onProgress,
        sourceLabel: shortName,
      });
      tmpPath = smart.filePath;
      apifyResolvedUrlCache.set(sourceUrl, {
        directUrl: resolved.directUrl,
        headers: resolved.headers,
        shortName,
        expiresAt: Date.now() + 15 * 60_000,
      });
      if (apifyResolvedUrlCache.size > 40) {
        const now = Date.now();
        for (const [k, v] of apifyResolvedUrlCache.entries()) {
          if (v.expiresAt < now) apifyResolvedUrlCache.delete(k);
        }
      }
      return {
        filePath: smart.filePath,
        provider: 'apify',
        trimmedOffsetSec: smart.trimmedOffsetSec,
      };
    } catch (err) {
      if (tmpPath) {
        await fsPromises.unlink(tmpPath).catch(() => {});
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (/HTTP 401|APIFY_API_TOKEN/i.test(msg)) {
        throw err;
      }
      errors.push(`${candidate.actorId}: ${msg}`);
    }
  }

  throw new Error(errors.join(' | '));
}

export async function fetchExternalVideoToTempFile(params: {
  sourceUrl: string;
  sourceVideoId?: string;
  startSec: number;
  endSec: number;
  outputDir: string;
  onProgress?: (percent: number, label: string) => void;
}): Promise<{ filePath: string; provider: ExternalVideoProviderId; trimmedOffsetSec: number }> {
  await assertSafePublicHttpUrl(params.sourceUrl);
  await fsPromises.mkdir(params.outputDir, { recursive: true });

  const status = getExternalVideoApiStatus();
  if (!status.configured || !status.provider) {
    throw new Error(
      'No hay ninguna API externa de descarga configurada aún. Añade APIFY_API_TOKEN (YouTube, Twitch y Kick), COBALT_API_URL o CLIP_DOWNLOADER_API_URL en los Secretos.',
    );
  }

  if (status.provider === 'apify') {
    return fetchWithApify(
      params.sourceUrl,
      params.outputDir,
      params.startSec,
      params.endSec,
      params.onProgress,
    );
  }

  if (status.provider === 'cobalt') {
    const directUrl = await resolveWithCobalt(params.sourceUrl);
    const smart = await fetchRemoteVideoSmart({
      remoteUrl: directUrl,
      outputDir: params.outputDir,
      startSec: params.startSec,
      endSec: params.endSec,
      onProgress: params.onProgress,
      sourceLabel: 'Cobalt',
    });
    return {
      filePath: smart.filePath,
      provider: 'cobalt',
      trimmedOffsetSec: smart.trimmedOffsetSec,
    };
  }

  if (status.provider === 'custom') {
    const resolved = await resolveWithCustomApi(params);
    if (resolved.localPath) {
      return {
        filePath: resolved.localPath,
        provider: 'custom',
        trimmedOffsetSec: resolved.trimmedOffsetSec ?? 0,
      };
    }
    if (!resolved.directUrl) {
      throw new Error('La API externa no devolvió ningún vídeo.');
    }
    const smart = await fetchRemoteVideoSmart({
      remoteUrl: resolved.directUrl,
      outputDir: params.outputDir,
      startSec: params.startSec,
      endSec: params.endSec,
      extraHeaders: resolved.directHeaders,
      onProgress: params.onProgress,
      sourceLabel: 'Custom',
    });
    return {
      filePath: smart.filePath,
      provider: 'custom',
      trimmedOffsetSec: smart.trimmedOffsetSec,
    };
  }

  const resolved = await resolveWithRapidApi({
    sourceUrl: params.sourceUrl,
    sourceVideoId: params.sourceVideoId,
  });

  if (resolved.videoOnlyUrl && resolved.audioOnlyUrl) {
    // First try direct dual-stream HTTP range slicing (downloads only the clip segment!)
    try {
      const smart = await sliceRemoteVideoSegmentToFile({
        remoteUrl: resolved.videoOnlyUrl,
        audioRemoteUrl: resolved.audioOnlyUrl,
        outputDir: params.outputDir,
        startSec: params.startSec,
        endSec: params.endSec,
        extraHeaders: resolved.headers,
      });
      return {
        filePath: smart.filePath,
        provider: 'rapidapi',
        trimmedOffsetSec: smart.trimmedOffsetSec,
      };
    } catch {
      // Fallback to downloading and muxing full adaptive streams
    }

    let vPath: string | null = null;
    let aPath: string | null = null;
    const muxedPath = path.join(params.outputDir, `ext_mux_${crypto.randomUUID()}.mp4`);
    try {
      [vPath, aPath] = await Promise.all([
        downloadRemoteVideoToFile(resolved.videoOnlyUrl, params.outputDir, resolved.headers),
        downloadRemoteVideoToFile(resolved.audioOnlyUrl, params.outputDir, resolved.headers),
      ]);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          vPath,
          '-i',
          aPath,
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-shortest',
          '-movflags',
          '+faststart',
          muxedPath,
        ],
        { maxBuffer: 16 * 1024 * 1024 },
      );
      return { filePath: muxedPath, provider: 'rapidapi', trimmedOffsetSec: 0 };
    } catch (muxErr) {
      await fsPromises.unlink(muxedPath).catch(() => {});
      if (resolved.directUrl) {
        const smartFallback = await fetchRemoteVideoSmart({
          remoteUrl: resolved.directUrl,
          outputDir: params.outputDir,
          startSec: params.startSec,
          endSec: params.endSec,
          extraHeaders: resolved.headers,
          onProgress: params.onProgress,
          sourceLabel: 'RapidAPI',
        });
        return {
          filePath: smartFallback.filePath,
          provider: 'rapidapi',
          trimmedOffsetSec: smartFallback.trimmedOffsetSec,
        };
      }
      throw muxErr;
    } finally {
      if (vPath) await fsPromises.unlink(vPath).catch(() => {});
      if (aPath) await fsPromises.unlink(aPath).catch(() => {});
    }
  }

  if (!resolved.directUrl) {
    throw new Error('RapidAPI no devolvió un enlace MP4 válido.');
  }
  const smart = await fetchRemoteVideoSmart({
    remoteUrl: resolved.directUrl,
    outputDir: params.outputDir,
    startSec: params.startSec,
    endSec: params.endSec,
    extraHeaders: resolved.headers,
    onProgress: params.onProgress,
    sourceLabel: 'RapidAPI',
  });
  return {
    filePath: smart.filePath,
    provider: 'rapidapi',
    trimmedOffsetSec: smart.trimmedOffsetSec,
  };
}
