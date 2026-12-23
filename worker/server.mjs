import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.PORT || 8080);
const API_KEY = (process.env.CLIP_DOWNLOADER_API_KEY || '').trim();
const COOKIES_PATH = (process.env.YTDLP_COOKIES_PATH || '').trim();
const COOKIES_B64 = (process.env.YTDLP_COOKIES_B64 || '').trim();
const WORK_DIR = path.join(os.tmpdir(), 'creatorhub_worker');
const BGUTIL_DIR = (process.env.BGUTIL_DIR || '/opt/bgutil').trim();
const BGUTIL_PORT = Number(process.env.BGUTIL_PORT || 4416);
const DENO_BIN = fs.existsSync('/usr/local/bin/deno') ? '/usr/local/bin/deno' : 'deno';

let potServerReady = false;
let potServerError = null;
let potChild = null;
let ytdlpVersion = null;

async function detectYtDlpVersion() {
  try {
    const { stdout } = await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 });
    ytdlpVersion = String(stdout || '').trim() || null;
  } catch {
    ytdlpVersion = null;
  }
}

function pingPotServer() {
  return new Promise((resolve) => {
    const req = http.get(
      { hostname: '127.0.0.1', port: BGUTIL_PORT, path: '/ping', timeout: 1500 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startBgutilPotServer() {
  const mainTs = path.join(BGUTIL_DIR, 'src', 'main.ts');
  const nodeMods = path.join(BGUTIL_DIR, 'node_modules');
  if (!fs.existsSync('/usr/local/bin/deno') || !fs.existsSync(mainTs) || !fs.existsSync(nodeMods)) {
    return;
  }
  try {
    const child = spawn(
      DENO_BIN,
      [
        'run',
        '--allow-env',
        '--allow-net',
        '--allow-ffi=.',
        '--allow-read=.',
        '../src/main.ts',
        '--host',
        '127.0.0.1',
        '--port',
        String(BGUTIL_PORT),
      ],
      {
        cwd: nodeMods,
        env: {
          ...process.env,
          DENO_DIR: path.join(BGUTIL_DIR, '.cache', 'deno'),
          DENO_NO_PROMPT: '1',
          DENO_NO_UPDATE_CHECK: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    potChild = child;
    child.stderr?.on('data', (chunk) => {
      const msg = String(chunk || '').trim();
      if (msg) {
        potServerError = msg.slice(-240);
        console.warn('[bgutil stderr]', msg.slice(0, 300));
      }
    });
    child.on('exit', (code, signal) => {
      potServerReady = false;
      potChild = null;
      if (code !== 0 && !signal) {
        console.warn(`[bgutil] exited with code=${code}`);
        setTimeout(startBgutilPotServer, 5000).unref();
      }
    });
    const waitReady = async () => {
      for (let i = 0; i < 20; i += 1) {
        if (!potChild) return;
        const ok = await pingPotServer();
        if (ok) {
          potServerReady = true;
          potServerError = null;
          console.log(`[bgutil] ready on 127.0.0.1:${BGUTIL_PORT}`);
          return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    };
    void waitReady();
  } catch (err) {
    potServerError = err instanceof Error ? err.message : String(err);
    console.warn('[bgutil] failed to start:', potServerError);
  }
}

void detectYtDlpVersion();
startBgutilPotServer();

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
        // 1. Default yt-dlp + cookies (automatically uses Deno EJS + local bgutil PO Token server)
        {
          name: 'yt_cookies_default',
          useCookies: hasCookies,
          format: `bv*[height<=${maxH}]+ba/b[height<=${maxH}]/bv*+ba/b`,
          extra: [],
        },
        // 2. Cookies + web_safari / mweb / web clients with any available format
        {
          name: 'yt_cookies_web',
          useCookies: hasCookies,
          format: 'bv*+ba/b/best',
          extra: [
            '--extractor-args',
            'youtube:player_client=web_safari,mweb,web',
          ],
        },
        // 3. No cookies + android_vr / tv / mweb (works for public videos even on strict datacenter IPs)
        {
          name: 'yt_public_android_vr',
          useCookies: false,
          format: `bv*[height<=${maxH}]+ba/b[height<=${maxH}]/bv*+ba/b/best`,
          extra: [
            '--extractor-args',
            'youtube:player_client=android_vr,tv,mweb',
          ],
        },
        // 4. No cookies + default (with PO Token provider if running)
        {
          name: 'yt_public_default',
          useCookies: false,
          format: 'bv*+ba/b/best',
          extra: [],
        },
        // 5. Last resort: let yt-dlp auto-select format with cookies and no extractor overrides
        {
          name: 'yt_cookies_auto',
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
  const strategyErrors = [];

  for (const strategy of strategies) {
    // Skip duplicate cookie/no-cookie runs when no cookies exist
    if (
      !hasCookies &&
      (strategy.name === 'yt_cookies_web' || strategy.name === 'yt_cookies_auto')
    ) {
      continue;
    }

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
          ? String(err.stderr || '').trim().slice(-220)
          : '';
      lastError =
        stderr || (err instanceof Error ? err.message : 'Error ejecutando yt-dlp');
      strategyErrors.push(`${strategy.name}: ${lastError.replace(/\s+/g, ' ').slice(0, 180)}`);
      console.warn(`[worker] strategy=${strategy.name} failed:`, lastError);
    }
  }

  let diagFormats = '';
  if (isYouTube && /Requested format is not available/i.test(lastError)) {
    try {
      const fArgs = ['--no-playlist', '--no-warnings', '-F', '--remote-components', 'ejs:github'];
      if (hasDeno) fArgs.push('--js-runtimes', 'deno');
      if (hasCookies && resolvedCookiesPath) fArgs.push('--cookies', resolvedCookiesPath);
      fArgs.push(url);
      const { stdout, stderr } = await execFileAsync('yt-dlp', fArgs, {
        timeout: 25_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const tail = String(stdout || stderr || '')
        .trim()
        .split('\n')
        .slice(-8)
        .join(' | ');
      if (tail) diagFormats = ` [formats: ${tail.slice(0, 260)}]`;
    } catch {
      // ignore diagnostic failure
    }
  }

  await cleanupJobFiles();
  const meta = `[pot=${potServerReady} deno=${hasDeno} ytdlp=${ytdlpVersion || '?'}]`;
  const summary = strategyErrors.slice(0, 3).join(' ; ');
  throw new Error(`${lastError} ${meta}${diagFormats}${summary ? ` [tries: ${summary}]` : ''}`);
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    const potNow = potServerReady || (await pingPotServer());
    potServerReady = potNow;
    sendJson(res, 200, {
      ok: true,
      cookies: Boolean(resolvedCookiesPath && fs.existsSync(resolvedCookiesPath)),
      cookiesFormat: cookiesStatus,
      deno: fs.existsSync('/usr/local/bin/deno'),
      potServer: potNow,
      potError: potNow ? null : potServerError,
      ytdlp: ytdlpVersion,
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
