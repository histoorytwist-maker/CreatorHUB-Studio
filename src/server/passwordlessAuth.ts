import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { and, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { db } from '../db/index.ts';
import {
  appSessions,
  passwordlessEmailCodes,
  userPasskeys,
  users,
  webauthnChallenges,
} from '../db/schema.ts';
import { getAppUrl } from './oauthHelpers.ts';
import {
  EMAIL_LOGO_CID,
  deliverCreatorHubEmail,
  hasEmailLogoAsset,
  isEmailDeliveryConfigured,
  maskEmailAddress,
  type EmailDeliveryProvider,
} from './emailOtp.ts';
import type { PasskeyDTO } from '../types.ts';

export const APP_SESSION_COOKIE_NAME = 'chs_app_session';
const APP_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const APP_SESSION_SLIDING_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000; // renew if < 15 days left
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EMAIL_CODE_COOLDOWN_MS = 45 * 1000; // 45s between resends
const EMAIL_CODE_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 min
const EMAIL_CODE_MAX_SENDS = 6;
const EMAIL_CODE_MAX_ATTEMPTS = 5;

export type AppAuthMethod = 'passkey' | 'gmail_code' | 'google';
export type DbUserRecord = typeof users.$inferSelect;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacCodeHash(code: string, salt: string): string {
  return crypto
    .createHmac('sha256', salt)
    .update(`creatorhub_passwordless_v1:${code}`, 'utf8')
    .digest('hex');
}

function constantTimeHexEquals(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmailAddress(raw: string): boolean {
  const clean = normalizeEmail(raw);
  if (clean.length < 5 || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

// ---------- Persistent 30-Day Sessions (PostgreSQL + HttpOnly Secure Partitioned Cookie) ----------

export function extractAppSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[APP_SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function setAppSessionCookie(
  res: Response,
  rawToken: string,
  maxAgeSeconds: number,
) {
  const safeMaxAge = Math.max(60, Math.floor(maxAgeSeconds));
  res.append(
    'Set-Cookie',
    `${APP_SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${safeMaxAge}; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function clearAppSessionCookie(res: Response) {
  res.append(
    'Set-Cookie',
    `${APP_SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export async function createAppSession(params: {
  userId: number;
  authMethod: AppAuthMethod;
  deviceLabel?: string | null;
}): Promise<{ rawToken: string; expiresAt: Date; maxAgeSeconds: number }> {
  const now = new Date();
  const rawToken = `chs_sess_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(now.getTime() + APP_SESSION_TTL_MS);

  await db.insert(appSessions).values({
    userId: params.userId,
    tokenHash,
    authMethod: params.authMethod,
    deviceLabel: params.deviceLabel ? params.deviceLabel.slice(0, 80) : null,
    lastUsedAt: now,
    expiresAt,
  });

  // Clean up expired sessions for this user opportunistically
  void db
    .delete(appSessions)
    .where(
      and(
        eq(appSessions.userId, params.userId),
        lte(appSessions.expiresAt, now),
      ),
    )
    .catch(() => {});

  return {
    rawToken,
    expiresAt,
    maxAgeSeconds: Math.floor(APP_SESSION_TTL_MS / 1000),
  };
}

export async function verifyAppSession(
  rawToken: string | null,
  resForRefresh?: Response,
): Promise<{
  sessionId: number;
  authMethod: AppAuthMethod;
  user: DbUserRecord;
} | null> {
  if (!rawToken || !rawToken.startsWith('chs_sess_') || rawToken.length < 32) {
    return null;
  }

  try {
    const candidateHash = sha256Hex(rawToken);
    const [row] = await db
      .select({
        session: appSessions,
        user: users,
      })
      .from(appSessions)
      .innerJoin(users, eq(appSessions.userId, users.id))
      .where(eq(appSessions.tokenHash, candidateHash))
      .limit(1);

    if (!row) return null;
    if (!constantTimeHexEquals(row.session.tokenHash, candidateHash)) {
      return null;
    }

    const now = new Date();
    if (row.session.expiresAt <= now) {
      void db
        .delete(appSessions)
        .where(eq(appSessions.id, row.session.id))
        .catch(() => {});
      return null;
    }

    // Sliding 30-day renewal so active users stay signed in across reloads & app updates
    const remainingMs = row.session.expiresAt.getTime() - now.getTime();
    if (remainingMs < APP_SESSION_SLIDING_THRESHOLD_MS) {
      const nextExpiry = new Date(now.getTime() + APP_SESSION_TTL_MS);
      void db
        .update(appSessions)
        .set({ expiresAt: nextExpiry, lastUsedAt: now })
        .where(eq(appSessions.id, row.session.id))
        .catch(() => {});
      if (resForRefresh) {
        setAppSessionCookie(
          resForRefresh,
          rawToken,
          Math.floor(APP_SESSION_TTL_MS / 1000),
        );
      }
    } else {
      const lastUsed = row.session.lastUsedAt?.getTime() ?? 0;
      if (now.getTime() - lastUsed > 5 * 60 * 1000) {
        void db
          .update(appSessions)
          .set({ lastUsedAt: now })
          .where(eq(appSessions.id, row.session.id))
          .catch(() => {});
      }
    }

    const method: AppAuthMethod =
      row.session.authMethod === 'passkey' ||
      row.session.authMethod === 'google'
        ? row.session.authMethod
        : 'gmail_code';

    return {
      sessionId: row.session.id,
      authMethod: method,
      user: row.user,
    };
  } catch (err) {
    console.error('verifyAppSession failed:', err);
    return null;
  }
}

export async function revokeAppSession(rawToken: string | null): Promise<void> {
  if (!rawToken || !rawToken.startsWith('chs_sess_')) return;
  try {
    await db
      .delete(appSessions)
      .where(eq(appSessions.tokenHash, sha256Hex(rawToken)));
  } catch (err) {
    console.error('revokeAppSession failed:', err);
  }
}

export async function findOrCreateUserByEmail(
  rawEmail: string,
  displayName?: string | null,
): Promise<DbUserRecord> {
  const email = normalizeEmail(rawEmail);
  const existing = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .orderBy(users.createdAt)
    .limit(1);

  if (existing[0]) {
    return existing[0];
  }

  const uid = `email_${sha256Hex(email).slice(0, 24)}`;
  const fallbackName =
    displayName?.trim() || email.split('@')[0]?.slice(0, 40) || 'Creador';

  const [created] = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName: fallbackName,
      photoUrl: null,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email },
    })
    .returning();

  return created;
}

// ---------- Passwordless Gmail Login (6-Digit Code + 1-Click Magic Link) ----------

function buildPasswordlessEmail(params: {
  code: string;
  magicUrl: string;
  expiresMinutes: number;
  hasLogo: boolean;
}) {
  const formattedCode = `${params.code.slice(0, 3)} ${params.code.slice(3)}`;
  const subject = `${params.code} — Entra sin contraseña a CreatorHub Studio`;
  const text = [
    'Hola,',
    '',
    `Tu código de acceso sin contraseña a CreatorHub Studio es: ${formattedCode}`,
    '',
    `También puedes entrar en 1 clic abriendo este enlace:`,
    params.magicUrl,
    '',
    `Caduca en ${params.expiresMinutes} minutos y solo se puede usar una vez.`,
    'Si no solicitaste iniciar sesión, ignora este correo.',
  ].join('\n');

  const logoCell = params.hasLogo
    ? `<td width="56" valign="middle" style="padding-right:14px;">
        <img src="cid:${EMAIL_LOGO_CID}" alt="CreatorHub Studio" width="44" height="44" style="display:block;width:44px;height:44px;border-radius:10px;border:1px solid #27272a;" />
      </td>`
    : '';

  const html = `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:0;background-color:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f4f4f5;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#09090b;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background-color:#111115;border:1px solid #27272a;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 20px 28px;border-bottom:1px solid #27272a;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    ${logoCell}
                    <td valign="middle">
                      <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#f97316;text-transform:uppercase;">CreatorHub Studio</div>
                      <h1 style="margin:4px 0 0 0;font-size:19px;line-height:1.3;color:#fafafa;">Acceso rápido sin contraseña</h1>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px;">
                <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#d4d4d8;">
                  Introduce este código de 6 dígitos en CreatorHub Studio para iniciar sesión sin contraseña:
                </p>
                <div style="margin:18px 0;padding:18px 20px;background-color:#09090b;border:1px solid #f97316;border-radius:10px;text-align:center;">
                  <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:0.22em;color:#ffffff;">${escapeHtml(formattedCode)}</span>
                </div>
                <div style="margin:20px 0;text-align:center;">
                  <a href="${escapeHtml(params.magicUrl)}" style="display:inline-block;padding:12px 24px;background-color:#f97316;color:#09090b;text-decoration:none;font-weight:700;font-size:14px;border-radius:8px;">
                    Entrar en 1 clic
                  </a>
                </div>
                <p style="margin:0;font-size:12px;line-height:1.6;color:#a1a1aa;">
                  Caduca en <strong style="color:#e4e4e7;">${params.expiresMinutes} minutos</strong> y es de un solo uso. Tu sesión permanecerá iniciada en este dispositivo.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export async function requestPasswordlessGmailLogin(params: {
  email: string;
  requestOrigin: string;
}): Promise<
  | {
      ok: true;
      maskedEmail: string;
      expiresInSeconds: number;
      cooldownSeconds: number;
      deliveryProvider: EmailDeliveryProvider;
    }
  | {
      ok: false;
      error: string;
      statusCode: number;
      notConfigured?: boolean;
      retryAfterSeconds?: number;
    }
> {
  if (!isValidEmailAddress(params.email)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Introduce una dirección de Gmail o correo electrónico válida.',
    };
  }

  if (!isEmailDeliveryConfigured()) {
    return {
      ok: false,
      statusCode: 503,
      notConfigured: true,
      error:
        'Para enviar códigos por Gmail faltan SMTP_USER y SMTP_PASS (o RESEND_API_KEY) en Settings → Secrets.',
    };
  }

  const email = normalizeEmail(params.email);
  const now = new Date();
  const windowStart = new Date(now.getTime() - EMAIL_CODE_RATE_WINDOW_MS);

  const recentRows = await db
    .select({
      id: passwordlessEmailCodes.id,
      createdAt: passwordlessEmailCodes.createdAt,
    })
    .from(passwordlessEmailCodes)
    .where(
      and(
        eq(passwordlessEmailCodes.email, email),
        gt(passwordlessEmailCodes.createdAt, windowStart),
      ),
    )
    .orderBy(desc(passwordlessEmailCodes.createdAt));

  if (recentRows.length > 0) {
    const elapsedMs = now.getTime() - recentRows[0].createdAt.getTime();
    if (elapsedMs < EMAIL_CODE_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil(
        (EMAIL_CODE_COOLDOWN_MS - elapsedMs) / 1000,
      );
      return {
        ok: false,
        statusCode: 429,
        retryAfterSeconds,
        error: `Ya enviamos un correo hace unos segundos. Espera ${retryAfterSeconds}s antes de pedir otro.`,
      };
    }
  }

  if (recentRows.length >= EMAIL_CODE_MAX_SENDS) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: 180,
      error:
        'Has solicitado demasiados códigos en poco tiempo. Espera unos minutos antes de reintentar.',
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hmacCodeHash(code, codeSalt);
  const rawMagicToken = `chs_ml_${crypto.randomBytes(32).toString('base64url')}`;
  const magicTokenHash = sha256Hex(rawMagicToken);
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_MS);

  // Invalidate prior unconsumed codes for this email
  await db
    .update(passwordlessEmailCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(passwordlessEmailCodes.email, email),
        isNull(passwordlessEmailCodes.consumedAt),
      ),
    );

  const [inserted] = await db
    .insert(passwordlessEmailCodes)
    .values({
      email,
      codeSalt,
      codeHash,
      magicTokenHash,
      attempts: 0,
      expiresAt,
    })
    .returning({ id: passwordlessEmailCodes.id });

  const baseUrl = params.requestOrigin || getAppUrl();
  const magicUrl = `${baseUrl.replace(/\/+$/, '')}/?magic_token=${encodeURIComponent(rawMagicToken)}`;
  const hasLogo = hasEmailLogoAsset();
  const { subject, text, html } = buildPasswordlessEmail({
    code,
    magicUrl,
    expiresMinutes: Math.round(EMAIL_CODE_TTL_MS / 60_000),
    hasLogo,
  });

  try {
    const deliveryProvider = await deliverCreatorHubEmail({
      toEmail: email,
      subject,
      text,
      html,
      includeLogo: hasLogo,
    });

    return {
      ok: true,
      maskedEmail: maskEmailAddress(email),
      expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000),
      cooldownSeconds: Math.round(EMAIL_CODE_COOLDOWN_MS / 1000),
      deliveryProvider,
    };
  } catch (err) {
    await db
      .delete(passwordlessEmailCodes)
      .where(eq(passwordlessEmailCodes.id, inserted.id))
      .catch(() => {});

    console.error('Failed to send passwordless login email:', err);
    const rawMsg = err instanceof Error ? err.message : '';
    const isAuthErr =
      /invalid login|535|username and password not accepted|auth/i.test(rawMsg);
    return {
      ok: false,
      statusCode: 502,
      error: isAuthErr
        ? 'Gmail rechazó SMTP_USER / SMTP_PASS. Usa una Contraseña de aplicación de 16 letras de Google.'
        : 'No se pudo enviar el correo de acceso. Revisa SMTP_USER y SMTP_PASS (o RESEND_API_KEY).',
    };
  }
}

export async function verifyPasswordlessGmailCode(params: {
  email: string;
  code: string;
  displayName?: string;
}): Promise<
  | { ok: true; user: DbUserRecord }
  | { ok: false; statusCode: number; error: string; remainingAttempts?: number }
> {
  if (!isValidEmailAddress(params.email)) {
    return { ok: false, statusCode: 400, error: 'Correo electrónico inválido.' };
  }
  const cleanCode = params.code.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Introduce el código exacto de 6 dígitos.',
    };
  }

  const email = normalizeEmail(params.email);
  const now = new Date();
  const [latest] = await db
    .select()
    .from(passwordlessEmailCodes)
    .where(
      and(
        eq(passwordlessEmailCodes.email, email),
        isNull(passwordlessEmailCodes.consumedAt),
      ),
    )
    .orderBy(desc(passwordlessEmailCodes.createdAt))
    .limit(1);

  if (!latest) {
    return {
      ok: false,
      statusCode: 400,
      error: 'No hay ningún código activo para ese correo. Solicita uno nuevo.',
    };
  }

  if (latest.expiresAt <= now) {
    await db
      .update(passwordlessEmailCodes)
      .set({ consumedAt: now })
      .where(eq(passwordlessEmailCodes.id, latest.id));
    return {
      ok: false,
      statusCode: 400,
      error: 'El código ha caducado (límite 10 min). Solicita uno nuevo.',
    };
  }

  if (latest.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    await db
      .update(passwordlessEmailCodes)
      .set({ consumedAt: now })
      .where(eq(passwordlessEmailCodes.id, latest.id));
    return {
      ok: false,
      statusCode: 429,
      remainingAttempts: 0,
      error: 'Demasiados intentos fallidos. Solicita un nuevo código.',
    };
  }

  const candidateHash = hmacCodeHash(cleanCode, latest.codeSalt);
  if (!constantTimeHexEquals(latest.codeHash, candidateHash)) {
    const nextAttempts = latest.attempts + 1;
    const locked = nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS;
    await db
      .update(passwordlessEmailCodes)
      .set({
        attempts: nextAttempts,
        ...(locked ? { consumedAt: now } : {}),
      })
      .where(eq(passwordlessEmailCodes.id, latest.id));
    const remaining = Math.max(0, EMAIL_CODE_MAX_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      statusCode: locked ? 429 : 400,
      remainingAttempts: remaining,
      error: locked
        ? 'Código incorrecto demasiadas veces. Solicita uno nuevo.'
        : `Código incorrecto. Te quedan ${remaining} ${remaining === 1 ? 'intento' : 'intentos'}.`,
    };
  }

  const consumed = await db
    .update(passwordlessEmailCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(passwordlessEmailCodes.id, latest.id),
        isNull(passwordlessEmailCodes.consumedAt),
      ),
    )
    .returning({ id: passwordlessEmailCodes.id });

  if (consumed.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Este código ya fue utilizado. Solicita uno nuevo.',
    };
  }

  const user = await findOrCreateUserByEmail(email, params.displayName);
  return { ok: true, user };
}

export async function verifyPasswordlessMagicToken(
  rawToken: string,
): Promise<
  | { ok: true; user: DbUserRecord }
  | { ok: false; statusCode: number; error: string }
> {
  const clean = rawToken.trim();
  if (!clean.startsWith('chs_ml_') || clean.length < 30) {
    return {
      ok: false,
      statusCode: 400,
      error: 'El enlace de acceso no es válido.',
    };
  }

  const now = new Date();
  const [consumed] = await db
    .update(passwordlessEmailCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(passwordlessEmailCodes.magicTokenHash, sha256Hex(clean)),
        isNull(passwordlessEmailCodes.consumedAt),
        gt(passwordlessEmailCodes.expiresAt, now),
      ),
    )
    .returning();

  if (!consumed) {
    return {
      ok: false,
      statusCode: 400,
      error: 'El enlace de acceso ya se usó o caducó. Pide un nuevo correo.',
    };
  }

  const user = await findOrCreateUserByEmail(consumed.email);
  return { ok: true, user };
}

