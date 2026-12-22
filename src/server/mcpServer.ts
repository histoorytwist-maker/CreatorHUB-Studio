import {
  createClipPayout,
  createScript,
  createWorkspace,
  getConnectedAccountsWithTokens,
  getOwnedWorkspace,
  listClipPayouts,
  listConnectedAccounts,
  listPublications,
  listScripts,
  listWorkspacesForUser,
  updateScript,
} from '../db/queries.ts';
import { analyzeBestTimesForWorkspace } from './bestTimes.ts';
import { getAppUrl } from './oauthHelpers.ts';
import {
  extractSongContextFromYouTube,
  extractVideoSourceContext,
  extractYouTubeVideoId,
  generateOriginalClipsWithGemini,
  parseVideoSourceUrl,
} from './youtubeGemini.ts';
import type {
  PayoutCurrency,
  ScriptFormatTone,
  ScriptStatus,
  SocialProvider,
} from '../types.ts';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_workspaces',
    title: 'Listar Workspaces',
    description:
      'Devuelve todos los Workspaces privados del creador en CreatorHub Studio con sus contadores de cuentas conectadas, guiones en revisión, aprobados y publicaciones.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'create_workspace',
    title: 'Crear Workspace',
    description:
      'Crea un nuevo Workspace aislado (por ejemplo para otro canal, marca o temática) en la cuenta del creador.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Nombre del nuevo Workspace (entre 2 y 60 caracteres).',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_scripts',
    title: 'Listar guiones de un Workspace',
    description:
      'Obtiene los guiones generados en un Workspace concreto, con opción de filtrar por estado (in_review, approved, published, discarded).',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'integer',
          description: 'ID numérico del Workspace (obténlo con list_workspaces).',
        },
        status: {
          type: 'string',
          enum: ['in_review', 'approved', 'published', 'discarded'],
          description: 'Filtro opcional de estado del guion.',
        },
      },
      required: ['workspaceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'generate_scripts_from_youtube',
    title: 'Generar guiones virales desde YouTube, Twitch o Kick',
    description:
      'Analiza un enlace de YouTube, Twitch o Kick (y opcionalmente una canción de YouTube para sincronizar con distintas partes del tema) y genera entre 1 y 10 clips originales puntuados del 1 al 100 en la Zona de Revisión.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'integer',
          description: 'ID numérico del Workspace destino.',
        },
        youtubeUrl: {
          type: 'string',
          description:
            'URL válida de YouTube, Twitch (VOD, clip o canal) o Kick (VOD, clip o canal).',
        },
        songYoutubeUrl: {
          type: 'string',
          description:
            'URL opcional de una canción en YouTube para sincronizar cada clip con una parte distinta de la canción.',
        },
        formatTone: {
          type: 'string',
          enum: ['short_60s', 'long_video', 'educational_history', 'dynamic'],
          description: 'Formato/tono del guion (por defecto short_60s).',
        },
        clipDurationSeconds: {
          type: 'integer',
          minimum: 30,
          maximum: 120,
          description: 'Duración estimada de cada clip en segundos (30 a 120).',
        },
        clipCount: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'Cantidad de clips/guiones a generar (1 a 10).',
        },
      },
      required: ['workspaceId', 'youtubeUrl'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_or_approve_script',
    title: 'Editar o aprobar un guion',
    description:
      'Modifica el título viral, gancho, cuerpo, CTA, descripción, hashtags o el estado (por ejemplo "approved" para pasar a Publicación) de un guion existente.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'integer', description: 'ID del Workspace.' },
        scriptId: { type: 'integer', description: 'ID del guion a modificar.' },
        viralTitle: { type: 'string' },
        hook: { type: 'string' },
        body: { type: 'string' },
        cta: { type: 'string' },
        description: { type: 'string' },
        hashtags: { type: 'string' },
        status: {
          type: 'string',
          enum: ['in_review', 'approved', 'published', 'discarded'],
        },
      },
      required: ['workspaceId', 'scriptId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_connected_accounts_and_best_times',
    title: 'Ver cuentas conectadas y mejor hora para publicar',
    description:
      'Consulta las cuentas conectadas (YouTube, TikTok, Instagram) de un Workspace y analiza sus vídeos/publicaciones reales para indicar a qué hora explotaron y cuál es la mejor hora de publicación en cada red.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'integer', description: 'ID del Workspace.' },
        tzOffsetMinutes: {
          type: 'integer',
          description:
            'Diferencia horaria UTC - local en minutos (ej. -60 para España invierno UTC+1, -120 para España verano UTC+2, 0 para UTC).',
        },
      },
      required: ['workspaceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_publications',
    title: 'Historial de publicaciones del Workspace',
    description:
      'Devuelve el historial de vídeos publicados o programados (incluyendo horarios distintos por red social) de un Workspace.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'integer', description: 'ID del Workspace.' },
      },
      required: ['workspaceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_clip_payouts',
    title: 'Listar pagos por visitas de clips',
    description:
      'Lista todas las tarifas y cálculos de pagos por visitas guardados en un Workspace junto con el total acumulado en EUR y USD.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'integer', description: 'ID del Workspace.' },
      },
      required: ['workspaceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_clip_payout',
    title: 'Calcular y guardar pago por visitas de un clip',
    description:
      'Calcula y guarda en el Workspace cuánto pagan por un clip según sus visitas (de 500 hasta 10M+ visitas) y la tarifa acordada (ej. 2 EUR cada 1.000 visitas).',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'integer', description: 'ID del Workspace.' },
        clipTitle: { type: 'string', description: 'Nombre o título del clip.' },
        views: {
          type: 'integer',
          minimum: 0,
          maximum: 100000000,
          description: 'Número de visitas (ej. 500, 100000, 10000000).',
        },
        payAmount: {
          type: 'number',
          description: 'Importe pagado por cada bloque de visitas (ej. 2.5).',
        },
        perViews: {
          type: 'integer',
          minimum: 1,
          description: 'Cada cuántas visitas se paga ese importe (ej. 1000).',
        },
        currency: {
          type: 'string',
          enum: ['EUR', 'USD'],
          description: 'Moneda (EUR o USD).',
        },
        platform: {
          type: 'string',
          enum: ['all', 'youtube', 'tiktok', 'instagram'],
          description: 'Red social del clip.',
        },
      },
      required: ['workspaceId', 'clipTitle', 'views', 'payAmount', 'perViews'],
      additionalProperties: false,
    },
  },
  // Standard ChatGPT MCP Connector discovery tools (search & fetch)
  {
    name: 'search',
    title: 'Buscar en CreatorHub Studio',
    description:
      'Busca Workspaces, guiones y tarifas de clips por palabra clave dentro de la cuenta del creador en CreatorHub Studio.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Texto o palabra clave a buscar.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'fetch',
    title: 'Obtener detalle por ID',
    description:
      'Obtiene el contenido completo de un recurso devuelto por search (workspace:<id>, script:<workspaceId>:<id> o payout:<workspaceId>:<id>).',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Identificador devuelto por la herramienta search.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

const VALID_TONES = new Set<ScriptFormatTone>([
  'short_60s',
  'long_video',
  'educational_history',
  'dynamic',
]);
const VALID_STATUSES = new Set<ScriptStatus>([
  'in_review',
  'approved',
  'published',
  'discarded',
]);
const VALID_CURRENCIES = new Set<PayoutCurrency>(['EUR', 'USD']);
const VALID_PLATFORMS = new Set<SocialProvider | 'all'>([
  'all',
  'youtube',
  'tiktok',
  'instagram',
]);

function asPositiveInt(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function resolveWorkspaceOrThrow(userId: number, rawWorkspaceId: unknown) {
  const wsId = asPositiveInt(rawWorkspaceId);
  if (!wsId) {
    throw new Error('Debes proporcionar un workspaceId entero positivo.');
  }
  const owned = await getOwnedWorkspace(userId, wsId);
  if (!owned) {
    throw new Error(`Workspace ${wsId} no encontrado o sin permisos.`);
  }
  return owned;
}

async function executeMcpTool(
  userId: number,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (toolName) {
    case 'list_workspaces': {
      const workspaces = await listWorkspacesForUser(userId);
      return { workspaces };
    }

    case 'create_workspace': {
      const name = typeof args['name'] === 'string' ? args['name'].trim() : '';
      if (name.length < 2 || name.length > 60) {
        throw new Error('El nombre del Workspace debe tener entre 2 y 60 caracteres.');
      }
      const workspace = await createWorkspace(userId, name);
      return { workspace };
    }

    case 'list_scripts': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const rawStatus =
        typeof args['status'] === 'string' ? args['status'] : undefined;
      const status =
        rawStatus && VALID_STATUSES.has(rawStatus as ScriptStatus)
          ? (rawStatus as ScriptStatus)
          : undefined;
      const scripts = await listScripts(ws.id, status);
      return { workspace: ws.name, total: scripts.length, scripts };
    }

    case 'generate_scripts_from_youtube': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const sourceUrl =
        typeof args['youtubeUrl'] === 'string' ? args['youtubeUrl'].trim() : '';
      const parsedSource = parseVideoSourceUrl(sourceUrl);
      if (!parsedSource) {
        throw new Error('Proporciona un enlace válido de YouTube, Twitch o Kick.');
      }

      const rawSongUrl =
        typeof args['songYoutubeUrl'] === 'string'
          ? args['songYoutubeUrl'].trim()
          : '';
      let songVideoId: string | null = null;
      if (rawSongUrl) {
        songVideoId = extractYouTubeVideoId(rawSongUrl);
        if (!songVideoId) {
          throw new Error('El enlace de la canción debe ser una URL válida de YouTube.');
        }
      }

      const rawTone = args['formatTone'] as ScriptFormatTone | undefined;
      const formatTone: ScriptFormatTone =
        rawTone && VALID_TONES.has(rawTone) ? rawTone : 'short_60s';

      const rawDur = Number(args['clipDurationSeconds'] ?? 60);
      const clipDurationSeconds = Math.min(
        120,
        Math.max(30, Math.round(Number.isFinite(rawDur) ? rawDur : 60)),
      );
      const rawCount = Number(args['clipCount'] ?? 3);
      const clipCount = Math.min(
        10,
        Math.max(1, Math.round(Number.isFinite(rawCount) ? rawCount : 3)),
      );

      const [videoContext, songContext] = await Promise.all([
        extractVideoSourceContext(parsedSource),
        songVideoId ? extractSongContextFromYouTube(songVideoId) : Promise.resolve(null),
      ]);

      const generatedClips = await generateOriginalClipsWithGemini({
        video: videoContext,
        song: songContext,
        formatTone,
        clipDurationSeconds,
        clipCount,
      });

      const saved = [];
      for (const clip of generatedClips) {
        saved.push(
          await createScript({
            workspaceId: ws.id,
            sourcePlatform: videoContext.platform,
            sourceUrl: videoContext.canonicalUrl,
            sourceVideoId: videoContext.videoId,
            sourceTitle: videoContext.title,
            sourceAuthor: videoContext.author,
            sourceThumbnail: videoContext.thumbnail,
            formatTone,
            durationSeconds: clipDurationSeconds,
            viralScore: clip.viralScore,
            viralScoreReason: clip.viralScoreReason,
            viralTitle: clip.viralTitle,
            hook: clip.hook,
            body: clip.body,
            cta: clip.cta,
            description: clip.description,
            hashtags: clip.hashtags,
            songUrl: songContext ? songContext.canonicalUrl : null,
            songTitle: songContext ? songContext.title : null,
            songThumbnail: songContext ? songContext.thumbnail : null,
            songSegmentLabel: clip.songSegmentLabel,
            songStartSec: clip.songStartSec,
            songSyncNotes: clip.songSyncNotes,
          }),
        );
      }

      return {
        workspace: ws.name,
        sourcePlatform: videoContext.platform,
        sourceTitle: videoContext.title,
        songTitle: songContext?.title ?? null,
        generatedCount: saved.length,
        scripts: saved,
      };
    }

    case 'update_or_approve_script': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const scriptId = asPositiveInt(args['scriptId']);
      if (!scriptId) {
        throw new Error('Debes proporcionar un scriptId entero positivo.');
      }
      const updates: Parameters<typeof updateScript>[2] = {};
      if (typeof args['viralTitle'] === 'string') {
        updates.viralTitle = args['viralTitle'].trim();
      }
      if (typeof args['hook'] === 'string') {
        updates.hook = args['hook'].trim();
      }
      if (typeof args['body'] === 'string') {
        updates.body = args['body'].trim();
      }
      if (typeof args['cta'] === 'string') {
        updates.cta = args['cta'].trim();
      }
      if (typeof args['description'] === 'string') {
        updates.description = args['description'].trim();
      }
      if (typeof args['hashtags'] === 'string') {
        updates.hashtags = args['hashtags'].trim();
      }
      if (
        typeof args['status'] === 'string' &&
        VALID_STATUSES.has(args['status'] as ScriptStatus)
      ) {
        updates.status = args['status'] as ScriptStatus;
      }

      const updated = await updateScript(ws.id, scriptId, updates);
      if (!updated) {
        throw new Error(`Guion ${scriptId} no encontrado en el Workspace ${ws.id}.`);
      }
      return { script: updated };
    }

    case 'get_connected_accounts_and_best_times': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const rawOffset = Number(args['tzOffsetMinutes'] ?? -60);
      const tzOffsetMinutes =
        Number.isFinite(rawOffset) && rawOffset >= -840 && rawOffset <= 840
          ? Math.round(rawOffset)
          : 0;

      const publicAccounts = await listConnectedAccounts(ws.id);
      const tokenAccounts = await getConnectedAccountsWithTokens(ws.id);
      const bestTimes = await analyzeBestTimesForWorkspace({
        accounts: tokenAccounts,
        tzOffsetMinutes,
      });

      return {
        workspace: ws.name,
        connectedAccounts: publicAccounts,
        bestPostingTimes: bestTimes,
      };
    }

    case 'list_publications': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const publications = await listPublications(ws.id);
      return { workspace: ws.name, total: publications.length, publications };
    }

    case 'list_clip_payouts': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const payouts = await listClipPayouts(ws.id);
      const totalEur = Number(
        payouts
          .filter((p) => p.currency === 'EUR')
          .reduce((sum, p) => sum + p.estimatedEarnings, 0)
          .toFixed(2),
      );
      const totalUsd = Number(
        payouts
          .filter((p) => p.currency === 'USD')
          .reduce((sum, p) => sum + p.estimatedEarnings, 0)
          .toFixed(2),
      );
      return {
        workspace: ws.name,
        totalClips: payouts.length,
        totalEur,
        totalUsd,
        payouts,
      };
    }

    case 'save_clip_payout': {
      const ws = await resolveWorkspaceOrThrow(userId, args['workspaceId']);
      const clipTitle =
        typeof args['clipTitle'] === 'string' ? args['clipTitle'].trim() : '';
      if (clipTitle.length < 1 || clipTitle.length > 120) {
        throw new Error('El nombre del clip debe tener entre 1 y 120 caracteres.');
      }
      const views = Math.round(Number(args['views']));
      if (!Number.isFinite(views) || views < 0 || views > 100_000_000) {
        throw new Error('Las visitas deben estar entre 0 y 100.000.000.');
      }
      const payAmount = Number(args['payAmount']);
      if (!Number.isFinite(payAmount) || payAmount <= 0 || payAmount > 1_000_000) {
        throw new Error('El importe payAmount debe ser mayor que 0.');
      }
      const perViews = Math.round(Number(args['perViews']));
      if (!Number.isFinite(perViews) || perViews < 1 || perViews > 100_000_000) {
        throw new Error('perViews debe ser al menos 1.');
      }
      const rawCurrency = args['currency'] as PayoutCurrency | undefined;
      const currency: PayoutCurrency =
        rawCurrency && VALID_CURRENCIES.has(rawCurrency) ? rawCurrency : 'EUR';
      const rawPlatform = args['platform'] as SocialProvider | 'all' | undefined;
      const platform: SocialProvider | 'all' =
        rawPlatform && VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : 'all';

      const payout = await createClipPayout({
        workspaceId: ws.id,
        scriptId: null,
        clipTitle,
        platform,
        views,
        payAmount: Number(payAmount.toFixed(4)),
        perViews,
        currency,
      });

      return { payout };
    }

    case 'search': {
      const query =
        typeof args['query'] === 'string' ? args['query'].trim().toLowerCase() : '';
      const workspaces = await listWorkspacesForUser(userId);
      const baseUrl = getAppUrl();
      const results: Array<{ id: string; title: string; url: string }> = [];

      for (const ws of workspaces) {
        if (!query || ws.name.toLowerCase().includes(query)) {
          results.push({
            id: `workspace:${ws.id}`,
            title: `Workspace: ${ws.name}`,
            url: `${baseUrl}/?workspace=${ws.id}`,
          });
        }
        const [wsScripts, wsPayouts] = await Promise.all([
          listScripts(ws.id),
          listClipPayouts(ws.id),
        ]);
        for (const s of wsScripts) {
          const hay = `${s.viralTitle} ${s.hook} ${s.description} ${s.hashtags}`.toLowerCase();
          if (!query || hay.includes(query)) {
            results.push({
              id: `script:${ws.id}:${s.id}`,
              title: `[${ws.name}] Guion: ${s.viralTitle}`,
              url: `${baseUrl}/?workspace=${ws.id}&script=${s.id}`,
            });
          }
        }
        for (const p of wsPayouts) {
          if (!query || p.clipTitle.toLowerCase().includes(query)) {
            results.push({
              id: `payout:${ws.id}:${p.id}`,
              title: `[${ws.name}] Pago clip: ${p.clipTitle} (${p.views} visitas)`,
              url: `${baseUrl}/?workspace=${ws.id}&tab=payouts`,
            });
          }
        }
      }

      return { results: results.slice(0, 25) };
    }

    case 'fetch': {
      const rawId = typeof args['id'] === 'string' ? args['id'].trim() : '';
      const parts = rawId.split(':');
      const baseUrl = getAppUrl();

      if (parts[0] === 'workspace' && parts.length === 2) {
        const ws = await resolveWorkspaceOrThrow(userId, parts[1]);
        const [accounts, scripts, payouts] = await Promise.all([
          listConnectedAccounts(ws.id),
          listScripts(ws.id),
          listClipPayouts(ws.id),
        ]);
        return {
          id: rawId,
          title: `Workspace: ${ws.name}`,
          text: JSON.stringify({ workspace: ws, accounts, scripts, payouts }, null, 2),
          url: `${baseUrl}/?workspace=${ws.id}`,
        };
      }

      if (parts[0] === 'script' && parts.length === 3) {
        const ws = await resolveWorkspaceOrThrow(userId, parts[1]);
        const scriptId = asPositiveInt(parts[2]);
        const wsScripts = await listScripts(ws.id);
        const match = wsScripts.find((s) => s.id === scriptId);
        if (!match) {
          throw new Error('Guion no encontrado.');
        }
        return {
          id: rawId,
          title: match.viralTitle,
          text: JSON.stringify(match, null, 2),
          url: `${baseUrl}/?workspace=${ws.id}&script=${match.id}`,
        };
      }

      if (parts[0] === 'payout' && parts.length === 3) {
        const ws = await resolveWorkspaceOrThrow(userId, parts[1]);
        const payoutId = asPositiveInt(parts[2]);
        const wsPayouts = await listClipPayouts(ws.id);
        const match = wsPayouts.find((p) => p.id === payoutId);
        if (!match) {
          throw new Error('Registro de pago no encontrado.');
        }
        return {
          id: rawId,
          title: match.clipTitle,
          text: JSON.stringify(match, null, 2),
          url: `${baseUrl}/?workspace=${ws.id}&tab=payouts`,
        };
      }

      throw new Error('ID de recurso inválido para fetch.');
    }

    default:
      throw new Error(`Herramienta MCP desconocida: ${toolName}`);
  }
}

