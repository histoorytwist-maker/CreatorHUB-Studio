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
  const outTemplate = path.join(WORK_DIR, `${jobId}.%(ext)s`);

  const maxH = Math.max(360, Math.min(1080, Number(quality) || 720));
  const safeStart = Math.max(0, Number(startSec) || 0);
  const hasRange =
    Number.isFinite(Number(endSec)) && Number(endSec) > safeStart + 1;
  const safeEnd = hasRange ? Math.min(safeStart + 240, Number(endSec)) : 0;

  const isYouTube = /youtube\.com|youtu\.be/i.test(url);
  const hasCookies = Boolean(resolvedCookiesPath && fs.existsSync(resolvedCookiesPath));
  const hasDeno = fs.existsSync('/usr/local/bin/deno');

  const baseArgs = () => {
    const a = [
      '--no-playlist',
      '--no-warnings',
      '--no-check-certificates',
      '--merge-output-format',
      'mp4',
      '--remote-components',
      'ejs:github',
      '-o',
      outTemplate,
    ];
    if (hasDeno) {
      a.push('--js-runtimes', 'deno');
    }
    if (hasRange) {
      a.push(
        '--download-sections',
        `*${fmtSectionTime(safeStart)}-${fmtSectionTime(safeEnd)}`,
        '--force-keyframes-at-cuts',
      );
    }
    return a;
  };

  const strategies = isYouTube
    ? [
        // 1. Standard format cap + cookies (preferred with Deno/EJS)
        {
          name: 'yt_cookies_capped',
          useCookies: hasCookies,
          format: `bv*[height<=${maxH}]+ba/b[height<=${maxH}]/bv*+ba/b`,
          extra: ['--extractor-args', 'youtube:player_client=default'],
        },
        // 2. Any format + cookies + broader clients (mweb / web / tv_embedded)
        {
          name: 'yt_cookies_any',
          useCookies: hasCookies,
          format: 'bv*+ba/b/best',
          extra: [
            '--extractor-args',
            'youtube:player_client=mweb,web,tv_embedded',
          ],
        },
        // 3. No cookies + mobile/tv clients (bypasses web-only SABR restrictions on public videos)
        {
          name: 'yt_public_clients',
          useCookies: false,
          format: `bv*[height<=${maxH}]+ba/b[height<=${maxH}]/bv*+ba/b/best`,
          extra: [
            '--extractor-args',
            'youtube:player_client=android,ios,mweb,tv_embedded',
          ],
        },
        // 4. Last resort: let yt-dlp choose any available format without extractor overrides
        {
          name: 'yt_auto',
          useCookies: hasCookies,
          format: null,
          extra: [],
        },
      ]
    : [
        {
          name: 'generic_capped',
          useCookies: hasCookies,
          format: `bv*[height<=${maxH}]+ba/b[height<=${maxH}]/bv*+ba/b/best`,
          extra: [],
        },
        {
          name: 'generic_auto',
          useCookies: false,
          format: null,
          extra: [],
        },
      ];

  const cleanupJobFiles = async () => {
    try {
      const files = await fsp.readdir(WORK_DIR);
      await Promise.all(
        files
          .filter((f) => f.startsWith(jobId))
          .map((f) => fsp.unlink(path.join(WORK_DIR, f)).catch(() => {})),
      );
    } catch {
      // ignore cleanup errors
    }
  };

  let lastError = 'Error ejecutando yt-dlp';

  for (const strategy of strategies) {
    // Skip duplicate cookie/no-cookie run when no cookies exist
    if (strategy.name === 'yt_cookies_any' && !hasCookies) continue;

    await cleanupJobFiles();
    const args = baseArgs();
    if (strategy.format) {
      args.push('-f', strategy.format);
    }
    if (strategy.useCookies && resolvedCookiesPath) {
      args.push('--cookies', resolvedCookiesPath);
    }
    if (strategy.extra.length > 0) {
      args.push(...strategy.extra);
    }
    args.push(url);

    try {
      await execFileAsync('yt-dlp', args, {
        timeout: 90_000,
        maxBuffer: 16 * 1024 * 1024,
      });

      let actualPath = outPath;
      if (!fs.existsSync(actualPath)) {
        const files = await fsp.readdir(WORK_DIR);
        const match = files.find(
          (f) => f.startsWith(`${jobId}.`) && !f.endsWith('.part') && !f.endsWith('.ytdl'),
        );
        if (match) {
          const foundPath = path.join(WORK_DIR, match);
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-i',
              foundPath,
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-crf',
              '22',
              '-c:a',
              'aac',
              '-movflags',
              '+faststart',
              outPath,
            ],
            { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
          );
          await fsp.unlink(foundPath).catch(() => {});
          actualPath = outPath;
        }
      }

      const stat = await fsp.stat(actualPath);
      if (stat.size >= 8192) {
        return { outPath: actualPath, size: stat.size, offsetSec: hasRange ? safeStart : 0 };
      }
      lastError = 'El clip descargado está vacío.';
    } catch (err) {
      const stderr =
        err && typeof err === 'object' && 'stderr' in err
          ? String(err.stderr || '').trim().slice(-320)
          : '';
      lastError =
        stderr || (err instanceof Error ? err.message : 'Error ejecutando yt-dlp');
      console.warn(`[worker] strategy=${strategy.name} failed:`, lastError);
    }
  }

  await cleanupJobFiles();
  throw new Error(lastError);
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      cookies: Boolean(resolvedCookiesPath && fs.existsSync(resolvedCookiesPath)),
      cookiesFormat: cookiesStatus,
      deno: fs.existsSync('/usr/local/bin/deno'),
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
