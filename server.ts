import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  requireAuth,
  requireFirebaseOnly,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  createClipPayout,
  createMcpTokenForUser,
  createPublication,
  createScript,
  createWorkspace,
  deleteClipPayout,
  deleteScript,
  disconnectAccount,
  getConnectedAccountsWithTokens,
  getOrCreateUser,
  getOwnedWorkspace,
  getScriptClipVideoInfo,
  listClipPayouts,
  listConnectedAccounts,
  listMcpTokensForUser,
  listPublications,
  listScripts,
  listWorkspacesForUser,
  loadClipVideoBlob,
  renameWorkspace,
  revokeMcpTokenForUser,
  saveClipVideoBlob,
  updateClipPayout,
  updateScript,
  updateScriptClipVideoKey,
  upsertConnectedAccount,
  verifyMcpBearerToken,
} from './src/db/queries.ts';
import {
  STATE_COOKIE_NAME,
  buildProviderAuthorizeUrl,
  claimDepositedOAuthCode,
  consumeSocialOAuthState,
  consumeSocialOAuthStateByClientNonce,
  createSocialOAuthState,
  depositOAuthCallbackCode,
  depositOAuthCallbackError,
  exchangeSocialCodeAndFetchProfile,
  getAppUrl,
  getOAuthHandoffOutcome,
  getProviderRedirectUri,
  getInstagramAppDiagnostic,
  getTikTokKeyDiagnostic,
  isProviderConfigured,
  recordOAuthTrace,
  verifyAndExchangeInstagramDirectToken,
  renderOAuthCallbackHtml,
  renderOAuthClientHandoffHtml,
  renderOAuthDirectConnectHtml,
  setOAuthHandoffOutcome,
  validateProviderCredentials,
} from './src/server/oauthHelpers.ts';
import {
  detectFaceFramingCuesWithGemini,
  extractSongContextFromYouTube,
  extractVideoSourceContext,
  extractYouTubeVideoId,
  generateOriginalClipsWithGemini,
  generateViralClipPlansFromTranscript,
  parseVideoSourceUrl,
} from './src/server/youtubeGemini.ts';
import {
  dispatchMultiPlatformPublish,
  publishStoryToFacebookPage,
  publishStoryToInstagram,
} from './src/server/publisher.ts';
import { analyzeBestTimesForWorkspace } from './src/server/bestTimes.ts';
import {
  ensurePayoutForPublication,
  syncWorkspacePayoutsFromAccounts,
} from './src/server/payoutSync.ts';
import {
  GENERATED_CLIPS_DIR,
  alignPlainTextToBlocks,
  burnSubtitlesIntoMp4,
  cutVerticalClipWithSubtitles,
  detectFaceFramingCuesFromLocalVideo,
  groupWordsIntoBlocks,
  resolveGeneratedClipPath,
  transcribeVideoAudioWordByWord,
} from './src/server/subtitles.ts';
import {
  fetchExternalVideoToTempFile,
  getExternalVideoApiStatus,
} from './src/server/externalVideoFetcher.ts';
import {
  MCP_TOOLS,
  handleMcpJsonRpcMessage,
} from './src/server/mcpServer.ts';
import {
  buildMcpWwwAuthenticateHeader,
  exchangeMcpAuthorizationCode,
  getAuthorizationServerMetadata,
  getProtectedResourceMetadata,
  issueMcpAuthorizationCode,
  listMcpOAuthSessionsForUser,
  refreshMcpOAuthToken,
  registerDynamicMcpOAuthClient,
  revokeMcpOAuthRawToken,
  revokeMcpOAuthSessionForUser,
  validateAuthorizeRequest,
  verifyMcpOAuthAccessToken,
} from './src/server/mcpOAuth.ts';
import { renderPrivacyHtml, renderTermsHtml } from './src/server/legalPages.ts';
import {
  clearOtpSessionCookie,
  extractOtpSessionToken,
  getEmailDeliveryProvider,
  getValidOtpSession,
  isEmailDeliveryConfigured,
  maskEmailAddress,
  requestEmailOtpForUser,
  revokeOtpSession,
  setOtpSessionCookie,
  verifyEmailOtpForUser,
} from './src/server/emailOtp.ts';
import {
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  clearAppSessionCookie,
  countPasskeysForUser,
  createAppSession,
  deletePasskeyForUser,
  extractAppSessionToken,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  listPasskeysForUser,
  requestPasswordlessGmailLogin,
  resolveWebAuthnContext,
  revokeAppSession,
  setAppSessionCookie,
  verifyAppSession,
  verifyPasswordlessGmailCode,
  verifyPasswordlessMagicToken,
} from './src/server/passwordlessAuth.ts';
import type {
  ChristmasEmojiKey,
  PayoutCurrency,
  ScriptFormatTone,
  ScriptStatus,
  SocialProvider,
  SubtitleBlock,
  SubtitleStyleId,
  VideoAspectRatio,
  VideoVisibility,
} from './src/types.ts';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      if (req.url && req.url.startsWith('/api/webhooks/instagram')) {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      }
    },
  }),
);
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

const UPLOAD_BASE_DIR = path.resolve('/tmp/creatorhub_uploads');
fs.mkdirSync(UPLOAD_BASE_DIR, { recursive: true });

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/x-matroska',
  'video/mkv',
  'video/x-msvideo',
  'video/x-flv',
  'application/octet-stream',
]);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi', '.flv']);

const execFileAsync = promisify(execFile);

const ALLOWED_STORY_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
const ALLOWED_STORY_EXTS = new Set(['.mp4', '.mov', '.jpg', '.jpeg', '.png', '.webp']);

const uploadStoryMedia = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(UPLOAD_BASE_DIR, { recursive: true });
      cb(null, UPLOAD_BASE_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_STORY_EXTS.has(ext) ? ext : '.mp4';
      cb(null, `story_${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_STORY_MIMES.has(file.mimetype) || ALLOWED_STORY_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Para Historias se permiten fotos (.jpg, .png, .webp) o vídeos (.mp4, .mov).',
        ),
      );
    }
  },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(UPLOAD_BASE_DIR, { recursive: true });
      cb(null, UPLOAD_BASE_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_VIDEO_EXTS.has(ext) ? ext : '.mp4';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500MB for downloaded YouTube/Twitch/Kick VODs
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_VIDEO_EXTS.has(ext) || (ALLOWED_VIDEO_MIMES.has(file.mimetype) && file.mimetype !== 'application/octet-stream')) {
      cb(null, true);
    } else {
      cb(new Error('Formato no soportado. Sube un vídeo .mp4, .mov, .webm, .m4v o .mkv.'));
    }
  },
});

// Ephemeral signed media map for Instagram Graph API pull (5 min TTL)
interface TempMediaEntry {
  filePath: string;
  mimeType: string;
  expiresAt: number;
}
const tempMediaTokens = new Map<string, TempMediaEntry>();

function cleanupExpiredTempMedia() {
  const now = Date.now();
  for (const [token, entry] of tempMediaTokens.entries()) {
    if (entry.expiresAt <= now) {
      tempMediaTokens.delete(token);
      fsPromises.unlink(entry.filePath).catch(() => {});
    }
  }
}

const VALID_PROVIDERS = new Set<SocialProvider>(['youtube', 'tiktok', 'instagram']);
const VALID_TONES = new Set<ScriptFormatTone>([
  'short_60s',
  'long_video',
  'educational_history',
  'dynamic',
]);
const VALID_STATUSES = new Set<ScriptStatus>([
  'in_review',
  'approved',
  'published',
  'discarded',
]);
const VALID_RATIOS = new Set<VideoAspectRatio>(['9:16', '1:1', '16:9']);
const VALID_VISIBILITIES = new Set<VideoVisibility>(['public', 'unlisted', 'private']);
const VALID_PAYOUT_CURRENCIES = new Set<PayoutCurrency>(['EUR', 'USD']);
const VALID_PAYOUT_PLATFORMS = new Set<SocialProvider | 'all'>([
  'all',
  'youtube',
  'tiktok',
  'instagram',
]);
const VALID_SUBTITLE_STYLES = new Set<Exclude<SubtitleStyleId, 'none'>>([
  'hormozi_cyan',
  'neon_green',
  'christmas_dynamic',
  'podcast_studio',
  'podcast_highlight',
  'podcast_editorial',
  'lyrics_karaoke',
  'lyrics_apple',
  'lyrics_gold',
]);
const VALID_CHRISTMAS_EMOJIS = new Set<ChristmasEmojiKey>([
  'snowflake',
  'santa',
  'star',
  'heart',
  'tree',
  'gift',
]);

function parseSubtitleBlocksPayload(raw: unknown): SubtitleBlock[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const blocks: SubtitleBlock[] = [];
  for (const item of parsed.slice(0, 400)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawWords = Array.isArray(rec['words']) ? rec['words'] : [];
    const words = rawWords
      .slice(0, 12)
      .map((w) => {
        if (!w || typeof w !== 'object') return null;
        const wr = w as Record<string, unknown>;
        const word =
          typeof wr['word'] === 'string' ? wr['word'].trim().slice(0, 60) : '';
        const startSec = Number(wr['startSec']);
        const endSec = Number(wr['endSec']);
        if (!word || !Number.isFinite(startSec) || !Number.isFinite(endSec)) {
          return null;
        }
        const safeStart = Math.max(0, startSec);
        const safeEnd = Math.max(safeStart + 0.04, endSec);
        return { word, startSec: safeStart, endSec: safeEnd };
      })
      .filter((w): w is { word: string; startSec: number; endSec: number } =>
        Boolean(w),
      );

    if (words.length === 0) continue;

    const startSec = Math.max(
      0,
      Number.isFinite(Number(rec['startSec']))
        ? Number(rec['startSec'])
        : words[0].startSec,
    );
    const endSec = Math.max(
      startSec + 0.1,
      Number.isFinite(Number(rec['endSec']))
        ? Number(rec['endSec'])
        : words[words.length - 1].endSec,
    );
    const emojiRaw = rec['emoji'] as ChristmasEmojiKey;
    const emoji: ChristmasEmojiKey = VALID_CHRISTMAS_EMOJIS.has(emojiRaw)
      ? emojiRaw
      : 'snowflake';

    blocks.push({
      id:
        typeof rec['id'] === 'string'
          ? rec['id'].slice(0, 40)
          : `blk-${blocks.length + 1}`,
      startSec,
      endSec,
      words,
      emoji,
    });
  }
  return blocks;
}

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const recentOAuthErrors = new Map<
  string,
  { provider: SocialProvider; message: string; expiresAt: number }
>();

function recordRecentOAuthError(
  key: string,
  provider: SocialProvider,
  message: string,
) {
  recentOAuthErrors.set(key, {
    provider,
    message,
    expiresAt: Date.now() + 3 * 60 * 1000,
  });
}

function consumeRecentOAuthError(
  workspaceId: number,
): { provider: SocialProvider; message: string } | null {
  const now = Date.now();
  const keys = [`ws:${workspaceId}`, 'global'];
  for (const k of keys) {
    const entry = recentOAuthErrors.get(k);
    if (!entry) continue;
    recentOAuthErrors.delete(k);
    if (entry.expiresAt > now) {
      return { provider: entry.provider, message: entry.message };
    }
  }
  return null;
}

function parsePositiveInt(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function resolveAuthenticatedUser(req: AuthRequest) {
  if (req.dbUser) return req.dbUser;
  const fbUser = req.user!;
  return getOrCreateUser({
    uid: fbUser.uid,
    email: fbUser.email ?? `${fbUser.uid}@creatorhub.local`,
    displayName: fbUser.name ?? null,
    photoUrl: fbUser.picture ?? null,
  });
}

// ---------- Public Legal Pages (Required for TikTok / Google / Meta OAuth Review) ----------
app.get(['/terms', '/terms/'], (_req, res) => {
  res.type('html').send(renderTermsHtml());
});

app.get(['/privacy', '/privacy/'], (_req, res) => {
  res.type('html').send(renderPrivacyHtml());
});

// ---------- Meta / Instagram Webhook Verification & Receiver ----------
function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

app.get(['/api/webhooks/instagram', '/api/webhooks/instagram/'], (req, res) => {
  const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
  const verifyToken =
    typeof req.query['hub.verify_token'] === 'string'
      ? req.query['hub.verify_token']
      : '';
  const challenge =
    typeof req.query['hub.challenge'] === 'string'
      ? req.query['hub.challenge']
      : '';

  const expectedToken = (process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN || '').trim();
  if (!expectedToken) {
    res
      .status(503)
      .type('text/plain')
      .send('INSTAGRAM_WEBHOOK_VERIFY_TOKEN no está configurado en el servidor.');
    return;
  }

  if (
    mode !== 'subscribe' ||
    !verifyToken ||
    !timingSafeEqualUtf8(verifyToken, expectedToken)
  ) {
    res.status(403).type('text/plain').send('Forbidden');
    return;
  }

  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(challenge)) {
    res.status(400).type('text/plain').send('Invalid challenge');
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).type('text/plain').send(challenge);
});

app.post(['/api/webhooks/instagram', '/api/webhooks/instagram/'], (req, res) => {
  const appSecret = (process.env.INSTAGRAM_APP_SECRET || '').trim();
  if (!appSecret) {
    res.status(503).json({ error: 'INSTAGRAM_APP_SECRET no configurado' });
    return;
  }

  const signatureHeader =
    typeof req.headers['x-hub-signature-256'] === 'string'
      ? req.headers['x-hub-signature-256'].trim()
      : '';
  const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;

  if (!signatureHeader.startsWith('sha256=') || !rawBody) {
    res.status(401).json({ error: 'Firma de webhook ausente o inválida' });
    return;
  }

  const expectedSig =
    'sha256=' +
    crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

  if (!timingSafeEqualUtf8(signatureHeader, expectedSig)) {
    res.status(401).json({ error: 'Firma de webhook inválida' });
    return;
  }

  res.status(200).json({ ok: true });
});

// TikTok Developers URL Prefix Verification Files
const TIKTOK_VERIFICATION_FILES = new Map<string, string>([
  [
    'tiktoktHkWWtecfIEHyxgYJDsY5MyyHAk2Fl1W.txt',
    'tiktok-developers-site-verification=tHkWWtecfIEHyxgYJDsY5MyyHAk2Fl1W',
  ],
]);

app.get(
  [
    '/:filename',
    '/terms/:filename',
    '/privacy/:filename',
    '/auth/callback/:filename',
  ],
  (req, res, next) => {
    const filename = req.params['filename'];
    const content = filename ? TIKTOK_VERIFICATION_FILES.get(filename) : undefined;
    if (!content) {
      next();
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).send(content);
  },
);

// ---------- ChatGPT Remote MCP Server & OAuth 2.1 Authorization Server ----------
function applyMcpCorsHeaders(req: express.Request, res: express.Response) {
  const origin = req.headers.origin;
  if (!origin) return;
  const appOrigin = getAppUrl();
  const allowedOrigins = new Set([
    'https://chatgpt.com',
    'https://chat.openai.com',
    'https://platform.openai.com',
    appOrigin,
  ]);
  if (allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, X-MCP-Token, Mcp-Session-Id, MCP-Protocol-Version',
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Mcp-Session-Id, MCP-Protocol-Version, WWW-Authenticate',
    );
  }
}

function extractMcpBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const customHeader = req.headers['x-mcp-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }
  return null;
}

async function resolveMcpAuthenticatedUser(
  rawToken: string | null,
): Promise<{ userId: number } | null> {
  if (!rawToken) return null;
  if (rawToken.startsWith('chs_oat_')) {
    const oauthMatch = await verifyMcpOAuthAccessToken(rawToken);
    return oauthMatch ? { userId: oauthMatch.userId } : null;
  }
  const personalMatch = await verifyMcpBearerToken(rawToken);
  return personalMatch ? { userId: personalMatch.userId } : null;
}

function extractBasicClientCredentials(
  req: express.Request,
): { clientId?: string; clientSecret?: string } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Basic ')) {
    return {};
  }
  try {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep < 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return {};
  }
}

// RFC 9728 Protected Resource Metadata (ChatGPT discovers OAuth from here)
app.get(
  [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ],
  (req, res) => {
    applyMcpCorsHeaders(req, res);
    res.json(getProtectedResourceMetadata());
  },
);

// RFC 8414 / OIDC Authorization Server Metadata
app.get(
  [
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration',
  ],
  (req, res) => {
    applyMcpCorsHeaders(req, res);
    res.json(getAuthorizationServerMetadata());
  },
);

// RFC 7591 Dynamic Client Registration (used automatically by ChatGPT Connectors)
app.options(['/oauth/register', '/oauth/token', '/oauth/revoke'], (req, res) => {
  applyMcpCorsHeaders(req, res);
  res.status(204).end();
});

app.post('/oauth/register', async (req, res) => {
  applyMcpCorsHeaders(req, res);
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const registered = await registerDynamicMcpOAuthClient({
      clientName: body['client_name'],
      redirectUris: body['redirect_uris'],
      tokenEndpointAuthMethod: body['token_endpoint_auth_method'],
    });
    res.status(201).json(registered);
  } catch (err) {
    res.status(400).json({
      error: 'invalid_client_metadata',
      error_description:
        err instanceof Error
          ? err.message
          : 'No se pudo registrar el cliente OAuth.',
    });
  }
});

// OAuth 2.1 Authorization Endpoint (redirects to CreatorHub Studio Firebase-authenticated consent UI)
app.get('/oauth/authorize', async (req, res) => {
  const clientId =
    typeof req.query['client_id'] === 'string' ? req.query['client_id'].trim() : '';
  const redirectUri =
    typeof req.query['redirect_uri'] === 'string'
      ? req.query['redirect_uri'].trim()
      : '';
  const responseType =
    typeof req.query['response_type'] === 'string'
      ? req.query['response_type'].trim()
      : '';
  const codeChallenge =
    typeof req.query['code_challenge'] === 'string'
      ? req.query['code_challenge'].trim()
      : '';
  const codeChallengeMethod =
    typeof req.query['code_challenge_method'] === 'string'
      ? req.query['code_challenge_method'].trim()
      : 'S256';
  const state =
    typeof req.query['state'] === 'string' ? req.query['state'] : '';
  const scope =
    typeof req.query['scope'] === 'string' && req.query['scope'].trim()
      ? req.query['scope'].trim()
      : 'mcp:tools';
  const resource =
    typeof req.query['resource'] === 'string' ? req.query['resource'].trim() : '';

  const check = await validateAuthorizeRequest({
    clientId,
    redirectUri,
    responseType,
    codeChallenge,
    codeChallengeMethod,
  });

  if (!check.ok) {
    res.status(400).type('html').send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8" /><title>Error OAuth · CreatorHub Studio</title>
<style>body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;}main{max-width:460px;background:#111115;border:1px solid #27272a;border-radius:14px;padding:24px;}h1{margin:0 0 10px;font-size:18px;color:#f87171;}p{margin:0;font-size:14px;color:#d4d4d8;line-height:1.5;}</style>
</head><body><main><h1>Solicitud OAuth inválida</h1><p>${check.error.replace(/</g, '&lt;')}</p></main></body></html>`);
    return;
  }

  const nextParams = new URLSearchParams({
    mcp_oauth: '1',
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: responseType,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    scope,
  });
  if (state) nextParams.set('state', state);
  if (resource) nextParams.set('resource', resource);

  res.redirect(302, `/?${nextParams.toString()}`);
});

// OAuth 2.1 Consent Info (authenticated CreatorHub Studio user)
app.get('/api/mcp/oauth/authorize-info', requireAuth, async (req: AuthRequest, res) => {
  try {
    const clientId =
      typeof req.query['client_id'] === 'string' ? req.query['client_id'].trim() : '';
    const redirectUri =
      typeof req.query['redirect_uri'] === 'string'
        ? req.query['redirect_uri'].trim()
        : '';
    const responseType =
      typeof req.query['response_type'] === 'string'
        ? req.query['response_type'].trim()
        : 'code';
    const codeChallenge =
      typeof req.query['code_challenge'] === 'string'
        ? req.query['code_challenge'].trim()
        : '';
    const codeChallengeMethod =
      typeof req.query['code_challenge_method'] === 'string'
        ? req.query['code_challenge_method'].trim()
        : 'S256';
    const scope =
      typeof req.query['scope'] === 'string' && req.query['scope'].trim()
        ? req.query['scope'].trim()
        : 'mcp:tools';

    const check = await validateAuthorizeRequest({
      clientId,
      redirectUri,
      responseType,
      codeChallenge,
      codeChallengeMethod,
    });
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const redirectHost = new URL(check.client.redirectUri).host;
    res.json({
      clientId: check.client.clientId,
      clientName: check.client.clientName,
      redirectUri: check.client.redirectUri,
      redirectHost,
      scope,
    });
  } catch (err) {
    console.error('GET /api/mcp/oauth/authorize-info failed:', err);
    res.status(500).json({ error: 'No se pudo validar la solicitud OAuth.' });
  }
});

