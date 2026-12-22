import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  PlatformPublishResult,
  SocialProvider,
  VideoVisibility,
} from '../types.ts';
import type { connectedAccounts } from '../db/schema.ts';
import { cleanEnv } from './oauthHelpers.ts';

const ZERNIO_API_BASE = 'https://zernio.com/api/v1';

export const ZERNIO_TOKEN_SENTINEL = 'zernio_bridge';
export const ZERNIO_SCOPE_MARKER = 'zernio:api';

type AccountRow = typeof connectedAccounts.$inferSelect;

export interface ZernioAccountSummary {
  accountId: string;
  provider: SocialProvider;
  accountName: string;
  accountHandle: string | null;
  avatarUrl: string | null;
  isActive: boolean;
}

export function isZernioConfigured(): boolean {
  return Boolean(cleanEnv('ZERNIO_API_KEY'));
}

export function isZernioAccount(account: {
  accessToken: string;
  scopes: string | null;
}): boolean {
  return (
    account.accessToken === ZERNIO_TOKEN_SENTINEL ||
    account.scopes === ZERNIO_SCOPE_MARKER
  );
}

function getZernioApiKey(): string {
  const key = cleanEnv('ZERNIO_API_KEY');
  if (!key) {
    throw new Error(
      'Falta ZERNIO_API_KEY en Settings > Secrets. Créala gratis en zernio.com y pégala en Secrets.',
    );
  }
  return key;
}

function normalizeZernioPlatform(raw: unknown): SocialProvider | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'tiktok') return 'tiktok';
  if (val === 'instagram') return 'instagram';
  if (val === 'youtube') return 'youtube';
  return null;
}

export async function listZernioAccounts(): Promise<ZernioAccountSummary[]> {
  const apiKey = getZernioApiKey();
  const res = await fetch(`${ZERNIO_API_BASE}/accounts`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    accounts?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
    error?: string;
    message?: string;
  };

  if (!res.ok) {
    const errMsg =
      payload.error ||
      payload.message ||
      `Zernio devolvió error ${res.status}. Verifica tu ZERNIO_API_KEY en Settings > Secrets.`;
    throw new Error(errMsg);
  }

  const rawList = Array.isArray(payload.accounts)
    ? payload.accounts
    : Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload)
        ? (payload as Array<Record<string, unknown>>)
        : [];

  const results: ZernioAccountSummary[] = [];
  for (const item of rawList) {
    const provider = normalizeZernioPlatform(item['platform']);
    if (!provider) continue;
    const rawId = item['_id'] ?? item['id'] ?? item['accountId'];
    if (typeof rawId !== 'string' || !rawId.trim()) continue;

    const username =
      typeof item['username'] === 'string' && item['username'].trim()
        ? item['username'].trim().replace(/^@+/, '')
        : null;
    const displayName =
      (typeof item['displayName'] === 'string' && item['displayName'].trim()) ||
      (typeof item['name'] === 'string' && item['name'].trim()) ||
      (username ? `@${username}` : null) ||
      `Cuenta ${provider.toUpperCase()}`;

    const avatarUrl =
      (typeof item['profilePicture'] === 'string' && item['profilePicture']) ||
      (typeof item['avatarUrl'] === 'string' && item['avatarUrl']) ||
      (typeof item['profileImageUrl'] === 'string' && item['profileImageUrl']) ||
      (typeof item['avatar'] === 'string' && item['avatar']) ||
      null;

    const isActive = item['isActive'] !== false;

    results.push({
      accountId: rawId.trim(),
      provider,
      accountName: displayName,
      accountHandle: username ? `@${username}` : null,
      avatarUrl,
      isActive,
    });
  }

  return results;
}

export async function uploadVideoToZernio(params: {
  videoFilePath: string;
  videoMimeType: string;
  videoFilename?: string;
}): Promise<{ publicUrl: string }> {
  const apiKey = getZernioApiKey();
  const safeFilename = (
    params.videoFilename ||
    path.basename(params.videoFilePath) ||
    'video.mp4'
  ).replace(/[^a-zA-Z0-9._-]/g, '_');
  const contentType = params.videoMimeType || 'video/mp4';

  // Step 1: Request presigned upload slot from Zernio
  const presignRes = await fetch(`${ZERNIO_API_BASE}/media/presign`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filename: safeFilename,
      contentType,
    }),
    signal: AbortSignal.timeout(20000),
  });

  const presignJson = (await presignRes.json().catch(() => ({}))) as {
    uploadUrl?: string;
    publicUrl?: string;
    data?: { uploadUrl?: string; publicUrl?: string };
    error?: string;
    message?: string;
  };

  const uploadUrl = presignJson.uploadUrl || presignJson.data?.uploadUrl;
  const publicUrl = presignJson.publicUrl || presignJson.data?.publicUrl;

  if (!presignRes.ok || !uploadUrl || !publicUrl) {
    throw new Error(
      presignJson.error ||
        presignJson.message ||
        `Zernio no pudo preparar la subida del vídeo (${presignRes.status}).`,
    );
  }

  // Step 2: PUT raw binary directly to object storage (no Authorization header)
  const fileBuffer = await fs.readFile(params.videoFilePath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(fileBuffer.byteLength),
    },
    body: new Uint8Array(fileBuffer),
    signal: AbortSignal.timeout(120000),
  });

  if (!putRes.ok) {
    throw new Error(
      `Falló la transferencia del archivo de vídeo a Zernio (${putRes.status}).`,
    );
  }

  return { publicUrl };
}

