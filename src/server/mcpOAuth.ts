import crypto from 'node:crypto';
import { and, desc, eq, lte, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  mcpOAuthClients,
  mcpOAuthCodes,
  mcpOAuthTokens,
} from '../db/schema.ts';
import { getAppUrl } from './oauthHelpers.ts';
import type { McpOAuthSessionDTO } from '../types.ts';

const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidOAuthRedirectUri(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.hash) return false;
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getProtectedResourceMetadata() {
  const baseUrl = getAppUrl();
  return {
    resource: `${baseUrl}/mcp`,
    authorization_servers: [baseUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp:tools', 'openid', 'profile', 'email'],
    resource_name: 'CreatorHub Studio MCP',
    resource_documentation: `${baseUrl}/terms`,
  };
}

export function getAuthorizationServerMetadata() {
  const baseUrl = getAppUrl();
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['mcp:tools', 'openid', 'profile', 'email'],
    service_documentation: `${baseUrl}/terms`,
  };
}

export function buildMcpWwwAuthenticateHeader(error?: string): string {
  const baseUrl = getAppUrl();
  const parts = [
    'Bearer realm="CreatorHub Studio MCP"',
    `resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
    'scope="mcp:tools"',
  ];
  if (error) {
    parts.push(`error="${error}"`);
  }
  return parts.join(', ');
}

export async function registerDynamicMcpOAuthClient(params: {
  clientName?: unknown;
  redirectUris?: unknown;
  tokenEndpointAuthMethod?: unknown;
}) {
  const rawUris = Array.isArray(params.redirectUris) ? params.redirectUris : [];
  const validUris = rawUris
    .filter((u): u is string => typeof u === 'string' && isValidOAuthRedirectUri(u.trim()))
    .map((u) => u.trim());

  if (validUris.length === 0 || validUris.length > 10) {
    throw new Error('Debes proporcionar entre 1 y 10 redirect_uris HTTPS válidas.');
  }

  const clientName =
    typeof params.clientName === 'string' && params.clientName.trim().length > 0
      ? params.clientName.trim().slice(0, 80)
      : 'ChatGPT MCP Client';

  const requestedMethod =
    typeof params.tokenEndpointAuthMethod === 'string'
      ? params.tokenEndpointAuthMethod
      : 'none';
  const tokenEndpointAuthMethod =
    requestedMethod === 'client_secret_post' ||
    requestedMethod === 'client_secret_basic'
      ? requestedMethod
      : 'none';

  const clientId = `chs_client_${crypto.randomBytes(16).toString('hex')}`;
  const clientSecret =
    tokenEndpointAuthMethod === 'none'
      ? null
      : `chs_sec_${crypto.randomBytes(24).toString('base64url')}`;

  await db.insert(mcpOAuthClients).values({
    clientId,
    clientSecretHash: clientSecret ? sha256Hex(clientSecret) : null,
    clientName,
    redirectUrisJson: JSON.stringify(validUris),
    tokenEndpointAuthMethod,
  });

  const issuedAt = Math.floor(Date.now() / 1000);
  const response: Record<string, unknown> = {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: validUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: tokenEndpointAuthMethod,
    client_id_issued_at: issuedAt,
  };
  if (clientSecret) {
    response['client_secret'] = clientSecret;
    response['client_secret_expires_at'] = 0;
  }
  return response;
}

export async function lookupMcpOAuthClient(clientId: string): Promise<{
  clientId: string;
  clientName: string;
  redirectUris: string[];
  clientSecretHash: string | null;
  tokenEndpointAuthMethod: string;
} | null> {
  if (!clientId || clientId.length > 256) return null;
  const [row] = await db
    .select()
    .from(mcpOAuthClients)
    .where(eq(mcpOAuthClients.clientId, clientId))
    .limit(1);

  if (!row) return null;

  let redirectUris: string[] = [];
  try {
    const parsed = JSON.parse(row.redirectUrisJson) as unknown;
    if (Array.isArray(parsed)) {
      redirectUris = parsed.filter((u): u is string => typeof u === 'string');
    }
  } catch {
    redirectUris = [];
  }

  return {
    clientId: row.clientId,
    clientName: row.clientName,
    redirectUris,
    clientSecretHash: row.clientSecretHash,
    tokenEndpointAuthMethod: row.tokenEndpointAuthMethod,
  };
}

export async function validateAuthorizeRequest(params: {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
}): Promise<
  | {
      ok: true;
      client: {
        clientId: string;
        clientName: string;
        redirectUri: string;
      };
    }
  | { ok: false; error: string }
> {
  if (params.responseType !== 'code') {
    return { ok: false, error: 'Solo se admite response_type=code (OAuth 2.1).' };
  }
  if (!params.codeChallenge || params.codeChallenge.length < 32 || params.codeChallenge.length > 128) {
    return { ok: false, error: 'Falta el parámetro PKCE code_challenge válido.' };
  }
  if (params.codeChallengeMethod && params.codeChallengeMethod !== 'S256') {
    return { ok: false, error: 'Solo se admite PKCE code_challenge_method=S256.' };
  }
  const client = await lookupMcpOAuthClient(params.clientId);
  if (!client) {
    return {
      ok: false,
      error: 'Cliente OAuth no registrado. Vuelve a iniciar la conexión desde ChatGPT.',
    };
  }
  if (!client.redirectUris.includes(params.redirectUri)) {
    return {
      ok: false,
      error: 'La redirect_uri no coincide con las registradas para este cliente.',
    };
  }
  return {
    ok: true,
    client: {
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri: params.redirectUri,
    },
  };
}

export async function issueMcpAuthorizationCode(params: {
  userId: number;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope?: string;
  resource?: string | null;
}): Promise<string> {
  const now = new Date();
  void db
    .delete(mcpOAuthCodes)
    .where(lte(mcpOAuthCodes.expiresAt, now))
    .catch(() => {});

  const code = `chs_code_${crypto.randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(now.getTime() + AUTH_CODE_TTL_MS);

  await db.insert(mcpOAuthCodes).values({
    codeHash: sha256Hex(code),
    clientId: params.clientId,
    userId: params.userId,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: 'S256',
    scope: (params.scope || 'mcp:tools').slice(0, 200),
    resource: params.resource ? params.resource.slice(0, 300) : null,
    expiresAt,
  });

  return code;
}

function verifyClientSecretIfRequired(
  client: { clientSecretHash: string | null },
  providedSecret: string | undefined,
): boolean {
  if (!client.clientSecretHash) return true;
  if (!providedSecret) return false;
  return constantTimeEquals(client.clientSecretHash, sha256Hex(providedSecret));
}

export async function exchangeMcpAuthorizationCode(params: {
  code: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<
  | {
      ok: true;
      tokenResponse: {
        access_token: string;
        token_type: 'Bearer';
        expires_in: number;
        refresh_token: string;
        scope: string;
      };
    }
  | { ok: false; error: string; errorDescription: string }
> {
  const client = await lookupMcpOAuthClient(params.clientId);
  if (!client) {
    return {
      ok: false,
      error: 'invalid_client',
      errorDescription: 'Unknown OAuth client_id.',
    };
  }

  if (!verifyClientSecretIfRequired(client, params.clientSecret)) {
    return {
      ok: false,
      error: 'invalid_client',
      errorDescription: 'Invalid client_secret.',
    };
  }

  // Atomically consume single-use authorization code
  const [codeRow] = await db
    .delete(mcpOAuthCodes)
    .where(eq(mcpOAuthCodes.codeHash, sha256Hex(params.code)))
    .returning();

  if (!codeRow || codeRow.expiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Authorization code is invalid or expired.',
    };
  }

  if (codeRow.clientId !== params.clientId || codeRow.redirectUri !== params.redirectUri) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Authorization code client_id or redirect_uri mismatch.',
    };
  }

  if (!params.codeVerifier) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Missing PKCE code_verifier.',
    };
  }

  const computedChallenge = sha256Base64Url(params.codeVerifier);
  if (!constantTimeEquals(computedChallenge, codeRow.codeChallenge)) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Invalid PKCE code_verifier.',
    };
  }

  const accessToken = `chs_oat_${crypto.randomBytes(32).toString('base64url')}`;
  const refreshToken = `chs_ort_${crypto.randomBytes(32).toString('base64url')}`;
  const now = Date.now();

  await db.insert(mcpOAuthTokens).values({
    clientId: client.clientId,
    clientName: client.clientName,
    userId: codeRow.userId,
    accessTokenHash: sha256Hex(accessToken),
    refreshTokenHash: sha256Hex(refreshToken),
    scope: codeRow.scope,
    resource: codeRow.resource,
    expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
    refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  return {
    ok: true,
    tokenResponse: {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: codeRow.scope,
    },
  };
}

export async function refreshMcpOAuthToken(params: {
  refreshToken: string;
  clientId?: string;
  clientSecret?: string;
}): Promise<
  | {
      ok: true;
      tokenResponse: {
        access_token: string;
        token_type: 'Bearer';
        expires_in: number;
        refresh_token: string;
        scope: string;
      };
    }
  | { ok: false; error: string; errorDescription: string }
> {
  const [existing] = await db
    .select()
    .from(mcpOAuthTokens)
    .where(eq(mcpOAuthTokens.refreshTokenHash, sha256Hex(params.refreshToken)))
    .limit(1);

  if (!existing || existing.refreshExpiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Refresh token is invalid or expired.',
    };
  }

  if (params.clientId && existing.clientId !== params.clientId) {
    return {
      ok: false,
      error: 'invalid_grant',
      errorDescription: 'Refresh token client_id mismatch.',
    };
  }

  const client = await lookupMcpOAuthClient(existing.clientId);
  if (client && !verifyClientSecretIfRequired(client, params.clientSecret)) {
    return {
      ok: false,
      error: 'invalid_client',
      errorDescription: 'Invalid client_secret.',
    };
  }

  const nextAccess = `chs_oat_${crypto.randomBytes(32).toString('base64url')}`;
  const nextRefresh = `chs_ort_${crypto.randomBytes(32).toString('base64url')}`;
  const now = Date.now();

  await db
    .update(mcpOAuthTokens)
    .set({
      accessTokenHash: sha256Hex(nextAccess),
      refreshTokenHash: sha256Hex(nextRefresh),
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
      lastUsedAt: new Date(now),
    })
    .where(eq(mcpOAuthTokens.id, existing.id));

  return {
    ok: true,
    tokenResponse: {
      access_token: nextAccess,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: nextRefresh,
      scope: existing.scope,
    },
  };
}

