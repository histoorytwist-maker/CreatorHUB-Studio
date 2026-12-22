import React, { useEffect, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  Layers,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  UserPlus,
  Wand2,
} from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import type { AppSessionUserDTO } from '../types.ts';
import { GoogleLogo, StudioMark } from './BrandIcons.tsx';

type AuthMode = 'login' | 'register';

interface LoginScreenProps {
  onPasswordlessAuthenticated: (user: AppSessionUserDTO) => void;
  initialError?: string | null;
}

export function LoginScreen({
  onPasswordlessAuthenticated,
  initialError = null,
}: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);

  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [error, setError] = useState<string | null>(initialError);
  const [iframeWebAuthnHint, setIframeWebAuthnHint] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const busy = passkeyLoading || sendingEmail || verifyingCode || googleLoading;

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoMessage(null);
    setIframeWebAuthnHint(false);
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    setInfoMessage(null);
    setIframeWebAuthnHint(false);

    if (typeof window === 'undefined' || !window.PublicKeyCredential) {
      setError(
        'Este navegador no admite llaves del dispositivo (Passkeys). Entra con un código a tu Gmail sin contraseña.',
      );
      return;
    }

    setPasskeyLoading(true);
    try {
      const optRes = await fetch('/api/auth/passkey/login/options', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CreatorHubStudio',
        },
        body: JSON.stringify({
          email: email.trim() || undefined,
        }),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialRequestOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.challengeId || !optData.options) {
        throw new Error(
          optData.error || 'No se pudo iniciar la lectura de la llave del dispositivo.',
        );
      }

      const assertion = await startAuthentication({
        optionsJSON: optData.options,
      });

      const verifyRes = await fetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CreatorHubStudio',
        },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          response: assertion,
        }),
      });
      const verifyData = (await verifyRes.json()) as {
        ok?: boolean;
        user?: AppSessionUserDTO;
        error?: string;
      };
      if (!verifyRes.ok || !verifyData.ok || !verifyData.user) {
        throw new Error(
          verifyData.error || 'No se pudo verificar la llave del dispositivo.',
        );
      }

      onPasswordlessAuthenticated(verifyData.user);
    } catch (err: unknown) {
      const name =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: string }).name)
          : '';
      const rawMessage = err instanceof Error ? err.message : '';
      const isInIframe = window.self !== window.top;

      if (name === 'SecurityError' || (name === 'NotAllowedError' && isInIframe)) {
        setIframeWebAuthnHint(true);
        setError(
          'El navegador restringe la llave del dispositivo dentro de la vista previa incrustada. Ábrela en una pestaña nueva o entra con tu Gmail sin contraseña.',
        );
      } else if (name === 'NotAllowedError') {
        setError(
          'Cancelaste la lectura de la llave o aún no has guardado una llave en este dispositivo. Entra primero con tu Gmail sin contraseña y registra tu llave dentro de la app.',
        );
      } else {
        setError(
          rawMessage ||
            'No se pudo iniciar sesión con la llave del dispositivo.',
        );
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSendGmailCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setIframeWebAuthnHint(false);

    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('Escribe tu dirección de Gmail para enviarte el código de acceso.');
      return;
    }

    setSendingEmail(true);
    try {
      const res = await fetch('/api/auth/passwordless/send', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CreatorHubStudio',
        },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        maskedEmail?: string;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        if (data.retryAfterSeconds) {
          setCooldown(data.retryAfterSeconds);
        }
        throw new Error(data.error || 'No se pudo enviar el correo de acceso.');
      }

      setCodeSentTo(data.maskedEmail || trimmed);
      setCooldown(data.cooldownSeconds ?? 45);
      setInfoMessage(
        mode === 'register'
          ? `Hemos enviado un código de verificación a ${data.maskedEmail || trimmed} para crear tu cuenta sin contraseña.`
          : `Hemos enviado un código de 6 dígitos (y un botón de 1 clic) a ${data.maskedEmail || trimmed}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error al enviar el correo de acceso sin contraseña.',
      );
    } finally {
      setSendingEmail(false);
    }
  };

  const handleVerifyGmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    const digits = code.replace(/\D/g, '').trim();
    if (digits.length !== 6) {
      setError('Introduce los 6 dígitos del código que recibiste en tu Gmail.');
      return;
    }

    setVerifyingCode(true);
    try {
      const res = await fetch('/api/auth/passwordless/verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CreatorHubStudio',
        },
        body: JSON.stringify({
          email: email.trim(),
          code: digits,
          displayName: mode === 'register' ? displayName.trim() || undefined : undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        user?: AppSessionUserDTO;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        throw new Error(data.error || 'El código no es correcto.');
      }

      onPasswordlessAuthenticated(data.user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo verificar el código de acceso.',
      );
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setInfoMessage(null);
    setIframeWebAuthnHint(false);
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const codeVal =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (codeVal === 'auth/popup-closed-by-user') {
        setError('Cerraste la ventana de Google antes de completar el acceso.');
      } else if (codeVal === 'auth/popup-blocked') {
        setError(
          'Tu navegador bloqueó la ventana emergente. Permite popups o entra con código a tu Gmail.',
        );
      } else {
        setError('No se pudo completar el acceso con Google. Inténtalo de nuevo.');
      }
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100 grid lg:grid-cols-12">
      {/* Left Auth Column */}
      <div className="lg:col-span-5 flex flex-col justify-between p-5 sm:p-10 lg:p-12 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] border-b lg:border-b-0 lg:border-r border-zinc-800/80 bg-[#0c0c0f]">
        <div className="flex items-center gap-3">
          <StudioMark className="w-8 h-8 shrink-0" />
          <span className="font-display text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
            CreatorHub Studio
          </span>
        </div>

        <div className="my-8 max-w-md w-full mx-auto lg:mx-0">
          <p className="text-xs font-medium text-orange-400 tracking-wide mb-2">
            Acceso rápido sin contraseñas
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50 leading-tight text-balance">
            {mode === 'register'
              ? 'Crea tu cuenta sin contraseña con Gmail.'
              : 'Entra con la llave de tu dispositivo o tu Gmail.'}
          </h1>

          {/* Segmented Iniciar sesión / Registrarse Tabs */}
          <div className="mt-5 grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#14141a] border border-zinc-800">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#20202a] text-zinc-50'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`py-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-[#20202a] text-zinc-50'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Registrarse
            </button>
          </div>

          {/* 1-Tap Device Passkey Button (in Login mode) */}
          {mode === 'login' && (
            <>
              <div className="mt-5 space-y-2">
                <button
                  type="button"
                  onClick={() => void handlePasskeyLogin()}
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] active:scale-[0.99] text-zinc-950 font-semibold text-sm transition-all duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0c0c0f]"
                >
                  {passkeyLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verificando llave del dispositivo...</span>
                    </>
                  ) : (
                    <>
                      <Fingerprint className="w-5 h-5" />
                      <span>Entrar con llave del dispositivo</span>
                    </>
                  )}
                </button>
                <p className="text-[11px] text-zinc-500 text-center">
                  Huella, Face ID, Windows Hello o PIN — sin contraseñas.
                </p>
              </div>

              <div className="my-5 flex items-center gap-3 text-xs text-zinc-500">
                <div className="h-px flex-1 bg-zinc-800/90" />
                <span>o recibe un código en tu Gmail</span>
                <div className="h-px flex-1 bg-zinc-800/90" />
              </div>
            </>
          )}

          {/* Passwordless Gmail Register / Login Form */}
          <div className={mode === 'register' ? 'mt-5' : ''}>
            {!codeSentTo ? (
              <form onSubmit={handleSendGmailCode} className="space-y-3">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="register-name"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Nombre de creador o estudio (opcional)
                    </label>
                    <input
                      id="register-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ej. HistoryTwist Studio"
                      maxLength={60}
                      disabled={busy}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#14141a] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="passwordless-email"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Tu correo de Gmail
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="passwordless-email"
                      type="email"
                      required
                      autoComplete="email webauthn"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="tu.nombre@gmail.com"
                      disabled={busy}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#14141a] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 ${
                    mode === 'register'
                      ? 'bg-[#f97316] hover:bg-[#ea580c] text-zinc-950'
                      : 'bg-[#1b1b24] hover:bg-[#242430] border border-zinc-700 text-zinc-100 font-medium'
                  }`}
                >
                  {sendingEmail ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Enviando código a tu Gmail...</span>
                    </>
                  ) : mode === 'register' ? (
                    <>
                      <UserPlus className="w-4 h-4" />
                      <span>Crear cuenta sin contraseña (enviar Gmail)</span>
                    </>
                  ) : (
                    <>
                      <Mail className="w-4 h-4 text-orange-400" />
                      <span>Enviar código a mi Gmail</span>
                      <ArrowRight className="w-4 h-4 text-zinc-400" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyGmailCode} className="space-y-3.5">
                <div className="rounded-lg bg-[#14141a] border border-zinc-800 p-3 flex items-center justify-between gap-2 text-xs">
                  <div className="text-zinc-300 truncate">
                    Código enviado a <strong className="text-zinc-100">{codeSentTo}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCodeSentTo(null);
                      setCode('');
                      setError(null);
                      setInfoMessage(null);
                    }}
                    className="text-orange-400 hover:text-orange-300 font-medium whitespace-nowrap cursor-pointer"
                  >
                    Cambiar correo
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="passwordless-code"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Código de 6 dígitos (o pulsa el botón del correo)
                  </label>
                  <input
                    id="passwordless-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={7}
                    autoFocus
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))}
                    placeholder="123 456"
                    disabled={busy}
                    className="w-full px-4 py-3 rounded-lg bg-[#14141a] border border-zinc-700 focus:border-orange-500 focus:outline-none text-center text-xl font-mono tracking-[0.35em] text-zinc-50 placeholder:text-zinc-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  {verifyingCode ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verificando código...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {mode === 'register'
                          ? 'Confirmar y crear cuenta'
                          : 'Entrar sin contraseña'}
                      </span>
                    </>
                  )}
                </button>

                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    disabled={busy || cooldown > 0}
                    onClick={() => void handleSendGmailCode()}
                    className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {cooldown > 0
                        ? `Reenviar correo en ${cooldown}s`
                        : 'Reenviar código a mi Gmail'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 1-Click Google Popup Sign-In / Sign-Up */}
          <div className="mt-4 pt-4 border-t border-zinc-800/80">
            <button
              type="button"
              onClick={() => void handleGoogleLogin()}
              disabled={busy}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-[#111115] hover:bg-[#191922] border border-zinc-800 text-zinc-300 hover:text-zinc-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <span className="flex items-center justify-center w-5 h-5 rounded bg-white">
                <GoogleLogo className="w-3.5 h-3.5" />
              </span>
              <span>
                {googleLoading
                  ? 'Conectando con Google...'
                  : mode === 'register'
                    ? 'Registrarse en 1 clic con Google (Gmail)'
                    : 'Entrar con ventana de Google'}
              </span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 p-3.5 rounded-lg bg-red-950/50 border border-red-800/70 text-xs text-red-200 leading-relaxed space-y-2"
            >
              <p>{error}</p>
              {iframeWebAuthnHint && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-orange-300 hover:text-orange-200 font-medium"
                >
                  <span>Abrir en pestaña nueva para usar la llave</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="mt-4 p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200 leading-relaxed"
            >
              {infoMessage}
            </div>
          )}

          <div className="flex items-start gap-2.5 pt-4 text-xs text-zinc-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-400/80 shrink-0 mt-0.5" />
            <span>
              <strong className="text-zinc-300">Sesión permanente:</strong> al entrar, tu sesión queda guardada durante 30 días aunque recargues o actualices la app.{' '}
              <a
                href="/terms"
                className="text-zinc-400 hover:text-orange-400 underline underline-offset-2"
              >
                Términos
              </a>{' '}
              ·{' '}
              <a
                href="/privacy"
                className="text-zinc-400 hover:text-orange-400 underline underline-offset-2"
              >
                Privacidad
              </a>
            </span>
          </div>
        </div>

        <div className="pt-5 border-t border-zinc-800/80 grid grid-cols-3 gap-4 text-xs text-zinc-400">
          <div>
            <Layers className="w-4 h-4 text-orange-400 mb-1.5" />
            <p className="font-medium text-zinc-200">Multi-Workspace</p>
            <p className="text-zinc-500 mt-0.5">Canales separados</p>
          </div>
          <div>
            <Wand2 className="w-4 h-4 text-orange-400 mb-1.5" />
            <p className="font-medium text-zinc-200">Guiones con IA</p>
            <p className="text-zinc-500 mt-0.5">Revisión previa</p>
          </div>
          <div>
            <Send className="w-4 h-4 text-orange-400 mb-1.5" />
            <p className="font-medium text-zinc-200">3 Redes</p>
            <p className="text-zinc-500 mt-0.5">YT · TikTok · IG</p>
          </div>
        </div>
      </div>

      {/* Right Visual Studio Panel */}
      <div className="lg:col-span-7 relative min-h-[280px] sm:min-h-[340px] lg:min-h-dvh bg-[#111115] overflow-hidden flex items-end">
        {!imgFailed ? (
          <img
            src="/src/assets/images/login_studio_backdrop_1797107962386.jpg"
            alt="Mesa de producción audiovisual oscura con cámara de cine y consola de mezcla"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#18181f] via-[#0d0d11] to-[#1d120a]" />
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/45 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0c0c0f]/70 via-transparent to-transparent" />

        <div className="relative z-10 p-8 sm:p-12 lg:p-16 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-zinc-400 mb-3">
            <Lock className="w-3.5 h-3.5 text-orange-400" />
            <span>Sin contraseñas · Llave del dispositivo o código Gmail</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-100 leading-snug text-balance">
            Ningún guion se publica sin tu aprobación. Control total desde el navegador.
          </h2>
          <p className="mt-3 text-sm text-zinc-300 max-w-lg leading-relaxed">
            Diseñado para funcionar con fluidez en Chromebook y escritorio: crea tu cuenta sin contraseña, guarda la llave de tu equipo y mantén tu sesión abierta aunque recargues o actualices la app.
          </p>
        </div>
      </div>
    </div>
  );
}