// OAuth 2.1 Consent Approve (issues single-use code bound to PKCE challenge & verified user)
app.post('/api/mcp/oauth/approve', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientId = typeof body['clientId'] === 'string' ? body['clientId'].trim() : '';
    const redirectUri =
      typeof body['redirectUri'] === 'string' ? body['redirectUri'].trim() : '';
    const codeChallenge =
      typeof body['codeChallenge'] === 'string' ? body['codeChallenge'].trim() : '';
    const codeChallengeMethod =
      typeof body['codeChallengeMethod'] === 'string'
        ? body['codeChallengeMethod'].trim()
        : 'S256';
    const state = typeof body['state'] === 'string' ? body['state'] : '';
    const scope =
      typeof body['scope'] === 'string' && body['scope'].trim()
        ? body['scope'].trim()
        : 'mcp:tools';
    const resource =
      typeof body['resource'] === 'string' ? body['resource'].trim() : null;
    const decision = body['decision'] === 'deny' ? 'deny' : 'approve';

    const check = await validateAuthorizeRequest({
      clientId,
      redirectUri,
      responseType: 'code',
      codeChallenge,
      codeChallengeMethod,
    });
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const target = new URL(check.client.redirectUri);
    if (decision === 'deny') {
      target.searchParams.set('error', 'access_denied');
      target.searchParams.set(
        'error_description',
        'El usuario canceló la autorización.',
      );
      if (state) target.searchParams.set('state', state);
      res.json({ redirectUrl: target.toString() });
      return;
    }

    const code = await issueMcpAuthorizationCode({
      userId: dbUser.id,
      clientId: check.client.clientId,
      redirectUri: check.client.redirectUri,
      codeChallenge,
      scope,
      resource,
    });

    target.searchParams.set('code', code);
    if (state) target.searchParams.set('state', state);
    res.json({ redirectUrl: target.toString() });
  } catch (err) {
    console.error('POST /api/mcp/oauth/approve failed:', err);
    res.status(500).json({ error: 'No se pudo completar la autorización OAuth.' });
  }
});

// OAuth 2.1 Token Endpoint (authorization_code + PKCE S256, and refresh_token rotation)
app.post('/oauth/token', async (req, res) => {
  applyMcpCorsHeaders(req, res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');

  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const basic = extractBasicClientCredentials(req);
    const grantType =
      typeof body['grant_type'] === 'string' ? body['grant_type'].trim() : '';
    const clientId =
      (typeof body['client_id'] === 'string' && body['client_id'].trim()) ||
      basic.clientId ||
      '';
    const clientSecret =
      (typeof body['client_secret'] === 'string' && body['client_secret'].trim()) ||
      basic.clientSecret ||
      undefined;

    if (grantType === 'authorization_code') {
      const code = typeof body['code'] === 'string' ? body['code'].trim() : '';
      const redirectUri =
        typeof body['redirect_uri'] === 'string' ? body['redirect_uri'].trim() : '';
      const codeVerifier =
        typeof body['code_verifier'] === 'string' ? body['code_verifier'].trim() : '';

      const result = await exchangeMcpAuthorizationCode({
        code,
        clientId,
        clientSecret,
        redirectUri,
        codeVerifier,
      });

      if (!result.ok) {
        res.status(400).json({
          error: result.error,
          error_description: result.errorDescription,
        });
        return;
      }

      res.json(result.tokenResponse);
      return;
    }

    if (grantType === 'refresh_token') {
      const refreshToken =
        typeof body['refresh_token'] === 'string' ? body['refresh_token'].trim() : '';
      const result = await refreshMcpOAuthToken({
        refreshToken,
        clientId: clientId || undefined,
        clientSecret,
      });

      if (!result.ok) {
        res.status(400).json({
          error: result.error,
          error_description: result.errorDescription,
        });
        return;
      }

      res.json(result.tokenResponse);
      return;
    }

    res.status(400).json({
      error: 'unsupported_grant_type',
      error_description: 'Supported grant types: authorization_code, refresh_token.',
    });
  } catch (err) {
    console.error('POST /oauth/token failed:', err);
    res.status(500).json({
      error: 'server_error',
      error_description: 'Error interno al emitir el token OAuth.',
    });
  }
});

// RFC 7009 Token Revocation Endpoint
app.post('/oauth/revoke', async (req, res) => {
  applyMcpCorsHeaders(req, res);
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = typeof body['token'] === 'string' ? body['token'].trim() : '';
    if (token) {
      await revokeMcpOAuthRawToken(token);
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('POST /oauth/revoke failed:', err);
    res.status(200).json({ ok: true });
  }
});

app.options(['/mcp', '/mcp/'], (req, res) => {
  applyMcpCorsHeaders(req, res);
  res.status(204).end();
});

app.get(['/mcp', '/mcp/'], async (req, res) => {
  applyMcpCorsHeaders(req, res);
  const rawToken = extractMcpBearerToken(req);
  const verified = await resolveMcpAuthenticatedUser(rawToken);
  if (!verified) {
    res.setHeader(
      'WWW-Authenticate',
      buildMcpWwwAuthenticateHeader(rawToken ? 'invalid_token' : undefined),
    );
    res.status(401).json({
      error: 'Se requiere autenticación OAuth 2.1 para conectar con CreatorHub Studio MCP.',
    });
    return;
  }

  const accept = String(req.headers.accept ?? '');
  if (accept.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('MCP-Protocol-Version', '2025-03-26');
    res.flushHeaders?.();
    res.write(': connected\n\n');
    const keepalive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25_000);
    req.on('close', () => {
      clearInterval(keepalive);
    });
    return;
  }

  res.setHeader('MCP-Protocol-Version', '2025-03-26');
  res.json({
    name: 'CreatorHub Studio MCP',
    version: '1.0.0',
    transport: 'streamable-http',
    protocolVersion: '2025-03-26',
    toolsCount: MCP_TOOLS.length,
  });
});

app.post(['/mcp', '/mcp/'], async (req, res) => {
  applyMcpCorsHeaders(req, res);
  const rawToken = extractMcpBearerToken(req);
  const verified = await resolveMcpAuthenticatedUser(rawToken);
  if (!verified) {
    res.setHeader(
      'WWW-Authenticate',
      buildMcpWwwAuthenticateHeader(rawToken ? 'invalid_token' : undefined),
    );
    res.status(401).json({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32001,
        message: 'Se requiere autenticación OAuth 2.1 válida para usar CreatorHub Studio MCP.',
      },
    });
    return;
  }

  res.setHeader('MCP-Protocol-Version', '2025-03-26');
  try {
    if (Array.isArray(req.body)) {
      const results = [];
      for (const item of req.body.slice(0, 20)) {
        const outcome = await handleMcpJsonRpcMessage(verified.userId, item);
        if (outcome.response) {
          results.push(outcome.response);
        }
      }
      if (results.length === 0) {
        res.status(202).end();
        return;
      }
      res.json(results);
      return;
    }

    const outcome = await handleMcpJsonRpcMessage(verified.userId, req.body);
    if (!outcome.response) {
      res.status(outcome.status).end();
      return;
    }
    res.status(outcome.status).json(outcome.response);
  } catch (err) {
    console.error('POST /mcp failed:', err);
    res.status(500).json({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32603,
        message: 'Error interno al procesar la petición MCP.',
      },
    });
  }
});

app.delete(['/mcp', '/mcp/'], async (req, res) => {
  applyMcpCorsHeaders(req, res);
  const rawToken = extractMcpBearerToken(req);
  const verified = await resolveMcpAuthenticatedUser(rawToken);
  if (!verified) {
    res.setHeader(
      'WWW-Authenticate',
      buildMcpWwwAuthenticateHeader(rawToken ? 'invalid_token' : undefined),
    );
    res.status(401).end();
    return;
  }
  res.status(204).end();
});

// ---------- MCP OAuth Sessions & Personal Token Management (Firebase Authenticated) ----------
app.get('/api/mcp/tokens', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const [tokens, oauthSessions] = await Promise.all([
      listMcpTokensForUser(dbUser.id),
      listMcpOAuthSessionsForUser(dbUser.id),
    ]);
    const baseUrl = getAppUrl();
    res.json({
      mcpEndpointUrl: `${baseUrl}/mcp`,
      oauthMetadata: {
        protectedResourceUrl: `${baseUrl}/.well-known/oauth-protected-resource`,
        authorizationServerUrl: `${baseUrl}/.well-known/oauth-authorization-server`,
        authorizeUrl: `${baseUrl}/oauth/authorize`,
        tokenUrl: `${baseUrl}/oauth/token`,
        registrationUrl: `${baseUrl}/oauth/register`,
      },
      oauthSessions,
      tokens,
      tools: MCP_TOOLS.map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
      })),
    });
  } catch (err) {
    console.error('GET /api/mcp/tokens failed:', err);
    res.status(500).json({ error: 'No se pudo cargar la configuración MCP.' });
  }
});

app.delete(
  '/api/mcp/oauth/sessions/:sessionId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const sessionId = parsePositiveInt(req.params['sessionId']);
      if (!sessionId) {
        res.status(400).json({ error: 'ID de sesión OAuth inválido.' });
        return;
      }
      await revokeMcpOAuthSessionForUser(dbUser.id, sessionId);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/mcp/oauth/sessions/:sessionId failed:', err);
      res.status(500).json({ error: 'No se pudo revocar la conexión OAuth.' });
    }
  },
);

app.post('/api/mcp/tokens', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const label =
      typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (label.length < 2 || label.length > 60) {
      res.status(400).json({
        error: 'El nombre del token debe tener entre 2 y 60 caracteres.',
      });
      return;
    }

    const existing = await listMcpTokensForUser(dbUser.id);
    if (existing.length >= 10) {
      res.status(400).json({
        error: 'Máximo 10 tokens MCP activos por cuenta. Revoca uno antiguo primero.',
      });
      return;
    }

    const created = await createMcpTokenForUser(dbUser.id, label);
    res.status(201).json(created);
  } catch (err) {
    console.error('POST /api/mcp/tokens failed:', err);
    res.status(500).json({ error: 'No se pudo generar el token MCP.' });
  }
});

app.delete(
  '/api/mcp/tokens/:tokenId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const tokenId = parsePositiveInt(req.params['tokenId']);
      if (!tokenId) {
        res.status(400).json({ error: 'ID de token inválido.' });
        return;
      }
      await revokeMcpTokenForUser(dbUser.id, tokenId);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/mcp/tokens failed:', err);
      res.status(500).json({ error: 'No se pudo revocar el token MCP.' });
    }
  },
);

// ---------- Ephemeral Media Endpoint for Instagram Graph API ----------
app.get('/api/media/ig-temp/:token', (req, res) => {
  cleanupExpiredTempMedia();
  const token = req.params['token'];
  const entry = tempMediaTokens.get(token);
  if (!entry || entry.expiresAt <= Date.now()) {
    res.status(404).end();
    return;
  }
  const resolved = path.resolve(entry.filePath);
  if (!resolved.startsWith(UPLOAD_BASE_DIR + path.sep)) {
    res.status(403).end();
    return;
  }
  res.setHeader('Content-Type', entry.mimeType);
  res.sendFile(resolved);
});

// ---------- Gmail 6-Digit Login Verification (2FA / OTP) ----------
app.get('/api/auth/otp/status', requireFirebaseOnly, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const emailConfigured = isEmailDeliveryConfigured();
    const deliveryProvider = getEmailDeliveryProvider();
    const otpToken = extractOtpSessionToken(req);
    const session = emailConfigured
      ? await getValidOtpSession(dbUser.id, otpToken)
      : { valid: false, expiresAt: null };

    res.json({
      email: dbUser.email,
      maskedEmail: maskEmailAddress(dbUser.email),
      emailConfigured,
      deliveryProvider,
      verified: session.valid,
      verifiedUntil: session.expiresAt ? session.expiresAt.toISOString() : null,
    });
  } catch (err) {
    console.error('GET /api/auth/otp/status failed:', err);
    res.status(500).json({ error: 'No se pudo comprobar el estado de verificación.' });
  }
});

app.post('/api/auth/otp/send', requireFirebaseOnly, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const result = await requestEmailOtpForUser({
      userId: dbUser.id,
      email: dbUser.email,
      displayName: dbUser.displayName,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        notConfigured: result.notConfigured ?? false,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    res.json({
      ok: true,
      maskedEmail: result.maskedEmail,
      expiresInSeconds: result.expiresInSeconds,
      cooldownSeconds: result.cooldownSeconds,
      deliveryProvider: result.deliveryProvider,
    });
  } catch (err) {
    console.error('POST /api/auth/otp/send failed:', err);
    res.status(500).json({ error: 'No se pudo enviar el código de verificación.' });
  }
});

app.post('/api/auth/otp/verify', requireFirebaseOnly, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const rememberDevice = Boolean(req.body?.rememberDevice);

    const result = await verifyEmailOtpForUser({
      userId: dbUser.id,
      code,
      rememberDevice,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        remainingAttempts: result.remainingAttempts,
        locked: result.locked ?? false,
      });
      return;
    }

    setOtpSessionCookie(res, result.sessionToken, result.maxAgeSeconds);
    // Also issue a 30-day persistent HttpOnly session cookie so app refreshes never sign out the user
    const persistent = await createAppSession({
      userId: dbUser.id,
      authMethod: 'google',
    });
    setAppSessionCookie(res, persistent.rawToken, persistent.maxAgeSeconds);
    res.json({
      ok: true,
      sessionToken: result.sessionToken,
      verifiedUntil: result.expiresAt.toISOString(),
    });
  } catch (err) {
    console.error('POST /api/auth/otp/verify failed:', err);
    res.status(500).json({ error: 'No se pudo verificar el código.' });
  }
});

app.post('/api/auth/otp/logout', requireFirebaseOnly, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const otpToken = extractOtpSessionToken(req);
    await revokeOtpSession(dbUser.id, otpToken);
    const appSessionToken = extractAppSessionToken(req);
    await revokeAppSession(appSessionToken);
    clearOtpSessionCookie(res);
    clearAppSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/otp/logout failed:', err);
    clearOtpSessionCookie(res);
    clearAppSessionCookie(res);
    res.json({ ok: true });
  }
});

// ---------- Persistent Sessions, Passwordless Gmail & Device Passkeys (WebAuthn) ----------
app.get('/api/auth/session', async (req, res) => {
  try {
    const emailConfigured = isEmailDeliveryConfigured();
    const rawToken = extractAppSessionToken(req);
    const session = await verifyAppSession(rawToken, res);
    if (!session) {
      res.json({
        authenticated: false,
        emailConfigured,
      });
      return;
    }

    const passkeyCount = await countPasskeysForUser(session.user.id);
    res.json({
      authenticated: true,
      emailConfigured,
      user: {
        id: session.user.id,
        uid: session.user.uid,
        email: session.user.email,
        displayName: session.user.displayName,
        photoUrl: session.user.photoUrl,
        authMethod: session.authMethod,
        passkeyCount,
      },
    });
  } catch (err) {
    console.error('GET /api/auth/session failed:', err);
    res.json({
      authenticated: false,
      emailConfigured: isEmailDeliveryConfigured(),
    });
  }
});

app.post('/api/auth/session/from-firebase', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const existingToken = extractAppSessionToken(req);
    const existing = await verifyAppSession(existingToken, res);
    if (!existing) {
      const persistent = await createAppSession({
        userId: dbUser.id,
        authMethod: 'google',
      });
      setAppSessionCookie(res, persistent.rawToken, persistent.maxAgeSeconds);
    }
    const passkeyCount = await countPasskeysForUser(dbUser.id);
    res.json({
      ok: true,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photoUrl: dbUser.photoUrl,
        authMethod: existing?.authMethod ?? 'google',
        passkeyCount,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/session/from-firebase failed:', err);
    res.status(500).json({ error: 'No se pudo guardar la sesión persistente.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const rawToken = extractAppSessionToken(req);
    await revokeAppSession(rawToken);
  } catch (err) {
    console.error('POST /api/auth/logout failed:', err);
  } finally {
    clearAppSessionCookie(res);
    clearOtpSessionCookie(res);
    res.json({ ok: true });
  }
});

app.post('/api/auth/passwordless/send', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const ctx = resolveWebAuthnContext(req);
    const result = await requestPasswordlessGmailLogin({
      email,
      requestOrigin: ctx.origin,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        notConfigured: result.notConfigured ?? false,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }
    res.json({
      ok: true,
      maskedEmail: result.maskedEmail,
      expiresInSeconds: result.expiresInSeconds,
      cooldownSeconds: result.cooldownSeconds,
      deliveryProvider: result.deliveryProvider,
    });
  } catch (err) {
    console.error('POST /api/auth/passwordless/send failed:', err);
    res.status(500).json({ error: 'No se pudo enviar el correo de acceso.' });
  }
});

app.post('/api/auth/passwordless/verify', async (req, res) => {
  try {
    const magicToken =
      typeof req.body?.magicToken === 'string' ? req.body.magicToken.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const displayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName : undefined;

    const result = magicToken
      ? await verifyPasswordlessMagicToken(magicToken)
      : await verifyPasswordlessGmailCode({ email, code, displayName });

    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        remainingAttempts:
          'remainingAttempts' in result ? result.remainingAttempts : undefined,
      });
      return;
    }

    const persistent = await createAppSession({
      userId: result.user.id,
      authMethod: 'gmail_code',
    });
    setAppSessionCookie(res, persistent.rawToken, persistent.maxAgeSeconds);
    const passkeyCount = await countPasskeysForUser(result.user.id);

    res.json({
      ok: true,
      user: {
        id: result.user.id,
        uid: result.user.uid,
        email: result.user.email,
        displayName: result.user.displayName,
        photoUrl: result.user.photoUrl,
        authMethod: 'gmail_code' as const,
        passkeyCount,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/passwordless/verify failed:', err);
    res.status(500).json({ error: 'No se pudo completar el inicio de sesión.' });
  }
});

app.post('/api/auth/passkey/login/options', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email : undefined;
    const { challengeId, options } = await beginPasskeyAuthentication({
      email,
      req,
    });
    res.json({ challengeId, options });
  } catch (err) {
    console.error('POST /api/auth/passkey/login/options failed:', err);
    res.status(500).json({
      error: 'No se pudo preparar el acceso con llave del dispositivo.',
    });
  }
});

app.post('/api/auth/passkey/login/verify', async (req, res) => {
  try {
    const challengeId =
      typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const response = req.body?.response;
    if (!challengeId || !response || typeof response !== 'object') {
      res.status(400).json({ error: 'Datos de llave del dispositivo inválidos.' });
      return;
    }

    const result = await finishPasskeyAuthentication({
      challengeId,
      response,
      req,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    const persistent = await createAppSession({
      userId: result.user.id,
      authMethod: 'passkey',
      deviceLabel: result.deviceName,
    });
    setAppSessionCookie(res, persistent.rawToken, persistent.maxAgeSeconds);
    const passkeyCount = await countPasskeysForUser(result.user.id);

    res.json({
      ok: true,
      user: {
        id: result.user.id,
        uid: result.user.uid,
        email: result.user.email,
        displayName: result.user.displayName,
        photoUrl: result.user.photoUrl,
        authMethod: 'passkey' as const,
        passkeyCount,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/passkey/login/verify failed:', err);
    res.status(500).json({
      error: 'No se pudo verificar la llave del dispositivo.',
    });
  }
});

app.get('/api/auth/passkeys', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const passkeys = await listPasskeysForUser(dbUser.id);
    res.json({ passkeys });
  } catch (err) {
    console.error('GET /api/auth/passkeys failed:', err);
    res.status(500).json({ error: 'No se pudieron cargar tus llaves del dispositivo.' });
  }
});

app.post(
  '/api/auth/passkey/register/options',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const { challengeId, options } = await beginPasskeyRegistration({
        user: dbUser,
        req,
      });
      res.json({ challengeId, options });
    } catch (err) {
      console.error('POST /api/auth/passkey/register/options failed:', err);
      res.status(500).json({
        error: 'No se pudo iniciar el registro de la llave del dispositivo.',
      });
    }
  },
);

app.post(
  '/api/auth/passkey/register/verify',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const challengeId =
        typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const response = req.body?.response;
      const deviceName =
        typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined;

      if (!challengeId || !response || typeof response !== 'object') {
        res.status(400).json({ error: 'Respuesta de registro de llave inválida.' });
        return;
      }

      const result = await finishPasskeyRegistration({
        user: dbUser,
        challengeId,
        response,
        deviceName,
        req,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }

      res.status(201).json({ ok: true, passkey: result.passkey });
    } catch (err) {
      console.error('POST /api/auth/passkey/register/verify failed:', err);
      res.status(500).json({
        error: 'No se pudo guardar la llave del dispositivo.',
      });
    }
  },
);

