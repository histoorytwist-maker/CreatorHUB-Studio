import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/queries.ts';
import {
  extractOtpSessionToken,
  getValidOtpSession,
  isEmailDeliveryConfigured,
} from '../server/emailOtp.ts';
import {
  extractAppSessionToken,
  verifyAppSession,
  type AppAuthMethod,
  type DbUserRecord,
} from '../server/passwordlessAuth.ts';

export interface SessionUserClaims {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken | SessionUserClaims;
  dbUser?: DbUserRecord;
  authMethod?: AppAuthMethod | 'firebase';
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isSameOriginForCookieMutation(req: Request): boolean {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return true;
  }

  // Explicit custom header proves same-origin JS fetch (not cross-site form POST)
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith === 'CreatorHubStudio') {
    return true;
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === host) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export const requireFirebaseOnly = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No autorizado: falta token de sesión.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'No autorizado: token vacío.' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
    return;
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'No autorizado: sesión inválida o expirada.' });
    return;
  }
};

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  // 1. Check persistent 30-day PostgreSQL session cookie (Passkey / Passwordless Gmail / Persistent Google)
  const sessionToken = extractAppSessionToken(req);
  if (sessionToken) {
    const session = await verifyAppSession(sessionToken, res);
    if (session) {
      if (!isSameOriginForCookieMutation(req)) {
        res.status(403).json({
          error: 'Solicitud bloqueada por protección de origen (CSRF).',
        });
        return;
      }
      req.dbUser = session.user;
      req.authMethod = session.authMethod;
      req.user = {
        uid: session.user.uid,
        email: session.user.email,
        name: session.user.displayName ?? undefined,
        picture: session.user.photoUrl ?? undefined,
      };
      next();
      return;
    }
  }

  // 2. Fallback: Firebase ID token (with optional Gmail OTP step)
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No autorizado: falta sesión activa.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'No autorizado: token vacío.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.authMethod = 'firebase';

    if (isEmailDeliveryConfigured()) {
      const dbUser = await getOrCreateUser({
        uid: decoded.uid,
        email: decoded.email ?? `${decoded.uid}@creatorhub.local`,
        displayName: decoded.name ?? null,
        photoUrl: decoded.picture ?? null,
      });
      req.dbUser = dbUser;
      const otpToken = extractOtpSessionToken(req);
      const otpSession = await getValidOtpSession(dbUser.id, otpToken);
      if (!otpSession.valid) {
        res.status(403).json({
          code: 'OTP_REQUIRED',
          error:
            'Verificación requerida: introduce el código de 6 dígitos enviado a tu Gmail.',
        });
        return;
      }
    }

    next();
    return;
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'No autorizado: sesión inválida o expirada.' });
    return;
  }
};