export async function publishVideoViaZernio(params: {
  account: AccountRow;
  provider: SocialProvider;
  publicVideoUrl: string;
  title: string;
  description: string;
  hashtags: string;
  visibility: VideoVisibility;
  scheduledAt: Date | null;
}): Promise<PlatformPublishResult> {
  try {
    const apiKey = getZernioApiKey();
    const caption =
      params.provider === 'youtube'
        ? [params.description, params.hashtags].filter(Boolean).join('\n\n').slice(0, 4800)
        : [params.title, params.description, params.hashtags]
            .filter(Boolean)
            .join('\n\n')
            .slice(0, 2200);

    const platformSpecificData: Record<string, unknown> =
      params.provider === 'tiktok'
        ? {
            privacyLevel:
              params.visibility === 'public'
                ? 'PUBLIC_TO_EVERYONE'
                : params.visibility === 'unlisted'
                  ? 'MUTUAL_FOLLOW_FRIENDS'
                  : 'SELF_ONLY',
            allowComment: true,
            allowDuet: true,
            allowStitch: true,
            contentPreviewConfirmed: true,
            expressConsentGiven: true,
          }
        : params.provider === 'youtube'
          ? {
              title: params.title.slice(0, 100),
              visibility: params.visibility,
              madeForKids: false,
            }
          : {};

    const body: Record<string, unknown> = {
      content: caption || params.title,
      mediaItems: [
        {
          type: 'video',
          url: params.publicVideoUrl,
        },
      ],
      platforms: [
        {
          platform: params.provider,
          accountId: params.account.externalAccountId,
          ...(Object.keys(platformSpecificData).length > 0
            ? { platformSpecificData }
            : {}),
        },
      ],
    };

    if (params.scheduledAt) {
      body['scheduledFor'] = params.scheduledAt.toISOString();
    } else {
      body['publishNow'] = true;
    }

    const res = await fetch(`${ZERNIO_API_BASE}/posts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      _id?: string;
      id?: string;
      post?: {
        _id?: string;
        id?: string;
        status?: string;
        platforms?: Array<{
          platform?: string;
          status?: string;
          platformPostUrl?: string;
          errorMessage?: string;
        }>;
      };
      data?: {
        _id?: string;
        id?: string;
        platforms?: Array<{
          platform?: string;
          status?: string;
          platformPostUrl?: string;
          errorMessage?: string;
        }>;
      };
      error?: string;
      message?: string;
    };

    if (!res.ok) {
      return {
        provider: params.provider,
        status: 'failed',
        message:
          json.error ||
          json.message ||
          `Zernio rechazó la publicación en ${params.provider} (${res.status}).`,
      };
    }

    const postObj = json.post || json.data;
    const platformEntry = postObj?.platforms?.find(
      (p) => p.platform?.toLowerCase() === params.provider,
    );

    if (platformEntry?.status === 'failed') {
      return {
        provider: params.provider,
        status: 'failed',
        message:
          platformEntry.errorMessage ||
          `Error al publicar en ${params.provider} a través de Zernio.`,
        externalId: postObj?._id || postObj?.id || json._id || json.id,
      };
    }

    const externalId = postObj?._id || postObj?.id || json._id || json.id;
    const externalUrl = platformEntry?.platformPostUrl;

    return {
      provider: params.provider,
      status: params.scheduledAt ? 'scheduled' : 'published',
      message: params.scheduledAt
        ? `Vídeo programado en ${params.provider} vía Zernio para ${params.scheduledAt.toLocaleString('es-ES')}.`
        : `Vídeo enviado a ${params.provider} vía Zernio correctamente.`,
      externalId,
      externalUrl,
    };
  } catch (err) {
    return {
      provider: params.provider,
      status: 'failed',
      message:
        err instanceof Error
          ? err.message
          : `Error de red al publicar en ${params.provider} vía Zernio.`,
    };
  }
}