app.delete(
  '/api/auth/passkeys/:passkeyId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const passkeyId = parsePositiveInt(req.params['passkeyId']);
      if (!passkeyId) {
        res.status(400).json({ error: 'ID de llave inválido.' });
        return;
      }
      await deletePasskeyForUser(dbUser.id, passkeyId);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/auth/passkeys/:passkeyId failed:', err);
      res.status(500).json({ error: 'No se pudo eliminar la llave.' });
    }
  },
);

// ---------- User & Provider Config ----------
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const workspaceList = await listWorkspacesForUser(dbUser.id);
    const tiktokDiag = getTikTokKeyDiagnostic();
    const instagramDiag = getInstagramAppDiagnostic();
    const appOrigin = getAppUrl(req);
    res.json({
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photoUrl: dbUser.photoUrl,
      },
      workspaces: workspaceList,
      providerConfig: {
        youtube: isProviderConfigured('youtube'),
        tiktok: isProviderConfigured('tiktok'),
        instagram: isProviderConfigured('instagram'),
        tiktokMode: tiktokDiag.mode,
        tiktokKeyPrefix: tiktokDiag.prefix,
        tiktokKeyMasked: tiktokDiag.masked,
        tiktokHasCustomRedirect: tiktokDiag.hasCustomRedirectEnv,
        instagramAppIdMasked: instagramDiag.masked,
        callbacks: {
          youtube: getProviderRedirectUri('youtube', appOrigin),
          tiktok: getProviderRedirectUri('tiktok', appOrigin),
          instagram: getProviderRedirectUri('instagram', appOrigin),
        },
      },
    });
  } catch (err) {
    console.error('GET /api/me failed:', err);
    res.status(500).json({ error: 'No se pudo cargar tu sesión de estudio.' });
  }
});

// ---------- Workspaces ----------
app.get('/api/workspaces', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const list = await listWorkspacesForUser(dbUser.id);
    res.json({ workspaces: list });
  } catch (err) {
    console.error('GET /api/workspaces failed:', err);
    res.status(500).json({ error: 'No se pudieron obtener tus Workspaces.' });
  }
});

app.post('/api/workspaces', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (rawName.length < 2 || rawName.length > 60) {
      res.status(400).json({
        error: 'El nombre del Workspace debe tener entre 2 y 60 caracteres.',
      });
      return;
    }
    const workspace = await createWorkspace(dbUser.id, rawName);
    res.status(201).json({ workspace });
  } catch (err) {
    console.error('POST /api/workspaces failed:', err);
    res.status(500).json({ error: 'No se pudo crear el Workspace.' });
  }
});

app.patch('/api/workspaces/:workspaceId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveAuthenticatedUser(req);
    const workspaceId = parsePositiveInt(req.params['workspaceId']);
    if (!workspaceId) {
      res.status(400).json({ error: 'ID de Workspace inválido.' });
      return;
    }
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (rawName.length < 2 || rawName.length > 60) {
      res.status(400).json({
        error: 'El nombre del Workspace debe tener entre 2 y 60 caracteres.',
      });
      return;
    }
    const updated = await renameWorkspace(dbUser.id, workspaceId, rawName);
    if (!updated) {
      res.status(404).json({ error: 'Workspace no encontrado.' });
      return;
    }
    res.json({ workspace: updated });
  } catch (err) {
    console.error('PATCH /api/workspaces/:workspaceId failed:', err);
    res.status(500).json({ error: 'No se pudo renombrar el Workspace.' });
  }
});

// ---------- Connected Accounts & Social OAuth ----------
app.get(
  '/api/workspaces/:workspaceId/accounts',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      const accounts = await listConnectedAccounts(workspaceId);
      const lastOAuthError = consumeRecentOAuthError(workspaceId);
      res.json({ accounts, lastOAuthError });
    } catch (err) {
      console.error('GET accounts failed:', err);
      res.status(500).json({ error: 'No se pudieron cargar las cuentas conectadas.' });
    }
  },
);

const handleStartSocialOAuth = async (req: AuthRequest, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const provider = req.params['provider'] as SocialProvider;

      if (!workspaceId || !VALID_PROVIDERS.has(provider)) {
        res.status(400).json({ error: 'Parámetros de conexión inválidos.' });
        return;
      }

      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      if (!isProviderConfigured(provider)) {
        const missingEnv =
          provider === 'youtube'
            ? 'YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET'
            : provider === 'tiktok'
              ? 'TIKTOK_CLIENT_KEY y TIKTOK_CLIENT_SECRET'
              : 'INSTAGRAM_APP_ID e INSTAGRAM_APP_SECRET';
        recordOAuthTrace({
          stage: 'start_unconfigured',
          provider,
          workspaceId,
          ok: false,
          detail: `missing ${missingEnv}`,
        });
        res.status(400).json({
          error: `Faltan credenciales de ${provider.toUpperCase()} (${missingEnv}) en Settings > Secrets.`,
          callbackUrl: getProviderRedirectUri(provider, getAppUrl(req)),
        });
        return;
      }

      const validationError = validateProviderCredentials(provider);
      if (validationError) {
        recordOAuthTrace({
          stage: 'start_validation_error',
          provider,
          workspaceId,
          ok: false,
          detail: validationError,
        });
        res.status(400).json({ error: validationError });
        return;
      }

      const trailingSlash =
        provider === 'tiktok' && req.query['trailingSlash'] === '1';

      const { state, nonce } = await createSocialOAuthState({
        userId: dbUser.id,
        workspaceId,
        provider,
      });

      recentOAuthErrors.delete(`ws:${workspaceId}`);
      recentOAuthErrors.delete('global');

      res.cookie(STATE_COOKIE_NAME, nonce, {
        ...STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1000,
      });

      const appOrigin = getAppUrl(req);
      const authorizeUrl = buildProviderAuthorizeUrl({
        provider,
        state,
        baseUrl: appOrigin,
        trailingSlash,
      });

      const resolvedRedirectUri = getProviderRedirectUri(
        provider,
        appOrigin,
        trailingSlash,
      );

      recordOAuthTrace({
        stage: 'start',
        provider,
        workspaceId,
        statePrefix: state.slice(0, 6),
        ok: true,
        detail: `redirect_uri=${resolvedRedirectUri}`,
      });

      res.json({
        url: authorizeUrl,
        authorizeUrl,
        state,
        nonce,
        redirectUri: resolvedRedirectUri,
        clientKeyMasked:
          provider === 'tiktok' ? getTikTokKeyDiagnostic().masked : undefined,
      });
    } catch (err) {
      console.error('GET oauth url failed:', err);
      res.status(500).json({ error: 'No se pudo iniciar la autorización OAuth.' });
    }
  };

app.get(
  '/api/workspaces/:workspaceId/oauth/:provider/url',
  requireAuth,
  handleStartSocialOAuth,
);
app.post(
  '/api/workspaces/:workspaceId/oauth/:provider/url',
  requireAuth,
  handleStartSocialOAuth,
);

app.get('/api/oauth/handoff-status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  const state = typeof req.query['state'] === 'string' ? req.query['state'].trim() : '';
  if (!state || state.length < 16 || state.length > 128) {
    res.json({ status: 'pending' });
    return;
  }
  const outcome = getOAuthHandoffOutcome(state);
  if (!outcome) {
    res.json({ status: 'pending' });
    return;
  }
  res.json(outcome);
});

app.post(
  '/api/workspaces/:workspaceId/oauth/:provider/complete',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const provider = req.params['provider'] as SocialProvider;

      if (!workspaceId || !VALID_PROVIDERS.has(provider)) {
        res.status(400).json({ error: 'Parámetros de conexión inválidos.' });
        return;
      }

      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const body = (req.body ?? {}) as {
        code?: string;
        state?: string;
        nonce?: string;
        trailingSlash?: boolean;
      };
      if (
        typeof body.code !== 'string' ||
        typeof body.state !== 'string' ||
        typeof body.nonce !== 'string'
      ) {
        res.status(400).json({ error: 'Faltan parámetros de autorización OAuth.' });
        return;
      }

      const stateResult = await consumeSocialOAuthStateByClientNonce({
        state: body.state,
        nonce: body.nonce,
        expectedProvider: provider,
        expectedUserId: dbUser.id,
        expectedWorkspaceId: workspaceId,
      });

      if (!stateResult.ok) {
        res.status(400).json({ error: stateResult.reason });
        return;
      }

      const profile = await exchangeSocialCodeAndFetchProfile({
        provider,
        code: body.code,
        codeVerifier: stateResult.state.codeVerifier,
        baseUrl: getAppUrl(req),
        trailingSlash: provider === 'tiktok' && Boolean(body.trailingSlash),
      });

      await upsertConnectedAccount({
        workspaceId,
        provider,
        externalAccountId: profile.externalAccountId,
        accountName: profile.accountName,
        accountHandle: profile.accountHandle,
        avatarUrl: profile.avatarUrl,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        tokenExpiresAt: profile.tokenExpiresAt,
        scopes: profile.scopes,
      });

      recentOAuthErrors.delete(`ws:${workspaceId}`);
      recentOAuthErrors.delete('global');
      setOAuthHandoffOutcome(body.state, { status: 'connected' });
      recordOAuthTrace({
        stage: 'complete_postmessage',
        provider,
        workspaceId,
        statePrefix: body.state.slice(0, 6),
        ok: true,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('POST oauth complete failed:', err);
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo completar la conexión con la plataforma.';
      const stateVal =
        typeof (req.body as { state?: unknown } | undefined)?.state === 'string'
          ? (req.body as { state: string }).state
          : '';
      if (stateVal) {
        setOAuthHandoffOutcome(stateVal, { status: 'error', error: msg });
      }
      recordOAuthTrace({
        stage: 'complete_postmessage',
        provider: req.params['provider'] as SocialProvider,
        statePrefix: stateVal ? stateVal.slice(0, 6) : undefined,
        ok: false,
        detail: msg,
      });
      res.status(400).json({ error: msg });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/oauth/:provider/poll-complete',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const provider = req.params['provider'] as SocialProvider;

      if (!workspaceId || !VALID_PROVIDERS.has(provider)) {
        res.status(400).json({ status: 'error', error: 'Parámetros de conexión inválidos.' });
        return;
      }

      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ status: 'error', error: 'Workspace no encontrado.' });
        return;
      }

      const body = (req.body ?? {}) as { state?: string; nonce?: string };
      if (typeof body.state !== 'string' || typeof body.nonce !== 'string') {
        res.status(400).json({ status: 'error', error: 'Faltan parámetros de estado OAuth.' });
        return;
      }

      const claimed = await claimDepositedOAuthCode({
        state: body.state,
        nonce: body.nonce,
        expectedProvider: provider,
        expectedUserId: dbUser.id,
        expectedWorkspaceId: workspaceId,
      });

      if (claimed.status === 'pending') {
        res.json({ status: 'pending' });
        return;
      }

      if (claimed.status === 'missing') {
        const outcome = getOAuthHandoffOutcome(body.state);
        if (outcome?.status === 'connected') {
          res.json({ status: 'connected' });
          return;
        }
        if (outcome?.status === 'error') {
          res.json({ status: 'error', error: outcome.error });
          return;
        }
        const accounts = await listConnectedAccounts(workspaceId);
        const recentAccount = accounts.find(
          (a) =>
            a.provider === provider &&
            Date.now() - new Date(a.connectedAt).getTime() < 2 * 60 * 1000,
        );
        if (recentAccount) {
          res.json({ status: 'connected' });
          return;
        }
        res.json({ status: 'missing' });
        return;
      }

      if (claimed.status === 'expired' || claimed.status === 'invalid') {
        setOAuthHandoffOutcome(body.state, {
          status: 'error',
          error: claimed.reason,
        });
        recordOAuthTrace({
          stage: 'poll_claim',
          provider,
          workspaceId,
          statePrefix: body.state.slice(0, 6),
          ok: false,
          detail: `${claimed.status}: ${claimed.reason}`,
        });
        res.json({ status: claimed.status, error: claimed.reason });
        return;
      }

      if (claimed.status === 'error') {
        setOAuthHandoffOutcome(body.state, {
          status: 'error',
          error: claimed.error,
        });
        recordOAuthTrace({
          stage: 'poll_claim',
          provider,
          workspaceId,
          statePrefix: body.state.slice(0, 6),
          ok: false,
          detail: claimed.error,
        });
        res.json({ status: 'error', error: claimed.error });
        return;
      }

      const profile = await exchangeSocialCodeAndFetchProfile({
        provider,
        code: claimed.code,
        baseUrl: getAppUrl(req),
        trailingSlash: provider === 'tiktok' && claimed.trailingSlash,
      });

      await upsertConnectedAccount({
        workspaceId,
        provider,
        externalAccountId: profile.externalAccountId,
        accountName: profile.accountName,
        accountHandle: profile.accountHandle,
        avatarUrl: profile.avatarUrl,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        tokenExpiresAt: profile.tokenExpiresAt,
        scopes: profile.scopes,
      });

      recentOAuthErrors.delete(`ws:${workspaceId}`);
      recentOAuthErrors.delete('global');
      setOAuthHandoffOutcome(body.state, { status: 'connected' });
      recordOAuthTrace({
        stage: 'poll_complete',
        provider,
        workspaceId,
        statePrefix: body.state.slice(0, 6),
        ok: true,
      });
      res.json({ status: 'connected' });
    } catch (err) {
      console.error('POST oauth poll-complete failed:', err);
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo completar la conexión con la plataforma.';
      const stateVal =
        typeof (req.body as { state?: unknown } | undefined)?.state === 'string'
          ? (req.body as { state: string }).state
          : '';
      if (stateVal) {
        setOAuthHandoffOutcome(stateVal, { status: 'error', error: msg });
      }
      recordOAuthTrace({
        stage: 'poll_complete',
        provider: req.params['provider'] as SocialProvider,
        statePrefix: stateVal ? stateVal.slice(0, 6) : undefined,
        ok: false,
        detail: msg,
      });
      res.json({ status: 'error', error: msg });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/accounts/instagram/connect-token',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      const accessToken =
        typeof req.body?.accessToken === 'string' ? req.body.accessToken : '';
      const igAccountId =
        typeof req.body?.igAccountId === 'string' ? req.body.igAccountId : '';
      if (!accessToken.trim()) {
        res.status(400).json({
          error:
            'Pega el token generado con "Generar identificador" en el Paso 2 de Meta Developers.',
        });
        return;
      }

      const profile = await verifyAndExchangeInstagramDirectToken(
        accessToken,
        igAccountId,
      );

      await upsertConnectedAccount({
        workspaceId,
        provider: 'instagram',
        externalAccountId: profile.externalAccountId,
        accountName: profile.accountName,
        accountHandle: profile.accountHandle,
        avatarUrl: profile.avatarUrl,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        tokenExpiresAt: profile.tokenExpiresAt,
        scopes: profile.scopes,
      });

      res.json({
        ok: true,
        accountName: profile.accountName,
        accountHandle: profile.accountHandle,
      });
    } catch (err) {
      console.error('POST instagram connect-token failed:', err);
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo conectar Instagram con ese token.',
      });
    }
  },
);

app.delete(
  '/api/workspaces/:workspaceId/accounts/:provider',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const provider = req.params['provider'] as SocialProvider;

      if (!workspaceId || !VALID_PROVIDERS.has(provider)) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }

      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      await disconnectAccount(workspaceId, provider);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE account failed:', err);
      res.status(500).json({ error: 'No se pudo desconectar la cuenta.' });
    }
  },
);

const CALLBACK_CSRF_COOKIE = 'chs_cb_csrf';
const CALLBACK_CSRF_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
  path: '/auth/callback',
  maxAge: 10 * 60 * 1000,
};

async function renderInteractiveConnectForUser(
  res: express.Response,
  provider: SocialProvider,
  user: { id: number; email: string },
  options?: { notice?: string; errorMessage?: string; statusCode?: number },
): Promise<void> {
  const workspaceList = await listWorkspacesForUser(user.id);
  const workspacesWithStatus = await Promise.all(
    workspaceList.map(async (ws) => {
      const accounts = await listConnectedAccounts(ws.id);
      const match = accounts.find((a) => a.provider === provider);
      return {
        id: ws.id,
        name: ws.name,
        connectedAccountName: match
          ? match.accountHandle || match.accountName
          : null,
      };
    }),
  );

  const csrfToken = crypto.randomBytes(32).toString('hex');
  res.cookie(CALLBACK_CSRF_COOKIE, csrfToken, CALLBACK_CSRF_COOKIE_OPTS);

  const configured = isProviderConfigured(provider);
  const validationError = configured
    ? validateProviderCredentials(provider)
    : `Faltan credenciales de ${provider.toUpperCase()} en Settings > Secrets.`;

  res
    .status(options?.statusCode ?? 200)
    .type('html')
    .send(
      renderOAuthDirectConnectHtml({
        provider,
        userEmail: user.email,
        workspaces: workspacesWithStatus,
        csrfToken,
        isConfigured: configured && !validationError,
        notice: options?.notice,
        errorMessage: options?.errorMessage || validationError || undefined,
      }),
    );
}

