import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Fingerprint,
  Link2,
  Loader2,
  Menu,
  Plug,
  Sparkles,
  X,
} from 'lucide-react';
import {
  auth,
  authFetch,
  clearOtpSessionToken,
  logOut,
  setOtpSessionToken,
} from './lib/firebase.ts';
import { useStudioClipMedia } from './lib/useStudioClipMedia.ts';
import { LoginScreen } from './components/LoginScreen.tsx';
import { EmailOtpScreen } from './components/EmailOtpScreen.tsx';
import { Sidebar, type StudioTab } from './components/Sidebar.tsx';
import { ConnectedAccountsView } from './components/ConnectedAccountsView.tsx';
import { ScriptGeneratorView } from './components/ScriptGeneratorView.tsx';
import { ReviewZoneView } from './components/ReviewZoneView.tsx';
import { PublisherView } from './components/PublisherView.tsx';
import { PayoutsCalculatorView } from './components/PayoutsCalculatorView.tsx';
import { McpConnectView } from './components/McpConnectView.tsx';
import { DeviceKeysView } from './components/DeviceKeysView.tsx';
import {
  McpOAuthConsentScreen,
  type McpOAuthRequestParams,
} from './components/McpOAuthConsentScreen.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import type {
  AppSessionUserDTO,
  ClipPayoutDTO,
  ConnectedAccountDTO,
  SocialProvider,
  ProviderConfigStatus,
  PublicationDTO,
  ScriptDTO,
  WorkspaceDTO,
} from './types.ts';

interface AppUserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
}

type SettingsSubTab = 'accounts' | 'mcp' | 'security';

const TAB_TITLES: Record<StudioTab, string> = {
  generator: 'Generador de Scripts',
  review: 'Zona de Revisión',
  publish: 'Publicar',
  payouts: 'Ganancias',
  settings: 'Configuración',
};

