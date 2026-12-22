import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Unlink,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  ConnectedAccountDTO,
  ProviderConfigStatus,
  SocialProvider,
} from '../types.ts';
import { PlatformIcon } from './BrandIcons.tsx';

interface ConnectedAccountsViewProps {
  workspaceId: number;
  workspaceName: string;
  accounts: ConnectedAccountDTO[];
  providerConfig: ProviderConfigStatus;
  initialSuccessMessage?: string | null;
  initialErrorMessage?: string | null;
  onRefreshAccounts: () => Promise<void>;
}

interface ProviderMeta {
  id: SocialProvider;
  name: string;
  protocol: string;
  description: string;
  envVars: string;
  dashboardUrl: string;
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    protocol: 'Google OAuth · YouTube Data API v3',
    description:
      'Conecta tu canal de YouTube para publicar vídeos largos o Shorts y programar estrenos directamente desde este Workspace.',
    envVars: 'YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET',
    dashboardUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    protocol: 'TikTok Login Kit · Content Posting API',
    description:
      'Vincula tu cuenta de TikTok para enviar vídeos verticales 9:16 con descripción y hashtags autorrellenados.',
    envVars: 'TIKTOK_CLIENT_KEY y TIKTOK_CLIENT_SECRET',
    dashboardUrl: 'https://developers.tiktok.com/apps',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    protocol: 'Inicio de sesión directo de Instagram · Reels',
    description:
      'Conecta directamente tu cuenta profesional de Instagram (Creador o Empresa) sin necesidad de tener cuenta de Facebook.',
    envVars: 'INSTAGRAM_APP_ID e INSTAGRAM_APP_SECRET (de API de Instagram)',
    dashboardUrl: 'https://developers.facebook.com/apps/',
  },
];