// ---------- WebAuthn Passkeys ("Llave del dispositivo") ----------

const TRUSTED_IFRAME_TOP_ORIGINS = [
  'https://aistudio.google.com',
  'https://makersuite.google.com',
];

export function resolveWebAuthnContext(req: Request): {
  rpID: string;
  origin: string;
  expectedOrigins: string[];
  expectedTopOrigins: string[];
} {
  const fallbackUrl = new URL(getAppUrl());
  const rawForwardedHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || '',
  )
    .split(',')[0]
    .trim();
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();

  let origin = fallbackUrl.origin;
  let rpID = fallbackUrl.hostname;

  if (rawForwardedHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawForwardedHost)) {
    const scheme =
      rawForwardedHost.startsWith('localhost') ||
      rawForwardedHost.startsWith('127.0.0.1')
        ? rawProto === 'https'
          ? 'https'
          : 'http'
        : 'https';
    try {
      const parsed = new URL(`${scheme}://${rawForwardedHost}`);
      origin = parsed.origin;
      rpID = parsed.hostname;
    } catch {
      // keep fallback
    }
  }

  const originSet = new Set<string>([origin, fallbackUrl.origin]);
  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (reqOrigin) {
    try {
      const parsedReqOrigin = new URL(reqOrigin);
      if (parsedReqOrigin.hostname === rpID) {
        originSet.add(parsedReqOrigin.origin);
      }
    } catch {
      // ignore malformed origin header
    }
  }

  return {
    rpID,
    origin,
    expectedOrigins: Array.from(originSet),
    expectedTopOrigins: TRUSTED_IFRAME_TOP_ORIGINS,
  };
}

