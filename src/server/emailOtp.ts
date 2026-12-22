import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import nodemailer from 'nodemailer';
import { and, desc, eq, gt, isNull, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { emailOtpCodes, otpVerifiedSessions } from '../db/schema.ts';

export const OTP_COOKIE_NAME = 'chs_otp_session';
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 45 * 1000; // 45 seconds between resends
const OTP_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const OTP_MAX_SENDS_PER_WINDOW = 6;
const OTP_MAX_ATTEMPTS = 5;
const SESSION_DEFAULT_MS = 24 * 60 * 60 * 1000; // 24 hours
const SESSION_REMEMBER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type EmailDeliveryProvider = 'gmail_smtp' | 'resend' | 'none';

export function getEmailDeliveryProvider(): EmailDeliveryProvider {
  const smtpUser = (process.env.SMTP_USER ?? '').trim();
  const smtpPass = (process.env.SMTP_PASS ?? '').trim();
  if (smtpUser && smtpPass) {
    return 'gmail_smtp';
  }
  const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
  if (resendKey) {
    return 'resend';
  }
  return 'none';
}

export function isEmailDeliveryConfigured(): boolean {
  return getEmailDeliveryProvider() !== 'none';
}

export function maskEmailAddress(email: string): string {
  const clean = email.trim();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 1) return clean;
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (local.length <= 3) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashOtpCode(code: string, salt: string): string {
  return crypto
    .createHmac('sha256', salt)
    .update(`creatorhub_otp_v1:${code}`, 'utf8')
    .digest('hex');
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function extractOtpSessionToken(req: Request): string | null {
  const headerToken = req.headers['x-otp-session'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const cookieToken = req.cookies?.[OTP_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function setOtpSessionCookie(
  res: Response,
  rawToken: string,
  maxAgeSeconds: number,
) {
  const safeMaxAge = Math.max(60, Math.floor(maxAgeSeconds));
  res.append(
    'Set-Cookie',
    `${OTP_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/api; Max-Age=${safeMaxAge}; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function clearOtpSessionCookie(res: Response) {
  res.append(
    'Set-Cookie',
    `${OTP_COOKIE_NAME}=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

const EMAIL_LOGO_CID = 'creatorhub-logo';
let cachedEmailLogoBuffer: Buffer | null | undefined;

function getEmailLogoBuffer(): Buffer | null {
  if (cachedEmailLogoBuffer !== undefined) {
    return cachedEmailLogoBuffer;
  }
  const candidates = [
    path.resolve(process.cwd(), 'public/assets/aistudio/email_logo_160.png'),
    path.resolve(process.cwd(), 'public/assets/aistudio/download_2e06be76.png'),
    path.resolve(process.cwd(), 'dist/assets/aistudio/email_logo_160.png'),
    path.resolve(process.cwd(), 'dist/assets/aistudio/download_2e06be76.png'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        cachedEmailLogoBuffer = fs.readFileSync(candidate);
        return cachedEmailLogoBuffer;
      }
    } catch {
      // Try next candidate
    }
  }
  cachedEmailLogoBuffer = null;
  return null;
}

function buildOtpEmailContent(params: {
  displayName?: string | null;
  code: string;
  expiresMinutes: number;
  hasLogo: boolean;
}) {
  const formattedCode = `${params.code.slice(0, 3)} ${params.code.slice(3)}`;
  const greetingName = params.displayName?.trim()
    ? escapeHtml(params.displayName.trim())
    : 'Creador';

  const subject = `${params.code} es tu código de acceso a CreatorHub Studio`;
  const text = [
    `Hola ${params.displayName?.trim() || 'Creador'},`,
    '',
    `Tu código de verificación de 6 dígitos para entrar en CreatorHub Studio es: ${formattedCode}`,
    '',
    `Este código caduca en ${params.expiresMinutes} minutos y solo se puede usar una vez.`,
    'Si no intentaste iniciar sesión, puedes ignorar este correo con seguridad.',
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
                      <h1 style="margin:4px 0 0 0;font-size:19px;line-height:1.3;color:#fafafa;">Código de verificación de acceso</h1>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px;">
                <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#d4d4d8;">
                  Hola <strong style="color:#ffffff;">${greetingName}</strong>, introduce este código de 6 dígitos en la pantalla de inicio de sesión para confirmar tu identidad:
                </p>
                <div style="margin:20px 0;padding:18px 20px;background-color:#09090b;border:1px solid #f97316;border-radius:10px;text-align:center;">
                  <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:0.22em;color:#ffffff;">${escapeHtml(formattedCode)}</span>
                </div>
                <p style="margin:0;font-size:12px;line-height:1.6;color:#a1a1aa;">
                  Este código caduca en <strong style="color:#e4e4e7;">${params.expiresMinutes} minutos</strong> y es de un solo uso. Si no solicitaste iniciar sesión, ignora este mensaje.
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

export async function deliverCreatorHubEmail(params: {
  toEmail: string;
  subject: string;
  text: string;
  html: string;
  includeLogo?: boolean;
}): Promise<EmailDeliveryProvider> {
  const provider = getEmailDeliveryProvider();
  const logoBuffer = params.includeLogo ? getEmailLogoBuffer() : null;

  if (provider === 'gmail_smtp') {
    const smtpUser = (process.env.SMTP_USER ?? '').trim();
    const smtpPass = (process.env.SMTP_PASS ?? '').replace(/\s+/g, '');
    const smtpHost = (process.env.SMTP_HOST ?? 'smtp.gmail.com').trim();
    const smtpPort = Number(process.env.SMTP_PORT ?? '465') || 465;
    const fromHeader =
      (process.env.SMTP_FROM ?? '').trim() || `CreatorHub Studio <${smtpUser}>`;

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      connectionTimeout: 12_000,
      greetingTimeout: 12_000,
      socketTimeout: 15_000,
    });

    await transporter.sendMail({
      from: fromHeader,
      to: params.toEmail,
      subject: params.subject,
      text: params.text,
      html: params.html,
      attachments: logoBuffer
        ? [
            {
              filename: 'creatorhub-logo.png',
              content: logoBuffer,
              cid: EMAIL_LOGO_CID,
              contentType: 'image/png',
              contentDisposition: 'inline',
            },
          ]
        : undefined,
    });

    return 'gmail_smtp';
  }

  if (provider === 'resend') {
    const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
    const fromHeader =
      (process.env.EMAIL_FROM ?? '').trim() ||
      'CreatorHub Studio <onboarding@resend.dev>';

    const payload: Record<string, unknown> = {
      from: fromHeader,
      to: [params.toEmail],
      subject: params.subject,
      text: params.text,
      html: params.html,
    };

    if (logoBuffer) {
      payload.attachments = [
        {
          filename: 'creatorhub-logo.png',
          content: logoBuffer.toString('base64'),
          content_type: 'image/png',
          content_id: EMAIL_LOGO_CID,
        },
      ];
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(
        `Error del servicio de correo Resend (${res.status}): ${errBody.slice(0, 180)}`,
      );
    }

    return 'resend';
  }

  throw new Error('No hay servicio de envío de correo configurado.');
}

export function hasEmailLogoAsset(): boolean {
  return Boolean(getEmailLogoBuffer());
}

export { EMAIL_LOGO_CID };

async function sendOtpEmail(params: {
  toEmail: string;
  displayName?: string | null;
  code: string;
}): Promise<EmailDeliveryProvider> {
  const logoBuffer = getEmailLogoBuffer();
  const { subject, text, html } = buildOtpEmailContent({
    displayName: params.displayName,
    code: params.code,
    expiresMinutes: Math.round(OTP_TTL_MS / 60_000),
    hasLogo: Boolean(logoBuffer),
  });
  return deliverCreatorHubEmail({
    toEmail: params.toEmail,
    subject,
    text,
    html,
    includeLogo: Boolean(logoBuffer),
  });
}

export async function requestEmailOtpForUser(params: {
  userId: number;
  email: string;
  displayName?: string | null;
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
      notConfigured?: boolean;
      retryAfterSeconds?: number;
      statusCode: number;
    }
> {
  if (!isEmailDeliveryConfigured()) {
    return {
      ok: false,
      notConfigured: true,
      statusCode: 503,
      error:
        'Aún faltan las credenciales de Gmail (SMTP_USER y SMTP_PASS) o RESEND_API_KEY en Settings → Secrets.',
    };
  }

  const now = new Date();
  const windowStart = new Date(now.getTime() - OTP_RATE_WINDOW_MS);

  const recentRows = await db
    .select({
      id: emailOtpCodes.id,
      createdAt: emailOtpCodes.createdAt,
    })
    .from(emailOtpCodes)
    .where(
      and(
        eq(emailOtpCodes.userId, params.userId),
        gt(emailOtpCodes.createdAt, windowStart),
      ),
    )
    .orderBy(desc(emailOtpCodes.createdAt));

  if (recentRows.length > 0) {
    const elapsedMs = now.getTime() - recentRows[0].createdAt.getTime();
    if (elapsedMs < OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000);
      return {
        ok: false,
        statusCode: 429,
        retryAfterSeconds,
        error: `Ya enviamos un código hace unos segundos. Espera ${retryAfterSeconds}s antes de pedir otro.`,
      };
    }
  }

  if (recentRows.length >= OTP_MAX_SENDS_PER_WINDOW) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: 180,
      error:
        'Has solicitado demasiados códigos en poco tiempo. Espera unos minutos antes de reintentar.',
    };
  }

  // Generate CSPRNG 6-digit code
  const code = String(crypto.randomInt(100000, 1000000));
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashOtpCode(code, codeSalt);
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  // Invalidate any prior unconsumed codes for this user
  await db
    .update(emailOtpCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailOtpCodes.userId, params.userId),
        isNull(emailOtpCodes.consumedAt),
      ),
    );

  const [inserted] = await db
    .insert(emailOtpCodes)
    .values({
      userId: params.userId,
      email: params.email,
      codeSalt,
      codeHash,
      attempts: 0,
      expiresAt,
    })
    .returning({ id: emailOtpCodes.id });

  try {
    const deliveryProvider = await sendOtpEmail({
      toEmail: params.email,
      displayName: params.displayName,
      code,
    });

    return {
      ok: true,
      maskedEmail: maskEmailAddress(params.email),
      expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
      cooldownSeconds: Math.round(OTP_COOLDOWN_MS / 1000),
      deliveryProvider,
    };
  } catch (err) {
    // Delete the code row if email delivery failed so rate-limit & state stay clean
    await db
      .delete(emailOtpCodes)
      .where(eq(emailOtpCodes.id, inserted.id))
      .catch(() => {});

    console.error('Failed to send login OTP email:', err);
    const rawMsg = err instanceof Error ? err.message : '';
    const isAuthErr =
      /invalid login|535|username and password not accepted|auth/i.test(rawMsg);
    return {
      ok: false,
      statusCode: 502,
      error: isAuthErr
        ? 'Gmail rechazó SMTP_USER / SMTP_PASS. Asegúrate de usar una "Contraseña de aplicación" de 16 letras de Google (no tu contraseña normal).'
        : 'No se pudo enviar el correo con el código. Revisa SMTP_USER y SMTP_PASS (o RESEND_API_KEY) en Settings → Secrets.',
    };
  }
}

export async function verifyEmailOtpForUser(params: {
  userId: number;
  code: string;
  rememberDevice?: boolean;
}): Promise<
  | {
      ok: true;
      sessionToken: string;
      expiresAt: Date;
      maxAgeSeconds: number;
    }
  | {
      ok: false;
      error: string;
      statusCode: number;
      remainingAttempts?: number;
      locked?: boolean;
    }
> {
  const cleanCode = params.code.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Introduce el código exacto de 6 dígitos numéricos.',
    };
  }

  const now = new Date();
  const [latest] = await db
    .select()
    .from(emailOtpCodes)
    .where(
      and(
        eq(emailOtpCodes.userId, params.userId),
        isNull(emailOtpCodes.consumedAt),
      ),
    )
    .orderBy(desc(emailOtpCodes.createdAt))
    .limit(1);

  if (!latest) {
    return {
      ok: false,
      statusCode: 400,
      error: 'No hay ningún código activo. Pulsa "Reenviar código" para recibir uno nuevo.',
    };
  }

  if (latest.expiresAt <= now) {
    await db
      .update(emailOtpCodes)
      .set({ consumedAt: now })
      .where(eq(emailOtpCodes.id, latest.id));
    return {
      ok: false,
      statusCode: 400,
      error: 'El código ha caducado (límite 10 min). Solicita uno nuevo.',
    };
  }

  if (latest.attempts >= OTP_MAX_ATTEMPTS) {
    await db
      .update(emailOtpCodes)
      .set({ consumedAt: now })
      .where(eq(emailOtpCodes.id, latest.id));
    return {
      ok: false,
      statusCode: 429,
      locked: true,
      remainingAttempts: 0,
      error: 'Has superado el máximo de intentos. Solicita un nuevo código.',
    };
  }

  const candidateHash = hashOtpCode(cleanCode, latest.codeSalt);
  const a = Buffer.from(latest.codeHash, 'hex');
  const b = Buffer.from(candidateHash, 'hex');
  const isMatch = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!isMatch) {
    const nextAttempts = latest.attempts + 1;
    const locked = nextAttempts >= OTP_MAX_ATTEMPTS;
    await db
      .update(emailOtpCodes)
      .set({
        attempts: nextAttempts,
        ...(locked ? { consumedAt: now } : {}),
      })
      .where(eq(emailOtpCodes.id, latest.id));

    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      statusCode: locked ? 429 : 400,
      locked,
      remainingAttempts: remaining,
      error: locked
        ? 'Código incorrecto demasiadas veces. Solicita uno nuevo en tu Gmail.'
        : `Código incorrecto. Te quedan ${remaining} ${remaining === 1 ? 'intento' : 'intentos'}.`,
    };
  }

  // Atomically consume the code so it cannot be replayed
  const consumed = await db
    .update(emailOtpCodes)
    .set({ consumedAt: now })
    .where(
      and(eq(emailOtpCodes.id, latest.id), isNull(emailOtpCodes.consumedAt)),
    )
    .returning({ id: emailOtpCodes.id });

  if (consumed.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Este código ya fue utilizado. Solicita uno nuevo.',
    };
  }

  // Create server-verified 2FA session
  const sessionToken = `chs_otp_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(sessionToken);
  const ttlMs = params.rememberDevice ? SESSION_REMEMBER_MS : SESSION_DEFAULT_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);

  await db.insert(otpVerifiedSessions).values({
    userId: params.userId,
    tokenHash,
    expiresAt,
  });

  // Opportunistic cleanup of expired sessions for this user
  void db
    .delete(otpVerifiedSessions)
    .where(
      and(
        eq(otpVerifiedSessions.userId, params.userId),
        lte(otpVerifiedSessions.expiresAt, now),
      ),
    )
    .catch(() => {});

  return {
    ok: true,
    sessionToken,
    expiresAt,
    maxAgeSeconds: Math.round(ttlMs / 1000),
  };
}

export async function getValidOtpSession(
  userId: number,
  rawToken: string | null,
): Promise<{ valid: boolean; expiresAt: Date | null }> {
  if (!rawToken || !rawToken.startsWith('chs_otp_') || rawToken.length < 30) {
    return { valid: false, expiresAt: null };
  }

  try {
    const candidateHash = hashSessionToken(rawToken);
    const [row] = await db
      .select()
      .from(otpVerifiedSessions)
      .where(
        and(
          eq(otpVerifiedSessions.tokenHash, candidateHash),
          eq(otpVerifiedSessions.userId, userId),
        ),
      )
      .limit(1);

    if (!row) return { valid: false, expiresAt: null };

    const a = Buffer.from(row.tokenHash, 'hex');
    const b = Buffer.from(candidateHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, expiresAt: null };
    }

    if (row.expiresAt <= new Date()) {
      void db
        .delete(otpVerifiedSessions)
        .where(eq(otpVerifiedSessions.id, row.id))
        .catch(() => {});
      return { valid: false, expiresAt: null };
    }

    return { valid: true, expiresAt: row.expiresAt };
  } catch (error) {
    console.error('Failed to validate OTP session:', error);
    return { valid: false, expiresAt: null };
  }
}

export async function revokeOtpSession(
  userId: number,
  rawToken: string | null,
): Promise<void> {
  if (!rawToken || !rawToken.startsWith('chs_otp_')) return;
  try {
    const candidateHash = hashSessionToken(rawToken);
    await db
      .delete(otpVerifiedSessions)
      .where(
        and(
          eq(otpVerifiedSessions.tokenHash, candidateHash),
          eq(otpVerifiedSessions.userId, userId),
        ),
      );
  } catch (error) {
    console.error('Failed to revoke OTP session:', error);
  }
}
