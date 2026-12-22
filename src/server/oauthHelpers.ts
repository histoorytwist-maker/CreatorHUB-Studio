import crypto from 'node:crypto';
import fs from 'node:fs';
import { eq, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { oauthStates } from '../db/schema.ts';
import type { SocialProvider } from '../types.ts';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const HANDOFF_OUTCOME_TTL_MS = 3 * 60 * 1000; // 3 minutes
const OAUTH_TRACE_FILE = '/tmp/creatorhub_oauth_trace.json';

interface HandoffOutcomeEntry {
  status: 'connected' | 'error';
  error?: string;
  expiresAt: number;
}

const handoffOutcomes = new Map<string, HandoffOutcomeEntry>();

export function recordOAuthTrace(entry: {
  stage: string;
  provider: SocialProvider;
  workspaceId?: number;
  statePrefix?: string;
  hasCookieNonce?: boolean;
  hasAppSession?: boolean;
  ok: boolean;
  detail?: string;
}): void {
  try {
    let existing: Array<Record<string, unknown>> = [];
    if (fs.existsSync(OAUTH_TRACE_FILE)) {
      const raw = fs.readFileSync(OAUTH_TRACE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        existing = parsed as Array<Record<string, unknown>>;
      }
    }
    existing.push({
      ts: new Date().toISOString(),
      ...entry,
      detail: entry.detail ? entry.detail.slice(0, 300) : undefined,
    });
    const trimmed = existing.slice(-25);
    fs.writeFileSync(OAUTH_TRACE_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
  } catch {
    // Non-fatal diagnostic write failure
  }
}

export function setOAuthHandoffOutcome(
  state: string,
  outcome: { status: 'connected' | 'error'; error?: string },
): void {
  const now = Date.now();
  for (const [k, v] of handoffOutcomes.entries()) {
    if (v.expiresAt <= now) handoffOutcomes.delete(k);
  }
  while (handoffOutcomes.size >= 500) {
    const oldest = handoffOutcomes.keys().next().value;
    if (!oldest) break;
    handoffOutcomes.delete(oldest);
  }
  handoffOutcomes.set(sha256Hex(state), {
    status: outcome.status,
    error: outcome.error,
    expiresAt: now + HANDOFF_OUTCOME_TTL_MS,
  });
}

export function getOAuthHandoffOutcome(
  state: string,
): { status: 'connected' | 'error'; error?: string } | null {
  const key = sha256Hex(state);
  const entry = handoffOutcomes.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    handoffOutcomes.delete(key);
    return null;
  }
  return { status: entry.status, error: entry.error };
}

export interface PendingSocialOAuthState {
  nonceHash: string;
  userId: number;
  workspaceId: number;
  provider: SocialProvider;
  codeVerifier?: string;
  expiresAt: number;
}

export const STATE_COOKIE_NAME = 'oauth_state_nonce';

const PUBLISHED_WEB_ORIGIN = 'https://creatorhub-studio.ai.studio';
const PUBLISHED_CLOUDRUN_HOST =
  'creatorhub-studio-1063697781308.europe-west2.run.app';

export function getAppUrl(req?: {
  headers?: Record<string, string | string[] | undefined>;
}): string {
  const envRaw = (process.env['APP_URL'] || '').trim().replace(/\/+$/, '');
  const envIsHttps = envRaw.startsWith('https://');

  if (
    envRaw.includes(PUBLISHED_CLOUDRUN_HOST) ||
    envRaw.includes('creatorhub-studio.ai.studio')
  ) {
    return PUBLISHED_WEB_ORIGIN;
  }

  if (req?.headers) {
    const rawHost = String(
      req.headers['x-forwarded-host'] || req.headers['host'] || '',
    )
      .split(',')[0]
      .trim();
    if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
      const hostname = rawHost.split(':')[0].toLowerCase();
      if (
        hostname === 'creatorhub-studio.ai.studio' ||
        hostname === PUBLISHED_CLOUDRUN_HOST
      ) {
        return PUBLISHED_WEB_ORIGIN;
      }
      const isInternal =
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '0.0.0.0' ||
        hostname.endsWith('.local') ||
        !hostname.includes('.');
      if (!isInternal) {
        const normalized = rawHost.replace(/:443$/, '');
        return `https://${normalized}`;
      }
    }
  }

  return envIsHttps ? envRaw : envRaw || 'http://localhost:3000';
}

export function getProviderCallbackPath(provider: SocialProvider): string {
  return `/auth/callback/${provider}`;
}

export function getProviderRedirectUri(
  provider: SocialProvider,
  baseUrl?: string,
  trailingSlash = false,
): string {
  const origin =
    baseUrl && baseUrl.startsWith('https://')
      ? baseUrl.replace(/\/+$/, '')
      : getAppUrl();
  const base = `${origin}${getProviderCallbackPath(provider)}`;
  return provider === 'tiktok' && trailingSlash ? `${base}/` : base;
}

export function getTikTokKeyDiagnostic(): {
  mode: 'sandbox' | 'production' | 'unknown' | 'unconfigured';
  prefix: string | null;
  masked: string | null;
  hasCustomRedirectEnv: boolean;
} {
  const key = cleanEnv('TIKTOK_CLIENT_KEY');
  const hasCustomRedirectEnv = false;
  if (!key) {
    return {
      mode: 'unconfigured',
      prefix: null,
      masked: null,
      hasCustomRedirectEnv,
    };
  }
  const prefix = key.slice(0, 4);
  const masked =
    key.length >= 10 ? `${key.slice(0, 4)}…${key.slice(-4)}` : `${prefix}…`;
  if (key.startsWith('sbaw') || key.startsWith('sb')) {
    return { mode: 'sandbox', prefix, masked, hasCustomRedirectEnv };
  }
  if (key.startsWith('aw')) {
    return { mode: 'production', prefix, masked, hasCustomRedirectEnv };
  }
  return { mode: 'unknown', prefix, masked, hasCustomRedirectEnv };
}

export function getInstagramAppDiagnostic(): {
  masked: string | null;
} {
  const id = cleanEnv('INSTAGRAM_APP_ID');
  if (!id) return { masked: null };
  const masked =
    id.length >= 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : `${id.slice(0, 4)}…`;
  return { masked };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(48));
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier, 'utf8').digest(),
  );
  return { codeVerifier, codeChallenge };
}