function parseTransports(raw: string | null): AuthenticatorTransport[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (t): t is AuthenticatorTransport => typeof t === 'string',
      );
    }
  } catch {
    // ignore
  }
  return undefined;
}

export async function listPasskeysForUser(userId: number): Promise<PasskeyDTO[]> {
  const rows = await db
    .select()
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, userId))
    .orderBy(desc(userPasskeys.createdAt));

  return rows.map((row) => ({
    id: row.id,
    deviceName: row.deviceName,
    deviceType: row.deviceType,
    backedUp: row.backedUp === 1,
    rpId: row.rpId,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function countPasskeysForUser(userId: number): Promise<number> {
  const rows = await db
    .select({ id: userPasskeys.id })
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, userId));
  return rows.length;
}

export async function deletePasskeyForUser(
  userId: number,
  passkeyId: number,
): Promise<boolean> {
  const deleted = await db
    .delete(userPasskeys)
    .where(
      and(eq(userPasskeys.id, passkeyId), eq(userPasskeys.userId, userId)),
    )
    .returning({ id: userPasskeys.id });
  return deleted.length > 0;
}

export async function beginPasskeyRegistration(params: {
  user: DbUserRecord;
  req: Request;
}) {
  const ctx = resolveWebAuthnContext(params.req);
  const existing = await db
    .select()
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, params.user.id));

  const userIdBytes = new Uint8Array(
    Buffer.from(`chs_user_${params.user.id}`, 'utf8'),
  );

  const options = await generateRegistrationOptions({
    rpName: 'CreatorHub Studio',
    rpID: ctx.rpID,
    userName: params.user.email,
    userDisplayName: params.user.displayName || params.user.email,
    userID: userIdBytes,
    attestationType: 'none',
    excludeCredentials: existing
      .filter((k) => k.rpId === ctx.rpID)
      .map((k) => ({
        id: k.credentialId,
        transports: parseTransports(k.transportsJson),
      })),
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'preferred',
    },
  });

  const now = new Date();
  void db
    .delete(webauthnChallenges)
    .where(lte(webauthnChallenges.expiresAt, now))
    .catch(() => {});

  const challengeId = `chs_chal_${crypto.randomBytes(24).toString('base64url')}`;
  await db.insert(webauthnChallenges).values({
    challengeId,
    challenge: options.challenge,
    purpose: 'register',
    userId: params.user.id,
    rpId: ctx.rpID,
    origin: ctx.origin,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
  });

  return { challengeId, options };
}