export async function handleMcpJsonRpcMessage(
  userId: number,
  body: unknown,
): Promise<{ status: number; response: JsonRpcResponse | null }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      status: 400,
      response: {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      },
    };
  }

  const req = body as JsonRpcRequest;
  const id = req.id !== undefined ? req.id : null;
  const method = typeof req.method === 'string' ? req.method : '';
  const params =
    req.params && typeof req.params === 'object' ? req.params : {};

  // JSON-RPC notifications (no id) expect 202 Accepted with empty body
  if (req.id === undefined && method.startsWith('notifications/')) {
    return { status: 202, response: null };
  }

  if (method === 'initialize') {
    const requestedVersion =
      typeof params['protocolVersion'] === 'string'
        ? params['protocolVersion']
        : '2025-03-26';
    const supportedVersion =
      requestedVersion === '2024-11-05' || requestedVersion === '2025-03-26'
        ? requestedVersion
        : '2025-03-26';

    return {
      status: 200,
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: supportedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'CreatorHub Studio MCP',
            version: '1.0.0',
          },
          instructions:
            'Conector oficial de CreatorHub Studio. Usa estas herramientas para consultar o crear Workspaces, generar guiones virales desde enlaces de YouTube, editar o aprobar guiones, analizar la mejor hora de publicación de tus cuentas conectadas y calcular/guardar pagos por visitas de clips (hasta 10M+ visitas).',
        },
      },
    };
  }

  if (method === 'ping') {
    return {
      status: 200,
      response: { jsonrpc: '2.0', id, result: {} },
    };
  }

  if (method === 'tools/list') {
    return {
      status: 200,
      response: {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      },
    };
  }

  if (method === 'resources/list') {
    return {
      status: 200,
      response: {
        jsonrpc: '2.0',
        id,
        result: { resources: [] },
      },
    };
  }

  if (method === 'prompts/list') {
    return {
      status: 200,
      response: {
        jsonrpc: '2.0',
        id,
        result: { prompts: [] },
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = typeof params['name'] === 'string' ? params['name'] : '';
    const toolArgs =
      params['arguments'] && typeof params['arguments'] === 'object'
        ? (params['arguments'] as Record<string, unknown>)
        : {};

    try {
      const output = await executeMcpTool(userId, toolName, toolArgs);
      return {
        status: 200,
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(output, null, 2),
              },
            ],
            isError: false,
          },
        },
      };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Error al ejecutar la herramienta MCP.';
      return {
        status: 200,
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: message }],
            isError: true,
          },
        },
      };
    }
  }

  return {
    status: 200,
    response: {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Método MCP no soportado: ${method}`,
      },
    },
  };
}