export async function createSocialOAuthState(params: {
  userId: number;
  workspaceId: number;
  provider: SocialProvider;
  codeVerifier?: string;
}): Promise<{ state: string; nonce: string }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + STATE_TTL_MS);

  // Clean up expired OAuth states opportunistically
  void db
    .delete(oauthStates)
    .where(lte(oauthStates.expiresAt, now))
    .catch(() => {});

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');

  await db.insert(oauthStates).values({
    state,
    nonceHash: sha256Hex(nonce),
    userId: params.userId,
    workspaceId: params.workspaceId,
    provider: params.provider,
    codeVerifier: params.codeVerifier ?? null,
    expiresAt,
  });

  return { state, nonce };
}

export type ConsumeOAuthStateResult =
  | { ok: true; state: PendingSocialOAuthState }
  | { ok: false; needsClientHandoff?: boolean; reason: string };

export async function consumeSocialOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  expectedProvider: SocialProvider,
  authenticatedUserId?: number,
): Promise<ConsumeOAuthStateResult> {
  if (!incomingState) {
    return {
      ok: false,
      reason: 'La plataforma no devolvió el parámetro de seguridad (state). Inténtalo de nuevo.',
    };
  }

  const [peekRow] = await db
    .select()
    .from(oauthStates)
    .where(eq(oauthStates.state, incomingState))
    .limit(1);

  if (!peekRow) {
    return {
      ok: false,
      reason: 'La sesión de conexión ya caducó o fue utilizada. Pulsa Conectar de nuevo.',
    };
  }

  if (peekRow.expiresAt.getTime() <= Date.now()) {
    void db.delete(oauthStates).where(eq(oauthStates.state, incomingState)).catch(() => {});
    return {
      ok: false,
      reason: 'La sesión de conexión caducó (máximo 10 minutos). Pulsa Conectar de nuevo.',
    };
  }

  if (peekRow.provider !== expectedProvider) {
    return {
      ok: false,
      reason: 'La respuesta OAuth no corresponde a la red social seleccionada.',
    };
  }

  const matchesSessionUser =
    typeof authenticatedUserId === 'number' &&
    authenticatedUserId === peekRow.userId;

  let matchesCookieNonce = false;
  if (cookieNonce) {
    const expectedBuf = Buffer.from(peekRow.nonceHash, 'utf8');
    const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    matchesCookieNonce =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  if (!matchesCookieNonce && !matchesSessionUser) {
    if (!cookieNonce) {
      // Keep the state row briefly so the authenticated opener tab can complete the handshake with its nonce
      return {
        ok: false,
        needsClientHandoff: true,
        reason:
          'Tu navegador bloqueó la cookie de seguridad en la ventana emergente. Cierra esta ventana y vuelve a pulsar Conectar.',
      };
    }
    return {
      ok: false,
      reason:
        'La cookie de seguridad no coincide con este intento de conexión. Cierra las ventanas abiertas y vuelve a pulsar Conectar.',
    };
  }

  const [deleted] = await db
    .delete(oauthStates)
    .where(eq(oauthStates.state, incomingState))
    .returning();

  if (!deleted) {
    return {
      ok: false,
      reason: 'La sesión de conexión ya fue procesada.',
    };
  }

  const rawVerifier = deleted.codeVerifier ?? undefined;
  return {
    ok: true,
    state: {
      nonceHash: deleted.nonceHash,
      userId: deleted.userId,
      workspaceId: deleted.workspaceId,
      provider: deleted.provider as SocialProvider,
      codeVerifier:
        rawVerifier &&
        !rawVerifier.startsWith('deposit:') &&
        !rawVerifier.startsWith('deposit_err:')
          ? rawVerifier
          : undefined,
      expiresAt: deleted.expiresAt.getTime(),
    },
  };
}

const DEPOSIT_PREFIX = 'deposit:';
const DEPOSIT_ERR_PREFIX = 'deposit_err:';

export async function depositOAuthCallbackCode(params: {
  state: string;
  provider: SocialProvider;
  code: string;
  trailingSlash: boolean;
}): Promise<boolean> {
  const [row] = await db
    .select()
    .from(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .limit(1);

  if (
    !row ||
    row.provider !== params.provider ||
    row.expiresAt.getTime() <= Date.now()
  ) {
    return false;
  }

  // Never overwrite an already deposited authorization payload
  if (
    row.codeVerifier &&
    (row.codeVerifier.startsWith(DEPOSIT_PREFIX) ||
      row.codeVerifier.startsWith(DEPOSIT_ERR_PREFIX))
  ) {
    return true;
  }

  const payload =
    DEPOSIT_PREFIX +
    JSON.stringify({
      code: params.code,
      trailingSlash: params.trailingSlash,
    });

  await db
    .update(oauthStates)
    .set({ codeVerifier: payload })
    .where(eq(oauthStates.state, params.state));

  return true;
}

export async function depositOAuthCallbackError(params: {
  state: string;
  provider: SocialProvider;
  error: string;
}): Promise<boolean> {
  const [row] = await db
    .select()
    .from(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .limit(1);

  if (
    !row ||
    row.provider !== params.provider ||
    row.expiresAt.getTime() <= Date.now()
  ) {
    return false;
  }

  const payload =
    DEPOSIT_ERR_PREFIX + JSON.stringify({ error: params.error.slice(0, 500) });

  await db
    .update(oauthStates)
    .set({ codeVerifier: payload })
    .where(eq(oauthStates.state, params.state));

  return true;
}

export type ClaimDepositedOAuthResult =
  | { status: 'pending' }
  | { status: 'missing' }
  | { status: 'expired'; reason: string }
  | { status: 'invalid'; reason: string }
  | { status: 'error'; error: string }
  | { status: 'ready'; code: string; trailingSlash: boolean };

export async function claimDepositedOAuthCode(params: {
  state: string;
  nonce: string;
  expectedProvider: SocialProvider;
  expectedUserId: number;
  expectedWorkspaceId: number;
}): Promise<ClaimDepositedOAuthResult> {
  const [row] = await db
    .select()
    .from(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .limit(1);

  if (!row) {
    return { status: 'missing' };
  }

  if (row.expiresAt.getTime() <= Date.now()) {
    void db
      .delete(oauthStates)
      .where(eq(oauthStates.state, params.state))
      .catch(() => {});
    return {
      status: 'expired',
      reason: 'La sesión de conexión caducó (máximo 10 minutos). Pulsa Conectar de nuevo.',
    };
  }

  if (
    row.provider !== params.expectedProvider ||
    row.userId !== params.expectedUserId ||
    row.workspaceId !== params.expectedWorkspaceId
  ) {
    return {
      status: 'invalid',
      reason: 'La autorización no corresponde al Workspace o usuario actual.',
    };
  }

  const expectedBuf = Buffer.from(row.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(params.nonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return {
      status: 'invalid',
      reason: 'El código de seguridad OAuth no coincide. Vuelve a pulsar Conectar.',
    };
  }

  const deposited = row.codeVerifier || '';
  if (
    !deposited.startsWith(DEPOSIT_PREFIX) &&
    !deposited.startsWith(DEPOSIT_ERR_PREFIX)
  ) {
    return { status: 'pending' };
  }

  const [deleted] = await db
    .delete(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .returning();

  if (!deleted) {
    return { status: 'missing' };
  }

  if (deposited.startsWith(DEPOSIT_ERR_PREFIX)) {
    try {
      const parsed = JSON.parse(deposited.slice(DEPOSIT_ERR_PREFIX.length)) as {
        error?: string;
      };
      return {
        status: 'error',
        error: parsed.error || 'La plataforma canceló o rechazó la autorización.',
      };
    } catch {
      return {
        status: 'error',
        error: 'La plataforma canceló o rechazó la autorización.',
      };
    }
  }

  try {
    const parsed = JSON.parse(deposited.slice(DEPOSIT_PREFIX.length)) as {
      code?: string;
      trailingSlash?: boolean;
    };
    if (!parsed.code) {
      return {
        status: 'error',
        error: 'No se recibió el código de autorización de la plataforma.',
      };
    }
    return {
      status: 'ready',
      code: parsed.code,
      trailingSlash: Boolean(parsed.trailingSlash),
    };
  } catch {
    return {
      status: 'error',
      error: 'No se pudo leer la respuesta de autorización. Pulsa Conectar de nuevo.',
    };
  }
}

export async function consumeSocialOAuthStateByClientNonce(params: {
  state: string;
  nonce: string;
  expectedProvider: SocialProvider;
  expectedUserId: number;
  expectedWorkspaceId: number;
}): Promise<ConsumeOAuthStateResult> {
  const [peekRow] = await db
    .select()
    .from(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .limit(1);

  if (!peekRow || peekRow.expiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      reason: 'La sesión de conexión caducó o ya fue utilizada. Pulsa Conectar de nuevo.',
    };
  }

  if (
    peekRow.provider !== params.expectedProvider ||
    peekRow.userId !== params.expectedUserId ||
    peekRow.workspaceId !== params.expectedWorkspaceId
  ) {
    return {
      ok: false,
      reason: 'La autorización no corresponde al Workspace o usuario actual.',
    };
  }

  const expectedBuf = Buffer.from(peekRow.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(params.nonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return {
      ok: false,
      reason: 'El código de seguridad OAuth no coincide. Vuelve a pulsar Conectar.',
    };
  }

  const [deleted] = await db
    .delete(oauthStates)
    .where(eq(oauthStates.state, params.state))
    .returning();

  if (!deleted) {
    return {
      ok: false,
      reason: 'La sesión de conexión ya fue procesada.',
    };
  }

  const rawVerifier = deleted.codeVerifier ?? undefined;
  return {
    ok: true,
    state: {
      nonceHash: deleted.nonceHash,
      userId: deleted.userId,
      workspaceId: deleted.workspaceId,
      provider: deleted.provider as SocialProvider,
      codeVerifier:
        rawVerifier &&
        !rawVerifier.startsWith(DEPOSIT_PREFIX) &&
        !rawVerifier.startsWith(DEPOSIT_ERR_PREFIX)
          ? rawVerifier
          : undefined,
      expiresAt: deleted.expiresAt.getTime(),
    },
  };
}

export function cleanEnv(name: string): string {
  const raw = process.env[name] || '';
  return raw.trim().replace(/^["']|["']$/g, '');
}

export function isProviderConfigured(provider: SocialProvider): boolean {
  switch (provider) {
    case 'youtube':
      return Boolean(
        cleanEnv('YOUTUBE_CLIENT_ID') && cleanEnv('YOUTUBE_CLIENT_SECRET'),
      );
    case 'tiktok':
      return Boolean(
        cleanEnv('TIKTOK_CLIENT_KEY') && cleanEnv('TIKTOK_CLIENT_SECRET'),
      );
    case 'instagram':
      return Boolean(
        cleanEnv('INSTAGRAM_APP_ID') && cleanEnv('INSTAGRAM_APP_SECRET'),
      );
  }
}

export function validateProviderCredentials(provider: SocialProvider): string | null {
  if (provider === 'youtube') {
    const clientId = cleanEnv('YOUTUBE_CLIENT_ID');
    if (clientId.startsWith('GOCSPX-')) {
      return 'Parece que pusiste el Secreto del cliente (GOCSPX-...) dentro de YOUTUBE_CLIENT_ID. Intercambia YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET en Settings > Secrets.';
    }
    if (!clientId.endsWith('.apps.googleusercontent.com')) {
      return 'YOUTUBE_CLIENT_ID no parece un ID de cliente de Google válido (debe terminar en .apps.googleusercontent.com). Revisa Settings > Secrets.';
    }
  }
  if (provider === 'instagram') {
    const appId = cleanEnv('INSTAGRAM_APP_ID');
    if (!/^\d{8,24}$/.test(appId)) {
      return 'INSTAGRAM_APP_ID debe ser el número de "Identificador de la app de Instagram" (solo dígitos, sin espacios ni la clave secreta). Revísalo en Settings > Secrets.';
    }
  }
  if (provider === 'tiktok') {
    const clientKey = cleanEnv('TIKTOK_CLIENT_KEY');
    if (clientKey.includes('http://') || clientKey.includes('https://') || /\s/.test(clientKey)) {
      return 'TIKTOK_CLIENT_KEY contiene espacios o una URL en lugar de tu Client Key de TikTok Developers. Revísalo en Settings > Secrets.';
    }
  }
  return null;
}

export function buildProviderAuthorizeUrl(params: {
  provider: SocialProvider;
  state: string;
  codeChallenge?: string;
  baseUrl?: string;
  trailingSlash?: boolean;
}): string {
  const redirectUri = getProviderRedirectUri(
    params.provider,
    params.baseUrl,
    Boolean(params.trailingSlash),
  );

  if (params.provider === 'youtube') {
    const clientId = cleanEnv('YOUTUBE_CLIENT_ID');
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'select_account consent',
      scope: [
        'https://www.googleapis.com/auth/youtube.readonly',
        'https://www.googleapis.com/auth/youtube.upload',
      ].join(' '),
      state: params.state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`;
  }

  if (params.provider === 'tiktok') {
    const clientKey = cleanEnv('TIKTOK_CLIENT_KEY');
    const configuredScopes = (
      cleanEnv('TIKTOK_SCOPES') || 'user.info.basic,video.upload,video.publish'
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(',');
    // TikTok Login Kit for Web v2 official format with disable_auto_auth=1 so the user always sees the consent & account screen
    const parts = [
      `client_key=${encodeURIComponent(clientKey)}`,
      `scope=${configuredScopes.split(',').map(encodeURIComponent).join(',')}`,
      `response_type=code`,
      `redirect_uri=${encodeURIComponent(redirectUri)}`,
      `state=${encodeURIComponent(params.state)}`,
      `disable_auto_auth=1`,
    ];
    return `https://www.tiktok.com/v2/auth/authorize/?${parts.join('&')}`;
  }

  // Instagram API with Instagram Login (Business Login for Instagram — direct Instagram account, no Facebook required)
  const appId = cleanEnv('INSTAGRAM_APP_ID');
  const igParts = [
    `force_reauth=true`,
    `client_id=${encodeURIComponent(appId)}`,
    `redirect_uri=${encodeURIComponent(redirectUri)}`,
    `response_type=code`,
    `scope=instagram_business_basic,instagram_business_content_publish`,
    `state=${encodeURIComponent(params.state)}`,
  ];
  return `https://www.instagram.com/oauth/authorize?${igParts.join('&')}`;
}

export interface ExchangedSocialAccount {
  externalAccountId: string;
  accountName: string;
  accountHandle: string | null;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
  scopes: string | null;
}

export async function exchangeSocialCodeAndFetchProfile(params: {
  provider: SocialProvider;
  code: string;
  codeVerifier?: string;
  baseUrl?: string;
  trailingSlash?: boolean;
}): Promise<ExchangedSocialAccount> {
  const redirectUri = getProviderRedirectUri(
    params.provider,
    params.baseUrl,
    Boolean(params.trailingSlash),
  );

  if (params.provider === 'youtube') {
    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: cleanEnv('YOUTUBE_CLIENT_ID'),
        client_secret: cleanEnv('YOUTUBE_CLIENT_SECRET'),
        code: params.code,
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error_description?: string;
      error?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(
        tokenData.error_description ||
          tokenData.error ||
          'No se pudo intercambiar el token de YouTube.',
      );
    }

    const channelResp = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      },
    );
    const channelJson = (await channelResp.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
        };
      }>;
    };

    const channel = channelJson.items?.[0];
    if (!channel) {
      throw new Error('No se encontró un canal de YouTube asociado a esta cuenta de Google.');
    }

    return {
      externalAccountId: channel.id,
      accountName: channel.snippet?.title || 'Canal de YouTube',
      accountHandle: channel.snippet?.customUrl || null,
      avatarUrl:
        channel.snippet?.thumbnails?.medium?.url ||
        channel.snippet?.thumbnails?.default?.url ||
        null,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token ?? null,
      tokenExpiresAt: tokenData.expires_in
        ? new Date(Date.now() + tokenData.expires_in * 1000)
        : null,
      scopes: tokenData.scope ?? null,
    };
  }

  if (params.provider === 'tiktok') {
    let cleanCode = params.code.trim();
    if (/%[0-9A-Fa-f]{2}/.test(cleanCode)) {
      try {
        cleanCode = decodeURIComponent(cleanCode);
      } catch {
        // Keep original code if percent sequence is not valid URI encoding
      }
    }

    const body = new URLSearchParams({
      client_key: cleanEnv('TIKTOK_CLIENT_KEY'),
      client_secret: cleanEnv('TIKTOK_CLIENT_SECRET'),
      code: cleanCode,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });

    const tokenResp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-cache',
      },
      body,
      signal: AbortSignal.timeout(12000),
    });

    const rawTokenText = await tokenResp.text().catch(() => '');
    let tokenData: {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      open_id?: string;
      scope?: string;
      error_description?: string;
      error?: string;
      message?: string;
      data?: {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        open_id?: string;
        scope?: string;
        description?: string;
        error_code?: number;
      };
    } = {};
    if (rawTokenText) {
      try {
        tokenData = JSON.parse(rawTokenText) as typeof tokenData;
      } catch {
        // Leave tokenData empty; rawTokenText will inform error message below
      }
    }

    const resolvedAccessToken =
      tokenData.access_token || tokenData.data?.access_token;
    const resolvedRefreshToken =
      tokenData.refresh_token ?? tokenData.data?.refresh_token ?? null;
    const resolvedExpiresIn =
      tokenData.expires_in ?? tokenData.data?.expires_in;
    const resolvedOpenId =
      tokenData.open_id || tokenData.data?.open_id;
    const resolvedScope =
      tokenData.scope ?? tokenData.data?.scope ?? null;

    if (!tokenResp.ok || !resolvedAccessToken) {
      const codePrefix = tokenData.error ? `[${tokenData.error}] ` : '';
      const detail =
        tokenData.error_description ||
        tokenData.data?.description ||
        tokenData.message ||
        (rawTokenText ? `Respuesta TikTok (${tokenResp.status}): ${rawTokenText.slice(0, 180)}` : '') ||
        'No se pudo intercambiar el token de TikTok. Verifica TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET y que la Redirect URI coincida exactamente.';
      throw new Error(`${codePrefix}${detail}`);
    }

    let user:
      | {
          open_id?: string;
          display_name?: string;
          username?: string;
          avatar_url?: string;
        }
      | undefined;

    try {
      const profileResp = await fetch(
        'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url',
        {
          headers: { Authorization: `Bearer ${resolvedAccessToken}` },
          signal: AbortSignal.timeout(10000),
        },
      );
      const profileJson = (await profileResp.json().catch(() => ({}))) as {
        data?: {
          user?: {
            open_id?: string;
            display_name?: string;
            username?: string;
            avatar_url?: string;
          };
        };
      };
      user = profileJson.data?.user;
    } catch (profileErr) {
      console.warn('TikTok user/info fetch skipped, using open_id fallback:', profileErr);
    }

    return {
      externalAccountId: user?.open_id || resolvedOpenId || 'tiktok-account',
      accountName: user?.display_name || user?.username || 'Cuenta de TikTok',
      accountHandle: user?.username ? `@${user.username}` : null,
      avatarUrl: user?.avatar_url || null,
      accessToken: resolvedAccessToken,
      refreshToken: resolvedRefreshToken,
      tokenExpiresAt: resolvedExpiresIn
        ? new Date(Date.now() + resolvedExpiresIn * 1000)
        : null,
      scopes: resolvedScope,
    };
  }

  // Instagram API with Instagram Login (direct Instagram Professional account, no Facebook Page required)
  const cleanCode = params.code.replace(/#_$/, '').trim();
  const appId = cleanEnv('INSTAGRAM_APP_ID');
  const appSecret = cleanEnv('INSTAGRAM_APP_SECRET');

  const tokenResp = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      code: cleanCode,
    }),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as {
    access_token?: string;
    user_id?: string | number;
    permissions?: string;
    data?: Array<{
      access_token?: string;
      user_id?: string | number;
      permissions?: string;
    }>;
    error_message?: string;
    error?: { message?: string };
  };

  const tokenEntry = tokenData.data?.[0] ?? tokenData;
  const shortLivedToken = tokenEntry.access_token;
  const tokenUserId = tokenEntry.user_id ? String(tokenEntry.user_id) : '';

  if (!tokenResp.ok || !shortLivedToken) {
    throw new Error(
      tokenData.error_message ||
        tokenData.error?.message ||
        'No se pudo intercambiar el token de Instagram. Verifica que INSTAGRAM_APP_ID e INSTAGRAM_APP_SECRET correspondan a "Configuración de la API con inicio de sesión de Instagram" en Meta Developers.',
    );
  }

  // Upgrade short-lived token (1h) to long-lived token (60 days)
  let finalAccessToken = shortLivedToken;
  let expiresInSeconds = 3600;
  try {
    const exchangeQuery = new URLSearchParams({
      grant_type: 'ig_exchange_token',
      client_secret: appSecret,
      access_token: shortLivedToken,
    });
    const longResp = await fetch(
      `https://graph.instagram.com/access_token?${exchangeQuery.toString()}`,
    );
    const longJson = (await longResp.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (longResp.ok && longJson.access_token) {
      finalAccessToken = longJson.access_token;
      if (typeof longJson.expires_in === 'number' && longJson.expires_in > 0) {
        expiresInSeconds = longJson.expires_in;
      }
    }
  } catch (err) {
    console.warn('Instagram long-lived token exchange skipped:', err);
  }

  // Fetch Instagram Professional profile directly via graph.instagram.com
  const profileResp = await fetch(
    `https://graph.instagram.com/v22.0/me?fields=user_id,username,name,profile_picture_url,account_type&access_token=${encodeURIComponent(finalAccessToken)}`,
  );
  const profileJson = (await profileResp.json().catch(() => ({}))) as {
    id?: string;
    user_id?: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    error?: { message?: string };
  };

  if (!profileResp.ok) {
    throw new Error(
      profileJson.error?.message ||
        'No se pudo leer tu perfil de Instagram. Asegúrate de que tu cuenta sea profesional (Creador o Empresa).',
    );
  }

  const igAccountId = String(profileJson.user_id || profileJson.id || tokenUserId);
  if (!igAccountId) {
    throw new Error('Instagram no devolvió el identificador de la cuenta.');
  }

  return {
    externalAccountId: igAccountId,
    accountName: profileJson.name || profileJson.username || 'Cuenta de Instagram',
    accountHandle: profileJson.username ? `@${profileJson.username}` : null,
    avatarUrl: profileJson.profile_picture_url || null,
    accessToken: finalAccessToken,
    refreshToken: null,
    tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    scopes:
      tokenEntry.permissions ||
      'instagram_business_basic,instagram_business_content_publish',
  };
}

export async function verifyAndExchangeInstagramDirectToken(
  rawToken: string,
  optionalIgAccountId?: string,
): Promise<ExchangedSocialAccount> {
  const cleaned = rawToken
    .replace(/^Bearer\s+/i, '')
    .replace(/^access_token=/i, '')
    .replace(/[\r\n\t]+/g, '')
    .trim()
    .replace(/^["']|["']$/g, '');

  if (/^\d{8,25}$/.test(cleaned)) {
    throw new Error(
      'Has pegado el ID numérico de la cuenta, no el token. Pulsa el botón "Generar identificador" a la derecha de tu cuenta en el Paso 2 y copia el token largo (empieza por IGAA... o EAA...).',
    );
  }

  if (!cleaned || cleaned.length < 24 || /\s/.test(cleaned)) {
    throw new Error(
      'El token de Instagram no parece válido. Pulsa "Generar identificador" en el Paso 2 de Meta Developers y copia el token completo (empieza por IGAA... o EAA...).',
    );
  }

  const explicitIgId =
    typeof optionalIgAccountId === 'string' && /^\d{5,32}$/.test(optionalIgAccountId.trim())
      ? optionalIgAccountId.trim()
      : '';

  const appId = cleanEnv('INSTAGRAM_APP_ID');
  const appSecret = cleanEnv('INSTAGRAM_APP_SECRET');
  const looksLikeFbGraphToken = cleaned.startsWith('EAA');
  const looksLikeIgToken = /^IG/i.test(cleaned);

  // Helper: verify via graph.instagram.com (IGAA... / IGQ... tokens)
  const tryInstagramGraph = async (): Promise<{
    account: ExchangedSocialAccount | null;
    errorMessage?: string;
  }> => {
    let token = cleaned;
    let expiresInSeconds = 60 * 24 * 3600;

    if (appSecret && !looksLikeFbGraphToken) {
      try {
        const exchangeQuery = new URLSearchParams({
          grant_type: 'ig_exchange_token',
          client_secret: appSecret,
          access_token: cleaned,
        });
        const longResp = await fetch(
          `https://graph.instagram.com/access_token?${exchangeQuery.toString()}`,
        );
        const longJson = (await longResp.json().catch(() => ({}))) as {
          access_token?: string;
          expires_in?: number;
        };
        if (longResp.ok && longJson.access_token) {
          token = longJson.access_token;
          if (typeof longJson.expires_in === 'number' && longJson.expires_in > 0) {
            expiresInSeconds = longJson.expires_in;
          }
        }
      } catch {
        // Keep original token
      }
    }

    const candidateUrls = [
      `https://graph.instagram.com/v22.0/me?fields=user_id,username,name,profile_picture_url&access_token=${encodeURIComponent(token)}`,
      `https://graph.instagram.com/me?fields=user_id,username,name,profile_picture_url&access_token=${encodeURIComponent(token)}`,
      `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(token)}`,
    ];

    let lastError: string | undefined;
    for (const url of candidateUrls) {
      const profileResp = await fetch(url);
      const profileJson = (await profileResp.json().catch(() => ({}))) as {
        id?: string;
        user_id?: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
        error?: { message?: string };
      };

      if (profileResp.ok) {
        const igAccountId = String(
          explicitIgId || profileJson.user_id || profileJson.id || '',
        );
        if (igAccountId) {
          return {
            account: {
              externalAccountId: igAccountId,
              accountName:
                profileJson.name || profileJson.username || 'Cuenta de Instagram',
              accountHandle: profileJson.username ? `@${profileJson.username}` : null,
              avatarUrl: profileJson.profile_picture_url || null,
              accessToken: token,
              refreshToken: null,
              tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
              scopes: 'instagram_business_basic,instagram_business_content_publish',
            },
          };
        }
      } else if (profileJson.error?.message) {
        lastError = profileJson.error.message;
      }
    }

    return { account: null, errorMessage: lastError };
  };

  // Helper: verify via graph.facebook.com (Meta Unified Login EAA... tokens)
  const tryFacebookGraph = async (): Promise<{
    account: ExchangedSocialAccount | null;
    errorMessage?: string;
  }> => {
    let token = cleaned;
    let expiresInSeconds = 60 * 24 * 3600;

    if (appId && appSecret) {
      try {
        const exchangeQuery = new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: cleaned,
        });
        const longResp = await fetch(
          `https://graph.facebook.com/v22.0/oauth/access_token?${exchangeQuery.toString()}`,
        );
        const longJson = (await longResp.json().catch(() => ({}))) as {
          access_token?: string;
          expires_in?: number;
        };
        if (longResp.ok && longJson.access_token) {
          token = longJson.access_token;
          if (typeof longJson.expires_in === 'number' && longJson.expires_in > 0) {
            expiresInSeconds = longJson.expires_in;
          }
        }
      } catch {
        // Keep original token
      }
    }

    type IgProfileObj = {
      id?: string;
      username?: string;
      name?: string;
      profile_picture_url?: string;
    };

    const buildAccount = (ig: IgProfileObj): ExchangedSocialAccount => ({
      externalAccountId: String(ig.id),
      accountName: ig.name || ig.username || 'Cuenta de Instagram',
      accountHandle: ig.username ? `@${ig.username}` : null,
      avatarUrl: ig.profile_picture_url || null,
      accessToken: token,
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      scopes: 'instagram_basic,instagram_content_publish',
    });

    // 0) If user passed the numeric Instagram Account ID from Step 2 (e.g. 178414...), query it directly first
    if (explicitIgId) {
      const directResp = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(explicitIgId)}?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(token)}`,
      );
      const directJson = (await directResp.json().catch(() => ({}))) as IgProfileObj & {
        error?: { message?: string };
      };
      if (directResp.ok && directJson.id) {
        return { account: buildAccount(directJson) };
      }
    }

    // 1) Check connected Facebook Pages -> instagram_business_account / connected_instagram_account
    const pagesResp = await fetch(
      `https://graph.facebook.com/v22.0/me/accounts?fields=id,name,instagram_business_account{id,username,name,profile_picture_url},connected_instagram_account{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(token)}`,
    );
    const pagesJson = (await pagesResp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        name?: string;
        instagram_business_account?: IgProfileObj;
        connected_instagram_account?: IgProfileObj;
      }>;
      error?: { message?: string };
    };

    if (pagesResp.ok && Array.isArray(pagesJson.data)) {
      for (const p of pagesJson.data) {
        const ig = p.instagram_business_account ?? p.connected_instagram_account;
        if (ig?.id) {
          return { account: buildAccount(ig) };
        }
      }
    }

    // 2) Check debug_token granular_scopes target_ids (Unified Login direct IG assets without FB Page)
    if (appId && appSecret) {
      try {
        const debugResp = await fetch(
          `https://graph.facebook.com/v22.0/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`,
        );
        const debugJson = (await debugResp.json().catch(() => ({}))) as {
          data?: {
            granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
          };
        };
        const scopes = debugJson.data?.granular_scopes ?? [];
        const igTargetIds = new Set<string>();
        for (const s of scopes) {
          if (s.scope?.includes('instagram') && Array.isArray(s.target_ids)) {
            for (const tid of s.target_ids) igTargetIds.add(String(tid));
          }
        }
        for (const tid of igTargetIds) {
          const igResp = await fetch(
            `https://graph.facebook.com/v22.0/${encodeURIComponent(tid)}?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(token)}`,
          );
          const igJson = (await igResp.json().catch(() => ({}))) as IgProfileObj & {
            error?: { message?: string };
          };
          if (igResp.ok && igJson.id) {
            return { account: buildAccount(igJson) };
          }
        }
      } catch {
        // Continue to /me fallback
      }
    }

    // 3) Check /me directly (some Unified Login tokens resolve the IG node directly on /me)
    const meResp = await fetch(
      `https://graph.facebook.com/v22.0/me?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(token)}`,
    );
    const meJson = (await meResp.json().catch(() => ({}))) as IgProfileObj & {
      error?: { message?: string };
    };
    if (meResp.ok && meJson.id) {
      return { account: buildAccount(meJson) };
    }

    // 4) Verify if token itself is valid for Facebook User so we can ask for the numeric IG ID cleanly
    const fbUserResp = await fetch(
      `https://graph.facebook.com/v22.0/me?fields=id,name&access_token=${encodeURIComponent(token)}`,
    );
    if (fbUserResp.ok) {
      return {
        account: null,
        errorMessage:
          'El token de Meta es válido, pero no devolvió automáticamente la cuenta de Instagram. Pega también el ID numérico de tu cuenta (ej. 178414...) en el campo "ID de cuenta (opcional)" y vuelve a pulsar Conectar.',
      };
    }

    return {
      account: null,
      errorMessage:
        pagesJson.error?.message ||
        meJson.error?.message ||
        'Meta rechazó ese identificador. Pulsa "Generar identificador" en el Paso 2 y copia el token completo.',
    };
  };

  if (looksLikeIgToken) {
    const igResult = await tryInstagramGraph();
    if (igResult.account) return igResult.account;
    throw new Error(
      igResult.errorMessage ||
        'Instagram rechazó ese token. Pulsa "Generar identificador" en el Paso 2 de Meta Developers y copia el token completo.',
    );
  }

  if (looksLikeFbGraphToken) {
    const fbResult = await tryFacebookGraph();
    if (fbResult.account) return fbResult.account;
    throw new Error(
      fbResult.errorMessage ||
        'Meta rechazó ese identificador. Pulsa "Generar identificador" en el Paso 2 de Meta Developers y copia el token completo.',
    );
  }

  // Unknown prefix: try Instagram Graph first, then Facebook Graph
  const igResult = await tryInstagramGraph();
  if (igResult.account) return igResult.account;
  const fbResult = await tryFacebookGraph();
  if (fbResult.account) return fbResult.account;
  throw new Error(
    igResult.errorMessage ||
      fbResult.errorMessage ||
      'Instagram rechazó ese token. Pulsa "Generar identificador" en el Paso 2 de Meta Developers y copia el token completo.',
  );
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthClientHandoffHtml(
  provider: SocialProvider,
  code: string,
  state: string,
  trailingSlash = false,
): string {
  const payload = {
    type: 'OAUTH_CALLBACK_HANDOFF',
    provider,
    code,
    state,
    trailingSlash,
  };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeStateJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const providerLabel =
    provider === 'tiktok'
      ? 'TikTok'
      : provider === 'youtube'
        ? 'YouTube'
        : 'Instagram';
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CreatorHub Studio · Conectando ${providerLabel}</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #09090b; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .card { max-width: 440px; width: 100%; background: #111115; border: 1px solid #27272a; border-radius: 14px; padding: 24px; box-sizing: border-box; }
      h1 { margin: 0 0 10px 0; font-size: 18px; color: #f97316; }
      h1.ok { color: #34d399; }
      h1.err { color: #f87171; }
      p { margin: 0; line-height: 1.5; font-size: 14px; color: #d4d4d8; word-break: break-word; }
      .hint { margin-top: 10px; font-size: 12px; color: #a1a1aa; }
      button { margin-top: 18px; padding: 10px 18px; border-radius: 8px; background: #f97316; color: #09090b; border: none; font-weight: 600; font-size: 13px; cursor: pointer; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1 id="title">Autorización recibida de ${providerLabel}</h1>
      <p id="detail">Sincronizando con tu pestaña principal de CreatorHub Studio...</p>
      <p id="hint" class="hint">Si estás en el móvil, vuelve a tu pestaña de CreatorHub Studio para terminar en 1 segundo.</p>
      <button type="button" onclick="window.close()">Cerrar ventana</button>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        var stateVal = ${safeStateJson};
        var titleEl = document.getElementById('title');
        var detailEl = document.getElementById('detail');
        var hintEl = document.getElementById('hint');
        try {
          if (window.opener) {
            window.opener.postMessage(msg, window.location.origin);
          }
        } catch (e) {}

        var checks = 0;
        var timer = setInterval(function () {
          checks += 1;
          if (checks > 35) {
            clearInterval(timer);
            return;
          }
          fetch('/api/oauth/handoff-status?state=' + encodeURIComponent(stateVal))
            .then(function (r) { return r.json(); })
            .then(function (data) {
              if (!data || !data.status || data.status === 'pending') return;
              clearInterval(timer);
              if (data.status === 'connected') {
                titleEl.className = 'ok';
                titleEl.textContent = '¡Cuenta de ${providerLabel} conectada!';
                detailEl.textContent = 'Tu cuenta ya está vinculada en CreatorHub Studio. Puedes cerrar esta ventana.';
                hintEl.textContent = '';
                try { window.close(); } catch (e) {}
              } else if (data.status === 'error') {
                titleEl.className = 'err';
                titleEl.textContent = 'No se pudo completar la conexión';
                detailEl.textContent = data.error || 'Error al intercambiar el token con ${providerLabel}.';
                hintEl.textContent = 'Revisa el error de arriba, cierra esta ventana y corrígelo en CreatorHub Studio.';
              }
            })
            .catch(function () {});
        }, 900);
      })();
    </script>
  </body>
</html>`;
}

export function renderOAuthDirectConnectHtml(params: {
  provider: SocialProvider;
  userEmail: string;
  workspaces: Array<{
    id: number;
    name: string;
    connectedAccountName?: string | null;
  }>;
  csrfToken: string;
  isConfigured: boolean;
  notice?: string;
  errorMessage?: string;
}): string {
  const providerLabel =
    params.provider === 'tiktok'
      ? 'TikTok'
      : params.provider === 'youtube'
        ? 'YouTube'
        : 'Instagram';
  const safeEmail = escapeHtmlText(params.userEmail);
  const safeCsrf = escapeHtmlText(params.csrfToken);
  const safeNotice = params.notice ? escapeHtmlText(params.notice) : '';
  const safeError = params.errorMessage
    ? escapeHtmlText(params.errorMessage)
    : '';
  const optionsHtml = params.workspaces
    .map((ws) => {
      const suffix = ws.connectedAccountName
        ? ` (conectada: ${ws.connectedAccountName})`
        : '';
      return `<option value="${ws.id}">${escapeHtmlText(`${ws.name}${suffix}`)}</option>`;
    })
    .join('');

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CreatorHub Studio · Conectar ${providerLabel}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #09090b; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
      .card { max-width: 440px; width: 100%; background: #111115; border: 1px solid #27272a; border-radius: 14px; padding: 24px; box-sizing: border-box; text-align: left; }
      .brand { font-size: 12px; font-weight: 600; color: #f97316; letter-spacing: 0.04em; text-transform: uppercase; margin-bottom: 6px; }
      h1 { margin: 0 0 6px 0; font-size: 20px; color: #fafafa; }
      .sub { margin: 0 0 18px 0; font-size: 13px; color: #a1a1aa; line-height: 1.45; }
      .alert-err { margin-bottom: 16px; padding: 12px; border-radius: 8px; background: rgba(127, 29, 29, 0.35); border: 1px solid rgba(185, 28, 28, 0.7); color: #fecaca; font-size: 13px; line-height: 1.45; word-break: break-word; }
      .alert-info { margin-bottom: 16px; padding: 10px 12px; border-radius: 8px; background: rgba(249, 115, 22, 0.1); border: 1px solid rgba(249, 115, 22, 0.35); color: #fed7aa; font-size: 12.5px; line-height: 1.45; }
      label { display: block; font-size: 12px; font-weight: 500; color: #d4d4d8; margin-bottom: 6px; }
      select { width: 100%; padding: 10px 12px; border-radius: 8px; background: #09090b; border: 1px solid #3f3f46; color: #f4f4f5; font-size: 14px; margin-bottom: 16px; box-sizing: border-box; }
      .actions { display: flex; flex-direction: column; gap: 10px; }
      button.primary { width: 100%; padding: 12px 18px; border-radius: 8px; background: #f97316; color: #09090b; font-weight: 700; font-size: 14px; border: none; cursor: pointer; }
      button.primary:hover { background: #ea580c; }
      button.primary:disabled { opacity: 0.5; cursor: not-allowed; }
      button.secondary { width: 100%; padding: 10px 16px; border-radius: 8px; background: #18181f; color: #d4d4d8; font-weight: 500; font-size: 13px; border: 1px solid #27272a; cursor: pointer; }
      button.secondary:hover { background: #27272a; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="brand">CreatorHub Studio</div>
      <h1>Conectar ${providerLabel}</h1>
      <p class="sub">Sesión activa: <strong>${safeEmail}</strong>. Elige el Workspace donde quieres vincular esta cuenta.</p>
      ${safeError ? `<div class="alert-err">${safeError}</div>` : ''}
      ${safeNotice ? `<div class="alert-info">${safeNotice}</div>` : ''}
      ${
        params.workspaces.length === 0
          ? `<div class="alert-err">No tienes ningún Workspace creado todavía. Crea uno en CreatorHub Studio primero.</div>`
          : `<form method="POST" action="/auth/callback/${params.provider}/connect">
        <input type="hidden" name="csrf" value="${safeCsrf}" />
        <label for="workspaceId">Workspace de destino</label>
        <select id="workspaceId" name="workspaceId" required>${optionsHtml}</select>
        <div class="actions">
          <button type="submit" class="primary" ${params.isConfigured ? '' : 'disabled'}>Conectar ${providerLabel}</button>
          <button type="button" class="secondary" onclick="window.close()">Cerrar ventana</button>
        </div>
      </form>`
      }
    </div>
  </body>
</html>`;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider: SocialProvider,
  errorMessage?: string,
  extra?: {
    workspaceName?: string;
    accountName?: string;
    connectAgainPath?: string;
  },
): string {
  const providerLabel =
    provider === 'tiktok'
      ? 'TikTok'
      : provider === 'youtube'
        ? 'YouTube'
        : 'Instagram';
  const safeError = errorMessage || 'Error de autenticación';
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider,
        error: safeError,
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusTitle = success
    ? `¡Cuenta de ${providerLabel} conectada!`
    : 'No se pudo completar la conexión';
  const statusDetail = success
    ? extra?.workspaceName && extra?.accountName
      ? `La cuenta ${escapeHtmlText(extra.accountName)} ya está vinculada al Workspace "${escapeHtmlText(extra.workspaceName)}" en todos tus dispositivos.`
      : 'Tu cuenta ya está vinculada en CreatorHub Studio. Puedes cerrar esta ventana.'
    : escapeHtmlText(safeError);
  const retryHref = extra?.connectAgainPath
    ? escapeHtmlText(extra.connectAgainPath)
    : '';

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CreatorHub Studio · Conexión</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #09090b; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .card { max-width: 440px; width: 100%; background: #111115; border: 1px solid #27272a; border-radius: 14px; padding: 24px; box-sizing: border-box; }
      h1 { margin: 0 0 10px 0; font-size: 19px; color: ${success ? '#34d399' : '#f87171'}; }
      p { margin: 0; line-height: 1.5; font-size: 14px; color: #d4d4d8; word-break: break-word; }
      .actions { margin-top: 20px; display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }
      a.btn-primary, button.btn-primary { display: inline-block; padding: 10px 18px; border-radius: 8px; background: #f97316; color: #09090b; font-weight: 700; font-size: 13px; border: none; cursor: pointer; text-decoration: none; }
      a.btn-primary:hover, button.btn-primary:hover { background: #ea580c; }
      button.btn-secondary { display: inline-block; padding: 10px 18px; border-radius: 8px; background: #18181f; color: #e4e4e7; font-weight: 500; font-size: 13px; border: 1px solid #27272a; cursor: pointer; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${statusTitle}</h1>
      <p>${statusDetail}</p>
      <div class="actions">
        ${
          retryHref
            ? `<a class="btn-primary" href="${retryHref}">${success ? `Conectar otra cuenta de ${providerLabel}` : `Conectar ${providerLabel}`}</a>`
            : ''
        }
        <button type="button" class="${retryHref ? 'btn-secondary' : 'btn-primary'}" onclick="window.close()">Cerrar ventana</button>
      </div>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener) {
            window.opener.postMessage(msg, window.location.origin);
          }
        } catch (e) {}
      })();
    </script>
  </body>
</html>`;
}