export async function finishPasskeyRegistration(params: {
  user: DbUserRecord;
  challengeId: string;
  response: RegistrationResponseJSON;
  deviceName?: string;
  req: Request;
}): Promise<
  | { ok: true; passkey: PasskeyDTO }
  | { ok: false; statusCode: number; error: string }
> {
  const now = new Date();
  const [challengeRow] = await db
    .delete(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.challengeId, params.challengeId),
        eq(webauthnChallenges.purpose, 'register'),
        eq(webauthnChallenges.userId, params.user.id),
      ),
    )
    .returning();

  if (!challengeRow || challengeRow.expiresAt <= now) {
    return {
      ok: false,
      statusCode: 400,
      error: 'El desafío de registro ha caducado. Inténtalo de nuevo.',
    };
  }

  const ctx = resolveWebAuthnContext(params.req);
  const expectedOrigins = Array.from(
    new Set([challengeRow.origin, ...ctx.expectedOrigins]),
  );

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: params.response,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: challengeRow.rpId,
      expectedTopOrigin: ctx.expectedTopOrigins,
      requireUserVerification: false,
    });
  } catch (err) {
    console.error('Passkey registration verification error:', err);
    return {
      ok: false,
      statusCode: 400,
      error:
        'No se pudo verificar la llave del dispositivo. Si estás en vista previa, abre la app en una pestaña nueva e inténtalo de nuevo.',
    };
  }

  if (!verification.verified || !verification.registrationInfo) {
    return {
      ok: false,
      statusCode: 400,
      error: 'La llave del dispositivo no superó la verificación criptográfica.',
    };
  }

  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;

  const cleanDeviceName =
    params.deviceName?.trim().slice(0, 60) ||
    inferFriendlyDeviceName(params.req.headers['user-agent'] || '');

  const [saved] = await db
    .insert(userPasskeys)
    .values({
      userId: params.user.id,
      credentialId: credential.id,
      publicKeyBase64: Buffer.from(credential.publicKey).toString('base64'),
      counter: credential.counter,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp ? 1 : 0,
      transportsJson: credential.transports
        ? JSON.stringify(credential.transports)
        : null,
      rpId: challengeRow.rpId,
      deviceName: cleanDeviceName,
      lastUsedAt: now,
    })
    .returning();

  return {
    ok: true,
    passkey: {
      id: saved.id,
      deviceName: saved.deviceName,
      deviceType: saved.deviceType,
      backedUp: saved.backedUp === 1,
      rpId: saved.rpId,
      lastUsedAt: saved.lastUsedAt ? saved.lastUsedAt.toISOString() : null,
      createdAt: saved.createdAt.toISOString(),
    },
  };
}