export default function App() {
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<AppSessionUserDTO | null>(null);
  const [magicLinkError, setMagicLinkError] = useState<string | null>(null);
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [dismissPasskeyPrompt, setDismissPasskeyPrompt] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [otpState, setOtpState] = useState<
    'idle' | 'checking' | 'required' | 'setup_needed' | 'verified'
  >('idle');
  const [otpInfo, setOtpInfo] = useState<{
    email: string;
    maskedEmail: string;
    emailConfigured: boolean;
  } | null>(null);

  const [profile, setProfile] = useState<AppUserProfile | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<number | null>(null);
  const clipMedia = useStudioClipMedia(activeWorkspaceId);
  const [providerConfig, setProviderConfig] = useState<ProviderConfigStatus>({
    youtube: false,
    tiktok: false,
    instagram: false,
    callbacks: { youtube: '', tiktok: '', instagram: '' },
  });

  const [accounts, setAccounts] = useState<ConnectedAccountDTO[]>([]);
  const [scripts, setScripts] = useState<ScriptDTO[]>([]);
  const [publications, setPublications] = useState<PublicationDTO[]>([]);
  const [payouts, setPayouts] = useState<ClipPayoutDTO[]>([]);

  const [activeTab, setActiveTab] = useState<StudioTab>(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'accounts' || tab === 'mcp' || tab === 'security' || tab === 'settings') {
      return 'settings';
    }
    return 'generator';
  });
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'mcp') return 'mcp';
    if (tab === 'security') return 'security';
    return 'accounts';
  });
  const [oauthSuccessBanner, setOauthSuccessBanner] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('oauth') === 'success') {
      const provider = params.get('provider') || 'la plataforma';
      return `Cuenta de ${provider} conectada correctamente.`;
    }
    return null;
  });
  const [oauthErrorBanner, setOauthErrorBanner] = useState<string | null>(null);
  const [mcpOAuthRequest, setMcpOAuthRequest] =
    useState<McpOAuthRequestParams | null>(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mcp_oauth') !== '1') return null;
      const clientId = params.get('client_id') || '';
      const redirectUri = params.get('redirect_uri') || '';
      const codeChallenge = params.get('code_challenge') || '';
      if (!clientId || !redirectUri || !codeChallenge) return null;
      return {
        clientId,
        redirectUri,
        responseType: params.get('response_type') || 'code',
        codeChallenge,
        codeChallengeMethod: params.get('code_challenge_method') || 'S256',
        state: params.get('state') || '',
        scope: params.get('scope') || 'mcp:tools',
        resource: params.get('resource') || '',
      };
    });
  const [reviewScriptId, setReviewScriptId] = useState<number | null>(null);
  const [publishScriptId, setPublishScriptId] = useState<number | null>(null);

  const [bootstrapping, setBootstrapping] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerWsOpen, setHeaderWsOpen] = useState(false);

  // Clean non-OAuth URL flags on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mcp_oauth') === '1' || params.has('magic_token')) return;
    if (params.has('tab') || params.has('oauth')) {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Boot 1: Restore persistent 30-day HttpOnly session (and process 1-click Gmail magic_token if present)
  useEffect(() => {
    let active = true;
    const bootstrapPersistentSession = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const magicToken = params.get('magic_token')?.trim() || '';

        if (magicToken) {
          // Strip magic_token immediately from address bar
          const keepOAuth = params.get('mcp_oauth') === '1';
          if (!keepOAuth) {
            window.history.replaceState({}, '', '/');
          }
          const verifyRes = await fetch('/api/auth/passwordless/verify', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'CreatorHubStudio',
            },
            body: JSON.stringify({ magicToken }),
          });
          const verifyData = (await verifyRes.json().catch(() => ({}))) as {
            ok?: boolean;
            user?: AppSessionUserDTO;
            error?: string;
          };
          if (active && verifyRes.ok && verifyData.ok && verifyData.user) {
            setSessionUser(verifyData.user);
            setPasskeyCount(verifyData.user.passkeyCount);
            setSessionReady(true);
            return;
          }
          if (active && verifyData.error) {
            setMagicLinkError(verifyData.error);
          }
        }

        const res = await fetch('/api/auth/session', {
          credentials: 'include',
          headers: { 'X-Requested-With': 'CreatorHubStudio' },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated?: boolean;
            user?: AppSessionUserDTO;
          };
          if (active && data.authenticated && data.user) {
            setSessionUser(data.user);
            setPasskeyCount(data.user.passkeyCount);
          }
        }
      } catch {
        // Fallback cleanly to Firebase / LoginScreen
      } finally {
        if (active) {
          setSessionReady(true);
        }
      }
    };

    void bootstrapPersistentSession();
    return () => {
      active = false;
    };
  }, []);

  // Boot 2: Listen to Firebase Auth state (used for Google popup fallback)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        clearOtpSessionToken();
        setOtpState('idle');
        setOtpInfo(null);
      }
    });
    return () => unsubscribe();
  }, []);

  const checkOtpStatus = useCallback(async (): Promise<boolean> => {
    setOtpState('checking');
    setGlobalError(null);
    try {
      const res = await authFetch('/api/auth/otp/status');
      if (!res.ok) {
        throw new Error('No se pudo comprobar la verificación en 2 pasos.');
      }
      const data = (await res.json()) as {
        email: string;
        maskedEmail: string;
        emailConfigured: boolean;
        verified: boolean;
      };
      setOtpInfo({
        email: data.email,
        maskedEmail: data.maskedEmail,
        emailConfigured: data.emailConfigured,
      });

      if (data.verified) {
        setOtpState('verified');
        return true;
      }
      if (data.emailConfigured) {
        setOtpState('required');
        return true;
      }
      setOtpState('setup_needed');
      return false;
    } catch (err) {
      setGlobalError(
        err instanceof Error
          ? err.message
          : 'Error al comprobar la verificación por Gmail.',
      );
      setOtpState('required');
      return false;
    }
  }, []);

  // Only run Firebase OTP check when there is NO active persistent session cookie yet
  useEffect(() => {
    if (sessionReady && !sessionUser && firebaseUser) {
      void checkOtpStatus();
    }
  }, [sessionReady, sessionUser, firebaseUser, checkOtpStatus]);

  // Upgrade verified Firebase login into a 30-day persistent server session cookie
  useEffect(() => {
    if (sessionReady && !sessionUser && firebaseUser && otpState === 'verified') {
      void (async () => {
        try {
          const res = await authFetch('/api/auth/session/from-firebase', {
            method: 'POST',
          });
          if (res.ok) {
            const data = (await res.json()) as {
              ok?: boolean;
              user?: AppSessionUserDTO;
            };
            if (data.ok && data.user) {
              setSessionUser(data.user);
              setPasskeyCount(data.user.passkeyCount);
            }
          }
        } catch {
          // Non-fatal: Firebase token still authenticates requests
        }
      })();
    }
  }, [sessionReady, sessionUser, firebaseUser, otpState]);

  const isAuthenticated = Boolean(
    sessionUser || (firebaseUser && otpState === 'verified'),
  );

  const loadSession = useCallback(async () => {
    setBootstrapping(true);
    setGlobalError(null);
    try {
      const res = await authFetch('/api/me');
      if (res.status === 401) {
        setSessionUser(null);
        return;
      }
      if (res.status === 403) {
        const err = (await res.json().catch(() => ({}))) as {
          code?: string;
          error?: string;
        };
        if (err.code === 'OTP_REQUIRED') {
          clearOtpSessionToken();
          void checkOtpStatus();
          return;
        }
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo inicializar tu cuenta.');
      }
      const data = (await res.json()) as {
        user: AppUserProfile;
        workspaces: WorkspaceDTO[];
        providerConfig: ProviderConfigStatus;
      };
      setProfile(data.user);
      setWorkspaces(data.workspaces);
      setProviderConfig(data.providerConfig);

      setActiveWorkspaceId((prev) => {
        if (prev && data.workspaces.some((w) => w.id === prev)) return prev;
        return data.workspaces[0]?.id ?? null;
      });
    } catch (err) {
      setGlobalError(
        err instanceof Error
          ? err.message
          : 'Error al cargar tus datos de CreatorHub Studio.',
      );
    } finally {
      setBootstrapping(false);
    }
  }, [checkOtpStatus]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadSession();
    }
  }, [isAuthenticated, loadSession]);

  const loadWorkspaceData = useCallback(async (wsId: number) => {
    setWorkspaceLoading(true);
    setGlobalError(null);
    try {
      const [acctRes, scriptRes, pubRes, payoutRes] = await Promise.all([
        authFetch(`/api/workspaces/${wsId}/accounts`),
        authFetch(`/api/workspaces/${wsId}/scripts`),
        authFetch(`/api/workspaces/${wsId}/publications`),
        authFetch(`/api/workspaces/${wsId}/payouts`),
      ]);

      if (!acctRes.ok || !scriptRes.ok || !pubRes.ok || !payoutRes.ok) {
        throw new Error('No se pudieron cargar los datos del Workspace activo.');
      }

      const [acctJson, scriptJson, pubJson, payoutJson] = (await Promise.all([
        acctRes.json(),
        scriptRes.json(),
        pubRes.json(),
        payoutRes.json(),
      ])) as [
        {
          accounts: ConnectedAccountDTO[];
          lastOAuthError?: { provider: SocialProvider; message: string } | null;
        },
        { scripts: ScriptDTO[] },
        { publications: PublicationDTO[] },
        { payouts: ClipPayoutDTO[] },
      ];

      setAccounts(acctJson.accounts);
      if (acctJson.lastOAuthError?.message) {
        setOauthErrorBanner(acctJson.lastOAuthError.message);
      }
      setScripts(scriptJson.scripts);
      setPublications(pubJson.publications);
      setPayouts(payoutJson.payouts);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Error al cargar el Workspace.',
      );
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && activeWorkspaceId) {
      void loadWorkspaceData(activeWorkspaceId);
    }
  }, [isAuthenticated, activeWorkspaceId, loadWorkspaceData]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );

  const inReviewScripts = useMemo(
    () => scripts.filter((s) => s.status === 'in_review'),
    [scripts],
  );

  const approvedScripts = useMemo(
    () => scripts.filter((s) => s.status === 'approved'),
    [scripts],
  );

  const handleCreateWorkspace = async (name: string) => {
    const res = await authFetch('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    const data = (await res.json()) as {
      workspace?: WorkspaceDTO;
      error?: string;
    };
    if (!res.ok || !data.workspace) {
      throw new Error(data.error || 'No se pudo crear el Workspace.');
    }
    setWorkspaces((prev) => [...prev, data.workspace!]);
    setActiveWorkspaceId(data.workspace.id);
    setReviewScriptId(null);
    setPublishScriptId(null);
  };

  const handleRenameWorkspace = async (workspaceId: number, name: string) => {
    const res = await authFetch(`/api/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
    const data = (await res.json()) as {
      workspace?: WorkspaceDTO;
      error?: string;
    };
    if (!res.ok || !data.workspace) {
      throw new Error(data.error || 'No se pudo renombrar el Workspace.');
    }
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === workspaceId ? { ...w, name: data.workspace!.name } : w,
      ),
    );
  };

  const handleLogout = async () => {
    await logOut();
    setSessionUser(null);
    setProfile(null);
    setWorkspaces([]);
    setActiveWorkspaceId(null);
    setAccounts([]);
    setScripts([]);
    setPublications([]);
    setPayouts([]);
    setOtpState('idle');
    setOtpInfo(null);
    setPasskeyCount(0);
  };

  if (!sessionReady || (!sessionUser && !authReady)) {
    return (
      <div className="min-h-dvh bg-[#09090b] flex items-center justify-center text-zinc-400 px-4">
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="w-5 h-5 text-orange-400 animate-spin" />
          <span>Iniciando CreatorHub Studio...</span>
        </div>
      </div>
    );
  }

  // If neither persistent session nor Firebase user is active, show Passwordless LoginScreen
  if (!sessionUser && !firebaseUser) {
    return (
      <LoginScreen
        initialError={magicLinkError}
        onPasswordlessAuthenticated={(user) => {
          setMagicLinkError(null);
          setSessionUser(user);
          setPasskeyCount(user.passkeyCount);
        }}
      />
    );
  }

  // Legacy Firebase Google login 2FA OTP check (only when no persistent session cookie exists yet)
  if (!sessionUser && firebaseUser) {
    if (otpState === 'idle' || otpState === 'checking') {
      return (
        <div className="min-h-dvh bg-[#09090b] flex items-center justify-center text-zinc-400 px-4">
          <div className="flex items-center gap-3 text-sm">
            <Loader2 className="w-5 h-5 text-orange-400 animate-spin" />
            <span>Verificando acceso seguro...</span>
          </div>
        </div>
      );
    }

    if (otpState === 'required' || otpState === 'setup_needed') {
      return (
        <EmailOtpScreen
          email={otpInfo?.email || firebaseUser.email || ''}
          maskedEmail={otpInfo?.maskedEmail || firebaseUser.email || ''}
          emailConfigured={Boolean(otpInfo?.emailConfigured)}
          onVerified={(token) => {
            setOtpSessionToken(token);
            setOtpState('verified');
          }}
          onContinueWithoutSetup={() => {
            if (!otpInfo?.emailConfigured) {
              setOtpState('verified');
            }
          }}
          onRecheckConfig={checkOtpStatus}
          onLogout={handleLogout}
        />
      );
    }
  }

  const userInfo = profile ??
    sessionUser ?? {
      email: firebaseUser?.email ?? '',
      displayName: firebaseUser?.displayName ?? null,
      photoUrl: firebaseUser?.photoURL ?? null,
    };

  if (mcpOAuthRequest) {
    return (
      <McpOAuthConsentScreen
        request={mcpOAuthRequest}
        userEmail={userInfo.email}
        userDisplayName={userInfo.displayName ?? null}
        onCancelToStudio={() => {
          setMcpOAuthRequest(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  if (bootstrapping && !profile) {
    return (
      <div className="min-h-dvh bg-[#09090b] flex items-center justify-center text-zinc-400 px-4">
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="w-5 h-5 text-orange-400 animate-spin" />
          <span>Cargando tus Workspaces privados...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh h-dvh bg-[#09090b] text-zinc-100 flex overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden lg:flex h-full">
        <Sidebar
          user={userInfo}
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          activeTab={activeTab}
          inReviewCount={inReviewScripts.length}
          approvedCount={approvedScripts.length}
          payoutsCount={payouts.length}
          connectedCount={accounts.length}
          passkeyCount={passkeyCount}
          onSelectTab={(tab) => setActiveTab(tab)}
          onSelectWorkspace={(id) => {
            setActiveWorkspaceId(id);
            setReviewScriptId(null);
            setPublishScriptId(null);
          }}
          onCreateWorkspace={handleCreateWorkspace}
          onRenameWorkspace={handleRenameWorkspace}
          onLogout={handleLogout}
        />
      </div>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10 h-dvh w-[min(86vw,296px)] shrink-0 shadow-2xl">
            <Sidebar
              user={userInfo}
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              activeTab={activeTab}
              inReviewCount={inReviewScripts.length}
              approvedCount={approvedScripts.length}
              payoutsCount={payouts.length}
              connectedCount={accounts.length}
              passkeyCount={passkeyCount}
              onSelectTab={(tab) => {
                setActiveTab(tab);
                setMobileMenuOpen(false);
              }}
              onSelectWorkspace={(id) => {
                setActiveWorkspaceId(id);
                setReviewScriptId(null);
                setPublishScriptId(null);
                setMobileMenuOpen(false);
              }}
              onCreateWorkspace={handleCreateWorkspace}
              onRenameWorkspace={handleRenameWorkspace}
              onLogout={handleLogout}
            />
          </div>
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/70 cursor-pointer"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Bar Contract: Breadcrumb left, single primary action right */}
        <header className="min-h-[56px] sm:h-16 px-4 sm:px-6 lg:px-8 pt-[env(safe-area-inset-top)] border-b border-zinc-800/80 bg-[#0b0b0e] flex items-center justify-between gap-3 sm:gap-6 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Abrir navegación"
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center -ml-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 cursor-pointer shrink-0"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm min-w-0 relative">
              {/* Desktop static workspace breadcrumb (desktop already has sidebar switcher) */}
              <span className="hidden lg:inline text-zinc-400 truncate max-w-[220px]">
                {activeWorkspace?.name ?? 'Workspace'}
              </span>

              {/* Mobile / Tablet interactive workspace switcher so all workspaces are always 1 tap away */}
              <div className="relative lg:hidden min-w-0">
                <button
                  type="button"
                  onClick={() => setHeaderWsOpen((o) => !o)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#14141a] border border-zinc-800 hover:border-zinc-700 text-zinc-200 max-w-[155px] sm:max-w-[210px] cursor-pointer"
                >
                  <span className="truncate font-medium">
                    {activeWorkspace?.name ?? 'Workspace'}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${
                      headerWsOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {headerWsOpen && (
                  <>
                    <button
                      type="button"
                      aria-label="Cerrar selector de Workspaces"
                      onClick={() => setHeaderWsOpen(false)}
                      className="fixed inset-0 z-30 cursor-default"
                    />
                    <div className="absolute left-0 top-full mt-1.5 z-40 w-56 rounded-lg bg-[#14141a] border border-zinc-800 py-1 shadow-2xl">
                      <p className="px-3 py-1.5 text-[11px] text-zinc-500 border-b border-zinc-800/80">
                        Tus Workspaces ({workspaces.length})
                      </p>
                      {workspaces.map((ws) => {
                        const isActive = ws.id === activeWorkspace?.id;
                        return (
                          <button
                            key={ws.id}
                            type="button"
                            onClick={() => {
                              setActiveWorkspaceId(ws.id);
                              setReviewScriptId(null);
                              setPublishScriptId(null);
                              setHeaderWsOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs sm:text-sm text-left cursor-pointer ${
                              isActive
                                ? 'bg-orange-500/12 text-orange-300 font-medium'
                                : 'text-zinc-300 hover:bg-zinc-800/70 hover:text-zinc-100'
                            }`}
                          >
                            <span className="truncate">{ws.name}</span>
                            {isActive && (
                              <Check className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <span className="text-zinc-600 shrink-0" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-zinc-100 truncate">
                {TAB_TITLES[activeTab]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton variant="header" />
            {activeTab !== 'generator' && (
              <button
                type="button"
                onClick={() => setActiveTab('generator')}
                className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Nuevo Guion</span>
                <span className="sm:hidden">Nuevo</span>
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Studio Viewport */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 sm:px-6 lg:px-10 py-6 sm:py-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          <div className="max-w-6xl mx-auto w-full min-w-0">
            {/* Quick Passkey Setup Banner when user has 0 saved device keys */}
            {passkeyCount === 0 &&
              !dismissPasskeyPrompt &&
              !(activeTab === 'settings' && settingsSubTab === 'security') && (
                <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#111115] border border-orange-500/35">
                  <div className="flex items-center gap-3 text-xs sm:text-sm text-zinc-200">
                    <Fingerprint className="w-5 h-5 text-orange-400 shrink-0" />
                    <span>
                      Activa la <strong className="text-zinc-50">llave de este dispositivo</strong> para entrar en 1 toque sin contraseñas.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsSubTab('security');
                        setActiveTab('settings');
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Guardar llave
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissPasskeyPrompt(true)}
                      aria-label="Ocultar aviso"
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/70 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

            {globalError && (
              <div
                role="alert"
                className="mb-6 flex items-center justify-between gap-4 p-4 rounded-lg bg-red-950/40 border border-red-800/70 text-sm text-red-200"
              >
                <span className="flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{globalError}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    activeWorkspaceId
                      ? void loadWorkspaceData(activeWorkspaceId)
                      : void loadSession()
                  }
                  className="px-3 py-1 rounded bg-red-900/60 hover:bg-red-900 text-xs font-medium text-red-100 whitespace-nowrap cursor-pointer"
                >
                  Reintentar
                </button>
              </div>
            )}

            {!activeWorkspace || workspaceLoading ? (
              <div className="space-y-4">
                <div className="h-10 w-64 rounded-lg bg-zinc-900 border border-zinc-800/60 animate-pulse" />
                <div className="h-64 rounded-xl bg-zinc-900/70 border border-zinc-800/60 animate-pulse" />
              </div>
            ) : (
              <>
                {activeTab === 'generator' && (
                  <ScriptGeneratorView
                    workspaceId={activeWorkspace.id}
                    workspaceName={activeWorkspace.name}
                    scripts={scripts}
                    clipMedia={clipMedia}
                    onScriptsCreated={(newScripts) => {
                      setScripts((prev) => {
                        const byId = new Map<number, ScriptDTO>();
                        for (const s of newScripts) {
                          byId.set(s.id, s);
                        }
                        for (const s of prev) {
                          if (!byId.has(s.id)) {
                            byId.set(s.id, s);
                          }
                        }
                        return Array.from(byId.values()).sort((a, b) => b.id - a.id);
                      });
                    }}
                    onScriptsChanged={() => loadWorkspaceData(activeWorkspace.id)}
                    onOpenInReview={(scriptId) => {
                      setReviewScriptId(scriptId);
                      setActiveTab('review');
                    }}
                    onGoToPublish={(scriptId) => {
                      setPublishScriptId(scriptId);
                      setActiveTab('publish');
                    }}
                  />
                )}

                {activeTab === 'review' && (
                  <ReviewZoneView
                    workspaceId={activeWorkspace.id}
                    scripts={scripts}
                    initialSelectedId={reviewScriptId}
                    clipMedia={clipMedia}
                    onScriptsChanged={() => loadWorkspaceData(activeWorkspace.id)}
                    onApprovedGoToPublish={(scriptId) => {
                      setPublishScriptId(scriptId);
                      setActiveTab('publish');
                    }}
                    onGoToGenerator={() => setActiveTab('generator')}
                  />
                )}

                {activeTab === 'publish' && (
                  <PublisherView
                    workspaceId={activeWorkspace.id}
                    workspaceName={activeWorkspace.name}
                    approvedScripts={approvedScripts}
                    connectedAccounts={accounts}
                    publications={publications}
                    initialScriptId={publishScriptId}
                    clipMedia={clipMedia}
                    onPublished={() => loadWorkspaceData(activeWorkspace.id)}
                    onGoToAccounts={() => {
                      setSettingsSubTab('accounts');
                      setActiveTab('settings');
                    }}
                    onGoToReview={() => setActiveTab('review')}
                    onGoToGenerator={() => setActiveTab('generator')}
                  />
                )}

                {activeTab === 'payouts' && (
                  <PayoutsCalculatorView
                    workspaceId={activeWorkspace.id}
                    workspaceName={activeWorkspace.name}
                    scripts={scripts}
                    publications={publications}
                    accounts={accounts}
                    payouts={payouts}
                    onPayoutsChanged={() => loadWorkspaceData(activeWorkspace.id)}
                  />
                )}

                {activeTab === 'settings' && (
                  <div className="space-y-6">
                    {/* Unified Settings Sub-Navigation */}
                    <div
                      role="tablist"
                      aria-label="Secciones de configuración"
                      className="flex flex-wrap items-center gap-2 p-1.5 rounded-xl bg-[#111115] border border-zinc-800/90"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={settingsSubTab === 'accounts'}
                        onClick={() => setSettingsSubTab('accounts')}
                        className={`flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                          settingsSubTab === 'accounts'
                            ? 'bg-[#1d1d26] text-zinc-50 border border-orange-500/45'
                            : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                        }`}
                      >
                        <Link2
                          className={`w-4 h-4 shrink-0 ${
                            settingsSubTab === 'accounts' ? 'text-orange-400' : 'text-zinc-500'
                          }`}
                        />
                        <span>Cuentas Conectadas</span>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                          {accounts.length}/3
                        </span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={settingsSubTab === 'mcp'}
                        onClick={() => setSettingsSubTab('mcp')}
                        className={`flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                          settingsSubTab === 'mcp'
                            ? 'bg-[#1d1d26] text-zinc-50 border border-orange-500/45'
                            : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                        }`}
                      >
                        <Plug
                          className={`w-4 h-4 shrink-0 ${
                            settingsSubTab === 'mcp' ? 'text-orange-400' : 'text-zinc-500'
                          }`}
                        />
                        <span>ChatGPT (MCP)</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={settingsSubTab === 'security'}
                        onClick={() => setSettingsSubTab('security')}
                        className={`flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                          settingsSubTab === 'security'
                            ? 'bg-[#1d1d26] text-zinc-50 border border-orange-500/45'
                            : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                        }`}
                      >
                        <Fingerprint
                          className={`w-4 h-4 shrink-0 ${
                            settingsSubTab === 'security' ? 'text-orange-400' : 'text-zinc-500'
                          }`}
                        />
                        <span>Llaves y Acceso</span>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                          {passkeyCount}
                        </span>
                      </button>
                    </div>

                    {settingsSubTab === 'accounts' && (
                      <ConnectedAccountsView
                        workspaceId={activeWorkspace.id}
                        workspaceName={activeWorkspace.name}
                        accounts={accounts}
                        providerConfig={providerConfig}
                        initialSuccessMessage={oauthSuccessBanner}
                        initialErrorMessage={oauthErrorBanner}
                        onRefreshAccounts={() => loadWorkspaceData(activeWorkspace.id)}
                      />
                    )}

                    {settingsSubTab === 'mcp' && <McpConnectView />}

                    {settingsSubTab === 'security' && (
                      <DeviceKeysView
                        userEmail={userInfo.email}
                        authMethod={sessionUser?.authMethod ?? 'google'}
                        onPasskeyCountChanged={setPasskeyCount}
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
