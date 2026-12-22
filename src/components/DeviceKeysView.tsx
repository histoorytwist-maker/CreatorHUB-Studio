import React, { useCallback, useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { PasskeyDTO } from '../types.ts';

interface DeviceKeysViewProps {
  userEmail: string;
  authMethod: 'passkey' | 'gmail_code' | 'google';
  onPasskeyCountChanged: (count: number) => void;
}

function guessDefaultDeviceName(): string {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('cros')) return 'Mi Chromebook';
  if (ua.includes('iphone')) return 'Mi iPhone';
  if (ua.includes('ipad')) return 'Mi iPad';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mi Mac';
  if (ua.includes('android')) return 'Mi Android';
  if (ua.includes('windows')) return 'Mi PC Windows';
  return 'Este dispositivo';
}

export function DeviceKeysView({
  userEmail,
  authMethod,
  onPasskeyCountChanged,
}: DeviceKeysViewProps) {
  const [passkeys, setPasskeys] = useState<PasskeyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [deviceName, setDeviceName] = useState(() => guessDefaultDeviceName());
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [iframeHint, setIframeHint] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const loadPasskeys = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/auth/passkeys');
      const data = (await res.json()) as {
        passkeys?: PasskeyDTO[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudieron cargar tus llaves.');
      }
      const list = data.passkeys ?? [];
      setPasskeys(list);
      onPasskeyCountChanged(list.length);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error al cargar las llaves del dispositivo.',
      );
    } finally {
      setLoading(false);
    }
  }, [onPasskeyCountChanged]);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIframeHint(false);

    if (typeof window === 'undefined' || !window.PublicKeyCredential) {
      setError(
        'Este navegador no admite llaves del dispositivo (WebAuthn / Passkeys).',
      );
      return;
    }

    setRegistering(true);
    try {
      const optRes = await authFetch('/api/auth/passkey/register/options', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.challengeId || !optData.options) {
        throw new Error(
          optData.error || 'No se pudo iniciar el registro de la llave.',
        );
      }

      const attestation = await startRegistration({
        optionsJSON: optData.options,
      });

      const verifyRes = await authFetch('/api/auth/passkey/register/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: optData.challengeId,
          response: attestation,
          deviceName: deviceName.trim() || guessDefaultDeviceName(),
        }),
      });
      const verifyData = (await verifyRes.json()) as {
        ok?: boolean;
        passkey?: PasskeyDTO;
        error?: string;
      };
      if (!verifyRes.ok || !verifyData.ok || !verifyData.passkey) {
        throw new Error(
          verifyData.error || 'No se pudo guardar la llave del dispositivo.',
        );
      }

      const nextList = [verifyData.passkey, ...passkeys];
      setPasskeys(nextList);
      onPasskeyCountChanged(nextList.length);
      setSuccessMsg(
        `Llave «${verifyData.passkey.deviceName}» guardada correctamente. A partir de ahora puedes entrar en 1 toque sin contraseña.`,
      );
    } catch (err: unknown) {
      const name =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: string }).name)
          : '';
      const rawMessage = err instanceof Error ? err.message : '';
      const isInIframe = window.self !== window.top;

      if (name === 'InvalidStateError') {
        setError('Este dispositivo ya tiene una llave registrada en esta cuenta.');
      } else if (name === 'SecurityError' || (name === 'NotAllowedError' && isInIframe)) {
        setIframeHint(true);
        setError(
          'El navegador bloquea registrar llaves dentro de una vista previa incrustada. Abre la app en una pestaña nueva y pulsa Guardar llave.',
        );
      } else if (name === 'NotAllowedError') {
        setError('Cancelaste la creación de la llave en tu dispositivo.');
      } else {
        setError(
          rawMessage || 'No se pudo registrar la llave de este dispositivo.',
        );
      }
    } finally {
      setRegistering(false);
    }
  };

  const handleDeletePasskey = async (id: number) => {
    setDeletingId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/auth/passkeys/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo eliminar la llave.');
      }
      const nextList = passkeys.filter((p) => p.id !== id);
      setPasskeys(nextList);
      onPasskeyCountChanged(nextList.length);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al eliminar la llave.',
      );
    } finally {
      setDeletingId(null);
    }
  };

  const methodLabel =
    authMethod === 'passkey'
      ? 'Llave del dispositivo (Passkey)'
      : authMethod === 'gmail_code'
        ? 'Código enviado a tu Gmail (sin contraseña)'
        : 'Cuenta de Google';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Llaves del dispositivo y Acceso
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Guarda una llave (Face ID, Touch ID, Windows Hello o PIN) en tus dispositivos para entrar en 1 toque sin contraseña.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
          {passkeys.length} {passkeys.length === 1 ? 'llave activa' : 'llaves activas'}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-2 p-4 rounded-xl bg-red-950/40 border border-red-800/70 text-sm text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          {iframeHint && (
            <a
              href={window.location.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-orange-300 hover:text-orange-200 font-medium pl-6"
            >
              <span>Abrir en pestaña nueva para registrar la llave</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-950/40 border border-emerald-800/70 text-sm text-emerald-200"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Register New Device Key Card */}
        <form
          onSubmit={handleRegisterPasskey}
          className="lg:col-span-7 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-5"
        >
          <div className="flex items-center gap-2.5">
            <Fingerprint className="w-5 h-5 text-orange-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Registrar llave en este dispositivo
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Vinculada de forma cifrada a <span className="text-zinc-200">{userEmail}</span>.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="device-key-name"
              className="block text-xs font-medium text-zinc-300"
            >
              Nombre para identificar este dispositivo
            </label>
            <input
              id="device-key-name"
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              maxLength={60}
              placeholder="Ej. Mi Chromebook, iPhone personal, PC Casa"
              disabled={registering}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100"
            />
          </div>

          <button
            type="submit"
            disabled={registering}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {registering ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Esperando huella / PIN...</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" />
                <span>Guardar llave en este dispositivo</span>
              </>
            )}
          </button>
        </form>

        {/* Persistent Session Status Card */}
        <div className="lg:col-span-5 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Sesión permanente activa
            </h2>
          </div>

          <div className="rounded-lg bg-[#0b0b0e] border border-zinc-800/80 p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Cuenta</span>
              <span className="text-zinc-100 font-medium truncate">{userEmail}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Método actual</span>
              <span className="text-orange-300 font-medium">{methodLabel}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Duración</span>
              <span className="text-emerald-400 font-mono">30 días (auto-renovable)</span>
            </div>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            Tu sesión se guarda de forma segura en la base de datos con una cookie cifrada HttpOnly. Al recargar o actualizar la app seguirás dentro sin volver a iniciar sesión.
          </p>
        </div>
      </div>

      {/* Saved Passkeys Table */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-zinc-200">
          Llaves guardadas en tu cuenta
        </h2>

        {loading ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-6 text-xs text-zinc-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
            <span>Cargando llaves...</span>
          </div>
        ) : passkeys.length === 0 ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-8 text-center text-sm text-zinc-500">
            <KeyRound className="w-5 h-5 text-zinc-600 mx-auto mb-2" />
            Aún no has guardado ninguna llave de dispositivo. Pulsa <strong className="text-zinc-300">Guardar llave en este dispositivo</strong> arriba para activar el acceso en 1 toque.
          </div>
        ) : (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-800/80 text-xs text-zinc-400">
                  <th className="py-3 px-4 font-medium">Dispositivo</th>
                  <th className="py-3 px-4 font-medium">Tipo</th>
                  <th className="py-3 px-4 font-medium">Último uso</th>
                  <th className="py-3 px-4 font-medium">Creada</th>
                  <th className="py-3 px-4 font-medium text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {passkeys.map((pk) => {
                  const confirming = confirmDeleteId === pk.id;
                  return (
                    <tr
                      key={pk.id}
                      className="hover:bg-zinc-900/50 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <Laptop className="w-4 h-4 text-orange-400 shrink-0" />
                          <div>
                            <div className="font-medium text-zinc-100">
                              {pk.deviceName}
                            </div>
                            <div className="text-[11px] font-mono text-zinc-500">
                              {pk.rpId}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-400">
                        {pk.backedUp
                          ? 'Llave sincronizada (Passkey)'
                          : 'Llave local del dispositivo'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-400">
                        {pk.lastUsedAt
                          ? new Date(pk.lastUsedAt).toLocaleString('es-ES', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })
                          : 'Recién creada'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-500">
                        {new Date(pk.createdAt).toLocaleDateString('es-ES')}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <button
                              type="button"
                              disabled={deletingId === pk.id}
                              onClick={() => void handleDeletePasskey(pk.id)}
                              className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-medium cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === pk.id ? '...' : 'Eliminar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(pk.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs text-zinc-400 hover:text-red-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Eliminar</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