// OAuth Callbacks & Direct Connect for YouTube, TikTok, and Instagram
for (const provider of ['youtube', 'tiktok', 'instagram'] as const) {
  app.post(
    [`/auth/callback/${provider}/connect`, `/auth/callback/${provider}/connect/`],
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');

      let authenticatedUser: { id: number; email: string } | undefined;
      try {
        const sessionToken = extractAppSessionToken(req);
        if (sessionToken) {
          const verified = await verifyAppSession(sessionToken);
          if (verified?.user?.id) {
            authenticatedUser = {
              id: verified.user.id,
              email: verified.user.email,
            };
          }
        }
      } catch {
        // Ignore lookup error
      }

      if (!authenticatedUser) {
        res
          .status(401)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              provider,
              'Inicia sesión primero en CreatorHub Studio para vincular tus cuentas.',
            ),
          );
        return;
      }

      const cookieCsrf =
        typeof req.cookies?.[CALLBACK_CSRF_COOKIE] === 'string'
          ? (req.cookies[CALLBACK_CSRF_COOKIE] as string)
          : '';
      const bodyCsrf =
        typeof req.body?.csrf === 'string' ? req.body.csrf.trim() : '';

      const csrfValid =
        cookieCsrf.length >= 32 &&
        cookieCsrf.length === bodyCsrf.length &&
        crypto.timingSafeEqual(
          Buffer.from(cookieCsrf, 'utf8'),
          Buffer.from(bodyCsrf, 'utf8'),
        );

      if (!csrfValid) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          notice: 'Formulario renovado por seguridad. Pulsa Conectar de nuevo.',
        });
        return;
      }

      const workspaceId = parsePositiveInt(String(req.body?.workspaceId || ''));
      if (!workspaceId) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          errorMessage: 'Selecciona un Workspace válido.',
          statusCode: 400,
        });
        return;
      }

      const owned = await getOwnedWorkspace(authenticatedUser.id, workspaceId);
      if (!owned) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          errorMessage: 'No tienes acceso a ese Workspace.',
          statusCode: 403,
        });
        return;
      }

      if (!isProviderConfigured(provider)) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          errorMessage: `Faltan credenciales de ${provider.toUpperCase()} en Settings > Secrets.`,
          statusCode: 400,
        });
        return;
      }

      const validationError = validateProviderCredentials(provider);
      if (validationError) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          errorMessage: validationError,
          statusCode: 400,
        });
        return;
      }

      try {
        const { state, nonce } = await createSocialOAuthState({
          userId: authenticatedUser.id,
          workspaceId,
          provider,
        });

        recentOAuthErrors.delete(`ws:${workspaceId}`);
        recentOAuthErrors.delete('global');

        res.clearCookie(CALLBACK_CSRF_COOKIE, {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/auth/callback',
        });
        res.cookie(STATE_COOKIE_NAME, nonce, {
          ...STATE_COOKIE_BASE,
          maxAge: 10 * 60 * 1000,
        });

        const appOrigin = getAppUrl(req);
        const authorizeUrl = buildProviderAuthorizeUrl({
          provider,
          state,
          baseUrl: appOrigin,
          trailingSlash: false,
        });

        recordOAuthTrace({
          stage: 'direct_connect_start',
          provider,
          workspaceId,
          statePrefix: state.slice(0, 6),
          hasAppSession: true,
          ok: true,
          detail: `redirect_uri=${getProviderRedirectUri(provider, appOrigin)}`,
        });

        res.redirect(302, authorizeUrl);
      } catch (err) {
        console.error(`Direct OAuth connect failed for ${provider}:`, err);
        await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
          errorMessage: 'No se pudo iniciar la conexión. Inténtalo de nuevo.',
          statusCode: 500,
        });
      }
    },
  );

  app.get(
    [`/auth/callback/${provider}`, `/auth/callback/${provider}/`],
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      const error =
        typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
      const errorDesc =
        typeof req.query['error_description'] === 'string'
          ? req.query['error_description']
          : undefined;
      const code =
        typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
      const state =
        typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
      const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

      res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

      let authenticatedUser: { id: number; email: string } | undefined;
      try {
        const sessionToken = extractAppSessionToken(req);
        if (sessionToken) {
          const verified = await verifyAppSession(sessionToken);
          if (verified?.user?.id) {
            authenticatedUser = {
              id: verified.user.id,
              email: verified.user.email,
            };
          }
        }
      } catch {
        // Ignore session lookup failures on callback
      }

      const authenticatedUserId = authenticatedUser?.id;

      // Direct visit to /auth/callback/:provider without OAuth params -> show Workspace picker + Conectar button
      if (!code && !state && !error && authenticatedUser) {
        await renderInteractiveConnectForUser(res, provider, authenticatedUser);
        return;
      }

      const stateResult = await consumeSocialOAuthState(
        state,
        stateNonce,
        provider,
        authenticatedUserId,
      );

      if (!error && code && state && !stateResult.ok && stateResult.needsClientHandoff) {
        const trailingSlash = provider === 'tiktok' && req.path.endsWith('/');
        const deposited = await depositOAuthCallbackCode({
          state,
          provider,
          code,
          trailingSlash,
        });
        recordOAuthTrace({
          stage: 'callback_handoff_deposit',
          provider,
          statePrefix: state.slice(0, 6),
          hasCookieNonce: Boolean(stateNonce),
          hasAppSession: typeof authenticatedUserId === 'number',
          ok: deposited,
          detail: deposited
            ? `code deposited (trailingSlash=${trailingSlash})`
            : 'state missing or expired during deposit',
        });
        res
          .type('html')
          .send(
            renderOAuthClientHandoffHtml(
              provider,
              code,
              state,
              trailingSlash,
            ),
          );
        return;
      }

      if (error || !code || !stateResult.ok) {
        const failReason =
          errorDesc ||
          error ||
          (!stateResult.ok
            ? stateResult.reason
            : 'No se recibió el código de autorización.');
        if (state && (error || !code)) {
          await depositOAuthCallbackError({
            state,
            provider,
            error: failReason,
          }).catch(() => {});
        }
        recordOAuthTrace({
          stage: 'callback_rejected',
          provider,
          statePrefix: state ? state.slice(0, 6) : undefined,
          hasCookieNonce: Boolean(stateNonce),
          hasAppSession: typeof authenticatedUserId === 'number',
          ok: false,
          detail: failReason,
        });
        recordRecentOAuthError('global', provider, failReason);

        if (authenticatedUser) {
          await renderInteractiveConnectForUser(
            res,
            provider,
            authenticatedUser,
            error
              ? { errorMessage: failReason }
              : {
                  notice:
                    'Elige tu Workspace y pulsa Conectar para autorizar y guardar tu cuenta ahora.',
                },
          );
          return;
        }

        res
          .status(400)
          .type('html')
          .send(renderOAuthCallbackHtml(false, provider, failReason));
        return;
      }

      const pending = stateResult.state;

      try {
        const owned = await getOwnedWorkspace(pending.userId, pending.workspaceId);
        if (!owned) {
          throw new Error('Workspace inválido.');
        }

        const profile = await exchangeSocialCodeAndFetchProfile({
          provider,
          code,
          codeVerifier: pending.codeVerifier,
          baseUrl: getAppUrl(req),
          trailingSlash: provider === 'tiktok' && req.path.endsWith('/'),
        });

        await upsertConnectedAccount({
          workspaceId: pending.workspaceId,
          provider,
          externalAccountId: profile.externalAccountId,
          accountName: profile.accountName,
          accountHandle: profile.accountHandle,
          avatarUrl: profile.avatarUrl,
          accessToken: profile.accessToken,
          refreshToken: profile.refreshToken,
          tokenExpiresAt: profile.tokenExpiresAt,
          scopes: profile.scopes,
        });

        recentOAuthErrors.delete(`ws:${pending.workspaceId}`);
        recentOAuthErrors.delete('global');
        if (state) {
          setOAuthHandoffOutcome(state, { status: 'connected' });
        }
        recordOAuthTrace({
          stage: 'callback_direct_ok',
          provider,
          workspaceId: pending.workspaceId,
          statePrefix: state ? state.slice(0, 6) : undefined,
          hasCookieNonce: Boolean(stateNonce),
          hasAppSession: typeof authenticatedUserId === 'number',
          ok: true,
        });
        res.type('html').send(
          renderOAuthCallbackHtml(true, provider, undefined, {
            workspaceName: owned.name,
            accountName: profile.accountHandle || profile.accountName,
            connectAgainPath: `/auth/callback/${provider}`,
          }),
        );
      } catch (err) {
        console.error(`OAuth callback failed for ${provider}:`, err);
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo completar la conexión con la plataforma.';
        recordRecentOAuthError(`ws:${pending.workspaceId}`, provider, msg);
        if (state) {
          setOAuthHandoffOutcome(state, { status: 'error', error: msg });
        }
        recordOAuthTrace({
          stage: 'callback_direct_err',
          provider,
          workspaceId: pending.workspaceId,
          statePrefix: state ? state.slice(0, 6) : undefined,
          hasCookieNonce: Boolean(stateNonce),
          hasAppSession: typeof authenticatedUserId === 'number',
          ok: false,
          detail: msg,
        });
        if (authenticatedUser) {
          await renderInteractiveConnectForUser(res, provider, authenticatedUser, {
            errorMessage: msg,
            statusCode: 500,
          });
          return;
        }
        res
          .status(500)
          .type('html')
          .send(
            renderOAuthCallbackHtml(false, provider, msg, {
              connectAgainPath: `/auth/callback/${provider}`,
            }),
          );
      }
    },
  );
}

// ---------- Scripts (Generator + Review Zone) ----------
app.get(
  '/api/workspaces/:workspaceId/scripts',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const rawStatus =
        typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
      const status =
        rawStatus && VALID_STATUSES.has(rawStatus as ScriptStatus)
          ? (rawStatus as ScriptStatus)
          : undefined;

      const list = await listScripts(workspaceId, status);
      res.json({ scripts: list });
    } catch (err) {
      console.error('GET scripts failed:', err);
      res.status(500).json({ error: 'No se pudieron cargar los guiones.' });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/scripts/generate',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const rawSourceUrl =
        typeof req.body?.sourceUrl === 'string' && req.body.sourceUrl.trim()
          ? req.body.sourceUrl.trim()
          : typeof req.body?.youtubeUrl === 'string'
            ? req.body.youtubeUrl.trim()
            : '';
      const rawSongUrl =
        typeof req.body?.songYoutubeUrl === 'string'
          ? req.body.songYoutubeUrl.trim()
          : '';
      const extraContext =
        typeof req.body?.extraContext === 'string'
          ? req.body.extraContext.trim().slice(0, 1200)
          : '';

      const formatTone = req.body?.formatTone as ScriptFormatTone;
      const rawDuration = Number(req.body?.clipDurationSeconds ?? 60);
      const rawClipCount = Number(req.body?.clipCount ?? 1);

      const parsedSource = parseVideoSourceUrl(rawSourceUrl);
      if (!parsedSource) {
        res.status(400).json({
          error:
            'Pega un enlace válido de YouTube, Twitch o Kick (vídeo, directo, VOD o clip).',
        });
        return;
      }

      let songVideoId: string | null = null;
      if (rawSongUrl) {
        songVideoId = extractYouTubeVideoId(rawSongUrl);
        if (!songVideoId) {
          res.status(400).json({
            error:
              'El enlace de la canción debe ser una URL válida de YouTube (youtube.com/watch?v=..., music.youtube.com/... o youtu.be/...).',
          });
          return;
        }
      }

      if (!VALID_TONES.has(formatTone)) {
        res.status(400).json({ error: 'Selecciona un tono/formato válido.' });
        return;
      }

      if (
        !Number.isFinite(rawDuration) ||
        rawDuration < 20 ||
        rawDuration > 120
      ) {
        res.status(400).json({
          error: 'La duración del clip debe estar entre 20 segundos y 2 minutos (120s).',
        });
        return;
      }

      if (
        !Number.isFinite(rawClipCount) ||
        rawClipCount < 1 ||
        rawClipCount > 10
      ) {
        res.status(400).json({
          error: 'Puedes generar entre 1 y 10 clips por enlace.',
        });
        return;
      }

      const clipDurationSeconds = Math.round(rawDuration);
      const clipCount = Math.round(rawClipCount);
      const reqAspectRatio: '9:16' | '1:1' =
        req.body?.aspectRatio === '1:1' ? '1:1' : '9:16';
      const rawStyle =
        typeof req.body?.subtitleStyle === 'string'
          ? req.body.subtitleStyle
          : 'none';
      const reqSubtitleStyle: SubtitleStyleId =
        rawStyle !== 'none' &&
        VALID_SUBTITLE_STYLES.has(rawStyle as Exclude<SubtitleStyleId, 'none'>)
          ? (rawStyle as SubtitleStyleId)
          : 'none';
      const reqChannelBadges = Array.isArray(req.body?.channelBadges)
        ? req.body.channelBadges
        : [];
      const isAsync = req.body?.async === true;

      const runJob = async (
        onUpdate?: (patch: Partial<ScriptGenerationJobProgress>) => void,
      ) => {
        onUpdate?.({
          percent: 6,
          label: 'Extrayendo información y transcripción del enlace...',
        });
        const [videoContext, songContext] = await Promise.all([
          extractVideoSourceContext(parsedSource),
          songVideoId ? extractSongContextFromYouTube(songVideoId) : Promise.resolve(null),
        ]);

        onUpdate?.({
          percent: 18,
          label: `IA eligiendo los ${clipCount} mejores momentos, títulos y hashtags...`,
        });
        const generatedClips = await generateOriginalClipsWithGemini({
          video: videoContext,
          song: songContext,
          extraContext: extraContext || undefined,
          formatTone,
          clipDurationSeconds,
          clipCount,
        });

        const externalApiStatus = getExternalVideoApiStatus();
        const savedScripts: Array<Awaited<ReturnType<typeof createScript>>> = [];
        let mp4GeneratedCount = 0;
        let mp4DownloadFailed = false;
        const clipRenderErrors: string[] = [];
        const totalClips = generatedClips.length;

        onUpdate?.({
          percent: 28,
          totalClips,
          clipsCompleted: 0,
          externalApiConfigured: externalApiStatus.configured,
          transcriptFound: Boolean(videoContext.transcript),
          sourcePlatform: videoContext.platform,
          songMatched: Boolean(songContext),
          label: externalApiStatus.configured
            ? `Preparando descarga y montaje MP4 para ${totalClips} clip(s)...`
            : `Guardando ${totalClips} guion(es)...`,
        });

        for (let i = 0; i < totalClips; i += 1) {
          const clip = generatedClips[i];
          const basePct = 30 + (i / Math.max(1, totalClips)) * 68;
          const spanPct = 68 / Math.max(1, totalClips);

          let saved = await createScript({
            workspaceId,
            sourcePlatform: videoContext.platform,
            sourceUrl: videoContext.canonicalUrl,
            sourceVideoId: videoContext.videoId,
            sourceTitle: videoContext.title,
            sourceAuthor: videoContext.author,
            sourceThumbnail: videoContext.thumbnail,
            formatTone,
            durationSeconds: clipDurationSeconds,
            viralScore: clip.viralScore,
            viralScoreReason: clip.viralScoreReason,
            viralTitle: clip.viralTitle,
            hook: clip.hook,
            body: clip.body,
            cta: clip.cta,
            description: clip.description,
            hashtags: clip.hashtags,
            songUrl: songContext ? songContext.canonicalUrl : null,
            songTitle: songContext ? songContext.title : null,
            songThumbnail: songContext ? songContext.thumbnail : null,
            songSegmentLabel: clip.songSegmentLabel,
            songStartSec: clip.songStartSec,
            songSyncNotes: clip.songSyncNotes,
            clipStartSec: clip.clipStartSec,
            clipEndSec: clip.clipEndSec,
            clipSubtitleBlocks: clip.clipSubtitleBlocks,
          });

          // If an external video extractor API is configured, generate and persist the real MP4 right away
          // Fail fast if Clip 1 fails to download so we don't waste 5+ extra minutes retrying dead actors on Clips 2..N
          if (externalApiStatus.configured && !mp4DownloadFailed) {
            const startSec =
              typeof saved.clipStartSec === 'number' && Number.isFinite(saved.clipStartSec)
                ? Math.max(0, saved.clipStartSec)
                : 0;
            const endSec =
              typeof saved.clipEndSec === 'number' && saved.clipEndSec > startSec + 1
                ? saved.clipEndSec
                : startSec + clipDurationSeconds;
            const subJobId = `gen_${crypto.randomUUID()}`;
            onUpdate?.({
              percent: Math.round(basePct + 2),
              label:
                i === 0
                  ? `Clip 1/${totalClips}: Conectando con la API de descarga...`
                  : `Clip ${i + 1}/${totalClips}: Reutilizando vídeo descargado y montando MP4...`,
            });
            clipDownloadListeners.set(subJobId, (subPct, subLabel) => {
              const mapped = basePct + (Math.max(0, Math.min(100, subPct)) / 100) * spanPct;
              onUpdate?.({
                percent: Math.min(98, Math.round(mapped)),
                label: `Clip ${i + 1}/${totalClips}: ${subLabel}`,
              });
            });
            try {
              const done = await executeExternalClipRenderJob({
                jobId: subJobId,
                userId: dbUser.id,
                body: {
                  sourceUrl: videoContext.canonicalUrl,
                  sourceVideoId: videoContext.videoId,
                  startSec,
                  endSec,
                  aspectRatio: reqAspectRatio,
                  title: saved.viralTitle,
                  subtitleStyle: reqSubtitleStyle,
                  subtitleBlocks: saved.clipSubtitleBlocks,
                  channelBadges: reqChannelBadges,
                  workspaceId,
                  scriptId: saved.id,
                },
              });
              if (done.savedToScript) {
                saved = { ...saved, hasClipVideo: true };
                mp4GeneratedCount += 1;
              }
            } catch (renderErr) {
              const msg =
                renderErr instanceof Error
                  ? renderErr.message
                  : 'No se pudo descargar y montar el MP4 automáticamente.';
              clipRenderErrors.push(msg);
              if (mp4GeneratedCount === 0) {
                mp4DownloadFailed = true;
                onUpdate?.({
                  clipRenderError: msg,
                  label: `No se pudo descargar el MP4: ${msg.slice(0, 120)}`,
                });
              }
            } finally {
              clipDownloadListeners.delete(subJobId);
              clipDownloadJobs.delete(subJobId);
            }
          }

          savedScripts.push(saved);
          onUpdate?.({
            percent: Math.min(98, Math.round(basePct + spanPct)),
            clipsCompleted: savedScripts.length,
            mp4GeneratedCount,
            scripts: [...savedScripts],
            label: externalApiStatus.configured
              ? `Clip ${savedScripts.length}/${totalClips} completado${saved.hasClipVideo ? ' (MP4 guardado)' : ''}...`
              : `Guion ${savedScripts.length}/${totalClips} guardado...`,
          });
        }

        return {
          scripts: savedScripts,
          script: savedScripts[0],
          transcriptFound: Boolean(videoContext.transcript),
          sourcePlatform: videoContext.platform,
          songMatched: Boolean(songContext),
          externalApiConfigured: externalApiStatus.configured,
          mp4GeneratedCount,
          clipRenderError: clipRenderErrors[0] ?? null,
        };
      };

      if (isAsync) {
        const jobId = crypto.randomUUID();
        const now = Date.now();
        scriptGenerationJobs.set(jobId, {
          userId: dbUser.id,
          workspaceId,
          status: 'running',
          percent: 3,
          label: 'Iniciando análisis del enlace...',
          clipsCompleted: 0,
          totalClips: clipCount,
          scripts: [],
          mp4GeneratedCount: 0,
          transcriptFound: false,
          sourcePlatform: parsedSource.platform,
          songMatched: Boolean(songVideoId),
          externalApiConfigured: getExternalVideoApiStatus().configured,
          clipRenderError: null,
          error: null,
          startedAt: now,
          updatedAt: now,
        });
        pruneScriptGenerationJobs();
        res.status(202).json({ jobId, status: 'running' });

        void runJob((patch) => {
          const prev = scriptGenerationJobs.get(jobId);
          if (!prev) return;
          scriptGenerationJobs.set(jobId, {
            ...prev,
            ...patch,
            updatedAt: Date.now(),
          });
        })
          .then((result) => {
            const prev = scriptGenerationJobs.get(jobId);
            if (!prev) return;
            scriptGenerationJobs.set(jobId, {
              ...prev,
              status: 'done',
              percent: 100,
              label:
                result.mp4GeneratedCount > 0
                  ? `¡Listo! ${result.scripts.length} clips (${result.mp4GeneratedCount} MP4) guardados.`
                  : result.clipRenderError
                    ? `Guiones creados (0 MP4): ${result.clipRenderError.slice(0, 120)}`
                    : !result.externalApiConfigured
                      ? `Guiones creados (0 MP4): falta API de descarga en Secrets.`
                      : `¡Listo! ${result.scripts.length} clips guardados.`,
              clipsCompleted: result.scripts.length,
              totalClips: result.scripts.length,
              scripts: result.scripts,
              mp4GeneratedCount: result.mp4GeneratedCount,
              transcriptFound: result.transcriptFound,
              sourcePlatform: result.sourcePlatform,
              songMatched: result.songMatched,
              externalApiConfigured: result.externalApiConfigured,
              clipRenderError: result.clipRenderError,
              error: null,
              updatedAt: Date.now(),
            });
          })
          .catch((err) => {
            const message =
              err instanceof Error
                ? err.message
                : 'No se pudo generar el guion con Gemini.';
            const prev = scriptGenerationJobs.get(jobId);
            if (!prev) return;
            scriptGenerationJobs.set(jobId, {
              ...prev,
              status: 'error',
              percent: 0,
              label: message.slice(0, 160),
              error: message,
              updatedAt: Date.now(),
            });
          });
        return;
      }

      const result = await runJob();
      res.status(201).json(result);
    } catch (err) {
      console.error('POST scripts/generate failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudo generar el guion con Gemini.';
      res.status(500).json({ error: message });
    }
  },
);

interface ScriptGenerationJobProgress {
  userId: number;
  workspaceId: number;
  status: 'running' | 'done' | 'error';
  percent: number;
  label: string;
  clipsCompleted: number;
  totalClips: number;
  scripts: Array<Awaited<ReturnType<typeof createScript>>>;
  mp4GeneratedCount: number;
  transcriptFound: boolean;
  sourcePlatform: string;
  songMatched: boolean;
  externalApiConfigured: boolean;
  clipRenderError: string | null;
  error: string | null;
  startedAt: number;
  updatedAt: number;
}
const scriptGenerationJobs = new Map<string, ScriptGenerationJobProgress>();

function pruneScriptGenerationJobs() {
  if (scriptGenerationJobs.size <= 100) return;
  const cutoff = Date.now() - 25 * 60_000;
  for (const [k, v] of scriptGenerationJobs.entries()) {
    if (v.updatedAt < cutoff) {
      scriptGenerationJobs.delete(k);
    }
  }
}

app.get(
  '/api/workspaces/:workspaceId/scripts/generate-progress/:jobId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const jobId = String(req.params['jobId'] || '').trim();
      const job = scriptGenerationJobs.get(jobId);
      if (!job || job.userId !== dbUser.id || (workspaceId && job.workspaceId !== workspaceId)) {
        res.status(404).json({ error: 'Trabajo no encontrado o expirado.' });
        return;
      }
      res.json({
        status: job.status,
        percent: job.percent,
        label: job.label,
        elapsedSec: Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)),
        clipsCompleted: job.clipsCompleted,
        totalClips: job.totalClips,
        scripts: job.scripts,
        mp4GeneratedCount: job.mp4GeneratedCount,
        transcriptFound: job.transcriptFound,
        sourcePlatform: job.sourcePlatform,
        songMatched: job.songMatched,
        externalApiConfigured: job.externalApiConfigured,
        clipRenderError: job.clipRenderError,
        error: job.error,
      });
    } catch {
      res.status(500).json({ error: 'No se pudo consultar el progreso.' });
    }
  },
);

