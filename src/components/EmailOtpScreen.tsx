import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { StudioMark } from './BrandIcons.tsx';

interface EmailOtpScreenProps {
  email: string;
  maskedEmail: string;
  emailConfigured: boolean;
  onVerified: (sessionToken: string) => void;
  onContinueWithoutSetup: () => void;
  onRecheckConfig: () => Promise<boolean>;
  onLogout: () => Promise<void>;
}

const CODE_LENGTH = 6;

export function EmailOtpScreen({
  email,
  maskedEmail,
  emailConfigured,
  onVerified,
  onContinueWithoutSetup,
  onRecheckConfig,
  onLogout,
}: EmailOtpScreenProps) {
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(''));
  const [rememberDevice, setRememberDevice] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [codeSentOnce, setCodeSentOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoSentRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const sendCode = useCallback(async () => {
    setSending(true);
    setError(null);
    try {
      const res = await authFetch('/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        maskedEmail?: string;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
        error?: string;
      };

      if (!res.ok) {
        if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
          setCooldown(data.retryAfterSeconds);
        }
        setError(data.error || 'No se pudo enviar el código a tu Gmail.');
        return;
      }

      setCodeSentOnce(true);
      setCooldown(data.cooldownSeconds ?? 45);
      setStatusMessage(
        `Hemos enviado un código de 6 dígitos a ${data.maskedEmail || maskedEmail}. Revisa tu bandeja de Gmail (y la carpeta de spam).`,
      );
      window.setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 60);
    } catch {
      setError('Error de conexión al intentar enviar el código por correo.');
    } finally {
      setSending(false);
    }
  }, [maskedEmail]);

  useEffect(() => {
    if (emailConfigured && !autoSentRef.current) {
      autoSentRef.current = true;
      void sendCode();
    }
  }, [emailConfigured, sendCode]);

  const submitCode = useCallback(
    async (fullCode: string) => {
      if (!/^\d{6}$/.test(fullCode)) {
        setError('Introduce los 6 dígitos completos del código.');
        return;
      }
      setVerifying(true);
      setError(null);
      try {
        const res = await authFetch('/api/auth/otp/verify', {
          method: 'POST',
          body: JSON.stringify({
            code: fullCode,
            rememberDevice,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          sessionToken?: string;
          error?: string;
        };

        if (!res.ok || !data.sessionToken) {
          setError(data.error || 'El código no es válido.');
          setDigits(Array(CODE_LENGTH).fill(''));
          window.setTimeout(() => {
            inputRefs.current[0]?.focus();
          }, 50);
          return;
        }

        onVerified(data.sessionToken);
      } catch {
        setError('Error de conexión al verificar el código. Inténtalo de nuevo.');
      } finally {
        setVerifying(false);
      }
    },
    [onVerified, rememberDevice],
  );

  const handleDigitChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    // Handle paste or autofill of multiple digits
    if (cleaned.length > 1) {
      const next = Array(CODE_LENGTH).fill('');
      for (let i = 0; i < Math.min(cleaned.length, CODE_LENGTH); i++) {
        next[i] = cleaned[i];
      }
      setDigits(next);
      setError(null);
      const focusIdx = Math.min(cleaned.length, CODE_LENGTH - 1);
      inputRefs.current[focusIdx]?.focus();
      if (cleaned.length >= CODE_LENGTH) {
        void submitCode(next.join(''));
      }
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    setError(null);

    if (index < CODE_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    } else if (next.every((d) => /^\d$/.test(d))) {
      void submitCode(next.join(''));
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        setDigits(next);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, CODE_LENGTH);
    if (!pasted) return;
    const next = Array(CODE_LENGTH).fill('');
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setDigits(next);
    setError(null);
    inputRefs.current[Math.min(pasted.length, CODE_LENGTH - 1)]?.focus();
    if (pasted.length === CODE_LENGTH) {
      void submitCode(next.join(''));
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCode(digits.join(''));
  };

  const handleRecheck = async () => {
    setRechecking(true);
    setError(null);
    try {
      const nowConfigured = await onRecheckConfig();
      if (!nowConfigured) {
        setError(
          'Aún no se detectan SMTP_USER y SMTP_PASS (o RESEND_API_KEY). Añádelos en Settings → Secrets y recarga la app.',
        );
      }
    } finally {
      setRechecking(false);
    }
  };

  const joinedCode = digits.join('');

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100 grid lg:grid-cols-12">
      {/* Left Verification Column */}
      <div className="lg:col-span-5 flex flex-col justify-between p-7 sm:p-10 lg:p-12 border-b lg:border-b-0 lg:border-r border-zinc-800/80 bg-[#0c0c0f]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <StudioMark className="w-8 h-8 shrink-0" />
            <span className="font-display text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
              CreatorHub Studio
            </span>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Salir</span>
          </button>
        </div>

        <div className="my-8 max-w-md w-full mx-auto lg:mx-0">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-orange-400 mb-3">
            <ShieldCheck className="w-4 h-4" />
            <span>Verificación en 2 pasos por Gmail</span>
          </div>

          {emailConfigured ? (
            <>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50 leading-tight text-balance">
                Introduce el código enviado a tu Gmail
              </h1>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Para proteger tus canales conectados, enviamos un código único de 6 dígitos a{' '}
                <span className="text-zinc-200 font-medium">{maskedEmail}</span>.
              </p>

              <form onSubmit={handleFormSubmit} className="mt-6 space-y-5">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2.5">
                    Código de 6 dígitos (caduca en 10 min)
                  </label>
                  <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
                    {digits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          inputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                        maxLength={6}
                        value={digit}
                        disabled={verifying}
                        onChange={(e) => handleDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleKeyDown(idx, e)}
                        onPaste={handlePaste}
                        aria-label={`Dígito ${idx + 1} del código`}
                        className="h-13 sm:h-14 w-full text-center font-mono text-xl sm:text-2xl font-bold rounded-lg bg-[#14141a] border border-zinc-700/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none text-zinc-50 transition-all disabled:opacity-50"
                      />
                    ))}
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberDevice}
                    onChange={(e) => setRememberDevice(e.target.checked)}
                    disabled={verifying}
                    className="w-4 h-4 rounded border-zinc-700 bg-[#14141a] accent-[#f97316] cursor-pointer"
                  />
                  <span>Recordar este dispositivo durante 7 días</span>
                </label>

                <button
                  type="submit"
                  disabled={verifying || joinedCode.length < CODE_LENGTH}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] active:scale-[0.99] text-zinc-950 font-semibold text-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {verifying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verificando código...</span>
                    </>
                  ) : (
                    <>
                      <span>Verificar y entrar</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-zinc-500">¿No te ha llegado el correo?</span>
                  <button
                    type="button"
                    disabled={sending || cooldown > 0}
                    onClick={() => void sendCode()}
                    className="inline-flex items-center gap-1.5 font-medium text-orange-400 hover:text-orange-300 disabled:text-zinc-500 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {sending ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Enviando...</span>
                      </>
                    ) : cooldown > 0 ? (
                      <span>Reenviar en {cooldown}s</span>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{codeSentOnce ? 'Reenviar código' : 'Enviar código'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50 leading-tight text-balance">
                Activa el envío de códigos a tu Gmail
              </h1>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                El sistema de códigos de 6 dígitos ya está listo para{' '}
                <span className="text-zinc-200 font-medium">{email}</span>. Solo falta
                añadir tu clave de envío de Gmail en los Secretos de la app:
              </p>

              <div className="mt-5 p-4 rounded-xl bg-[#14141a] border border-zinc-800 space-y-3 text-xs text-zinc-300 leading-relaxed">
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-orange-500/15 border border-orange-500/30 text-orange-300 font-mono font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <div>
                    <p className="font-medium text-zinc-100">
                      Crea una Contraseña de Aplicación de Google
                    </p>
                    <p className="text-zinc-400 mt-0.5">
                      Entra en tu Cuenta de Google (con verificación en 2 pasos activa) y genera una contraseña de 16 letras para «CreatorHub Studio».
                    </p>
                    <a
                      href="https://myaccount.google.com/apppasswords"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 mt-1.5 text-orange-400 hover:text-orange-300 font-medium"
                    >
                      <span>Abrir Contraseñas de aplicaciones de Google</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-orange-500/15 border border-orange-500/30 text-orange-300 font-mono font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div>
                    <p className="font-medium text-zinc-100">
                      Guarda 2 variables en Settings → Secrets
                    </p>
                    <div className="mt-1.5 space-y-1 font-mono text-[11px] text-zinc-200">
                      <div className="px-2.5 py-1.5 rounded bg-[#0c0c0f] border border-zinc-800">
                        <span className="text-orange-400">SMTP_USER</span> = tu correo Gmail (ej. {email})
                      </div>
                      <div className="px-2.5 py-1.5 rounded bg-[#0c0c0f] border border-zinc-800">
                        <span className="text-orange-400">SMTP_PASS</span> = la contraseña de aplicación de 16 letras
                      </div>
                    </div>
                    <p className="text-zinc-500 mt-1.5">
                      Alternativa: también puedes usar <code className="text-zinc-300">RESEND_API_KEY</code> si prefieres Resend.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-orange-500/15 border border-orange-500/30 text-orange-300 font-mono font-bold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <p className="text-zinc-300">
                    En cuanto añadas esas variables, cada inicio de sesión pedirá obligatoriamente el código de 6 dígitos enviado a tu Gmail.
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-2.5">
                <button
                  type="button"
                  disabled={rechecking}
                  onClick={() => void handleRecheck()}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-all cursor-pointer disabled:opacity-60"
                >
                  {rechecking ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Comprobando secretos...</span>
                    </>
                  ) : (
                    <>
                      <Mail className="w-4 h-4" />
                      <span>Ya añadí los secretos · Enviar código</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onContinueWithoutSetup}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#16161d] hover:bg-[#1e1e28] border border-zinc-800 text-zinc-300 text-xs font-medium transition-colors cursor-pointer"
                >
                  Entrar al estudio mientras configuro Gmail
                </button>
              </div>
            </>
          )}

          {statusMessage && !error && (
            <div
              role="status"
              className="mt-4 flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200 leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/50 border border-red-800/70 text-xs text-red-200 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="pt-5 border-t border-zinc-800/80 flex items-center gap-2.5 text-xs text-zinc-500">
          <KeyRound className="w-4 h-4 text-orange-400 shrink-0" />
          <span>
            Los códigos son de un solo uso, caducan a los 10 minutos y se bloquean tras 5 intentos fallidos.
          </span>
        </div>
      </div>

      {/* Right Visual Studio Panel */}
      <div className="lg:col-span-7 relative min-h-[260px] lg:min-h-dvh bg-[#111115] overflow-hidden flex items-end">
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

        <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/50 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0c0c0f]/75 via-transparent to-transparent" />

        <div className="relative z-10 p-8 sm:p-12 lg:p-16 max-w-2xl">
          <p className="text-xs font-mono text-orange-400 mb-3">
            Acceso protegido · Doble verificación por correo
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-100 leading-snug text-balance">
            Tus cuentas de YouTube, TikTok e Instagram siempre bajo tu control.
          </h2>
          <p className="mt-3 text-sm text-zinc-300 max-w-lg leading-relaxed">
            Aunque alguien conociera tu contraseña, nadie podrá entrar a tus Workspaces sin el código de 6 dígitos que llega exclusivamente a tu bandeja de Gmail.
          </p>
        </div>
      </div>
    </div>
  );
}
