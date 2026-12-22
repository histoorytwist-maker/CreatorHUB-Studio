import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Loader2,
  Plug,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { McpOAuthSessionDTO, McpTokenDTO } from '../types.ts';

interface McpToolSummary {
  name: string;
  title: string;
  description: string;
}

interface McpOAuthMetadataInfo {
  protectedResourceUrl: string;
  authorizationServerUrl: string;
  authorizeUrl: string;
  tokenUrl: string;
  registrationUrl: string;
}

export function McpConnectView() {
  const [mcpEndpointUrl, setMcpEndpointUrl] = useState(
    `${window.location.origin}/mcp`,
  );
  const [oauthMetadata, setOauthMetadata] = useState<McpOAuthMetadataInfo>({
    protectedResourceUrl: `${window.location.origin}/.well-known/oauth-protected-resource`,
    authorizationServerUrl: `${window.location.origin}/.well-known/oauth-authorization-server`,
    authorizeUrl: `${window.location.origin}/oauth/authorize`,
    tokenUrl: `${window.location.origin}/oauth/token`,
    registrationUrl: `${window.location.origin}/oauth/register`,
  });
  const [oauthSessions, setOauthSessions] = useState<McpOAuthSessionDTO[]>([]);
  const [tokens, setTokens] = useState<McpTokenDTO[]>([]);
  const [tools, setTools] = useState<McpToolSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // OAuth discovery check
  const [checkingOAuth, setCheckingOAuth] = useState(false);
  const [oauthCheckResult, setOauthCheckResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // OAuth session revoke state
  const [confirmRevokeSessionId, setConfirmRevokeSessionId] = useState<number | null>(
    null,
  );
  const [revokingSessionId, setRevokingSessionId] = useState<number | null>(null);

  // Secondary personal Bearer tokens section
  const [showLegacyTokens, setShowLegacyTokens] = useState(false);
  const [newLabel, setNewLabel] = useState('Cliente MCP');
  const [creating, setCreating] = useState(false);
  const [freshToken, setFreshToken] = useState<{
    label: string;
    plaintext: string;
  } | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp/tokens');
      const data = (await res.json()) as {
        mcpEndpointUrl?: string;
        oauthMetadata?: McpOAuthMetadataInfo;
        oauthSessions?: McpOAuthSessionDTO[];
        tokens?: McpTokenDTO[];
        tools?: McpToolSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo cargar la configuración MCP.');
      }
      if (data.mcpEndpointUrl) {
        setMcpEndpointUrl(data.mcpEndpointUrl);
      }
      if (data.oauthMetadata) {
        setOauthMetadata(data.oauthMetadata);
      }
      setOauthSessions(data.oauthSessions ?? []);
      setTokens(data.tokens ?? []);
      setTools(data.tools ?? []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error al cargar la configuración de ChatGPT OAuth.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setError('No se pudo copiar al portapapeles. Cópialo manualmente.');
    }
  };

  const handleVerifyOAuthDiscovery = async () => {
    setCheckingOAuth(true);
    setOauthCheckResult(null);
    try {
      const [resourceRes, authServerRes, mcpProbeRes] = await Promise.all([
        fetch('/.well-known/oauth-protected-resource'),
        fetch('/.well-known/oauth-authorization-server'),
        fetch('/mcp'),
      ]);

      if (!resourceRes.ok || !authServerRes.ok) {
        throw new Error(
          'Los endpoints de descubrimiento OAuth no respondieron correctamente.',
        );
      }

      const resourceJson = (await resourceRes.json()) as {
        resource?: string;
        authorization_servers?: string[];
      };
      const authServerJson = (await authServerRes.json()) as {
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
        code_challenge_methods_supported?: string[];
      };

      const hasPkce = authServerJson.code_challenge_methods_supported?.includes('S256');
      const hasDcr = Boolean(authServerJson.registration_endpoint);
      const has401Challenge =
        mcpProbeRes.status === 401 &&
        Boolean(mcpProbeRes.headers.get('www-authenticate'));

      if (!resourceJson.resource || !hasPkce || !hasDcr || !has401Challenge) {
        throw new Error(
          'Falta algún metadato OAuth requerido por ChatGPT (PKCE o registro dinámico).',
        );
      }

      setOauthCheckResult({
        ok: true,
        message:
          'OAuth 2.1 verificado: ChatGPT puede detectar automáticamente el inicio de sesión, registrar su cliente y conectarse con PKCE S256.',
      });
    } catch (err) {
      setOauthCheckResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo comprobar el descubrimiento OAuth.',
      });
    } finally {
      setCheckingOAuth(false);
    }
  };

  const handleRevokeOAuthSession = async (sessionId: number) => {
    setRevokingSessionId(sessionId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp/oauth/sessions/${sessionId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo revocar la sesión OAuth.');
      }
      setOauthSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setConfirmRevokeSessionId(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al revocar la sesión OAuth.',
      );
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (trimmed.length < 2) {
      setError(
        'Escribe un nombre de al menos 2 caracteres para identificar el token.',
      );
      return;
    }
    setCreating(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await authFetch('/api/mcp/tokens', {
        method: 'POST',
        body: JSON.stringify({ label: trimmed }),
      });
      const data = (await res.json()) as {
        token?: McpTokenDTO;
        plaintextToken?: string;
        error?: string;
      };
      if (!res.ok || !data.token || !data.plaintextToken) {
        throw new Error(data.error || 'No se pudo generar el token MCP.');
      }
      setTokens((prev) => [data.token!, ...prev]);
      setFreshToken({ label: data.token.label, plaintext: data.plaintextToken });
      setNewLabel('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al generar el token MCP.',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: number) => {
    setRevokingId(tokenId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp/tokens/${tokenId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo revocar el token.');
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      setConfirmRevokeId(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al revocar el token.',
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleTestFreshToken = async () => {
    if (!freshToken) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${freshToken.plaintext}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      });
      const data = (await res.json()) as {
        result?: { tools?: unknown[] };
        error?: { message?: string };
      };
      if (!res.ok || data.error || !data.result?.tools) {
        throw new Error(
          data.error?.message || 'El servidor MCP rechazó la conexión de prueba.',
        );
      }
      setTestResult({
        ok: true,
        message: `Conexión verificada: el servidor MCP respondió con ${data.result.tools.length} herramientas.`,
      });
      void loadConfig();
    } catch (err) {
      setTestResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo completar la prueba MCP.',
      });
    } finally {
      setTesting(false);
    }
  };

  const authHeaderValue = freshToken
    ? `Bearer ${freshToken.plaintext}`
    : 'Bearer TU_TOKEN_MCP';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Conector ChatGPT con OAuth 2.1
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Conecta tu cuenta privada de CreatorHub Studio directamente en ChatGPT iniciando sesión con <span className="text-zinc-200 font-medium">OAuth 2.1 automático</span>, sin copiar tokens manuales.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
          {oauthSessions.length} sesiones OAuth · {tools.length} herramientas
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-lg bg-red-950/40 border border-red-800/70 text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Primary OAuth 2.1 Setup + 3-Step Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Servidor MCP con OAuth 2.1 (ChatGPT)
              </h2>
            </div>
            <span className="text-[11px] font-mono text-emerald-400">
              Registro dinámico + PKCE S256
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-400">
              URL del servidor MCP (pégala en ChatGPT)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={mcpEndpointUrl}
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 text-xs font-mono text-orange-300 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void copyText('url', mcpEndpointUrl)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold shrink-0 cursor-pointer transition-colors"
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar URL</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* OAuth Zero-Config Details */}
          <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/80 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-zinc-100">
                  No necesitas rellenar Client ID ni Client Secret en ChatGPT
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Al elegir <strong className="text-zinc-200">Autenticación: OAuth</strong> en ChatGPT, este servidor anuncia sus metadatos OAuth 2.1 y registra automáticamente a ChatGPT de forma segura.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-zinc-800/70 text-[11px] font-mono text-zinc-500">
              <div className="truncate" title={oauthMetadata.authorizeUrl}>
                Authorize: <span className="text-zinc-300">/oauth/authorize</span>
              </div>
              <div className="truncate" title={oauthMetadata.tokenUrl}>
                Token: <span className="text-zinc-300">/oauth/token</span>
              </div>
              <div className="truncate" title={oauthMetadata.registrationUrl}>
                Registro: <span className="text-zinc-300">/oauth/register</span>
              </div>
              <div className="truncate" title={oauthMetadata.protectedResourceUrl}>
                Discovery: <span className="text-zinc-300">/.well-known/oauth-*</span>
              </div>
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={checkingOAuth}
                onClick={() => void handleVerifyOAuthDiscovery()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {checkingOAuth ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Verificando OAuth 2.1...</span>
                  </>
                ) : (
                  <>
                    <Terminal className="w-3.5 h-3.5 text-orange-400" />
                    <span>Verificar descubrimiento OAuth</span>
                  </>
                )}
              </button>
            </div>

            {oauthCheckResult && (
              <div
                className={`flex items-start gap-2 text-xs pt-1 ${
                  oauthCheckResult.ok ? 'text-emerald-400' : 'text-red-300'
                }`}
              >
                {oauthCheckResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{oauthCheckResult.message}</span>
              </div>
            )}
          </div>
        </div>

        {/* Step-by-Step Guide for ChatGPT OAuth */}
        <div className="lg:col-span-5 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100">
            Cómo conectarlo en ChatGPT (3 pasos)
          </h2>
          <ol className="space-y-3.5 text-xs text-zinc-300 leading-relaxed">
            <li className="flex gap-3">
              <span className="w-5 h-5 rounded-full bg-orange-500/15 border border-orange-500/40 text-orange-300 font-mono text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                En <strong className="text-zinc-100">ChatGPT → Configuración → Aplicaciones / Conectores</strong> (Modo Desarrollador), haz clic en <strong className="text-zinc-100">Crear</strong>.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="w-5 h-5 rounded-full bg-orange-500/15 border border-orange-500/40 text-orange-300 font-mono text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                Pega la <strong className="text-zinc-100">URL del servidor MCP</strong> de arriba, selecciona <strong className="text-zinc-100">Autenticación: OAuth</strong> y deja vacíos los campos opcionales de Client ID y Client Secret.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="w-5 h-5 rounded-full bg-orange-500/15 border border-orange-500/40 text-orange-300 font-mono text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span>
                Pulsa <strong className="text-zinc-100">Crear / Conectar</strong>: se abrirá CreatorHub Studio para iniciar sesión y pulsar <strong className="text-orange-300">Autorizar acceso</strong>. Después podrás pedirle a ChatGPT que cree clips, revise tus mejores horas o calcule pagos.
              </span>
            </li>
          </ol>

          <p className="text-[11px] text-zinc-500 pt-2 border-t border-zinc-800/80 leading-relaxed">
            Consejo: si publicas la app en producción, utiliza siempre tu URL publicada (<code className="font-mono text-zinc-400">https://.../mcp</code>) para que la sesión OAuth de ChatGPT siga activa permanentemente.
          </p>
        </div>
      </div>

      {/* Active OAuth Sessions Table */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-200">
            Conexiones OAuth activas (ChatGPT)
          </h2>
          <span className="text-xs text-zinc-500">
            Renovación automática activa · revocable en 1 clic
          </span>
        </div>

        {loading ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-6 text-xs text-zinc-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
            <span>Cargando sesiones OAuth...</span>
          </div>
        ) : oauthSessions.length === 0 ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-8 text-center text-sm text-zinc-500">
            <Plug className="w-5 h-5 text-zinc-600 mx-auto mb-2" />
            Todavía no hay ninguna sesión OAuth conectada. Cuando autorices CreatorHub Studio desde ChatGPT aparecerá aquí.
          </div>
        ) : (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-800/80 text-xs text-zinc-400">
                  <th className="py-3 px-4 font-medium">Aplicación</th>
                  <th className="py-3 px-4 font-medium">Permisos</th>
                  <th className="py-3 px-4 font-medium">Último uso</th>
                  <th className="py-3 px-4 font-medium">Conectada</th>
                  <th className="py-3 px-4 font-medium text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {oauthSessions.map((session) => {
                  const confirming = confirmRevokeSessionId === session.id;
                  return (
                    <tr
                      key={session.id}
                      className="hover:bg-zinc-900/50 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-zinc-100">
                          {session.clientName}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          {session.clientId.slice(0, 22)}...
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-emerald-400">
                        {session.scope}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-400">
                        {session.lastUsedAt
                          ? new Date(session.lastUsedAt).toLocaleString('es-ES', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })
                          : 'Recién autorizada'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-500">
                        {new Date(session.createdAt).toLocaleDateString('es-ES')}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <button
                              type="button"
                              disabled={revokingSessionId === session.id}
                              onClick={() => void handleRevokeOAuthSession(session.id)}
                              className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-medium cursor-pointer disabled:opacity-50"
                            >
                              {revokingSessionId === session.id ? '...' : 'Revocar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeSessionId(null)}
                              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeSessionId(session.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs text-zinc-400 hover:text-red-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Desconectar</span>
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

      {/* Optional Secondary Section: Personal Bearer Tokens */}
      <section className="rounded-xl bg-[#111115] border border-zinc-800/90 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowLegacyTokens((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-zinc-900/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-zinc-400 shrink-0" />
            <div>
              <div className="text-sm font-semibold text-zinc-200">
                Tokens Bearer personales (opcional para otros clientes MCP)
              </div>
              <div className="text-xs text-zinc-500">
                ChatGPT usa OAuth 2.1 arriba. Usa tokens manuales solo si conectas otro cliente sin soporte OAuth ({tokens.length} activos).
              </div>
            </div>
          </div>
          {showLegacyTokens ? (
            <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
          )}
        </button>

        {showLegacyTokens && (
          <div className="px-6 pb-6 pt-2 border-t border-zinc-800/80 space-y-5">
            <form onSubmit={handleCreateToken} className="space-y-3">
              <label className="block text-xs font-medium text-zinc-300">
                Generar token Bearer personal
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  maxLength={60}
                  placeholder="Ej. Claude Desktop, Cursor, Script privado"
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100"
                />
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {creating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generando...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Generar Token</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {freshToken && (
              <div className="rounded-xl bg-[#0b0b0e] border border-orange-500/60 p-4 space-y-3">
                <div className="text-xs font-semibold text-orange-300">
                  Token creado para «{freshToken.label}» — guárdalo ahora (solo se muestra una vez)
                </div>

                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#14141a] border border-zinc-800 text-xs font-mono text-emerald-300 break-all">
                    {freshToken.plaintext}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('token', freshToken.plaintext)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-orange-300 text-xs font-medium shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'token' ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void copyText('header', authHeaderValue)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-mono cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>
                      {copiedKey === 'header'
                        ? 'Cabecera copiada'
                        : 'Copiar "Bearer <token>"'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestFreshToken()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    {testing ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Probando /mcp...</span>
                      </>
                    ) : (
                      <>
                        <Terminal className="w-3 h-3" />
                        <span>Probar conexión MCP</span>
                      </>
                    )}
                  </button>
                </div>

                {testResult && (
                  <div
                    className={`flex items-start gap-2 text-xs pt-1 ${
                      testResult.ok ? 'text-emerald-400' : 'text-red-300'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{testResult.message}</span>
                  </div>
                )}
              </div>
            )}

            {tokens.length > 0 && (
              <div className="rounded-lg bg-[#0b0b0e] border border-zinc-800/80 overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-zinc-800/80 text-xs text-zinc-400">
                      <th className="py-2.5 px-4 font-medium">Nombre</th>
                      <th className="py-2.5 px-4 font-medium">Prefijo</th>
                      <th className="py-2.5 px-4 font-medium">Último uso</th>
                      <th className="py-2.5 px-4 font-medium text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {tokens.map((tk) => {
                      const confirming = confirmRevokeId === tk.id;
                      return (
                        <tr
                          key={tk.id}
                          className="hover:bg-zinc-900/50 transition-colors"
                        >
                          <td className="py-2.5 px-4 font-medium text-zinc-100">
                            {tk.label}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-mono text-zinc-400">
                            {tk.tokenPrefix}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-mono tabular-nums text-zinc-400">
                            {tk.lastUsedAt
                              ? new Date(tk.lastUsedAt).toLocaleString('es-ES', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })
                              : 'Sin usar aún'}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {confirming ? (
                              <div className="inline-flex items-center gap-1.5 text-xs">
                                <button
                                  type="button"
                                  disabled={revokingId === tk.id}
                                  onClick={() => void handleRevoke(tk.id)}
                                  className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-medium cursor-pointer disabled:opacity-50"
                                >
                                  {revokingId === tk.id ? '...' : 'Revocar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRevokeId(null)}
                                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(tk.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs text-zinc-400 hover:text-red-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Revocar</span>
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
          </div>
        )}
      </section>

      {/* Available MCP Tools Catalog */}
      {tools.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-zinc-200">
            Herramientas que ChatGPT puede ejecutar en tu estudio
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {tools.map((tool) => (
              <div
                key={tool.name}
                className="rounded-xl bg-[#111115] border border-zinc-800/90 p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    {tool.title}
                  </span>
                  <code className="text-[11px] font-mono text-orange-400 shrink-0">
                    {tool.name}
                  </code>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {tool.description}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