// Auto-cut real 9:16 vertical MP4 clips with centered burned subtitles from an uploaded long video
app.post(
  '/api/workspaces/:workspaceId/scripts/generate-from-video',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({
          error: 'Sube un vídeo (.mp4 o .mov) para sacar los clips automáticamente.',
        });
        return;
      }

      const rawTone = String(req.body?.formatTone || 'short_60s') as ScriptFormatTone;
      const formatTone: ScriptFormatTone = VALID_TONES.has(rawTone)
        ? rawTone
        : 'short_60s';
      const rawDuration = Number(req.body?.clipDurationSeconds ?? 45);
      const clipDurationSeconds = Number.isFinite(rawDuration)
        ? Math.min(120, Math.max(15, Math.round(rawDuration)))
        : 45;
      const rawCount = Number(req.body?.clipCount ?? 3);
      const clipCount = Number.isFinite(rawCount)
        ? Math.min(5, Math.max(1, Math.round(rawCount)))
        : 3;
      const rawSubStyle = String(req.body?.subtitleStyle || 'hormozi_cyan');
      const subtitleStyle: SubtitleStyleId =
        rawSubStyle === 'none' ||
        VALID_SUBTITLE_STYLES.has(rawSubStyle as Exclude<SubtitleStyleId, 'none'>)
          ? (rawSubStyle as SubtitleStyleId)
          : 'hormozi_cyan';
      const clipAspectRatio: '9:16' | '1:1' =
        req.body?.aspectRatio === '1:1' ? '1:1' : '9:16';
      const extraContext =
        typeof req.body?.extraContext === 'string'
          ? req.body.extraContext.trim().slice(0, 800)
          : '';

      const VALID_BADGE_PLATFORMS = new Set([
        'youtube',
        'twitch',
        'kick',
        'tiktok',
        'instagram',
        'facebook',
      ]);
      let parsedChannelBadges: Array<{
        id: string;
        platform: 'youtube' | 'twitch' | 'kick' | 'tiktok' | 'instagram' | 'facebook';
        handle: string;
      }> = [];
      if (typeof req.body?.channelBadges === 'string' && req.body.channelBadges.trim()) {
        try {
          const rawBadges = JSON.parse(req.body.channelBadges) as unknown;
          if (Array.isArray(rawBadges)) {
            parsedChannelBadges = rawBadges
              .filter(
                (b): b is { id?: string; platform: string; handle: string } =>
                  Boolean(b) &&
                  typeof b === 'object' &&
                  VALID_BADGE_PLATFORMS.has(String((b as { platform?: unknown }).platform)) &&
                  typeof (b as { handle?: unknown }).handle === 'string' &&
                  String((b as { handle?: unknown }).handle).trim().length > 0,
              )
              .slice(0, 6)
              .map((b, idx) => ({
                id: typeof b.id === 'string' && b.id ? b.id : `b_${idx}`,
                platform: b.platform as
                  | 'youtube'
                  | 'twitch'
                  | 'kick'
                  | 'tiktok'
                  | 'instagram'
                  | 'facebook',
                handle: b.handle.trim().slice(0, 40),
              }));
          }
        } catch {
          parsedChannelBadges = [];
        }
      }

      const cleanTitle = uploadedFile.originalname
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim() || 'Vídeo subido';

      // 1. Transcribe word-by-word with exact timestamps
      const transcription = await transcribeVideoAudioWordByWord(uploadedFile.path);

      // 2. Ask Gemini to select the top viral moments [clipStartSec, clipEndSec]
      const clipPlans = await generateViralClipPlansFromTranscript({
        videoTitle: cleanTitle,
        durationSec: transcription.durationSec,
        words: transcription.words,
        formatTone,
        clipDurationSeconds,
        clipCount,
        extraContext: extraContext || undefined,
      });

      // 3. Detect camera cues in parallel (only when enabled) and cut/burn each real MP4 clip in a single fast pass
      const useAutoFace =
        req.body?.useAutoFace === 'true' ||
        req.body?.useAutoFace === true ||
        req.body?.useAutoFace === '1';
      const isPodcastUpload = /\b(podcast|entrevista|charla|tertulia|episodio|ep\.?\s*\d|invitado|debate|conversaci[oó]n)\b/i.test(
        `${cleanTitle} ${extraContext}`,
      );
      const cameraCuesPerPlan = useAutoFace
        ? await Promise.all(
            clipPlans.map((plan) =>
              detectFaceFramingCuesFromLocalVideo({
                inputVideoPath: uploadedFile.path,
                startSec: plan.clipStartSec,
                endSec: plan.clipEndSec,
              }),
            ),
          )
        : clipPlans.map(() => undefined);

      const savedScripts = [];
      for (let i = 0; i < clipPlans.length; i++) {
        const plan = clipPlans[i];
        // Guarantee non-empty real subtitles whenever a subtitle style is active
        let finalBlocks = plan.clipSubtitleBlocks;
        if (subtitleStyle !== 'none' && (!finalBlocks || finalBlocks.length === 0)) {
          const clipSpan = Math.max(2, plan.clipEndSec - plan.clipStartSec);
          const slicedWords = transcription.words
            .filter(
              (w) => w.endSec >= plan.clipStartSec && w.startSec <= plan.clipEndSec,
            )
            .map((w) => ({
              word: w.word,
              startSec: Number(Math.max(0, w.startSec - plan.clipStartSec).toFixed(3)),
              endSec: Number(
                Math.max(
                  0.05,
                  Math.min(clipSpan, w.endSec - plan.clipStartSec),
                ).toFixed(3),
              ),
            }));
          finalBlocks =
            slicedWords.length > 0
              ? groupWordsIntoBlocks(slicedWords, 3)
              : alignPlainTextToBlocks(
                  [plan.hook, plan.body, plan.cta].filter(Boolean).join(' '),
                  clipSpan,
                  3,
                );
        }

        const cutResult = await cutVerticalClipWithSubtitles({
          inputVideoPath: uploadedFile.path,
          startSec: plan.clipStartSec,
          endSec: plan.clipEndSec,
          subtitleStyle,
          blocks: finalBlocks,
          titleText: plan.viralTitle,
          podcastFocus: isPodcastUpload,
          cameraCues: cameraCuesPerPlan[i],
          channelBadges: parsedChannelBadges,
          aspectRatio: clipAspectRatio,
        });

        await persistClipFileToDb(workspaceId, cutResult.clipKey, cutResult.outputPath);

        const saved = await createScript({
          workspaceId,
          sourcePlatform: 'upload',
          sourceUrl: `upload://${encodeURIComponent(uploadedFile.originalname)}`,
          sourceVideoId: cutResult.clipKey,
          sourceTitle: cleanTitle,
          sourceAuthor: 'Vídeo subido',
          sourceThumbnail: null,
          formatTone,
          durationSeconds: Math.max(5, plan.clipEndSec - plan.clipStartSec),
          viralScore: plan.viralScore,
          viralScoreReason: plan.viralScoreReason,
          viralTitle: plan.viralTitle,
          hook: plan.hook,
          body: plan.body,
          cta: plan.cta,
          description: plan.description,
          hashtags: plan.hashtags,
          clipStartSec: plan.clipStartSec,
          clipEndSec: plan.clipEndSec,
          clipSubtitleBlocks: finalBlocks,
          clipVideoKey: cutResult.clipKey,
        });
        savedScripts.push(saved);
      }

      res.status(201).json({
        scripts: savedScripts,
        script: savedScripts[0],
        transcriptFound: true,
        sourcePlatform: 'upload',
        songMatched: false,
      });
    } catch (err) {
      console.error('POST scripts/generate-from-video failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudieron cortar los clips del vídeo.';
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
    }
  },
);

// Real AI visual face & camera-cut detection for 9:16 vertical auto-framing
app.post('/api/clips/detect-faces', requireAuth, async (req: AuthRequest, res) => {
  try {
    await resolveAuthenticatedUser(req);
    const sourceUrl =
      typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
    const clipStartSec = Number(req.body?.clipStartSec ?? 0);
    const clipEndSec = Number(req.body?.clipEndSec ?? 45);

    if (!sourceUrl) {
      res.status(400).json({ error: 'Falta la URL del vídeo.' });
      return;
    }

    const cues = await detectFaceFramingCuesWithGemini({
      youtubeUrl: sourceUrl,
      clipStartSec: Number.isFinite(clipStartSec) ? Math.max(0, clipStartSec) : 0,
      clipEndSec: Number.isFinite(clipEndSec)
        ? Math.max(clipStartSec + 5, clipEndSec)
        : Math.max(5, clipStartSec + 45),
    });

    res.json({ cues });
  } catch (err) {
    console.error('POST /api/clips/detect-faces failed:', err);
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'No se pudieron detectar las caras automáticamente en este vídeo.',
    });
  }
});

// Streaming 1% -> 100% progress endpoint for deep 2-pass AI Auto-cara analysis
app.post('/api/clips/detect-faces-stream', requireAuth, async (req: AuthRequest, res) => {
  try {
    await resolveAuthenticatedUser(req);
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Sesión no válida.',
    });
    return;
  }

  const sourceUrl =
    typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
  const clipStartSec = Number(req.body?.clipStartSec ?? 0);
  const clipEndSec = Number(req.body?.clipEndSec ?? 45);

  if (!sourceUrl) {
    res.status(400).json({ error: 'Falta la URL del vídeo.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  let currentPercent = 1;
  let currentStage = 'Iniciando análisis visual de caras con IA...';
  let phaseCeiling = 55;

  const sendEvent = (payload: Record<string, unknown>) => {
    if (closed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  sendEvent({ percent: 1, stage: currentStage });

  // Smooth calibrated progress ticker + SSE keepalive heartbeat so proxies never drop or stall
  const ticker = setInterval(() => {
    if (closed || res.writableEnded) return;
    if (currentPercent < phaseCeiling) {
      currentPercent = Math.min(phaseCeiling, currentPercent + 1);
      sendEvent({ percent: currentPercent, stage: currentStage });
    } else {
      res.write(': keepalive\n\n');
    }
  }, 700);

  try {
    const cues = await detectFaceFramingCuesWithGemini({
      youtubeUrl: sourceUrl,
      clipStartSec: Number.isFinite(clipStartSec) ? Math.max(0, clipStartSec) : 0,
      clipEndSec: Number.isFinite(clipEndSec)
        ? Math.max(clipStartSec + 5, clipEndSec)
        : Math.max(5, clipStartSec + 45),
      onProgress: (pct, stage) => {
        currentStage = stage;
        if (pct > currentPercent) {
          currentPercent = pct;
        }
        if (pct >= 58 && phaseCeiling < 93) {
          phaseCeiling = 93;
        } else if (pct >= 94) {
          phaseCeiling = 99;
        }
        sendEvent({ percent: currentPercent, stage: currentStage });
      },
    });

    clearInterval(ticker);
    sendEvent({
      done: true,
      percent: 100,
      stage: `Auto-cara IA completado · ${cues.length} ${cues.length === 1 ? 'plano' : 'cambios de plano'} aplicados`,
      cues,
    });
    if (!res.writableEnded) res.end();
  } catch (err) {
    clearInterval(ticker);
    console.error('POST /api/clips/detect-faces-stream failed:', err);
    sendEvent({
      error:
        err instanceof Error
          ? err.message
          : 'No se pudieron detectar las caras automáticamente en este vídeo.',
    });
    if (!res.writableEnded) res.end();
  }
});

async function persistClipFileToDb(
  workspaceId: number,
  clipKey: string,
  filePath: string,
): Promise<void> {
  try {
    const stat = await fsPromises.stat(filePath);
    if (stat.size <= 0 || stat.size > 35 * 1024 * 1024) return;
    const buf = await fsPromises.readFile(filePath);
    await saveClipVideoBlob(workspaceId, clipKey, buf);
  } catch (err) {
    console.warn('persistClipFileToDb skipped:', err);
  }
}

// Stream or download a real cut 9:16 MP4 clip generated by FFmpeg (restores from Cloud SQL if /tmp was wiped)
app.get(
  '/api/workspaces/:workspaceId/scripts/:scriptId/clip-video',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const scriptId = parsePositiveInt(req.params['scriptId']);
      if (!workspaceId || !scriptId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const info = await getScriptClipVideoInfo(workspaceId, scriptId);
      if (!info?.clipVideoKey) {
        res.status(404).json({ error: 'Este clip no tiene un archivo MP4 cortado todavía.' });
        return;
      }

      const filePath = resolveGeneratedClipPath(info.clipVideoKey);
      if (!filePath) {
        res.status(404).json({ error: 'Clave de vídeo inválida.' });
        return;
      }

      if (!fs.existsSync(filePath)) {
        const persistedBuf = await loadClipVideoBlob(workspaceId, info.clipVideoKey);
        if (!persistedBuf) {
          res.status(404).json({
            error:
              'El archivo MP4 temporal de este clip ya expiró en el servidor. Sube tu MP4 aquí o vuelve a generarlo.',
          });
          return;
        }
        await fsPromises.mkdir(GENERATED_CLIPS_DIR, { recursive: true });
        await fsPromises.writeFile(filePath, persistedBuf);
      }

      const safeFilename =
        info.viralTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 48) || `clip_${scriptId}`;

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'private, no-cache');
      res.setHeader(
        'Content-Disposition',
        req.query['download'] === '1'
          ? `attachment; filename="${safeFilename}_9x16.mp4"`
          : `inline; filename="${safeFilename}_9x16.mp4"`,
      );
      res.sendFile(filePath);
    } catch (err) {
      console.error('GET clip-video failed:', err);
      res.status(500).json({ error: 'No se pudo cargar el vídeo del clip.' });
    }
  },
);

// Persist a user-uploaded MP4 directly to a script so it works across preview and published web
app.post(
  '/api/workspaces/:workspaceId/scripts/:scriptId/clip-video',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const scriptId = parsePositiveInt(req.params['scriptId']);
      if (!workspaceId || !scriptId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: 'Sube un archivo MP4 o MOV.' });
        return;
      }

      const clipKey = `clip_${crypto.randomUUID().replace(/-/g, '')}.mp4`;
      const targetPath = path.join(GENERATED_CLIPS_DIR, clipKey);
      await fsPromises.mkdir(GENERATED_CLIPS_DIR, { recursive: true });
      await fsPromises.copyFile(uploadedFile.path, targetPath);
      await persistClipFileToDb(workspaceId, clipKey, targetPath);

      const updated = await updateScriptClipVideoKey(workspaceId, scriptId, clipKey);
      if (!updated) {
        fsPromises.unlink(targetPath).catch(() => {});
        res.status(404).json({ error: 'Guion no encontrado.' });
        return;
      }
      res.json({ script: updated, ok: true });
    } catch (err) {
      console.error('POST clip-video failed:', err);
      res.status(500).json({ error: 'No se pudo guardar el archivo MP4.' });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
    }
  },
);

app.patch(
  '/api/workspaces/:workspaceId/scripts/:scriptId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const scriptId = parsePositiveInt(req.params['scriptId']);
      if (!workspaceId || !scriptId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const updates: Parameters<typeof updateScript>[2] = {};
      if (typeof req.body?.viralTitle === 'string') {
        updates.viralTitle = req.body.viralTitle.trim();
      }
      if (typeof req.body?.hook === 'string') {
        updates.hook = req.body.hook.trim();
      }
      if (typeof req.body?.body === 'string') {
        updates.body = req.body.body.trim();
      }
      if (typeof req.body?.cta === 'string') {
        updates.cta = req.body.cta.trim();
      }
      if (typeof req.body?.description === 'string') {
        updates.description = req.body.description.trim();
      }
      if (typeof req.body?.hashtags === 'string') {
        updates.hashtags = req.body.hashtags.trim();
      }
      if (
        typeof req.body?.status === 'string' &&
        VALID_STATUSES.has(req.body.status as ScriptStatus)
      ) {
        updates.status = req.body.status as ScriptStatus;
      }

      const updated = await updateScript(workspaceId, scriptId, updates);
      if (!updated) {
        res.status(404).json({ error: 'Guion no encontrado.' });
        return;
      }

      res.json({ script: updated });
    } catch (err) {
      console.error('PATCH script failed:', err);
      res.status(500).json({ error: 'No se pudo guardar el guion.' });
    }
  },
);

app.delete(
  '/api/workspaces/:workspaceId/scripts/:scriptId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const scriptId = parsePositiveInt(req.params['scriptId']);
      if (!workspaceId || !scriptId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      await deleteScript(workspaceId, scriptId);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE script failed:', err);
      res.status(500).json({ error: 'No se pudo descartar el guion.' });
    }
  },
);

// ---------- Best Posting Time Analysis (Real Account History) ----------
app.get(
  '/api/workspaces/:workspaceId/best-times',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const rawOffset = Number(req.query['tzOffset'] ?? 0);
      const tzOffsetMinutes =
        Number.isFinite(rawOffset) && rawOffset >= -840 && rawOffset <= 840
          ? Math.round(rawOffset)
          : 0;

      const accounts = await getConnectedAccountsWithTokens(workspaceId);
      const bestTimes = await analyzeBestTimesForWorkspace({
        accounts,
        tzOffsetMinutes,
      });

      res.json({ accounts: bestTimes });
    } catch (err) {
      console.error('GET best-times failed:', err);
      res.status(500).json({
        error: 'No se pudo analizar la mejor hora de tus cuentas conectadas.',
      });
    }
  },
);

// ---------- Automatic Subtitles: Transcribe & FFmpeg Burn-in Preview ----------
app.post(
  '/api/workspaces/:workspaceId/subtitles/transcribe',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      if (!uploadedFile) {
        res
          .status(400)
          .json({ error: 'Sube un archivo de vídeo (.mp4 o .mov) para transcribir.' });
        return;
      }

      const transcription = await transcribeVideoAudioWordByWord(uploadedFile.path);
      res.json({ transcription });
    } catch (err) {
      console.error('POST subtitles/transcribe failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudo transcribir el audio del vídeo.';
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/subtitles/render',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    let outputPath: string | null = null;
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      if (!uploadedFile) {
        res
          .status(400)
          .json({ error: 'Debes subir un archivo de vídeo (.mp4 o .mov).' });
        return;
      }

      const rawStyle =
        typeof req.body?.subtitleStyle === 'string' ? req.body.subtitleStyle : '';
      if (!VALID_SUBTITLE_STYLES.has(rawStyle as Exclude<SubtitleStyleId, 'none'>)) {
        res.status(400).json({ error: 'Selecciona un estilo de subtítulos válido.' });
        return;
      }
      const blocks = parseSubtitleBlocksPayload(req.body?.subtitleBlocks);
      if (blocks.length === 0) {
        res.status(400).json({
          error: 'No hay bloques de subtítulos para renderizar sobre el vídeo.',
        });
        return;
      }

      const rawAspect =
        typeof req.body?.aspectRatio === 'string' ? req.body.aspectRatio : '';
      const targetAspectRatio: VideoAspectRatio | undefined = VALID_RATIOS.has(
        rawAspect as VideoAspectRatio,
      )
        ? (rawAspect as VideoAspectRatio)
        : undefined;

      outputPath = path.join(
        UPLOAD_BASE_DIR,
        `subtitled_${crypto.randomUUID()}.mp4`,
      );
      await burnSubtitlesIntoMp4({
        inputVideoPath: uploadedFile.path,
        outputVideoPath: outputPath,
        style: rawStyle as Exclude<SubtitleStyleId, 'none'>,
        blocks,
        targetAspectRatio,
      });

      const finalOutputPath = outputPath;
      outputPath = null; // Cleanup handled on response finish/close
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', 'inline; filename="clip_subtitulado.mp4"');
      const cleanupRendered = () => {
        fsPromises.unlink(finalOutputPath).catch(() => {});
      };
      res.once('finish', cleanupRendered);
      res.once('close', cleanupRendered);
      res.sendFile(finalOutputPath);
    } catch (err) {
      console.error('POST subtitles/render failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudo renderizar el vídeo con subtítulos mediante FFmpeg.';
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
      if (outputPath) {
        fsPromises.unlink(outputPath).catch(() => {});
      }
    }
  },
);