export function ConnectedAccountsView({
  workspaceId,
  workspaceName,
  accounts,
  providerConfig,
  initialSuccessMessage,
  initialErrorMessage,
  onRefreshAccounts,
}: ConnectedAccountsViewProps) {
  const [connectingProvider, setConnectingProvider] =
    useState<SocialProvider | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] =
    useState<SocialProvider | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(
    initialErrorMessage ?? null,
  );
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(
    initialSuccessMessage ?? null,
  );
  const [pendingManualAuth, setPendingManualAuth] = useState<{
    provider: SocialProvider;
    url: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tiktokTrailingSlash, setTiktokTrailingSlash] = useState(false);
  const [igDirectToken, setIgDirectToken] = useState('');
  const [igDirectAccountId, setIgDirectAccountId] = useState('');
  const [connectingIgToken, setConnectingIgToken] = useState(false);
  const [lastTikTokLaunch, setLastTikTokLaunch] = useState<{
    redirectUri: string;
    clientKeyMasked: string | null;
    url: string;
  } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  const popupClosedAtRef = useRef<number | null>(null);
  const pendingOAuthRef = useRef<{
    provider: SocialProvider;
    workspaceId: number;
    state: string;
    nonce: string;
    trailingSlash: boolean;
    startedAt: number;
  } | null>(null);

  useEffect(() => {
    if (initialSuccessMessage) {
      setFeedbackSuccess(initialSuccessMessage);
    }
  }, [initialSuccessMessage]);

  useEffect(() => {
    if (initialErrorMessage) {
      setFeedbackError(initialErrorMessage);
    }
  }, [initialErrorMessage]);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    popupClosedAtRef.current = null;
  };

  const pollPendingOAuthOnce = async () => {
    const pending = pendingOAuthRef.current;
    if (!pending || pollInFlightRef.current) return;

    if (Date.now() - pending.startedAt > 5 * 60 * 1000) {
      stopPolling();
      pendingOAuthRef.current = null;
      popupRef.current = null;
      setConnectingProvider(null);
      setFeedbackError(
        'La ventana de autorización tardó demasiado. Pulsa Conectar de nuevo.',
      );
      return;
    }

    pollInFlightRef.current = true;
    try {
      const res = await authFetch(
        `/api/workspaces/${pending.workspaceId}/oauth/${pending.provider}/poll-complete`,
        {
          method: 'POST',
          body: JSON.stringify({
            state: pending.state,
            nonce: pending.nonce,
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        status?: 'pending' | 'missing' | 'connected' | 'expired' | 'invalid' | 'error';
        error?: string;
      };

      // Verify this pending attempt is still the active one
      if (pendingOAuthRef.current?.state !== pending.state) return;

      if (data.status === 'connected') {
        stopPolling();
        pendingOAuthRef.current = null;
        try {
          popupRef.current?.close();
        } catch {
          // Ignore close error
        }
        popupRef.current = null;
        setConnectingProvider(null);
        setFeedbackError(null);
        setFeedbackSuccess(
          `Cuenta de ${pending.provider} conectada en "${workspaceName}".`,
        );
        await onRefreshAccounts();
        return;
      }

      if (data.status === 'error' || data.status === 'expired' || data.status === 'invalid') {
        stopPolling();
        pendingOAuthRef.current = null;
        popupRef.current = null;
        setConnectingProvider(null);
        setFeedbackError(
          data.error || 'No se pudo completar la conexión con la plataforma.',
        );
        return;
      }

      if (data.status === 'missing') {
        // Direct callback path may have already finished and deleted the state row
        stopPolling();
        pendingOAuthRef.current = null;
        popupRef.current = null;
        setConnectingProvider(null);
        try {
          const outcomeRes = await fetch(
            `/api/oauth/handoff-status?state=${encodeURIComponent(pending.state)}`,
          );
          const outcome = (await outcomeRes.json().catch(() => ({}))) as {
            status?: 'pending' | 'connected' | 'error';
            error?: string;
          };
          if (outcome.status === 'connected') {
            setFeedbackError(null);
            setFeedbackSuccess(
              `Cuenta de ${pending.provider} conectada en "${workspaceName}".`,
            );
          } else if (outcome.status === 'error') {
            setFeedbackError(
              outcome.error ||
                'No se pudo completar la conexión con la plataforma.',
            );
          }
        } catch {
          // Non-fatal; onRefreshAccounts below will still sync accounts and lastOAuthError
        }
        await onRefreshAccounts();
        return;
      }

      // Still pending: if popup was closed manually for > 4s without callback arriving, reset UI
      const popup = popupRef.current;
      if (popup && popup.closed) {
        if (popupClosedAtRef.current === null) {
          popupClosedAtRef.current = Date.now();
        } else if (Date.now() - popupClosedAtRef.current > 4000) {
          stopPolling();
          pendingOAuthRef.current = null;
          popupRef.current = null;
          setConnectingProvider(null);
          await onRefreshAccounts();
        }
      }
    } catch {
      // Transient network hiccup; next interval tick will retry
    } finally {
      pollInFlightRef.current = false;
    }
  };

  const startPolling = () => {
    stopPolling();
    pollTimerRef.current = window.setInterval(() => {
      void pollPendingOAuthOnce();
    }, 1200);
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      const data = event.data as
        | {
            type?: string;
            provider?: SocialProvider;
            error?: string;
            code?: string;
            state?: string;
            trailingSlash?: boolean;
          }
        | undefined;

      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        pendingOAuthRef.current = null;
        try {
          popupRef.current?.close();
        } catch {
          // Ignore close error
        }
        popupRef.current = null;
        setConnectingProvider(null);
        setFeedbackError(null);
        setFeedbackSuccess(
          `Cuenta de ${data.provider ?? 'plataforma'} conectada en "${workspaceName}".`,
        );
        void onRefreshAccounts();
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        pendingOAuthRef.current = null;
        popupRef.current = null;
        setConnectingProvider(null);
        setFeedbackError(
          data.error || 'No se pudo completar la conexión OAuth.',
        );
      } else if (
        data?.type === 'OAUTH_CALLBACK_HANDOFF' &&
        data.provider &&
        data.code &&
        data.state
      ) {
        const pending = pendingOAuthRef.current;
        if (
          !pending ||
          pending.provider !== data.provider ||
          pending.state !== data.state
        ) {
          return;
        }
        pendingOAuthRef.current = null;
        stopPolling();
        const activePopup = popupRef.current;
        popupRef.current = null;

        void (async () => {
          try {
            const completeRes = await authFetch(
              `/api/workspaces/${pending.workspaceId}/oauth/${pending.provider}/complete`,
              {
                method: 'POST',
                body: JSON.stringify({
                  code: data.code,
                  state: data.state,
                  nonce: pending.nonce,
                  trailingSlash: Boolean(
                    data.trailingSlash ?? pending.trailingSlash,
                  ),
                }),
              },
            );
            const completeJson = (await completeRes
              .json()
              .catch(() => ({}))) as { ok?: boolean; error?: string };

            try {
              activePopup?.close();
            } catch {
              // Ignore close error
            }

            if (!completeRes.ok || !completeJson.ok) {
              setConnectingProvider(null);
              setFeedbackError(
                completeJson.error ||
                  'No se pudo completar la conexión con la plataforma.',
              );
              return;
            }

            setConnectingProvider(null);
            setFeedbackError(null);
            setFeedbackSuccess(
              `Cuenta de ${pending.provider} conectada en "${workspaceName}".`,
            );
            await onRefreshAccounts();
          } catch (err) {
            try {
              activePopup?.close();
            } catch {
              // Ignore close error
            }
            setConnectingProvider(null);
            setFeedbackError(
              err instanceof Error
                ? err.message
                : 'No se pudo finalizar la conexión OAuth.',
            );
          }
        })();
      }
    };

    const handleResumeCheck = () => {
      if (pendingOAuthRef.current) {
        void pollPendingOAuthOnce();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && pendingOAuthRef.current) {
        void pollPendingOAuthOnce();
      }
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('focus', handleResumeCheck);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('focus', handleResumeCheck);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopPolling();
    };
  }, [onRefreshAccounts, workspaceName]);

  const handleConnect = async (provider: SocialProvider) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setPendingManualAuth(null);
    setConnectingProvider(provider);

    try {
      const useTrailingSlash = provider === 'tiktok' && tiktokTrailingSlash;
      const suffix = useTrailingSlash ? '?trailingSlash=1' : '';
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/oauth/${provider}/url${suffix}`,
        {
          method: 'POST',
          cache: 'no-store',
        },
      );
      const data = (await res.json()) as {
        url?: string;
        authorizeUrl?: string;
        state?: string;
        nonce?: string;
        redirectUri?: string;
        clientKeyMasked?: string | null;
        error?: string;
      };

      if (!res.ok || !data.url) {
        setConnectingProvider(null);
        setFeedbackError(
          data.error || `No se pudo iniciar la conexión con ${provider}.`,
        );
        return;
      }

      if (data.state && data.nonce) {
        pendingOAuthRef.current = {
          provider,
          workspaceId,
          state: data.state,
          nonce: data.nonce,
          trailingSlash: useTrailingSlash,
          startedAt: Date.now(),
        };
      }

      if (provider === 'tiktok') {
        setLastTikTokLaunch({
          redirectUri: data.redirectUri || '',
          clientKeyMasked:
            data.clientKeyMasked ?? providerConfig.tiktokKeyMasked ?? null,
          url: data.authorizeUrl || data.url,
        });
      }

      const popup = window.open(
        data.url,
        `creatorhub_oauth_${provider}_${Date.now()}`,
        'width=600,height=720',
      );
      if (!popup) {
        setConnectingProvider(null);
        setPendingManualAuth({ provider, url: data.url });
        setFeedbackError(
          'Tu navegador bloqueó la ventana emergente automática. Pulsa el botón "Abrir autorización" de abajo para continuar.',
        );
        return;
      }

      popupRef.current = popup;
      startPolling();
    } catch (err) {
      setConnectingProvider(null);
      setFeedbackError(
        err instanceof Error ? err.message : 'Error al solicitar enlace OAuth.',
      );
    }
  };

  const handleDisconnect = async (provider: SocialProvider) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setDisconnectingProvider(provider);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/accounts/${provider}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo desconectar la cuenta.');
      }
      setFeedbackSuccess('Cuenta desconectada de este Workspace.');
      await onRefreshAccounts();
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : 'Error al desconectar la cuenta.',
      );
    } finally {
      setDisconnectingProvider(null);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const accountByProvider = new Map(accounts.map((a) => [a.provider, a]));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Cuentas Conectadas
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Cada conexión OAuth pertenece exclusivamente al Workspace{' '}
            <span className="text-zinc-200 font-medium">{workspaceName}</span>.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
          {accounts.length} de 3 plataformas vinculadas
        </div>
      </div>

      {feedbackError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg bg-red-950/40 border border-red-800/70 text-sm text-red-200"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{feedbackError}</span>
          </div>
          {pendingManualAuth && (
            <a
              href={pendingManualAuth.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                setConnectingProvider(pendingManualAuth.provider);
                setPendingManualAuth(null);
                setFeedbackError(null);
                startPolling();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <span>Abrir autorización</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {feedbackSuccess && (
        <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-950/35 border border-emerald-800/60 text-sm text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 sm:gap-6">
        {PROVIDERS.map((meta) => {
          const connected = accountByProvider.get(meta.id);
          const isConfigured = providerConfig[meta.id];
          const rawCallbackUrl =
            providerConfig.callbacks?.[meta.id] ||
            `${window.location.origin}/auth/callback/${meta.id}`;
          const callbackUrl =
            meta.id === 'tiktok' &&
            tiktokTrailingSlash &&
            !rawCallbackUrl.endsWith('/')
              ? `${rawCallbackUrl}/`
              : rawCallbackUrl;
          const isConnecting = connectingProvider === meta.id;
          const isDisconnecting = disconnectingProvider === meta.id;

          return (
            <section
              key={meta.id}
              className="rounded-xl bg-[#111115] border border-zinc-800/90 p-6 flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-lg bg-[#18181f] border border-zinc-800 flex items-center justify-center shrink-0">
                      <PlatformIcon provider={meta.id} className="w-6 h-6" />
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-semibold text-zinc-100 leading-tight">
                        {meta.name}
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">{meta.protocol}</p>
                    </div>
                  </div>
                </div>

                {/* Unboxed semantic state line */}
                <div className="flex items-center gap-2 text-xs">
                  {connected ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="text-emerald-400 font-medium">Conectada</span>
                      <span className="text-zinc-600" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-zinc-500 font-mono tabular-nums">
                        {new Date(connected.connectedAt).toLocaleDateString('es-ES')}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                      <span className="text-zinc-400">Sin conectar</span>
                      <span className="text-zinc-600" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-zinc-500">
                        {isConfigured
                          ? 'OAuth listo'
                          : 'Requiere credenciales en Secrets'}
                      </span>
                    </>
                  )}
                </div>

                {connected ? (
                  <div className="pt-4 border-t border-zinc-800/80 flex items-center gap-3.5">
                    {connected.avatarUrl ? (
                      <img
                        src={connected.avatarUrl}
                        alt={connected.accountName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover border border-zinc-700 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-sm font-semibold text-zinc-200 shrink-0">
                        {connected.accountName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-100 truncate">
                        {connected.accountName}
                      </p>
                      {connected.accountHandle && (
                        <p className="text-xs font-mono text-zinc-400 truncate mt-0.5">
                          {connected.accountHandle}
                        </p>
                      )}
                      <p className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                        ID: {connected.externalAccountId}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    {meta.description}
                  </p>
                )}

                {!connected && (
                  <div className="pt-4 border-t border-zinc-800/80 space-y-2 text-xs text-zinc-400">
                    <p className="text-zinc-300 font-medium">
                      {isConfigured
                        ? 'URI de redireccionamiento para este enlace:'
                        : `Configuración requerida (${meta.envVars}):`}
                    </p>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-[#0b0b0e] border border-zinc-800/90 font-mono text-[11px] text-zinc-300">
                      <span className="break-all select-all">{callbackUrl}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(callbackUrl, meta.id)}
                        className="text-zinc-400 hover:text-orange-400 shrink-0 cursor-pointer"
                        title="Copiar URL de callback"
                      >
                        {copiedKey === meta.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    {meta.id === 'instagram' && (
                      <div className="rounded-lg bg-[#0b0b0e] border border-orange-500/35 p-3 text-[11px] leading-relaxed space-y-2">
                        {isConfigured && (
                          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-zinc-800/80">
                            <span className="text-zinc-500">INSTAGRAM_APP_ID activo:</span>
                            <span className="font-mono font-medium text-orange-300">
                              {providerConfig.instagramAppIdMasked ?? '—'}
                            </span>
                          </div>
                        )}
                        <p className="text-zinc-200 font-medium">
                          Conexión rápida directa (sin error de Meta OAuth):
                        </p>
                        <p className="text-zinc-400">
                          En Meta Developers → <strong>Paso 2 («Generar identificadores de acceso»)</strong>, pulsa <strong>Generar identificador</strong> junto a tu cuenta de Instagram, cópialo y pégalo aquí:
                        </p>
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="password"
                              value={igDirectToken}
                              onChange={(e) => setIgDirectToken(e.target.value)}
                              disabled={connectingIgToken}
                              placeholder="Pega aquí el token (IGAA... o EAA...)"
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-zinc-950 border border-zinc-700 focus:border-orange-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 font-mono"
                            />
                            <button
                              type="button"
                              disabled={connectingIgToken || !igDirectToken.trim()}
                              onClick={async () => {
                                setFeedbackError(null);
                                setFeedbackSuccess(null);
                                setConnectingIgToken(true);
                                try {
                                  const res = await authFetch(
                                    `/api/workspaces/${workspaceId}/accounts/instagram/connect-token`,
                                    {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        accessToken: igDirectToken.trim(),
                                        igAccountId: igDirectAccountId.trim(),
                                      }),
                                    },
                                  );
                                  const data = (await res.json().catch(() => ({}))) as {
                                    ok?: boolean;
                                    accountName?: string;
                                    accountHandle?: string | null;
                                    error?: string;
                                  };
                                  if (!res.ok || !data.ok) {
                                    throw new Error(
                                      data.error ||
                                        'No se pudo conectar Instagram con ese token.',
                                    );
                                  }
                                  setIgDirectToken('');
                                  setIgDirectAccountId('');
                                  await onRefreshAccounts();
                                  setFeedbackSuccess(
                                    `Instagram conectado correctamente (${data.accountHandle || data.accountName || 'cuenta profesional'}).`,
                                  );
                                } catch (err) {
                                  setFeedbackError(
                                    err instanceof Error
                                      ? err.message
                                      : 'No se pudo verificar el token de Instagram.',
                                  );
                                } finally {
                                  setConnectingIgToken(false);
                                }
                              }}
                              className="px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-zinc-950 text-xs font-semibold cursor-pointer shrink-0 transition-colors"
                            >
                              {connectingIgToken ? 'Conectando...' : 'Conectar'}
                            </button>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={igDirectAccountId}
                            onChange={(e) => setIgDirectAccountId(e.target.value)}
                            disabled={connectingIgToken}
                            placeholder="ID de cuenta opcional (ej. 17841427421694219)"
                            className="w-full px-2.5 py-1.5 rounded-md bg-zinc-950 border border-zinc-800 focus:border-orange-500 focus:outline-none text-[11px] text-zinc-200 placeholder:text-zinc-600 font-mono"
                          />
                        </div>
                      </div>
                    )}
                    {meta.id === 'tiktok' && isConfigured && (
                      <div className="rounded-lg bg-[#0b0b0e] border border-zinc-800/80 p-2.5 text-[11px] leading-relaxed space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-zinc-500">Client Key activo:</span>
                          <span
                            className={`font-mono font-medium ${
                              providerConfig.tiktokMode === 'sandbox'
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {providerConfig.tiktokMode === 'sandbox'
                              ? `Sandbox (${providerConfig.tiktokKeyMasked ?? `${providerConfig.tiktokKeyPrefix ?? 'sb'}…`})`
                              : providerConfig.tiktokMode === 'production'
                                ? `Producción (${providerConfig.tiktokKeyMasked ?? `${providerConfig.tiktokKeyPrefix ?? 'aw'}…`})`
                                : (providerConfig.tiktokKeyMasked ?? `${providerConfig.tiktokKeyPrefix ?? '...'}…`)}
                          </span>
                        </div>
                        {providerConfig.tiktokHasCustomRedirect && (
                          <p className="text-amber-300/90">
                            Hay una variable <code>TIKTOK_REDIRECT_URI</code> personalizada activa en Secrets.
                          </p>
                        )}
                        {providerConfig.tiktokMode === 'production' ? (
                          <p className="text-amber-300/90">
                            Estás usando un Client Key de <strong>Producción</strong>. Si configuraste el <strong>Sandbox</strong>, sustituye <code>TIKTOK_CLIENT_KEY</code> y <code>TIKTOK_CLIENT_SECRET</code> por los del Sandbox (empiezan por <code>sbaw...</code>).
                          </p>
                        ) : (
                          <p className="text-zinc-500">
                            Comprueba que el <strong>Client Key</strong> de arriba coincida con tu Sandbox y que la URI esté en <strong>Productos → Login Kit → Web → URI de redireccionamiento</strong> (y pulsa <strong>Aplicar cambios</strong>).
                          </p>
                        )}
                        {!providerConfig.tiktokHasCustomRedirect && (
                          <label className="flex items-center gap-2 pt-1.5 border-t border-zinc-800/70 text-zinc-400 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={tiktokTrailingSlash}
                              onChange={(e) => setTiktokTrailingSlash(e.target.checked)}
                              className="rounded border-zinc-700 bg-zinc-900 accent-orange-500"
                            />
                            <span>
                              Enviar con barra final <code className="text-zinc-300">/</code> (si en TikTok pusiste <code className="text-zinc-300">.../tiktok/</code>)
                            </span>
                          </label>
                        )}
                        {lastTikTokLaunch && (
                          <div className="pt-1.5 border-t border-zinc-800/70 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-zinc-400">
                              <span>Último envío:</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(lastTikTokLaunch.url, 'tiktok_url')
                                }
                                className="inline-flex items-center gap-1 text-orange-400 hover:text-orange-300 cursor-pointer"
                              >
                                {copiedKey === 'tiktok_url' ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span className="text-emerald-400">Copiado</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copiar enlace OAuth</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <p className="font-mono text-[10px] text-zinc-400 break-all">
                              redirect_uri={lastTikTokLaunch.redirectUri}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                    {!isConfigured && (
                      <a
                        href={meta.dashboardUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-orange-400 hover:text-orange-300 transition-colors"
                      >
                        <span>Abrir consola de {meta.name}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-zinc-800/80 flex items-center gap-2.5">
                {connected ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleConnect(meta.id)}
                      disabled={isConnecting || isDisconnecting}
                      className="flex-1 px-4 py-2 rounded-lg bg-[#1a1a22] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {isConnecting ? 'Reconectando...' : 'Reconectar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDisconnect(meta.id)}
                      disabled={isDisconnecting || isConnecting}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-900/70 text-xs font-medium text-red-300 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>{isDisconnecting ? 'Desconectando...' : 'Desconectar'}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleConnect(meta.id)}
                    disabled={isConnecting}
                    className="w-full px-4 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {isConnecting
                      ? `Autorizando ${meta.name}...`
                      : `Conectar ${meta.name}`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
