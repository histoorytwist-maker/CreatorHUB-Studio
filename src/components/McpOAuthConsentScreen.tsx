import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Globe,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';

export interface McpOAuthRequestParams {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
  resource: string;
}

interface AuthorizeInfoResponse {
  clientId: string;
  clientName: string;
  redirectUri: string;
  redirectHost: string;
  scope: string;
}

interface McpOAuthConsentScreenProps {
  request: McpOAuthRequestParams;
  userEmail: string;
  userDisplayName: string | null;
  onCancelToStudio: () => void;
}

export function McpOAuthConsentScreen({
  request,
  userEmail,
  userDisplayName,
  onCancelToStudio,
}: McpOAuthConsentScreenProps) {
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<AuthorizeInfoResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    let active = true;
    const loadInfo = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          client_id: request.clientId,
          redirect_uri: request.redirectUri,
          response_type: request.responseType || 'code',
          code_challenge: request.codeChallenge,
          code_challenge_method: request.codeChallengeMethod || 'S256',
          scope: request.scope || 'mcp:tools',
        });
        const res = await authFetch(
          `/api/mcp/oauth/authorize-info?${params.toString()}`,
        );
        const data = (await res.json().catch(() => ({}))) as Partial<AuthorizeInfoResponse> & {
          error?: string;
        };
        if (!res.ok || !data.clientId || !data.clientName || !data.redirectHost) {
          throw new Error(
            data.error ||
              'La solicitud de autorización OAuth no es válida o ha caducado.',
          );
        }
        if (active) {
          setInfo({
            clientId: data.clientId,
            clientName: data.clientName,
            redirectUri: data.redirectUri || request.redirectUri,
            redirectHost: data.redirectHost,
            scope: data.scope || request.scope || 'mcp:tools',
          });
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudo verificar la solicitud OAuth.',
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void loadInfo();
    return () => {
      active = false;
    };
  }, [request]);

  const handleDecision = async (decision: 'approve' | 'deny') => {
    setSubmitting(decision);
    setError(null);
    try {
      const res = await authFetch('/api/mcp/oauth/approve', {
        method: 'POST',
        body: JSON.stringify({
          clientId: request.clientId,
          redirectUri: request.redirectUri,
          codeChallenge: request.codeChallenge,
          codeChallengeMethod: request.codeChallengeMethod || 'S256',
          state: request.state,
          scope: request.scope || 'mcp:tools',
          resource: request.resource || undefined,
          decision,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.redirectUrl) {
        throw new Error(
          data.error || 'No se pudo completar la autorización OAuth.',
        );
      }
      window.location.assign(data.redirectUrl);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error al responder a la solicitud OAuth.',
      );
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg rounded-2xl bg-[#111115] border border-zinc-800/90 p-6 sm:p-8 shadow-2xl space-y-6">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/15 border border-orange-500/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-orange-400" />
            </div>
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-orange-400">
                CreatorHub Studio · OAuth 2.1
              </div>
              <h1 className="font-display text-lg sm:text-xl font-semibold text-zinc-50 tracking-tight">
                Autorizar acceso externo
              </h1>
            </div>
          </div>
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
        </div>

        {loading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-zinc-400 text-sm">
            <Loader2 className="w-6 h-6 text-orange-400 animate-spin" />
            <span>Verificando solicitud de conexión OAuth...</span>
          </div>
        ) : error && !info ? (
          <div className="space-y-5">
            <div
              role="alert"
              className="flex items-start gap-3 p-4 rounded-xl bg-red-950/40 border border-red-800/70 text-sm text-red-200"
            >
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-red-100">
                  Solicitud OAuth no válida
                </div>
                <p className="text-xs text-red-200/90 leading-relaxed">{error}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={onCancelToStudio}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Volver a CreatorHub Studio</span>
            </button>
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-950/40 border border-red-800/70 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Requesting App Summary */}
            <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/80 p-4 space-y-3">
              <p className="text-sm text-zinc-200 leading-relaxed">
                <strong className="text-orange-300 font-semibold">
                  {info?.clientName}
                </strong>{' '}
                solicita permiso para conectarse a tu cuenta privada de CreatorHub Studio.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-zinc-800/80 text-xs">
                <div className="text-zinc-400">
                  Cuenta:{' '}
                  <span className="text-zinc-100 font-medium">
                    {userDisplayName ? `${userDisplayName} (${userEmail})` : userEmail}
                  </span>
                </div>
                <div className="inline-flex items-center gap-1.5 text-zinc-400 font-mono">
                  <Globe className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="text-zinc-300">{info?.redirectHost}</span>
                </div>
              </div>
            </div>

            {/* Permissions List */}
            <div className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Permisos solicitados
              </h2>
              <ul className="space-y-2 text-xs text-zinc-300">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Ver tus Workspaces, cuentas conectadas, guiones y métricas de rendimiento.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Generar clips y guiones virales (con puntuación 1–100 y sincronización musical) desde YouTube, Twitch y Kick.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Consultar tus mejores horas de publicación y el registro de pagos por visitas.
                  </span>
                </li>
              </ul>
            </div>

            <p className="text-[11px] text-zinc-500 leading-relaxed">
              La sesión se protege con código de un solo uso y verificación PKCE. Puedes revocar este acceso en cualquier momento desde la pestaña <strong className="text-zinc-300">ChatGPT (MCP)</strong>.
            </p>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleDecision('approve')}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting === 'approve' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Autorizando...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Autorizar acceso</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleDecision('deny')}
                className="sm:w-36 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting === 'deny' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <XCircle className="w-4 h-4" />
                    <span>Denegar</span>
                  </>
                )}
              </button>
            </div>

            <div className="text-center pt-1">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={onCancelToStudio}
                className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
              >
                Volver a CreatorHub Studio sin autorizar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