// Convert a captured browser clip (.webm/.mov/.mp4) into a universal H.264/AAC MP4 download
app.post(
  '/api/clips/convert-to-mp4',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    let outputPath: string | null = null;
    try {
      await resolveAuthenticatedUser(req);
      if (!uploadedFile) {
        res.status(400).json({ error: 'No se recibió ningún archivo de vídeo.' });
        return;
      }
      const rawName =
        typeof req.body?.filename === 'string'
          ? req.body.filename
          : uploadedFile.originalname;
      const safeName =
        path
          .parse(rawName)
          .name.toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 48) || 'clip';

      const autoCrop = String(req.body?.autoCrop || '') === '1';
      const hasExplicitAspect =
        req.body?.aspectRatio === '1:1' || req.body?.aspectRatio === '9:16';
      const reqAspect: '9:16' | '1:1' = req.body?.aspectRatio === '1:1' ? '1:1' : '9:16';
      const framePart =
        reqAspect === '1:1'
          ? 'scale=720:720:force_original_aspect_ratio=increase,crop=720:720,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black'
          : 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280';

      let vfChain =
        reqAspect === '1:1' || autoCrop || hasExplicitAspect
          ? framePart
          : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
      if (autoCrop) {
        try {
          let srcW = 0;
          let srcH = 0;
          let srcDur = 0;
          const { stdout: pOut } = await execFileAsync(
            'ffprobe',
            [
              '-v',
              'error',
              '-select_streams',
              'v:0',
              '-show_entries',
              'stream=width,height:format=duration',
              '-of',
              'json',
              uploadedFile.path,
            ],
            { maxBuffer: 4 * 1024 * 1024 },
          );
          const pJson = JSON.parse(pOut) as {
            streams?: Array<{ width?: number; height?: number }>;
            format?: { duration?: string | number };
          };
          srcW = Number(pJson.streams?.[0]?.width) || 0;
          srcH = Number(pJson.streams?.[0]?.height) || 0;
          srcDur = Number(pJson.format?.duration) || 0;

          const seekAt = srcDur > 4 ? Math.max(0, Math.min(srcDur - 2, srcDur * 0.35)) : 0;
          const sampleLen = srcDur > 0 ? Math.min(8, Math.max(1, srcDur - seekAt)) : 6;
          const { stderr: cdErr } = await execFileAsync(
            'ffmpeg',
            [
              '-ss',
              seekAt.toFixed(2),
              '-i',
              uploadedFile.path,
              '-t',
              sampleLen.toFixed(2),
              '-vf',
              'cropdetect=limit=24:round=2:reset=0',
              '-f',
              'null',
              '-',
            ],
            { maxBuffer: 8 * 1024 * 1024 },
          ).catch((e: { stderr?: string }) => ({ stderr: String(e?.stderr || '') }));

          const matches = [...cdErr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
          if (matches.length > 0) {
            const counts = new Map<string, { count: number; w: number; h: number; x: number; y: number }>();
            for (const m of matches) {
              const w = Number(m[1]);
              const h = Number(m[2]);
              const x = Number(m[3]);
              const y = Number(m[4]);
              if (w < 160 || h < 160) continue;
              if (srcW > 0 && (w < srcW * 0.32 || w > srcW)) continue;
              if (srcH > 0 && (h < srcH * 0.32 || h > srcH)) continue;
              const key = `${w}:${h}:${x}:${y}`;
              const prev = counts.get(key);
              if (prev) prev.count += 1;
              else counts.set(key, { count: 1, w, h, x, y });
            }
            const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
            if (best) {
              vfChain = `crop=${best.w}:${best.h}:${best.x}:${best.y},${framePart}`;
            }
          }
        } catch {
          vfChain = framePart;
        }
      }

      outputPath = path.join(
        UPLOAD_BASE_DIR,
        `dl_${crypto.randomUUID()}.mp4`,
      );
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          uploadedFile.path,
          '-vf',
          vfChain,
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
          '-ar',
          '44100',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        { maxBuffer: 16 * 1024 * 1024 },
      );

      const finalOutputPath = outputPath;
      outputPath = null;
      const bodyWsId = parsePositiveInt(req.body?.workspaceId);
      const bodyScriptId = parsePositiveInt(req.body?.scriptId);
      let persistedToScript = false;
      let streamPath = finalOutputPath;
      if (bodyWsId && bodyScriptId) {
        try {
          const user = await resolveAuthenticatedUser(req);
          const owned = await getOwnedWorkspace(user.id, bodyWsId);
          if (owned) {
            const clipKey = `clip_${crypto.randomUUID().replace(/-/g, '')}.mp4`;
            const targetPath = path.join(GENERATED_CLIPS_DIR, clipKey);
            await fsPromises.mkdir(GENERATED_CLIPS_DIR, { recursive: true });
            await fsPromises.copyFile(finalOutputPath, targetPath);
            await persistClipFileToDb(bodyWsId, clipKey, targetPath);
            const updated = await updateScriptClipVideoKey(
              bodyWsId,
              bodyScriptId,
              clipKey,
            );
            if (updated) {
              persistedToScript = true;
              streamPath = targetPath;
              fsPromises.unlink(finalOutputPath).catch(() => {});
            } else {
              fsPromises.unlink(targetPath).catch(() => {});
            }
          }
        } catch (saveErr) {
          console.warn('Could not persist auto-cropped clip to script:', saveErr);
        }
      }
      try {
        const st = await fsPromises.stat(streamPath);
        res.setHeader('Content-Length', String(st.size));
      } catch {
        // leave chunked transfer if stat fails
      }
      if (persistedToScript) {
        res.setHeader('X-Clip-Saved', '1');
      }
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}.mp4"`,
      );
      if (!persistedToScript) {
        const cleanup = () => {
          fsPromises.unlink(streamPath).catch(() => {});
        };
        res.once('finish', cleanup);
        res.once('close', cleanup);
      }
      res.sendFile(streamPath);
    } catch (err) {
      console.error('POST /api/clips/convert-to-mp4 failed:', err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo convertir el vídeo a MP4.',
      });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
      if (outputPath) {
        fsPromises.unlink(outputPath).catch(() => {});
      }
    }
  },
);

// Mount a Cobalt-downloaded source video directly into a finished vertical clip (trim + crop + title + logo + real-audio synced subtitles)
app.post(
  '/api/clips/render-from-uploaded-source',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    let trimmedRawPath: string | null = null;
    let finalOutputPath: string | null = null;
    try {
      await resolveAuthenticatedUser(req);
      if (!uploadedFile) {
        res.status(400).json({ error: 'No se recibió ningún archivo de vídeo.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawStart = Math.max(0, Number(body['startSec']) || 0);
      const rawEnd = Number(body['endSec']);

      // Probe uploaded video duration so both full Cobalt downloads and pre-trimmed clips work smoothly
      let probedDuration = 0;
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
            uploadedFile.path,
          ],
          { maxBuffer: 2 * 1024 * 1024 },
        );
        probedDuration = Math.max(0, parseFloat(stdout.trim()) || 0);
      } catch {
        probedDuration = 0;
      }

      const useFullFromZero =
        probedDuration > 0 && probedDuration <= rawStart + 2.5;
      const startSec = useFullFromZero ? 0 : rawStart;
      const desiredEnd =
        Number.isFinite(rawEnd) && rawEnd > rawStart + 2
          ? Math.min(rawStart + 180, rawEnd)
          : rawStart + 45;
      const endSec = useFullFromZero
        ? Math.min(probedDuration, 180)
        : probedDuration > startSec + 2
          ? Math.min(desiredEnd, probedDuration)
          : desiredEnd;

      const aspectRatio: '9:16' | '1:1' = body['aspectRatio'] === '1:1' ? '1:1' : '9:16';
      const titleText =
        typeof body['title'] === 'string' ? body['title'].trim().slice(0, 140) : '';
      const rawStyle =
        typeof body['subtitleStyle'] === 'string' ? body['subtitleStyle'] : 'none';
      const subtitleStyle: SubtitleStyleId =
        rawStyle !== 'none' &&
        VALID_SUBTITLE_STYLES.has(rawStyle as Exclude<SubtitleStyleId, 'none'>)
          ? (rawStyle as SubtitleStyleId)
          : 'none';

      let rawBlocks: unknown = body['subtitleBlocks'];
      if (typeof rawBlocks === 'string') {
        try {
          rawBlocks = JSON.parse(rawBlocks);
        } catch {
          rawBlocks = [];
        }
      }
      const fallbackBlocks = parseSubtitleBlocksPayload(rawBlocks);

      let parsedCameraCues: Array<{ atSec: number; cropX: number }> = [];
      let rawCues: unknown = body['cameraCues'];
      if (typeof rawCues === 'string') {
        try {
          rawCues = JSON.parse(rawCues);
        } catch {
          rawCues = [];
        }
      }
      if (Array.isArray(rawCues)) {
        parsedCameraCues = rawCues
          .filter(
            (c): c is { atSec: number; cropX: number } =>
              Boolean(c) &&
              typeof c === 'object' &&
              Number.isFinite(Number((c as { atSec?: unknown }).atSec)) &&
              Number.isFinite(Number((c as { cropX?: unknown }).cropX)),
          )
          .slice(0, 80)
          .map((c) => ({
            atSec: Math.max(0, Number(c.atSec)),
            cropX: Math.max(16, Math.min(84, Math.round(Number(c.cropX)))),
          }));
      }

      let rawBadges: unknown = body['channelBadges'];
      if (typeof rawBadges === 'string') {
        try {
          rawBadges = JSON.parse(rawBadges);
        } catch {
          rawBadges = [];
        }
      }
      const allowedBadgePlatforms = new Set([
        'youtube',
        'twitch',
        'kick',
        'tiktok',
        'instagram',
        'facebook',
      ]);
      const parsedChannelBadges = Array.isArray(rawBadges)
        ? rawBadges
            .filter(
              (b): b is { id?: string; platform: string; handle: string } =>
                Boolean(b) &&
                typeof b === 'object' &&
                allowedBadgePlatforms.has(String((b as { platform?: unknown }).platform)) &&
                typeof (b as { handle?: unknown }).handle === 'string' &&
                String((b as { handle?: unknown }).handle).trim().length > 0,
            )
            .slice(0, 6)
            .map((b, idx) => ({
              id: typeof b.id === 'string' && b.id ? b.id : `b_${idx}`,
              platform: b.platform as
                | 'youtube'
                | 'twitch'
                | 'kick'
                | 'tiktok'
                | 'instagram'
                | 'facebook',
              handle: b.handle.trim().slice(0, 40),
            }))
        : [];

      // Real word-by-word subtitle transcription from the exact cut clip audio
      let blocksToBurn = fallbackBlocks;
      if (subtitleStyle !== 'none') {
        try {
          trimmedRawPath = path.join(
            UPLOAD_BASE_DIR,
            `tx_cobalt_${crypto.randomUUID()}.mp4`,
          );
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-ss',
              startSec.toFixed(3),
              '-i',
              uploadedFile.path,
              '-t',
              Math.max(2, endSec - startSec).toFixed(3),
              '-vn',
              '-c:a',
              'aac',
              trimmedRawPath,
            ],
            { maxBuffer: 12 * 1024 * 1024 },
          );
          const tx = await transcribeVideoAudioWordByWord(trimmedRawPath);
          if (tx.blocks && tx.blocks.length > 0) {
            blocksToBurn = tx.blocks;
          }
        } catch (txErr) {
          console.warn(
            'Real audio transcription on Cobalt upload fell back to provided blocks:',
            txErr instanceof Error ? txErr.message : txErr,
          );
        }
      }

      const result = await cutVerticalClipWithSubtitles({
        inputVideoPath: uploadedFile.path,
        startSec,
        endSec,
        subtitleStyle,
        blocks: blocksToBurn,
        titleText,
        cameraCues: parsedCameraCues,
        channelBadges: parsedChannelBadges,
        aspectRatio,
      });
      finalOutputPath = result.outputPath;

      const bodyWsId = parsePositiveInt(req.body?.workspaceId);
      const bodyScriptId = parsePositiveInt(req.body?.scriptId);
      let persistedToScript = false;
      if (bodyWsId && bodyScriptId) {
        try {
          const user = await resolveAuthenticatedUser(req);
          const owned = await getOwnedWorkspace(user.id, bodyWsId);
          if (owned) {
            await persistClipFileToDb(bodyWsId, result.clipKey, result.outputPath);
            const updated = await updateScriptClipVideoKey(
              bodyWsId,
              bodyScriptId,
              result.clipKey,
            );
            if (updated) persistedToScript = true;
          }
        } catch (saveErr) {
          console.warn('Could not persist uploaded clip key to script:', saveErr);
        }
      }

      const safeName =
        titleText
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 44) || 'clip';

      const streamPath = finalOutputPath;
      finalOutputPath = null;
      try {
        const outStat = await fsPromises.stat(streamPath);
        res.setHeader('Content-Length', String(outStat.size));
      } catch {
        // leave chunked transfer if stat fails
      }
      if (persistedToScript) {
        res.setHeader('X-Clip-Saved', '1');
      }
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}.mp4"`,
      );
      if (!persistedToScript) {
        const cleanupFinal = () => {
          fsPromises.unlink(streamPath).catch(() => {});
        };
        res.once('finish', cleanupFinal);
        res.once('close', cleanupFinal);
      }
      res.sendFile(streamPath);
    } catch (err) {
      console.error('POST /api/clips/render-from-uploaded-source failed:', err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo montar el clip vertical desde el vídeo subido.',
      });
    } finally {
      if (uploadedFile) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
      if (trimmedRawPath) {
        fsPromises.unlink(trimmedRawPath).catch(() => {});
      }
      if (finalOutputPath) {
        fsPromises.unlink(finalOutputPath).catch(() => {});
      }
    }
  },
);

app.get('/api/clips/download-api-status', requireAuth, async (req: AuthRequest, res) => {
  try {
    await resolveAuthenticatedUser(req);
    res.json(getExternalVideoApiStatus());
  } catch (err) {
    res.status(500).json({
      configured: false,
      provider: null,
      error: err instanceof Error ? err.message : 'Error comprobando API de descarga.',
    });
  }
});

interface ClipDownloadJobProgress {
  userId: number;
  percent: number;
  label: string;
  status: 'running' | 'done' | 'error';
  error?: string;
  outputPath?: string;
  filename?: string;
  savedToScript?: boolean;
  workspaceId?: number | null;
  scriptId?: number | null;
  updatedAt: number;
}
const clipDownloadJobs = new Map<string, ClipDownloadJobProgress>();
const clipDownloadListeners = new Map<
  string,
  (percent: number, label: string) => void
>();

function setClipDownloadJob(
  jobId: string | null,
  userId: number,
  percent: number,
  label: string,
  status: 'running' | 'done' | 'error' = 'running',
  extra?: Partial<
    Pick<
      ClipDownloadJobProgress,
      'error' | 'outputPath' | 'filename' | 'savedToScript' | 'workspaceId' | 'scriptId'
    >
  >,
) {
  if (!jobId) return;
  const clampedPct = Math.max(0, Math.min(100, Math.round(percent)));
  const prev = clipDownloadJobs.get(jobId);
  clipDownloadJobs.set(jobId, {
    ...(prev ?? {}),
    userId,
    percent: clampedPct,
    label,
    status,
    ...(extra ?? {}),
    updatedAt: Date.now(),
  });
  const listener = clipDownloadListeners.get(jobId);
  if (listener) {
    try {
      listener(clampedPct, label);
    } catch {
      // Ignore listener errors
    }
  }
  // Garbage collect entries older than 15 minutes
  if (clipDownloadJobs.size > 200) {
    const cutoff = Date.now() - 15 * 60_000;
    for (const [k, v] of clipDownloadJobs.entries()) {
      if (v.updatedAt < cutoff) {
        if (v.outputPath && !v.savedToScript) {
          fsPromises.unlink(v.outputPath).catch(() => {});
        }
        clipDownloadJobs.delete(k);
      }
    }
  }
}

app.get('/api/clips/download-progress/:jobId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const jobId = String(req.params['jobId'] || '').trim();
    const job = clipDownloadJobs.get(jobId);
    if (!job || job.userId !== user.id) {
      res.json({ percent: 0, label: 'Iniciando descarga...', status: 'running' });
      return;
    }
    res.json({
      percent: job.percent,
      label: job.label,
      status: job.status,
      error: job.error ?? null,
      savedToScript: Boolean(job.savedToScript),
      filename: job.filename ?? null,
      scriptId: job.scriptId ?? null,
      workspaceId: job.workspaceId ?? null,
    });
  } catch {
    res.status(500).json({ error: 'No se pudo consultar el progreso.' });
  }
});

app.get('/api/clips/download-file/:jobId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const jobId = String(req.params['jobId'] || '').trim();
    const job = clipDownloadJobs.get(jobId);
    if (!job || job.userId !== user.id) {
      res.status(404).json({ error: 'Archivo no encontrado o expirado.' });
      return;
    }
    if (job.status === 'error') {
      res.status(500).json({ error: job.error || 'Error al generar el clip.' });
      return;
    }
    if (job.status !== 'done' || !job.outputPath || !fs.existsSync(job.outputPath)) {
      res.status(409).json({ error: 'El clip todavía se está procesando.' });
      return;
    }
    const streamPath = job.outputPath;
    const safeName = job.filename || 'clip.mp4';
    try {
      const outStat = await fsPromises.stat(streamPath);
      res.setHeader('Content-Length', String(outStat.size));
    } catch {
      // leave chunked transfer
    }
    if (job.savedToScript) {
      res.setHeader('X-Clip-Saved', '1');
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"`,
    );
    res.sendFile(streamPath);
  } catch (err) {
    console.error('GET /api/clips/download-file failed:', err);
    res.status(500).json({ error: 'No se pudo descargar el archivo MP4.' });
  }
});

async function executeExternalClipRenderJob(params: {
  jobId: string | null;
  userId: number;
  body: Record<string, unknown>;
}): Promise<{
  outputPath: string;
  clipKey: string;
  safeName: string;
  savedToScript: boolean;
  workspaceId: number | null;
  scriptId: number | null;
}> {
  const { jobId, userId, body } = params;
  let sourceVideoPath: string | null = null;
  let trimmedRawPath: string | null = null;
  try {
    setClipDownloadJob(jobId, userId, 5, 'Conectando con la API de descarga...');

    const sourceUrl = typeof body['sourceUrl'] === 'string' ? body['sourceUrl'].trim() : '';
    const sourceVideoId =
      typeof body['sourceVideoId'] === 'string' ? body['sourceVideoId'].trim() : '';
    if (!sourceUrl) {
      throw new Error('Falta el enlace del vídeo (sourceUrl).');
    }

    const startSec = Math.max(0, Number(body['startSec']) || 0);
    const rawEndSec = Number(body['endSec']);
    const endSec =
      Number.isFinite(rawEndSec) && rawEndSec > startSec + 2
        ? Math.min(startSec + 180, rawEndSec)
        : startSec + 45;

    const aspectRatio: '9:16' | '1:1' = body['aspectRatio'] === '1:1' ? '1:1' : '9:16';
    const titleText = typeof body['title'] === 'string' ? body['title'].trim().slice(0, 140) : '';
    const rawStyle = typeof body['subtitleStyle'] === 'string' ? body['subtitleStyle'] : 'none';
    const subtitleStyle: SubtitleStyleId =
      rawStyle !== 'none' && VALID_SUBTITLE_STYLES.has(rawStyle as Exclude<SubtitleStyleId, 'none'>)
        ? (rawStyle as SubtitleStyleId)
        : 'none';

    const fallbackBlocks = parseSubtitleBlocksPayload(body['subtitleBlocks']);

    let parsedCameraCues: Array<{ atSec: number; cropX: number }> = [];
    if (Array.isArray(body['cameraCues'])) {
      parsedCameraCues = body['cameraCues']
        .filter(
          (c): c is { atSec: number; cropX: number } =>
            Boolean(c) &&
            typeof c === 'object' &&
            Number.isFinite(Number((c as { atSec?: unknown }).atSec)) &&
            Number.isFinite(Number((c as { cropX?: unknown }).cropX)),
        )
        .slice(0, 80)
        .map((c) => ({
          atSec: Math.max(0, Number(c.atSec)),
          cropX: Math.max(16, Math.min(84, Math.round(Number(c.cropX)))),
        }));
    }

    let parsedChannelBadges: Array<{
      id: string;
      platform: 'youtube' | 'twitch' | 'kick' | 'tiktok' | 'instagram' | 'facebook';
      handle: string;
    }> = [];
    const allowedBadgePlatforms = new Set([
      'youtube',
      'twitch',
      'kick',
      'tiktok',
      'instagram',
      'facebook',
    ]);
    if (Array.isArray(body['channelBadges'])) {
      parsedChannelBadges = body['channelBadges']
        .filter(
          (b): b is { id?: string; platform: string; handle: string } =>
            Boolean(b) &&
            typeof b === 'object' &&
            allowedBadgePlatforms.has(String((b as { platform?: unknown }).platform)) &&
            typeof (b as { handle?: unknown }).handle === 'string' &&
            String((b as { handle?: unknown }).handle).trim().length > 0,
        )
        .slice(0, 6)
        .map((b, idx) => ({
          id: typeof b.id === 'string' && b.id ? b.id : `b_${idx}`,
          platform: b.platform as
            | 'youtube'
            | 'twitch'
            | 'kick'
            | 'tiktok'
            | 'instagram'
            | 'facebook',
          handle: b.handle.trim().slice(0, 40),
        }));
    }

    const reqWorkspaceId = parsePositiveInt(
      typeof body['workspaceId'] === 'string' || typeof body['workspaceId'] === 'number'
        ? String(body['workspaceId'])
        : '',
    );
    const reqScriptId = parsePositiveInt(
      typeof body['scriptId'] === 'string' || typeof body['scriptId'] === 'number'
        ? String(body['scriptId'])
        : '',
    );

    const fetched = await fetchExternalVideoToTempFile({
      sourceUrl,
      sourceVideoId,
      startSec,
      endSec,
      outputDir: UPLOAD_BASE_DIR,
      onProgress: (percent, label) => {
        setClipDownloadJob(jobId, userId, percent, label);
      },
    });
    sourceVideoPath = fetched.filePath;
    const trimmedOffsetSec = Math.max(0, fetched.trimmedOffsetSec || 0);
    const localStartSec = Math.max(0, startSec - trimmedOffsetSec);
    const localEndSec = Math.max(localStartSec + 1.5, endSec - trimmedOffsetSec);

    setClipDownloadJob(jobId, userId, 58, 'Analizando duración y audio (ffprobe)...');
    let sourceDuration = 0;
    let hasAudioStream = true;
    try {
      const { stdout: probeOut } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration:stream=codec_type',
          '-of',
          'json',
          sourceVideoPath,
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const probeJson = JSON.parse(probeOut) as {
        format?: { duration?: string | number };
        streams?: Array<{ codec_type?: string }>;
      };
      const d = Number(probeJson.format?.duration);
      if (Number.isFinite(d) && d > 0) sourceDuration = d;
      if (Array.isArray(probeJson.streams) && probeJson.streams.length > 0) {
        hasAudioStream = probeJson.streams.some((s) => s.codec_type === 'audio');
      }
    } catch {
      // Proceed with requested bounds if ffprobe cannot inspect metadata
    }

    const clipSpan = Math.max(2, localEndSec - localStartSec);
    const effStart =
      sourceDuration > 0 && localStartSec >= sourceDuration - 1
        ? Math.max(0, sourceDuration - Math.min(clipSpan, sourceDuration))
        : localStartSec;
    const effEnd =
      sourceDuration > 0
        ? Math.min(sourceDuration, Math.max(effStart + 1.5, effStart + clipSpan))
        : localEndSec;

    let blocksToBurn = fallbackBlocks;
    if (subtitleStyle !== 'none' && hasAudioStream) {
      setClipDownloadJob(jobId, userId, 66, 'Transcribiendo audio para subtítulos...');
      try {
        trimmedRawPath = path.join(
          UPLOAD_BASE_DIR,
          `tx_slice_${crypto.randomUUID()}.mp4`,
        );
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-ss',
            effStart.toFixed(3),
            '-i',
            sourceVideoPath,
            '-t',
            Math.max(2, effEnd - effStart).toFixed(3),
            '-vn',
            '-c:a',
            'aac',
            trimmedRawPath,
          ],
          { maxBuffer: 12 * 1024 * 1024 },
        );
        const tx = await transcribeVideoAudioWordByWord(trimmedRawPath);
        if (tx.blocks && tx.blocks.length > 0) {
          blocksToBurn = tx.blocks;
        }
      } catch (txErr) {
        console.warn(
          'Real audio transcription on external clip fell back to provided blocks:',
          txErr instanceof Error ? txErr.message : txErr,
        );
      }
    }

    setClipDownloadJob(jobId, userId, 78, 'Recortando y montando clip vertical (FFmpeg)...');
    const result = await cutVerticalClipWithSubtitles({
      inputVideoPath: sourceVideoPath,
      startSec: effStart,
      endSec: effEnd,
      subtitleStyle,
      blocks: blocksToBurn,
      titleText,
      cameraCues: parsedCameraCues,
      channelBadges: parsedChannelBadges,
      aspectRatio,
    });

    let savedToScript = false;
    if (reqWorkspaceId && reqScriptId) {
      try {
        const owned = await getOwnedWorkspace(userId, reqWorkspaceId);
        if (owned) {
          await persistClipFileToDb(reqWorkspaceId, result.clipKey, result.outputPath);
          const updated = await updateScriptClipVideoKey(
            reqWorkspaceId,
            reqScriptId,
            result.clipKey,
          );
          if (updated) savedToScript = true;
        }
      } catch (saveErr) {
        console.warn('Could not persist external clip key to script:', saveErr);
      }
    }

    const safeName =
      `${
        titleText
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 44) || 'clip'
      }.mp4`;

    setClipDownloadJob(jobId, userId, 100, '¡Clip MP4 listo en el Editor!', 'done', {
      outputPath: result.outputPath,
      filename: safeName,
      savedToScript,
      workspaceId: reqWorkspaceId,
      scriptId: reqScriptId,
      error: undefined,
    });

    return {
      outputPath: result.outputPath,
      clipKey: result.clipKey,
      safeName,
      savedToScript,
      workspaceId: reqWorkspaceId,
      scriptId: reqScriptId,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'No se pudo descargar y montar el clip desde el enlace.';
    setClipDownloadJob(jobId, userId, 0, msg.slice(0, 140), 'error', { error: msg });
    throw err;
  } finally {
    if (sourceVideoPath) {
      fsPromises.unlink(sourceVideoPath).catch(() => {});
    }
    if (trimmedRawPath) {
      fsPromises.unlink(trimmedRawPath).catch(() => {});
    }
  }
}