export async function verifyMcpOAuthAccessToken(
  rawToken: string,
): Promise<{ userId: number; sessionId: number } | null> {
  if (!rawToken || !rawToken.startsWith('chs_oat_') || rawToken.length < 30) {
    return null;
  }
  const candidateHash = sha256Hex(rawToken);
  const [row] = await db
    .select()
    .from(mcpOAuthTokens)
    .where(eq(mcpOAuthTokens.accessTokenHash, candidateHash))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;
  if (!constantTimeEquals(row.accessTokenHash, candidateHash)) return null;

  void db
    .update(mcpOAuthTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpOAuthTokens.id, row.id))
    .catch(() => {});

  return { userId: row.userId, sessionId: row.id };
}

export async function revokeMcpOAuthRawToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const hash = sha256Hex(rawToken);
  await db
    .delete(mcpOAuthTokens)
    .where(
      or(
        eq(mcpOAuthTokens.accessTokenHash, hash),
        eq(mcpOAuthTokens.refreshTokenHash, hash),
      ),
    );
}

export async function listMcpOAuthSessionsForUser(
  userId: number,
): Promise<McpOAuthSessionDTO[]> {
  const rows = await db
    .select()
    .from(mcpOAuthTokens)
    .where(eq(mcpOAuthTokens.userId, userId))
    .orderBy(desc(mcpOAuthTokens.createdAt));

  return rows.map((row) => ({
    id: row.id,
    clientId: row.clientId,
    clientName: row.clientName,
    scope: row.scope,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function revokeMcpOAuthSessionForUser(
  userId: number,
  sessionId: number,
): Promise<boolean> {
  const deleted = await db
    .delete(mcpOAuthTokens)
    .where(
      and(
        eq(mcpOAuthTokens.id, sessionId),
        eq(mcpOAuthTokens.userId, userId),
      ),
    )
    .returning({ id: mcpOAuthTokens.id });
  return deleted.length > 0;
}
