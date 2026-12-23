import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.PORT || 8080);
const API_KEY = (process.env.CLIP_DOWNLOADER_API_KEY || '').trim();
const COOKIES_PATH = (process.env.YTDLP_COOKIES_PATH || '').trim();
const COOKIES_B64 = (process.env.YTDLP_COOKIES_B64 || '').trim();
const WORK_DIR = path.join(os.tmpdir(), 'creatorhub_worker');

let resolvedCookiesPath = COOKIES_PATH;
let cookiesStatus = COOKIES_PATH && fs.existsSync(COOKIES_PATH) ? 'file' : 'none';

function resolveCookiesBuffer(raw) {
  const cleaned = raw.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  if (!cleaned) return { buf: null, status: 'none' };

  // Support pasting raw Netscape cookies.txt content directly (even into YTDLP_COOKIES_B64)
  if (
    /^#\s*Netscape\s+HTTP\s+Cookie\s+File/i.test(cleaned) ||
    /(^|\n)[^\n#]*\t(?:TRUE|FALSE)\t/i.test(cleaned)
  ) {
    return { buf: Buffer.from(cleaned, 'utf8'), status: 'raw_netscape' };
  }

  // Otherwise decode as Base64 (stripping whitespace/newlines)
  const b64 = cleaned.replace(/\s+/g, '');
  const decoded = Buffer.from(b64, 'base64');
  const text = decoded.toString('utf8');
  if (
    text.includes('\uFFFD') ||
    (!/netscape\s+http\s+cookie\s+file/i.test(text) && !/\t(?:TRUE|FALSE)\t/i.test(text))
  ) {
    return { buf: null, status: 'invalid' };
  }
  return { buf: Buffer.from(text, 'utf8'), status: 'base64' };
}

if (!resolvedCookiesPath && COOKIES_B64) {
  try {
    const { buf, status } = resolveCookiesBuffer(COOKIES_B64);
    cookiesStatus = status;
    if (buf) {
      fs.mkdirSync(WORK_DIR, { recursive: true });
      const target = path.join(WORK_DIR, 'cookies.txt');
      fs.writeFileSync(target, buf);
      resolvedCookiesPath = target;
    } else {
      console.warn(`YTDLP_COOKIES_B64 ignored (status=${status}).`);
    }
  } catch (err) {
    cookiesStatus = 'invalid';
    console.warn('Could not decode YTDLP_COOKIES_B64:', err?.message || err);
  }
}

const ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
  'twitch.tv',
  'www.twitch.tv',
  'm.twitch.tv',
  'clips.twitch.tv',
  'kick.com',
  'www.kick.com',
]);

function isAuthorized(req) {
  if (!API_KEY) return true;
  const header = String(req.headers.authorization || '');
  const expected = `Bearer ${API_KEY}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function validateSourceUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  return parsed.toString();
}

function fmtSectionTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = (s % 60).toFixed(2).padStart(5, '0');
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${ss}`;
}

async function downloadClipWithYtDlp({ url, startSec, endSec, quality }) {
  await fsp.mkdir(WORK_DIR, { recursive: true });
  const jobId = crypto.randomUUID();
  const outPath = path.join(WORK_DIR, `${jobId}.mp4`);

  const maxH = Math.max(360, Math.min(1080, Number(quality) || 720));
  const safeStart = Math.max(0, Number(startSec) || 0);
  const hasRange =
    Number.isFinite(Number(endSec)) && Number(endSec) > safeStart + 1;
  const safeEnd = hasRange ? Math.min(safeStart + 240, Number(endSec)) : 0;

  const args = [
    '--no-playlist',
    '--no-warnings',
    '--merge-output-format',
    'mp4',
    '-f',
    `bv*[height<=${maxH}][ext=mp4]+ba[ext=m4a]/b[height<=${maxH}][ext=mp4]/b[height<=${maxH}]/b`,
    '-o',
    outPath,
  ];

  if (resolvedCookiesPath && fs.existsSync(resolvedCookiesPath)) {
    args.push('--cookies', resolvedCookiesPath);
  } else if (/youtube\.com|youtu\.be/i.test(url)) {
    args.push('--extractor-args', 'youtube:player_client=android,mweb,web');
  }

  if (hasRange) {
    args.push(
      '--download-sections',
      `*${fmtSectionTime(safeStart)}-${fmtSectionTime(safeEnd)}`,
      '--force-keyframes-at-cuts',
    );
  }

  args.push(url);

  try {
    await execFileAsync('yt-dlp', args, {
      timeout: 180_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const stat = await fsp.stat(outPath);
    if (stat.size < 8192) {
      throw new Error('El clip descargado está vacío.');
    }
    return { outPath, size: stat.size, offsetSec: hasRange ? safeStart : 0 };
  } catch (err) {
    await fsp.unlink(outPath).catch(() => {});
    const stderr =
      err && typeof err === 'object' && 'stderr' in err
        ? String(err.stderr || '').trim().slice(-300)
        : '';
    const msg =
      stderr || (err instanceof Error ? err.message : 'Error ejecutando yt-dlp');
    throw new Error(msg);
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      cookies: Boolean(resolvedCookiesPath && fs.existsSync(resolvedCookiesPath)),
      cookiesFormat: cookiesStatus,
    });
    return;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/clip') {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: 'No autorizado' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'JSON inválido' });
      return;
    }

    const safeUrl = validateSourceUrl(body?.url);
    if (!safeUrl) {
      sendJson(res, 400, {
        error: 'URL no soportada (solo YouTube, Twitch o Kick).',
      });
      return;
    }

    let downloaded = null;
    try {
      downloaded = await downloadClipWithYtDlp({
        url: safeUrl,
        startSec: body?.startSec,
        endSec: body?.endSec,
        quality: body?.quality,
      });

      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': downloaded.size,
        'X-Clip-Offset-Sec': String(downloaded.offsetSec),
        'Cache-Control': 'no-store',
      });

      const stream = fs.createReadStream(downloaded.outPath);
      stream.pipe(res);
      stream.on('close', () => {
        fsp.unlink(downloaded.outPath).catch(() => {});
      });
      stream.on('error', () => {
        fsp.unlink(downloaded.outPath).catch(() => {});
        if (!res.writableEnded) res.end();
      });
    } catch (err) {
      if (downloaded?.outPath) {
        await fsp.unlink(downloaded.outPath).catch(() => {});
      }
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : 'No se pudo descargar el clip.',
      });
    }
    return;
  }

  sendJson(res, 404, { error: 'Ruta no encontrada' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CreatorHub yt-dlp worker listening on :${PORT}`);
});