// Non-blocking async job starter (prevents proxy timeouts on mobile/PC)
app.post(
  '/api/clips/jobs/start-from-url',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const user = await resolveAuthenticatedUser(req);
      const status = getExternalVideoApiStatus();
      if (!status.configured) {
        res.status(503).json({
          code: 'EXTERNAL_API_NOT_CONFIGURED',
          error:
            'Falta configurar la API externa de descarga en el servidor (APIFY_API_TOKEN, COBALT_API_URL o CLIP_DOWNLOADER_API_URL).',
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sourceUrl = typeof body['sourceUrl'] === 'string' ? body['sourceUrl'].trim() : '';
      if (!sourceUrl) {
        res.status(400).json({ error: 'Falta el enlace del vídeo (sourceUrl).' });
        return;
      }
      const rawJobId = typeof body['jobId'] === 'string' ? body['jobId'].trim() : '';
      const jobId = /^[a-zA-Z0-9_-]{8,64}$/.test(rawJobId)
        ? rawJobId
        : crypto.randomUUID();
      const workspaceId = parsePositiveInt(
        typeof body['workspaceId'] === 'string' || typeof body['workspaceId'] === 'number'
          ? String(body['workspaceId'])
          : '',
      );
      const scriptId = parsePositiveInt(
        typeof body['scriptId'] === 'string' || typeof body['scriptId'] === 'number'
          ? String(body['scriptId'])
          : '',
      );

      setClipDownloadJob(jobId, user.id, 4, 'Iniciando descarga en el servidor...', 'running', {
        workspaceId,
        scriptId,
        error: undefined,
      });

      res.status(202).json({ jobId, status: 'running' });

      void executeExternalClipRenderJob({ jobId, userId: user.id, body }).catch((err) => {
        console.error('Background clip job failed:', err instanceof Error ? err.message : err);
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo iniciar la descarga en el servidor.',
      });
    }
  },
);

// Synchronous 1-click link-to-MP4 clip fetcher (kept for direct callers)
app.post(
  '/api/clips/fetch-and-render-from-url',
  requireAuth,
  async (req: AuthRequest, res) => {
    let cleanupPath: string | null = null;
    try {
      const user = await resolveAuthenticatedUser(req);
      const status = getExternalVideoApiStatus();
      if (!status.configured) {
        res.status(503).json({
          code: 'EXTERNAL_API_NOT_CONFIGURED',
          error:
            'Falta configurar la API externa de descarga en el servidor (APIFY_API_TOKEN, COBALT_API_URL o CLIP_DOWNLOADER_API_URL).',
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawJobId = typeof body['jobId'] === 'string' ? body['jobId'].trim() : '';
      const activeJobId = /^[a-zA-Z0-9_-]{8,64}$/.test(rawJobId) ? rawJobId : null;

      const done = await executeExternalClipRenderJob({
        jobId: activeJobId,
        userId: user.id,
        body,
      });
      const streamPath = done.outputPath;
      if (!done.savedToScript) {
        cleanupPath = streamPath;
      }
      try {
        const outStat = await fsPromises.stat(streamPath);
        res.setHeader('Content-Length', String(outStat.size));
      } catch {
        // leave chunked transfer if stat fails
      }
      if (done.savedToScript) {
        res.setHeader('X-Clip-Saved', '1');
      }
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${done.safeName}"`,
      );
      if (cleanupPath) {
        const toDelete = cleanupPath;
        cleanupPath = null;
        const doClean = () => {
          fsPromises.unlink(toDelete).catch(() => {});
        };
        res.once('finish', doClean);
        res.once('close', doClean);
      }
      res.sendFile(streamPath);
    } catch (err) {
      console.error('POST /api/clips/fetch-and-render-from-url failed:', err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo descargar y montar el clip desde el enlace.',
      });
    } finally {
      if (cleanupPath) {
        fsPromises.unlink(cleanupPath).catch(() => {});
      }
    }
  },
);

// ---------- Multi-Platform Publisher ----------
app.get(
  '/api/workspaces/:workspaceId/publications',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      const list = await listPublications(workspaceId);
      res.json({ publications: list });
    } catch (err) {
      console.error('GET publications failed:', err);
      res.status(500).json({ error: 'No se pudo cargar el historial de publicaciones.' });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/publications',
  requireAuth,
  upload.single('video'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    let copiedServerClipPath: string | null = null;
    let transcodedMp4Path: string | null = null;
    let burnedFilePath: string | null = null;
    let keepTempForInstagram = false;
    let keepFilePath: string | null = null;

    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const scriptIdRaw =
        typeof req.body?.scriptId === 'string' ? req.body.scriptId : '';
      const scriptId = scriptIdRaw ? parsePositiveInt(scriptIdRaw) : null;

      let sourceVideoPath = uploadedFile?.path ?? '';
      let sourceVideoMime = uploadedFile?.mimetype || 'video/mp4';
      let sourceVideoSize = uploadedFile?.size ?? 0;
      let sourceVideoOriginalName = uploadedFile?.originalname ?? '';

      if (!uploadedFile) {
        let clipExpired = false;
        if (scriptId) {
          const info = await getScriptClipVideoInfo(workspaceId, scriptId);
          const serverPath = resolveGeneratedClipPath(info?.clipVideoKey);
          if (serverPath && info?.clipVideoKey) {
            if (!fs.existsSync(serverPath)) {
              const persistedBuf = await loadClipVideoBlob(
                workspaceId,
                info.clipVideoKey,
              );
              if (persistedBuf) {
                await fsPromises.mkdir(GENERATED_CLIPS_DIR, { recursive: true });
                await fsPromises.writeFile(serverPath, persistedBuf);
              } else {
                clipExpired = true;
              }
            }
            if (fs.existsSync(serverPath)) {
              copiedServerClipPath = path.join(
                UPLOAD_BASE_DIR,
                `pub_srv_${crypto.randomUUID()}.mp4`,
              );
              await fsPromises.copyFile(serverPath, copiedServerClipPath);
              const stat = await fsPromises.stat(copiedServerClipPath);
              const safeSlug =
                (info.viralTitle ?? '')
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '_')
                  .replace(/^_|_$/g, '')
                  .slice(0, 48) || `clip_${scriptId}`;
              sourceVideoPath = copiedServerClipPath;
              sourceVideoMime = 'video/mp4';
              sourceVideoSize = stat.size;
              sourceVideoOriginalName = `${safeSlug}.mp4`;
            }
          }
        }
        if (!sourceVideoPath) {
          res.status(400).json({
            error: clipExpired
              ? 'El archivo MP4 temporal de este clip ya expiró en el servidor. Sube tu MP4 o vuelve a generarlo.'
              : 'Captura primero el clip desde la web o sube un archivo de vídeo (.mp4, .mov o .webm).',
          });
          return;
        }
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const description =
        typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const hashtags =
        typeof req.body?.hashtags === 'string' ? req.body.hashtags.trim() : '';
      const aspectRatio = (
        VALID_RATIOS.has(req.body?.aspectRatio) ? req.body.aspectRatio : '9:16'
      ) as VideoAspectRatio;
      const visibility = (
        VALID_VISIBILITIES.has(req.body?.visibility) ? req.body.visibility : 'public'
      ) as VideoVisibility;

      let targetPlatforms: SocialProvider[] = [];
      try {
        const parsed = JSON.parse(String(req.body?.targetPlatforms || '[]'));
        if (Array.isArray(parsed)) {
          targetPlatforms = parsed.filter((p): p is SocialProvider =>
            VALID_PROVIDERS.has(p),
          );
        }
      } catch {
        targetPlatforms = [];
      }

      if (!title) {
        res.status(400).json({ error: 'El título de publicación es obligatorio.' });
        return;
      }

      if (targetPlatforms.length === 0) {
        res.status(400).json({
          error: 'Selecciona al menos una red social conectada para publicar.',
        });
        return;
      }

      let scheduledAt: Date | null = null;
      if (typeof req.body?.scheduledAt === 'string' && req.body.scheduledAt.trim()) {
        const parsedDate = new Date(req.body.scheduledAt);
        if (Number.isNaN(parsedDate.getTime())) {
          res.status(400).json({ error: 'La fecha/hora programada no es válida.' });
          return;
        }
        scheduledAt = parsedDate;
      }

      const scheduledByPlatformDates: Partial<Record<SocialProvider, Date>> = {};
      const scheduledByPlatformIso: Partial<Record<SocialProvider, string>> = {};
      if (
        typeof req.body?.scheduledByPlatform === 'string' &&
        req.body.scheduledByPlatform.trim()
      ) {
        try {
          const parsedMap = JSON.parse(req.body.scheduledByPlatform) as Record<
            string,
            unknown
          >;
          if (parsedMap && typeof parsedMap === 'object' && !Array.isArray(parsedMap)) {
            for (const [key, val] of Object.entries(parsedMap)) {
              if (!VALID_PROVIDERS.has(key as SocialProvider)) continue;
              if (typeof val !== 'string' || !val.trim()) continue;
              const d = new Date(val);
              if (Number.isNaN(d.getTime())) {
                res.status(400).json({
                  error: `La fecha/hora programada para ${key} no es válida.`,
                });
                return;
              }
              scheduledByPlatformDates[key as SocialProvider] = d;
              scheduledByPlatformIso[key as SocialProvider] = d.toISOString();
            }
          }
        } catch {
          res.status(400).json({
            error: 'El formato de horarios por red social no es válido.',
          });
          return;
        }
      }

      const hasPerPlatformSchedule = Object.keys(scheduledByPlatformDates).length > 0;
      if (!scheduledAt && hasPerPlatformSchedule) {
        const earliest = Object.values(scheduledByPlatformDates).sort(
          (a, b) => a.getTime() - b.getTime(),
        )[0];
        if (earliest) {
          scheduledAt = earliest;
        }
      }

      // Optional FFmpeg burn-in of animated subtitles + Christmas emojis before uploading
      let finalVideoPath = sourceVideoPath;
      let finalVideoMime = sourceVideoMime;
      let finalVideoSize = sourceVideoSize;
      let finalVideoFilename = sourceVideoOriginalName;

      const rawSubtitleStyle =
        typeof req.body?.subtitleStyle === 'string' ? req.body.subtitleStyle : '';
      const subtitleBlocks = parseSubtitleBlocksPayload(req.body?.subtitleBlocks);
      if (
        VALID_SUBTITLE_STYLES.has(
          rawSubtitleStyle as Exclude<SubtitleStyleId, 'none'>,
        ) &&
        subtitleBlocks.length > 0
      ) {
        burnedFilePath = path.join(
          UPLOAD_BASE_DIR,
          `pub_sub_${crypto.randomUUID()}.mp4`,
        );
        const burned = await burnSubtitlesIntoMp4({
          inputVideoPath: sourceVideoPath,
          outputVideoPath: burnedFilePath,
          style: rawSubtitleStyle as Exclude<SubtitleStyleId, 'none'>,
          blocks: subtitleBlocks,
          targetAspectRatio: aspectRatio,
        });
        finalVideoPath = burned.outputPath;
        finalVideoMime = 'video/mp4';
        finalVideoSize = burned.sizeBytes;
        finalVideoFilename = `${path.parse(sourceVideoOriginalName).name}_subtitulado.mp4`;
      } else if (
        path.extname(sourceVideoOriginalName).toLowerCase() === '.webm' ||
        path.extname(sourceVideoOriginalName).toLowerCase() === '.m4v' ||
        sourceVideoMime.toLowerCase().includes('webm') ||
        sourceVideoMime.toLowerCase().includes('x-m4v')
      ) {
        // Convert captured browser WebM clips into clean H.264/AAC MP4 compatible with YouTube, TikTok & Instagram
        transcodedMp4Path = path.join(
          UPLOAD_BASE_DIR,
          `pub_web_${crypto.randomUUID()}.mp4`,
        );
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-i',
            sourceVideoPath,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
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
            '-ar',
            '44100',
            '-movflags',
            '+faststart',
            transcodedMp4Path,
          ],
          { maxBuffer: 16 * 1024 * 1024 },
        );
        const mp4Stat = await fsPromises.stat(transcodedMp4Path);
        finalVideoPath = transcodedMp4Path;
        finalVideoMime = 'video/mp4';
        finalVideoSize = mp4Stat.size;
        finalVideoFilename = `${path.parse(sourceVideoOriginalName).name || 'clip_web'}.mp4`;
      }

      const accounts = await getConnectedAccountsWithTokens(workspaceId);

      // Prepare short-lived HTTPS URL only if publishing immediately to Instagram
      const instagramScheduledDate =
        scheduledByPlatformDates.instagram ?? scheduledAt ?? null;
      let publicVideoUrl: string | null = null;
      if (targetPlatforms.includes('instagram') && !instagramScheduledDate) {
        cleanupExpiredTempMedia();
        const mediaToken = crypto.randomBytes(24).toString('hex');
        tempMediaTokens.set(mediaToken, {
          filePath: finalVideoPath,
          mimeType: finalVideoMime,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        publicVideoUrl = `${getAppUrl()}/api/media/ig-temp/${mediaToken}`;
        keepTempForInstagram = true;
        keepFilePath = finalVideoPath;
      }

      const results = await dispatchMultiPlatformPublish({
        accounts,
        targetPlatforms,
        videoFilePath: finalVideoPath,
        videoMimeType: finalVideoMime,
        videoSizeBytes: finalVideoSize,
        publicVideoUrl,
        title,
        description,
        hashtags,
        visibility,
        scheduledAt,
        scheduledByPlatform: hasPerPlatformSchedule
          ? scheduledByPlatformDates
          : undefined,
      });

      const okCount = results.filter(
        (r) => r.status === 'published' || r.status === 'scheduled',
      ).length;
      const anyScheduled = results.some((r) => r.status === 'scheduled');
      const overallStatus =
        okCount === 0
          ? 'failed'
          : okCount < results.length
            ? 'partial'
            : anyScheduled
              ? 'scheduled'
              : 'published';

      const publication = await createPublication({
        workspaceId,
        scriptId,
        title,
        description,
        hashtags,
        videoFilename: finalVideoFilename,
        videoMimeType: finalVideoMime,
        videoSizeBytes: finalVideoSize,
        aspectRatio,
        visibility,
        scheduledAt,
        scheduledByPlatform: hasPerPlatformSchedule
          ? scheduledByPlatformIso
          : undefined,
        targetPlatforms,
        results,
        status: overallStatus,
      });

      // Automatically register published/scheduled video in Ganancias so user only adjusts rate
      if (overallStatus !== 'failed') {
        try {
          await ensurePayoutForPublication(workspaceId, publication);
        } catch (syncErr) {
          console.warn('Auto-register payout after publish failed:', syncErr);
        }
      }

      res.status(201).json({ publication });
    } catch (err) {
      console.error('POST publications failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Error inesperado al procesar la publicación.';
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFile && !(keepTempForInstagram && keepFilePath === uploadedFile.path)) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
      if (
        copiedServerClipPath &&
        !(keepTempForInstagram && keepFilePath === copiedServerClipPath)
      ) {
        fsPromises.unlink(copiedServerClipPath).catch(() => {});
      }
      if (
        transcodedMp4Path &&
        !(keepTempForInstagram && keepFilePath === transcodedMp4Path)
      ) {
        fsPromises.unlink(transcodedMp4Path).catch(() => {});
      }
      if (burnedFilePath && !(keepTempForInstagram && keepFilePath === burnedFilePath)) {
        fsPromises.unlink(burnedFilePath).catch(() => {});
      }
    }
  },
);

// ---------- Stories Publisher (Instagram Stories + Linked Facebook Page Stories) ----------
app.post(
  '/api/workspaces/:workspaceId/stories',
  requireAuth,
  uploadStoryMedia.single('media'),
  async (req: AuthRequest, res) => {
    const uploadedFile = req.file;
    let convertedJpgPath: string | null = null;
    let keepTempMedia = false;
    let keepFilePath: string | null = null;

    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({
          error:
            'Sube una foto (.jpg, .png, .webp) o un vídeo vertical (.mp4, .mov) para tu Historia.',
        });
        return;
      }

      const rawLabel =
        typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
      const storyTitle = rawLabel
        ? rawLabel.startsWith('[Historia]')
          ? rawLabel
          : `[Historia] ${rawLabel}`
        : `[Historia] ${new Date().toLocaleDateString('es-ES', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}`;

      const shareToFacebook =
        req.body?.shareToFacebook === 'true' || req.body?.shareToFacebook === true;

      let scheduledAt: Date | null = null;
      if (typeof req.body?.scheduledAt === 'string' && req.body.scheduledAt.trim()) {
        const parsedDate = new Date(req.body.scheduledAt);
        if (Number.isNaN(parsedDate.getTime())) {
          res.status(400).json({ error: 'La fecha/hora programada no es válida.' });
          return;
        }
        scheduledAt = parsedDate;
      }

      const accounts = await getConnectedAccountsWithTokens(workspaceId);
      const igAccount = accounts.find((a) => a.provider === 'instagram');
      if (!igAccount) {
        res.status(400).json({
          error:
            'Conecta tu cuenta profesional de Instagram en Configuración para subir Historias.',
        });
        return;
      }

      const ext = path.extname(uploadedFile.originalname).toLowerCase();
      const isImage =
        uploadedFile.mimetype.startsWith('image/') ||
        ext === '.jpg' ||
        ext === '.jpeg' ||
        ext === '.png' ||
        ext === '.webp';

      let finalMediaPath = uploadedFile.path;
      let finalMediaMime = isImage
        ? 'image/jpeg'
        : uploadedFile.mimetype || 'video/mp4';
      let finalMediaSize = uploadedFile.size;

      // Meta Graph API requires JPEG for Stories image_url: convert PNG/WebP cleanly to JPEG
      if (isImage && ext !== '.jpg' && ext !== '.jpeg' && uploadedFile.mimetype !== 'image/jpeg') {
        convertedJpgPath = path.join(
          UPLOAD_BASE_DIR,
          `story_${crypto.randomUUID()}.jpg`,
        );
        await execFileAsync(
          'ffmpeg',
          ['-y', '-i', uploadedFile.path, '-q:v', '2', convertedJpgPath],
          { maxBuffer: 8 * 1024 * 1024 },
        );
        const jpgStat = await fsPromises.stat(convertedJpgPath);
        finalMediaPath = convertedJpgPath;
        finalMediaMime = 'image/jpeg';
        finalMediaSize = jpgStat.size;
      }

      let igResult;
      let facebookResult: { ok: boolean; message: string; externalId?: string } | null =
        null;

      if (scheduledAt) {
        igResult = {
          provider: 'instagram' as const,
          status: 'scheduled' as const,
          message: `Historia programada en CreatorHub para ${scheduledAt.toLocaleString('es-ES')}${shareToFacebook ? ' (Instagram + Facebook)' : ' (Instagram)'}.`,
        };
      } else {
        cleanupExpiredTempMedia();
        const mediaToken = crypto.randomBytes(24).toString('hex');
        tempMediaTokens.set(mediaToken, {
          filePath: finalMediaPath,
          mimeType: finalMediaMime,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        const publicMediaUrl = `${getAppUrl()}/api/media/ig-temp/${mediaToken}`;
        keepTempMedia = true;
        keepFilePath = finalMediaPath;

        igResult = await publishStoryToInstagram({
          account: igAccount,
          publicMediaUrl,
          isImage,
        });

        if (shareToFacebook) {
          facebookResult = await publishStoryToFacebookPage({
            account: igAccount,
            publicMediaUrl,
            isImage,
          });
          if (facebookResult.ok && igResult.status === 'published') {
            igResult = {
              ...igResult,
              message: `${igResult.message} ${facebookResult.message}`,
            };
          } else if (!facebookResult.ok && igResult.status === 'published') {
            igResult = {
              ...igResult,
              message: `${igResult.message} Nota Facebook: ${facebookResult.message}`,
            };
          }
        }
      }

      const overallStatus =
        igResult.status === 'published'
          ? 'published'
          : igResult.status === 'scheduled'
            ? 'scheduled'
            : 'failed';

      const publication = await createPublication({
        workspaceId,
        scriptId: null,
        title: storyTitle,
        description: isImage ? 'Historia de imagen (24h)' : 'Historia de vídeo (24h)',
        hashtags: shareToFacebook ? '#historia #instagram #facebook' : '#historia #instagram',
        videoFilename: uploadedFile.originalname,
        videoMimeType: finalMediaMime,
        videoSizeBytes: finalMediaSize,
        aspectRatio: '9:16',
        visibility: 'public',
        scheduledAt,
        targetPlatforms: ['instagram'],
        results: [igResult],
        status: overallStatus,
      });

      res.status(201).json({ publication, facebookResult });
    } catch (err) {
      console.error('POST stories failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Error inesperado al subir la Historia.';
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFile && !(keepTempMedia && keepFilePath === uploadedFile.path)) {
        fsPromises.unlink(uploadedFile.path).catch(() => {});
      }
      if (convertedJpgPath && !(keepTempMedia && keepFilePath === convertedJpgPath)) {
        fsPromises.unlink(convertedJpgPath).catch(() => {});
      }
    }
  },
);

// ---------- Clip Payouts (500 - 100K+ Views Rate Tracker) ----------
app.get(
  '/api/workspaces/:workspaceId/payouts',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      const payouts = await listClipPayouts(workspaceId);
      res.json({ payouts });
    } catch (err) {
      console.error('GET payouts failed:', err);
      res.status(500).json({ error: 'No se pudieron cargar las tarifas por clip.' });
    }
  },
);