export async function beginPasskeyAuthentication(params: {
  email?: string;
  req: Request;
}) {
  const ctx = resolveWebAuthnContext(params.req);

  let allowCredentials: Array<{
    id: string;
    transports?: AuthenticatorTransport[];
  }> = [];

  if (params.email && isValidEmailAddress(params.email)) {
    const cleanEmail = normalizeEmail(params.email);
    const matchingRows = await db
      .select({
        credentialId: userPasskeys.credentialId,
        transportsJson: userPasskeys.transportsJson,
      })
      .from(userPasskeys)
      .innerJoin(users, eq(userPasskeys.userId, users.id))
      .where(
        and(
          sql`lower(${users.email}) = ${cleanEmail}`,
          eq(userPasskeys.rpId, ctx.rpID),
        ),
      );
    allowCredentials = matchingRows.map((row) => ({
      id: row.credentialId,
      transports: parseTransports(row.transportsJson),
    }));
  }

  const options = await generateAuthenticationOptions({
    rpID: ctx.rpID,
    userVerification: 'preferred',
    ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
  });

  const now = new Date();
  void db
    .delete(webauthnChallenges)
    .where(lte(webauthnChallenges.expiresAt, now))
    .catch(() => {});

  const challengeId = `chs_chal_${crypto.randomBytes(24).toString('base64url')}`;
  await db.insert(webauthnChallenges).values({
    challengeId,
    challenge: options.challenge,
    purpose: 'authenticate',
    userId: null,
    rpId: ctx.rpID,
    origin: ctx.origin,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
  });

  return { challengeId, options };
}