function sanitizeSocialLink(raw: unknown): {
  ok: true;
  value: string | null;
} | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'El enlace debe ser una URL válida.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > 500) {
    return { ok: false, error: 'El enlace es demasiado largo (máx. 500 caracteres).' };
  }
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        ok: false,
        error: 'Solo se permiten enlaces con http:// o https://.',
      };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: 'Formato de URL inválido.' };
  }
}

function parseNonNegativeViews(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return 0;
  const v = Math.round(Number(raw));
  if (!Number.isFinite(v) || v < 0 || v > 1_000_000_000) return null;
  return v;
}

app.post(
  '/api/workspaces/:workspaceId/payouts/fetch-youtube-views',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const parsed = parseVideoSourceUrl(rawUrl);
      if (!parsed || parsed.platform !== 'youtube' || !/^[A-Za-z0-9_-]{11}$/.test(parsed.videoId)) {
        res.status(400).json({
          error: 'Introduce un enlace válido de YouTube o YouTube Shorts.',
        });
        return;
      }

      const videoId = parsed.videoId;

      // 1) Try connected YouTube OAuth token first if available
      const connectedAccounts = await getConnectedAccountsWithTokens(workspaceId);
      const ytAccount = connectedAccounts.find((a) => a.provider === 'youtube');
      if (ytAccount?.accessToken) {
        try {
          const apiRes = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(videoId)}`,
            {
              headers: { Authorization: `Bearer ${ytAccount.accessToken}` },
              signal: AbortSignal.timeout(7000),
            },
          );
          if (apiRes.ok) {
            const apiJson = (await apiRes.json()) as {
              items?: Array<{
                snippet?: { title?: string };
                statistics?: { viewCount?: string };
              }>;
            };
            const item = apiJson.items?.[0];
            if (item?.statistics?.viewCount !== undefined) {
              const views = Math.max(0, Math.round(Number(item.statistics.viewCount) || 0));
              res.json({
                views,
                title: item.snippet?.title ?? null,
                videoId,
                source: 'youtube_api',
              });
              return;
            }
          }
        } catch (err) {
          console.warn('YouTube API viewCount lookup fallback to public page:', err);
        }
      }

      // 2) Fallback: public YouTube watch page (strictly pinned host & 11-char videoId)
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!watchRes.ok) {
        res.status(502).json({
          error: 'No se pudieron leer las visitas de YouTube en este momento.',
        });
        return;
      }
      const html = await watchRes.text();
      const viewMatch =
        html.match(/"viewCount"\s*:\s*"(\d+)"/) ||
        html.match(/itemprop="interactionCount"\s+content="(\d+)"/);
      if (!viewMatch) {
        res.status(404).json({
          error: 'No se encontró el contador de visitas para ese vídeo (puede ser privado).',
        });
        return;
      }
      const views = Math.max(0, Math.round(Number(viewMatch[1]) || 0));
      const titleMatch = html.match(/<meta\s+name="title"\s+content="([^"]+)"/i);
      const rawTitle = titleMatch ? titleMatch[1] : null;
      const decodedTitle = rawTitle
        ? rawTitle
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
        : null;

      res.json({
        views,
        title: decodedTitle,
        videoId,
        source: 'youtube_public',
      });
    } catch (err) {
      console.error('fetch-youtube-views failed:', err);
      res.status(500).json({
        error: 'Error al consultar las visitas de YouTube.',
      });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/payouts',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const clipTitle =
        typeof req.body?.clipTitle === 'string' ? req.body.clipTitle.trim() : '';
      if (clipTitle.length < 1 || clipTitle.length > 120) {
        res.status(400).json({
          error: 'El nombre del vídeo debe tener entre 1 y 120 caracteres.',
        });
        return;
      }

      const youtubeViews = parseNonNegativeViews(req.body?.youtubeViews);
      const tiktokViews = parseNonNegativeViews(req.body?.tiktokViews);
      const instagramViews = parseNonNegativeViews(req.body?.instagramViews);
      const facebookViews = parseNonNegativeViews(req.body?.facebookViews);
      if (
        youtubeViews === null ||
        tiktokViews === null ||
        instagramViews === null ||
        facebookViews === null
      ) {
        res.status(400).json({
          error: 'Las visitas por red deben ser números válidos entre 0 y 1.000.000.000.',
        });
        return;
      }

      const networkSum =
        youtubeViews + tiktokViews + instagramViews + facebookViews;
      let views = networkSum;
      if (networkSum === 0 && req.body?.views !== undefined) {
        const legacyViews = parseNonNegativeViews(req.body.views);
        if (legacyViews === null) {
          res.status(400).json({
            error: 'Las visitas deben ser un número válido entre 0 y 1.000.000.000.',
          });
          return;
        }
        views = legacyViews;
      }

      const payAmount = Number(req.body?.payAmount);
      if (!Number.isFinite(payAmount) || payAmount <= 0 || payAmount > 1_000_000) {
        res.status(400).json({
          error: 'Introduce un pago válido mayor a 0.',
        });
        return;
      }

      const perViews = Math.round(Number(req.body?.perViews));
      if (!Number.isFinite(perViews) || perViews < 1 || perViews > 100_000_000) {
        res.status(400).json({
          error: 'El bloque de visitas por pago debe ser al menos 1.',
        });
        return;
      }

      const strictStep =
        req.body?.strictStep === undefined ? true : Boolean(req.body.strictStep);

      const ytUrlRes = sanitizeSocialLink(req.body?.youtubeUrl);
      const ttUrlRes = sanitizeSocialLink(req.body?.tiktokUrl);
      const igUrlRes = sanitizeSocialLink(req.body?.instagramUrl);
      const fbUrlRes = sanitizeSocialLink(req.body?.facebookUrl);
      if (!ytUrlRes.ok) {
        res.status(400).json({ error: `Enlace de YouTube: ${ytUrlRes.error}` });
        return;
      }
      if (!ttUrlRes.ok) {
        res.status(400).json({ error: `Enlace de TikTok: ${ttUrlRes.error}` });
        return;
      }
      if (!igUrlRes.ok) {
        res.status(400).json({ error: `Enlace de Instagram: ${igUrlRes.error}` });
        return;
      }
      if (!fbUrlRes.ok) {
        res.status(400).json({ error: `Enlace de Facebook: ${fbUrlRes.error}` });
        return;
      }

      const rawNotes =
        typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
      if (rawNotes.length > 500) {
        res.status(400).json({
          error: 'Las notas del vídeo no pueden superar los 500 caracteres.',
        });
        return;
      }
      const notes = rawNotes.length > 0 ? rawNotes : null;

      const currency = (
        VALID_PAYOUT_CURRENCIES.has(req.body?.currency) ? req.body.currency : 'EUR'
      ) as PayoutCurrency;
      const platform = (
        VALID_PAYOUT_PLATFORMS.has(req.body?.platform) ? req.body.platform : 'all'
      ) as SocialProvider | 'all';

      let scriptId: number | null = null;
      if (
        req.body?.scriptId !== undefined &&
        req.body?.scriptId !== null &&
        req.body?.scriptId !== ''
      ) {
        const parsedScriptId = parsePositiveInt(String(req.body.scriptId));
        if (parsedScriptId) {
          const wsScripts = await listScripts(workspaceId);
          if (wsScripts.some((s) => s.id === parsedScriptId)) {
            scriptId = parsedScriptId;
          }
        }
      }

      const payout = await createClipPayout({
        workspaceId,
        scriptId,
        clipTitle,
        platform,
        views,
        payAmount: Number(payAmount.toFixed(4)),
        perViews,
        strictStep,
        currency,
        youtubeUrl: ytUrlRes.value,
        youtubeViews,
        tiktokUrl: ttUrlRes.value,
        tiktokViews,
        instagramUrl: igUrlRes.value,
        instagramViews,
        facebookUrl: fbUrlRes.value,
        facebookViews,
        notes,
      });

      res.status(201).json({ payout });
    } catch (err) {
      console.error('POST payouts failed:', err);
      res.status(500).json({ error: 'No se pudo guardar el registro de ganancias.' });
    }
  },
);

app.post(
  '/api/workspaces/:workspaceId/payouts/sync-accounts',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      if (!workspaceId) {
        res.status(400).json({ error: 'ID de Workspace inválido.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const importExternal = Boolean(req.body?.importExternal);
      const result = await syncWorkspacePayoutsFromAccounts(workspaceId, {
        importExternal,
      });
      res.json(result);
    } catch (err) {
      console.error('POST payouts/sync-accounts failed:', err);
      res.status(500).json({
        error: 'No se pudieron sincronizar las visitas desde tus cuentas conectadas.',
      });
    }
  },
);

app.patch(
  '/api/workspaces/:workspaceId/payouts/:payoutId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const payoutId = parsePositiveInt(req.params['payoutId']);
      if (!workspaceId || !payoutId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }

      const updates: Parameters<typeof updateClipPayout>[2] = {};
      if (typeof req.body?.clipTitle === 'string') {
        const t = req.body.clipTitle.trim();
        if (t.length < 1 || t.length > 120) {
          res.status(400).json({
            error: 'El nombre del vídeo debe tener entre 1 y 120 caracteres.',
          });
          return;
        }
        updates.clipTitle = t;
      }

      let anyNetworkViewsUpdated = false;
      if (req.body?.youtubeViews !== undefined) {
        const v = parseNonNegativeViews(req.body.youtubeViews);
        if (v === null) {
          res.status(400).json({ error: 'Visitas de YouTube inválidas.' });
          return;
        }
        updates.youtubeViews = v;
        anyNetworkViewsUpdated = true;
      }
      if (req.body?.tiktokViews !== undefined) {
        const v = parseNonNegativeViews(req.body.tiktokViews);
        if (v === null) {
          res.status(400).json({ error: 'Visitas de TikTok inválidas.' });
          return;
        }
        updates.tiktokViews = v;
        anyNetworkViewsUpdated = true;
      }
      if (req.body?.instagramViews !== undefined) {
        const v = parseNonNegativeViews(req.body.instagramViews);
        if (v === null) {
          res.status(400).json({ error: 'Visitas de Instagram inválidas.' });
          return;
        }
        updates.instagramViews = v;
        anyNetworkViewsUpdated = true;
      }
      if (req.body?.facebookViews !== undefined) {
        const v = parseNonNegativeViews(req.body.facebookViews);
        if (v === null) {
          res.status(400).json({ error: 'Visitas de Facebook inválidas.' });
          return;
        }
        updates.facebookViews = v;
        anyNetworkViewsUpdated = true;
      }

      if (anyNetworkViewsUpdated) {
        const existingList = await listClipPayouts(workspaceId);
        const existing = existingList.find((p) => p.id === payoutId);
        const yt = updates.youtubeViews ?? existing?.youtubeViews ?? 0;
        const tt = updates.tiktokViews ?? existing?.tiktokViews ?? 0;
        const ig = updates.instagramViews ?? existing?.instagramViews ?? 0;
        const fb = updates.facebookViews ?? existing?.facebookViews ?? 0;
        updates.views = yt + tt + ig + fb;
      } else if (req.body?.views !== undefined) {
        const v = parseNonNegativeViews(req.body.views);
        if (v === null) {
          res.status(400).json({ error: 'Número de visitas inválido.' });
          return;
        }
        updates.views = v;
      }

      if (req.body?.payAmount !== undefined) {
        const amt = Number(req.body.payAmount);
        if (!Number.isFinite(amt) || amt <= 0 || amt > 1_000_000) {
          res.status(400).json({ error: 'Importe de pago inválido.' });
          return;
        }
        updates.payAmount = Number(amt.toFixed(4));
      }
      if (req.body?.perViews !== undefined) {
        const pv = Math.round(Number(req.body.perViews));
        if (!Number.isFinite(pv) || pv < 1 || pv > 100_000_000) {
          res.status(400).json({ error: 'Bloque de visitas inválido.' });
          return;
        }
        updates.perViews = pv;
      }
      if (req.body?.strictStep !== undefined) {
        updates.strictStep = Boolean(req.body.strictStep);
      }
      if (
        typeof req.body?.currency === 'string' &&
        VALID_PAYOUT_CURRENCIES.has(req.body.currency as PayoutCurrency)
      ) {
        updates.currency = req.body.currency as PayoutCurrency;
      }
      if (
        typeof req.body?.platform === 'string' &&
        VALID_PAYOUT_PLATFORMS.has(req.body.platform as SocialProvider | 'all')
      ) {
        updates.platform = req.body.platform as SocialProvider | 'all';
      }
      if (req.body?.youtubeUrl !== undefined) {
        const r = sanitizeSocialLink(req.body.youtubeUrl);
        if (!r.ok) {
          res.status(400).json({ error: `Enlace de YouTube: ${r.error}` });
          return;
        }
        updates.youtubeUrl = r.value;
      }
      if (req.body?.tiktokUrl !== undefined) {
        const r = sanitizeSocialLink(req.body.tiktokUrl);
        if (!r.ok) {
          res.status(400).json({ error: `Enlace de TikTok: ${r.error}` });
          return;
        }
        updates.tiktokUrl = r.value;
      }
      if (req.body?.instagramUrl !== undefined) {
        const r = sanitizeSocialLink(req.body.instagramUrl);
        if (!r.ok) {
          res.status(400).json({ error: `Enlace de Instagram: ${r.error}` });
          return;
        }
        updates.instagramUrl = r.value;
      }
      if (req.body?.facebookUrl !== undefined) {
        const r = sanitizeSocialLink(req.body.facebookUrl);
        if (!r.ok) {
          res.status(400).json({ error: `Enlace de Facebook: ${r.error}` });
          return;
        }
        updates.facebookUrl = r.value;
      }
      if (req.body?.notes !== undefined) {
        const rawNotes =
          typeof req.body.notes === 'string' ? req.body.notes.trim() : '';
        if (rawNotes.length > 500) {
          res.status(400).json({
            error: 'Las notas del vídeo no pueden superar los 500 caracteres.',
          });
          return;
        }
        updates.notes = rawNotes.length > 0 ? rawNotes : null;
      }
      if (req.body?.scriptId !== undefined) {
        if (req.body.scriptId === null || req.body.scriptId === '') {
          updates.scriptId = null;
        } else {
          const parsedScriptId = parsePositiveInt(String(req.body.scriptId));
          if (parsedScriptId) {
            const wsScripts = await listScripts(workspaceId);
            if (wsScripts.some((s) => s.id === parsedScriptId)) {
              updates.scriptId = parsedScriptId;
            }
          }
        }
      }

      const updated = await updateClipPayout(workspaceId, payoutId, updates);
      if (!updated) {
        res.status(404).json({ error: 'Registro de ganancias no encontrado.' });
        return;
      }
      res.json({ payout: updated });
    } catch (err) {
      console.error('PATCH payout failed:', err);
      res.status(500).json({ error: 'No se pudo actualizar el registro de ganancias.' });
    }
  },
);

app.delete(
  '/api/workspaces/:workspaceId/payouts/:payoutId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const dbUser = await resolveAuthenticatedUser(req);
      const workspaceId = parsePositiveInt(req.params['workspaceId']);
      const payoutId = parsePositiveInt(req.params['payoutId']);
      if (!workspaceId || !payoutId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }
      const owned = await getOwnedWorkspace(dbUser.id, workspaceId);
      if (!owned) {
        res.status(404).json({ error: 'Workspace no encontrado.' });
        return;
      }
      await deleteClipPayout(workspaceId, payoutId);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE payout failed:', err);
      res.status(500).json({ error: 'No se pudo eliminar el registro de ganancias.' });
    }
  },
);

// Multer & generic API error handler
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'El archivo supera el límite máximo de 500 MB.'
            : `Error al subir el vídeo: ${err.message}`,
      });
      return;
    }
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  },
);

// ---------- Vite Dev Middleware / Production Static Server ----------
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader(
              'Cache-Control',
              'no-cache, no-store, must-revalidate',
            );
          }
        },
      }),
    );
    app.get(/.*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`CreatorHub Studio server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