export async function finishPasskeyAuthentication(params: {
  challengeId: string;
  response: AuthenticationResponseJSON;
  req: Request;
}): Promise<
  | { ok: true; user: DbUserRecord; deviceName: string }
  | { ok: false; statusCode: number; error: string }
> {
  const now = new Date();
  const [challengeRow] = await db
    .delete(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.challengeId, params.challengeId),
        eq(webauthnChallenges.purpose, 'authenticate'),
      ),
    )
    .returning();

  if (!challengeRow || challengeRow.expiresAt <= now) {
    return {
      ok: false,
      statusCode: 400,
      error: 'El desafío de acceso caducó. Pulsa el botón de llave de nuevo.',
    };
  }

  const credentialId =
    typeof params.response?.id === 'string' ? params.response.id : '';
  if (!credentialId) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Respuesta de llave del dispositivo incompleta.',
    };
  }

  const [record] = await db
    .select({
      passkey: userPasskeys,
      user: users,
    })
    .from(userPasskeys)
    .innerJoin(users, eq(userPasskeys.userId, users.id))
    .where(eq(userPasskeys.credentialId, credentialId))
    .limit(1);

  if (!record) {
    return {
      ok: false,
      statusCode: 401,
      error:
        'Esta llave no está registrada en CreatorHub Studio. Entra primero con tu Gmail sin contraseña y registra la llave de este dispositivo.',
    };
  }

  const ctx = resolveWebAuthnContext(params.req);
  const expectedOrigins = Array.from(
    new Set([challengeRow.origin, ...ctx.expectedOrigins]),
  );

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: params.response,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: challengeRow.rpId,
      expectedTopOrigin: ctx.expectedTopOrigins,
      requireUserVerification: false,
      credential: {
        id: record.passkey.credentialId,
        publicKey: new Uint8Array(
          Buffer.from(record.passkey.publicKeyBase64, 'base64'),
        ),
        counter: record.passkey.counter,
        transports: parseTransports(record.passkey.transportsJson),
      },
    });
  } catch (err) {
    console.error('Passkey authentication verification error:', err);
    return {
      ok: false,
      statusCode: 401,
      error:
        'No se pudo verificar la llave del dispositivo. Inténtalo de nuevo o entra con tu Gmail sin contraseña.',
    };
  }

  if (!verification.verified) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Verificación biométrica / llave rechazada.',
    };
  }

  await db
    .update(userPasskeys)
    .set({
      counter: verification.authenticationInfo.newCounter,
      lastUsedAt: now,
    })
    .where(eq(userPasskeys.id, record.passkey.id));

  return {
    ok: true,
    user: record.user,
    deviceName: record.passkey.deviceName,
  };
}

function inferFriendlyDeviceName(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes('cros')) return 'Chromebook';
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac';
  if (ua.includes('android')) return 'Android';
  if (ua.includes('windows')) return 'Windows PC';
  if (ua.includes('linux')) return 'Linux';
  return 'Este dispositivo';
}
