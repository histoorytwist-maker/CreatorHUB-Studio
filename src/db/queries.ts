import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  clipPayouts,
  clipVideoBlobs,
  connectedAccounts,
  mcpTokens,
  publications,
  scripts,
  users,
  workspaces,
} from './schema.ts';
import type {
  ClipPayoutDTO,
  ConnectedAccountDTO,
  McpTokenDTO,
  PayoutCurrency,
  PlatformPublishResult,
  PublicationDTO,
  ScriptDTO,
  ScriptFormatTone,
  ScriptStatus,
  SocialProvider,
  SubtitleBlock,
  VideoAspectRatio,
  VideoSourcePlatform,
  VideoVisibility,
  WorkspaceDTO,
} from '../types.ts';

const DB_ERROR_MSG = 'Error al consultar la base de datos. Inténtalo de nuevo.';

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  displayName?: string | null;
  photoUrl?: string | null;
}) {
  try {
    const normalizedEmail = params.email.trim().toLowerCase();
    const [byUid] = await db
      .select()
      .from(users)
      .where(eq(users.uid, params.uid))
      .limit(1);

    if (byUid) {
      const [updated] = await db
        .update(users)
        .set({
          email: normalizedEmail || byUid.email,
          displayName: params.displayName ?? byUid.displayName,
          photoUrl: params.photoUrl ?? byUid.photoUrl,
        })
        .where(eq(users.id, byUid.id))
        .returning();
      return updated;
    }

    if (normalizedEmail && !normalizedEmail.endsWith('@creatorhub.local')) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${normalizedEmail}`)
        .limit(1);

      if (existingByEmail[0]) {
        const [updated] = await db
          .update(users)
          .set({
            displayName: params.displayName ?? existingByEmail[0].displayName,
            photoUrl: params.photoUrl ?? existingByEmail[0].photoUrl,
          })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        return updated;
      }
    }

    const result = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: normalizedEmail || params.email,
        displayName: params.displayName ?? null,
        photoUrl: params.photoUrl ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail || params.email,
          displayName: params.displayName ?? null,
          photoUrl: params.photoUrl ?? null,
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function listWorkspacesForUser(userId: number): Promise<WorkspaceDTO[]> {
  try {
    let rows = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .orderBy(workspaces.createdAt);

    if (rows.length === 0) {
      const created = await db
        .insert(workspaces)
        .values({
          userId,
          name: 'Canal Principal',
        })
        .returning();
      rows = created;
    }

    const enriched: WorkspaceDTO[] = [];
    for (const ws of rows) {
      const [accts, wsScripts, wsPubs] = await Promise.all([
        db
          .select({ id: connectedAccounts.id })
          .from(connectedAccounts)
          .where(eq(connectedAccounts.workspaceId, ws.id)),
        db
          .select({ status: scripts.status })
          .from(scripts)
          .where(eq(scripts.workspaceId, ws.id)),
        db
          .select({ id: publications.id })
          .from(publications)
          .where(eq(publications.workspaceId, ws.id)),
      ]);

      enriched.push({
        id: ws.id,
        name: ws.name,
        createdAt: ws.createdAt.toISOString(),
        updatedAt: ws.updatedAt.toISOString(),
        counts: {
          connectedAccounts: accts.length,
          inReviewScripts: wsScripts.filter((s) => s.status === 'in_review').length,
          approvedScripts: wsScripts.filter((s) => s.status === 'approved').length,
          publications: wsPubs.length,
        },
      });
    }

    return enriched;
  } catch (error) {
    console.error('Failed to list workspaces:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function getOwnedWorkspace(userId: number, workspaceId: number) {
  try {
    const rows = await db
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to verify workspace ownership:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function createWorkspace(userId: number, name: string): Promise<WorkspaceDTO> {
  try {
    const [ws] = await db
      .insert(workspaces)
      .values({ userId, name })
      .returning();
    return {
      id: ws.id,
      name: ws.name,
      createdAt: ws.createdAt.toISOString(),
      updatedAt: ws.updatedAt.toISOString(),
      counts: {
        connectedAccounts: 0,
        inReviewScripts: 0,
        approvedScripts: 0,
        publications: 0,
      },
    };
  } catch (error) {
    console.error('Failed to create workspace:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function renameWorkspace(
  userId: number,
  workspaceId: number,
  name: string,
): Promise<WorkspaceDTO | null> {
  try {
    const [ws] = await db
      .update(workspaces)
      .set({ name, updatedAt: new Date() })
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, userId)))
      .returning();
    if (!ws) return null;
    return {
      id: ws.id,
      name: ws.name,
      createdAt: ws.createdAt.toISOString(),
      updatedAt: ws.updatedAt.toISOString(),
    };
  } catch (error) {
    console.error('Failed to rename workspace:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function listConnectedAccounts(
  workspaceId: number,
): Promise<ConnectedAccountDTO[]> {
  try {
    const rows = await db
      .select({
        id: connectedAccounts.id,
        workspaceId: connectedAccounts.workspaceId,
        provider: connectedAccounts.provider,
        externalAccountId: connectedAccounts.externalAccountId,
        accountName: connectedAccounts.accountName,
        accountHandle: connectedAccounts.accountHandle,
        avatarUrl: connectedAccounts.avatarUrl,
        connectedAt: connectedAccounts.connectedAt,
        tokenExpiresAt: connectedAccounts.tokenExpiresAt,
        scopes: connectedAccounts.scopes,
      })
      .from(connectedAccounts)
      .where(eq(connectedAccounts.workspaceId, workspaceId));

    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      provider: row.provider as SocialProvider,
      externalAccountId: row.externalAccountId,
      accountName: row.accountName,
      accountHandle: row.accountHandle,
      avatarUrl: row.avatarUrl,
      connectedAt: row.connectedAt.toISOString(),
      tokenExpiresAt: row.tokenExpiresAt ? row.tokenExpiresAt.toISOString() : null,
      scopes: row.scopes,
    }));
  } catch (error) {
    console.error('Failed to list connected accounts:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function getConnectedAccountsWithTokens(workspaceId: number) {
  try {
    return await db
      .select()
      .from(connectedAccounts)
      .where(eq(connectedAccounts.workspaceId, workspaceId));
  } catch (error) {
    console.error('Failed to load connected account tokens:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function upsertConnectedAccount(params: {
  workspaceId: number;
  provider: SocialProvider;
  externalAccountId: string;
  accountName: string;
  accountHandle?: string | null;
  avatarUrl?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  tokenExpiresAt?: Date | null;
  scopes?: string | null;
}) {
  try {
    const [row] = await db
      .insert(connectedAccounts)
      .values({
        workspaceId: params.workspaceId,
        provider: params.provider,
        externalAccountId: params.externalAccountId,
        accountName: params.accountName,
        accountHandle: params.accountHandle ?? null,
        avatarUrl: params.avatarUrl ?? null,
        accessToken: params.accessToken,
        refreshToken: params.refreshToken ?? null,
        tokenExpiresAt: params.tokenExpiresAt ?? null,
        scopes: params.scopes ?? null,
        connectedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [connectedAccounts.workspaceId, connectedAccounts.provider],
        set: {
          externalAccountId: params.externalAccountId,
          accountName: params.accountName,
          accountHandle: params.accountHandle ?? null,
          avatarUrl: params.avatarUrl ?? null,
          accessToken: params.accessToken,
          refreshToken: params.refreshToken ?? null,
          tokenExpiresAt: params.tokenExpiresAt ?? null,
          scopes: params.scopes ?? null,
          connectedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    console.error('Failed to upsert connected account:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function disconnectAccount(
  workspaceId: number,
  provider: SocialProvider,
): Promise<boolean> {
  try {
    const deleted = await db
      .delete(connectedAccounts)
      .where(
        and(
          eq(connectedAccounts.workspaceId, workspaceId),
          eq(connectedAccounts.provider, provider),
        ),
      )
      .returning({ id: connectedAccounts.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to disconnect account:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

function normalizeSourcePlatform(value: string | null | undefined): VideoSourcePlatform {
  if (value === 'twitch' || value === 'kick' || value === 'upload') return value;
  return 'youtube';
}

function parseClipSubtitleBlocks(raw: string | null | undefined): SubtitleBlock[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SubtitleBlock[]) : [];
  } catch {
    return [];
  }
}

function clampViralScore(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 75;
  return Math.min(100, Math.max(1, Math.round(value)));
}

function mapScript(row: typeof scripts.$inferSelect): ScriptDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    sourcePlatform: normalizeSourcePlatform(row.sourcePlatform),
    sourceUrl: row.sourceUrl,
    sourceVideoId: row.sourceVideoId,
    sourceTitle: row.sourceTitle,
    sourceAuthor: row.sourceAuthor,
    sourceThumbnail: row.sourceThumbnail,
    formatTone: row.formatTone as ScriptFormatTone,
    durationSeconds: row.durationSeconds,
    status: row.status as ScriptStatus,
    viralScore: clampViralScore(row.viralScore),
    viralScoreReason: row.viralScoreReason ?? null,
    viralTitle: row.viralTitle,
    hook: row.hook,
    body: row.body,
    cta: row.cta,
    description: row.description,
    hashtags: row.hashtags,
    songUrl: row.songUrl ?? null,
    songTitle: row.songTitle ?? null,
    songThumbnail: row.songThumbnail ?? null,
    songSegmentLabel: row.songSegmentLabel ?? null,
    songStartSec: typeof row.songStartSec === 'number' ? row.songStartSec : null,
    songSyncNotes: row.songSyncNotes ?? null,
    clipStartSec: typeof row.clipStartSec === 'number' ? row.clipStartSec : null,
    clipEndSec: typeof row.clipEndSec === 'number' ? row.clipEndSec : null,
    clipSubtitleBlocks: parseClipSubtitleBlocks(row.clipSubtitleBlocksJson),
    hasClipVideo: Boolean(row.clipVideoKey),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listScripts(
  workspaceId: number,
  status?: ScriptStatus,
): Promise<ScriptDTO[]> {
  try {
    const condition = status
      ? and(eq(scripts.workspaceId, workspaceId), eq(scripts.status, status))
      : eq(scripts.workspaceId, workspaceId);

    const rows = await db
      .select()
      .from(scripts)
      .where(condition)
      .orderBy(desc(scripts.updatedAt));

    return rows.map(mapScript);
  } catch (error) {
    console.error('Failed to list scripts:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function createScript(params: {
  workspaceId: number;
  sourcePlatform?: VideoSourcePlatform;
  sourceUrl: string;
  sourceVideoId: string;
  sourceTitle: string;
  sourceAuthor?: string | null;
  sourceThumbnail?: string | null;
  formatTone: ScriptFormatTone;
  durationSeconds: number;
  viralScore?: number;
  viralScoreReason?: string | null;
  viralTitle: string;
  hook: string;
  body: string;
  cta: string;
  description: string;
  hashtags: string;
  songUrl?: string | null;
  songTitle?: string | null;
  songThumbnail?: string | null;
  songSegmentLabel?: string | null;
  songStartSec?: number | null;
  songSyncNotes?: string | null;
  clipStartSec?: number | null;
  clipEndSec?: number | null;
  clipSubtitleBlocks?: SubtitleBlock[] | null;
  clipVideoKey?: string | null;
}): Promise<ScriptDTO> {
  try {
    const [row] = await db
      .insert(scripts)
      .values({
        workspaceId: params.workspaceId,
        sourcePlatform: params.sourcePlatform ?? 'youtube',
        sourceUrl: params.sourceUrl,
        sourceVideoId: params.sourceVideoId,
        sourceTitle: params.sourceTitle,
        sourceAuthor: params.sourceAuthor ?? null,
        sourceThumbnail: params.sourceThumbnail ?? null,
        formatTone: params.formatTone,
        durationSeconds: params.durationSeconds,
        status: 'in_review',
        viralScore: clampViralScore(params.viralScore),
        viralScoreReason: params.viralScoreReason ?? null,
        viralTitle: params.viralTitle,
        hook: params.hook,
        body: params.body,
        cta: params.cta,
        description: params.description,
        hashtags: params.hashtags,
        songUrl: params.songUrl ?? null,
        songTitle: params.songTitle ?? null,
        songThumbnail: params.songThumbnail ?? null,
        songSegmentLabel: params.songSegmentLabel ?? null,
        songStartSec:
          typeof params.songStartSec === 'number' && Number.isFinite(params.songStartSec)
            ? Math.max(0, Math.round(params.songStartSec))
            : null,
        songSyncNotes: params.songSyncNotes ?? null,
        clipStartSec:
          typeof params.clipStartSec === 'number' && Number.isFinite(params.clipStartSec)
            ? Math.max(0, Math.round(params.clipStartSec))
            : null,
        clipEndSec:
          typeof params.clipEndSec === 'number' && Number.isFinite(params.clipEndSec)
            ? Math.max(0, Math.round(params.clipEndSec))
            : null,
        clipSubtitleBlocksJson:
          params.clipSubtitleBlocks && params.clipSubtitleBlocks.length > 0
            ? JSON.stringify(params.clipSubtitleBlocks)
            : null,
        clipVideoKey: params.clipVideoKey ?? null,
      })
      .returning();
    return mapScript(row);
  } catch (error) {
    console.error('Failed to create script:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function getScriptClipVideoInfo(
  workspaceId: number,
  scriptId: number,
): Promise<{ clipVideoKey: string | null; viralTitle: string } | null> {
  try {
    const [row] = await db
      .select({
        clipVideoKey: scripts.clipVideoKey,
        viralTitle: scripts.viralTitle,
      })
      .from(scripts)
      .where(and(eq(scripts.id, scriptId), eq(scripts.workspaceId, workspaceId)))
      .limit(1);
    return row ?? null;
  } catch (error) {
    console.error('Failed to get script clip video info:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function updateScriptClipVideoKey(
  workspaceId: number,
  scriptId: number,
  clipVideoKey: string,
): Promise<ScriptDTO | null> {
  try {
    const [row] = await db
      .update(scripts)
      .set({
        clipVideoKey,
        updatedAt: new Date(),
      })
      .where(and(eq(scripts.id, scriptId), eq(scripts.workspaceId, workspaceId)))
      .returning();
    return row ? mapScript(row) : null;
  } catch (error) {
    console.error('Failed to update script clip video key:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function updateScript(
  workspaceId: number,
  scriptId: number,
  updates: Partial<{
    viralTitle: string;
    hook: string;
    body: string;
    cta: string;
    description: string;
    hashtags: string;
    status: ScriptStatus;
  }>,
): Promise<ScriptDTO | null> {
  try {
    const [row] = await db
      .update(scripts)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(and(eq(scripts.id, scriptId), eq(scripts.workspaceId, workspaceId)))
      .returning();
    return row ? mapScript(row) : null;
  } catch (error) {
    console.error('Failed to update script:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

const MAX_PERSISTED_CLIP_BYTES = 35 * 1024 * 1024;

export async function saveClipVideoBlob(
  workspaceId: number,
  clipKey: string,
  data: Buffer,
): Promise<boolean> {
  if (!data || data.length === 0 || data.length > MAX_PERSISTED_CLIP_BYTES) {
    return false;
  }
  try {
    await db
      .insert(clipVideoBlobs)
      .values({
        clipKey,
        workspaceId,
        data,
        sizeBytes: data.length,
      })
      .onConflictDoUpdate({
        target: clipVideoBlobs.clipKey,
        set: {
          workspaceId,
          data,
          sizeBytes: data.length,
          createdAt: new Date(),
        },
      });
    return true;
  } catch (error) {
    console.warn('Failed to persist clip MP4 blob to Cloud SQL:', error);
    return false;
  }
}

export async function loadClipVideoBlob(
  workspaceId: number,
  clipKey: string,
): Promise<Buffer | null> {
  try {
    const [row] = await db
      .select({ data: clipVideoBlobs.data })
      .from(clipVideoBlobs)
      .where(
        and(
          eq(clipVideoBlobs.clipKey, clipKey),
          eq(clipVideoBlobs.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    return row?.data ?? null;
  } catch (error) {
    console.warn('Failed to load clip MP4 blob from Cloud SQL:', error);
    return null;
  }
}

export async function deleteClipVideoBlob(
  workspaceId: number,
  clipKey: string,
): Promise<void> {
  try {
    await db
      .delete(clipVideoBlobs)
      .where(
        and(
          eq(clipVideoBlobs.clipKey, clipKey),
          eq(clipVideoBlobs.workspaceId, workspaceId),
        ),
      );
  } catch (error) {
    console.warn('Failed to delete clip MP4 blob:', error);
  }
}

export async function deleteScript(
  workspaceId: number,
  scriptId: number,
): Promise<boolean> {
  try {
    const deleted = await db
      .delete(scripts)
      .where(and(eq(scripts.id, scriptId), eq(scripts.workspaceId, workspaceId)))
      .returning({ id: scripts.id, clipVideoKey: scripts.clipVideoKey });
    if (deleted.length > 0 && deleted[0].clipVideoKey) {
      await deleteClipVideoBlob(workspaceId, deleted[0].clipVideoKey);
    }
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete script:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

function mapPublication(row: typeof publications.$inferSelect): PublicationDTO {
  let targetPlatforms: SocialProvider[] = [];
  let results: PlatformPublishResult[] = [];
  let scheduledByPlatform: Partial<Record<SocialProvider, string>> | undefined;
  try {
    targetPlatforms = JSON.parse(row.targetPlatforms) as SocialProvider[];
  } catch {
    targetPlatforms = [];
  }
  try {
    results = JSON.parse(row.resultsJson) as PlatformPublishResult[];
  } catch {
    results = [];
  }
  if (row.scheduledByPlatformJson) {
    try {
      scheduledByPlatform = JSON.parse(
        row.scheduledByPlatformJson,
      ) as Partial<Record<SocialProvider, string>>;
    } catch {
      scheduledByPlatform = undefined;
    }
  }

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    scriptId: row.scriptId,
    title: row.title,
    description: row.description,
    hashtags: row.hashtags,
    videoFilename: row.videoFilename,
    videoMimeType: row.videoMimeType,
    videoSizeBytes: row.videoSizeBytes,
    aspectRatio: row.aspectRatio as VideoAspectRatio,
    visibility: row.visibility as VideoVisibility,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    scheduledByPlatform,
    targetPlatforms,
    results,
    status: row.status as PublicationDTO['status'],
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listPublications(
  workspaceId: number,
): Promise<PublicationDTO[]> {
  try {
    const rows = await db
      .select()
      .from(publications)
      .where(eq(publications.workspaceId, workspaceId))
      .orderBy(desc(publications.createdAt));
    return rows.map(mapPublication);
  } catch (error) {
    console.error('Failed to list publications:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function createPublication(params: {
  workspaceId: number;
  scriptId: number | null;
  title: string;
  description: string;
  hashtags: string;
  videoFilename: string;
  videoMimeType: string;
  videoSizeBytes: number;
  aspectRatio: VideoAspectRatio;
  visibility: VideoVisibility;
  scheduledAt: Date | null;
  scheduledByPlatform?: Partial<Record<SocialProvider, string>>;
  targetPlatforms: SocialProvider[];
  results: PlatformPublishResult[];
  status: PublicationDTO['status'];
}): Promise<PublicationDTO> {
  try {
    const [row] = await db
      .insert(publications)
      .values({
        workspaceId: params.workspaceId,
        scriptId: params.scriptId,
        title: params.title,
        description: params.description,
        hashtags: params.hashtags,
        videoFilename: params.videoFilename,
        videoMimeType: params.videoMimeType,
        videoSizeBytes: params.videoSizeBytes,
        aspectRatio: params.aspectRatio,
        visibility: params.visibility,
        scheduledAt: params.scheduledAt,
        scheduledByPlatformJson: params.scheduledByPlatform
          ? JSON.stringify(params.scheduledByPlatform)
          : null,
        targetPlatforms: JSON.stringify(params.targetPlatforms),
        resultsJson: JSON.stringify(params.results),
        status: params.status,
      })
      .returning();

    if (params.scriptId && (params.status === 'published' || params.status === 'scheduled')) {
      await db
        .update(scripts)
        .set({ status: 'published', updatedAt: new Date() })
        .where(
          and(
            eq(scripts.id, params.scriptId),
            eq(scripts.workspaceId, params.workspaceId),
          ),
        );
    }

    return mapPublication(row);
  } catch (error) {
    console.error('Failed to create publication:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

function computePayoutAmount(
  views: number,
  payAmount: number,
  perViews: number,
  strictStep: boolean,
): number {
  const safeViews = Math.max(0, views);
  const safePerViews = perViews > 0 ? perViews : 1000;
  const raw = strictStep
    ? Math.floor(safeViews / safePerViews) * payAmount
    : (safeViews / safePerViews) * payAmount;
  return Number(raw.toFixed(2));
}

function mapClipPayout(row: typeof clipPayouts.$inferSelect): ClipPayoutDTO {
  const safePerViews = row.perViews > 0 ? row.perViews : 1000;
  const strictStep = row.strictStep !== 0;

  let youtubeViews = Math.max(0, row.youtubeViews ?? 0);
  let tiktokViews = Math.max(0, row.tiktokViews ?? 0);
  let instagramViews = Math.max(0, row.instagramViews ?? 0);
  const facebookViews = Math.max(0, row.facebookViews ?? 0);
  const networkSum = youtubeViews + tiktokViews + instagramViews + facebookViews;

  // Backwards compatibility for legacy rows that only had `views` + `platform`
  if (networkSum === 0 && row.views > 0) {
    if (row.platform === 'youtube') youtubeViews = row.views;
    else if (row.platform === 'tiktok') tiktokViews = row.views;
    else if (row.platform === 'instagram') instagramViews = row.views;
  }

  const totalViews =
    youtubeViews + tiktokViews + instagramViews + facebookViews > 0
      ? youtubeViews + tiktokViews + instagramViews + facebookViews
      : Math.max(0, row.views);

  const completedBlocks = Math.floor(totalViews / safePerViews);
  const remainder = totalViews % safePerViews;
  const viewsToNextBlock =
    remainder === 0 ? safePerViews : safePerViews - remainder;

  const estimatedEarnings = computePayoutAmount(
    totalViews,
    row.payAmount,
    safePerViews,
    strictStep,
  );

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    scriptId: row.scriptId,
    clipTitle: row.clipTitle,
    platform: row.platform as SocialProvider | 'all',
    views: totalViews,
    payAmount: row.payAmount,
    perViews: safePerViews,
    strictStep,
    currency: (row.currency === 'USD' ? 'USD' : 'EUR') as PayoutCurrency,
    youtubeUrl: row.youtubeUrl ?? null,
    youtubeViews,
    tiktokUrl: row.tiktokUrl ?? null,
    tiktokViews,
    instagramUrl: row.instagramUrl ?? null,
    instagramViews,
    facebookUrl: row.facebookUrl ?? null,
    facebookViews,
    notes: row.notes ?? null,
    completedBlocks,
    viewsToNextBlock,
    youtubeEarnings: computePayoutAmount(
      youtubeViews,
      row.payAmount,
      safePerViews,
      strictStep,
    ),
    tiktokEarnings: computePayoutAmount(
      tiktokViews,
      row.payAmount,
      safePerViews,
      strictStep,
    ),
    instagramEarnings: computePayoutAmount(
      instagramViews,
      row.payAmount,
      safePerViews,
      strictStep,
    ),
    facebookEarnings: computePayoutAmount(
      facebookViews,
      row.payAmount,
      safePerViews,
      strictStep,
    ),
    estimatedEarnings,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listClipPayouts(
  workspaceId: number,
): Promise<ClipPayoutDTO[]> {
  try {
    const rows = await db
      .select()
      .from(clipPayouts)
      .where(eq(clipPayouts.workspaceId, workspaceId))
      .orderBy(desc(clipPayouts.updatedAt));
    return rows.map(mapClipPayout);
  } catch (error) {
    console.error('Failed to list clip payouts:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function createClipPayout(params: {
  workspaceId: number;
  scriptId: number | null;
  clipTitle: string;
  platform: SocialProvider | 'all';
  views: number;
  payAmount: number;
  perViews: number;
  strictStep?: boolean;
  currency: PayoutCurrency;
  youtubeUrl?: string | null;
  youtubeViews?: number;
  tiktokUrl?: string | null;
  tiktokViews?: number;
  instagramUrl?: string | null;
  instagramViews?: number;
  facebookUrl?: string | null;
  facebookViews?: number;
  notes?: string | null;
}): Promise<ClipPayoutDTO> {
  try {
    const [row] = await db
      .insert(clipPayouts)
      .values({
        workspaceId: params.workspaceId,
        scriptId: params.scriptId,
        clipTitle: params.clipTitle,
        platform: params.platform,
        views: params.views,
        payAmount: params.payAmount,
        perViews: params.perViews,
        strictStep: params.strictStep === false ? 0 : 1,
        currency: params.currency,
        youtubeUrl: params.youtubeUrl ?? null,
        youtubeViews: params.youtubeViews ?? 0,
        tiktokUrl: params.tiktokUrl ?? null,
        tiktokViews: params.tiktokViews ?? 0,
        instagramUrl: params.instagramUrl ?? null,
        instagramViews: params.instagramViews ?? 0,
        facebookUrl: params.facebookUrl ?? null,
        facebookViews: params.facebookViews ?? 0,
        notes: params.notes ?? null,
      })
      .returning();
    return mapClipPayout(row);
  } catch (error) {
    console.error('Failed to create clip payout:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function updateClipPayout(
  workspaceId: number,
  payoutId: number,
  updates: Partial<{
    scriptId: number | null;
    clipTitle: string;
    platform: SocialProvider | 'all';
    views: number;
    payAmount: number;
    perViews: number;
    strictStep: boolean;
    currency: PayoutCurrency;
    youtubeUrl: string | null;
    youtubeViews: number;
    tiktokUrl: string | null;
    tiktokViews: number;
    instagramUrl: string | null;
    instagramViews: number;
    facebookUrl: string | null;
    facebookViews: number;
    notes: string | null;
  }>,
): Promise<ClipPayoutDTO | null> {
  try {
    const { strictStep, ...rest } = updates;
    const dbPatch: Record<string, unknown> = {
      ...rest,
      updatedAt: new Date(),
    };
    if (strictStep !== undefined) {
      dbPatch.strictStep = strictStep ? 1 : 0;
    }

    const [row] = await db
      .update(clipPayouts)
      .set(dbPatch)
      .where(
        and(
          eq(clipPayouts.id, payoutId),
          eq(clipPayouts.workspaceId, workspaceId),
        ),
      )
      .returning();
    return row ? mapClipPayout(row) : null;
  } catch (error) {
    console.error('Failed to update clip payout:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function deleteClipPayout(
  workspaceId: number,
  payoutId: number,
): Promise<boolean> {
  try {
    const deleted = await db
      .delete(clipPayouts)
      .where(
        and(
          eq(clipPayouts.id, payoutId),
          eq(clipPayouts.workspaceId, workspaceId),
        ),
      )
      .returning({ id: clipPayouts.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete clip payout:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

// ---------- Personal MCP Bearer Tokens (ChatGPT Connector Auth) ----------

function hashMcpToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function mapMcpToken(row: typeof mcpTokens.$inferSelect): McpTokenDTO {
  return {
    id: row.id,
    label: row.label,
    tokenPrefix: row.tokenPrefix,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listMcpTokensForUser(userId: number): Promise<McpTokenDTO[]> {
  try {
    const rows = await db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, userId))
      .orderBy(desc(mcpTokens.createdAt));
    return rows.map(mapMcpToken);
  } catch (error) {
    console.error('Failed to list MCP tokens:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function createMcpTokenForUser(
  userId: number,
  label: string,
): Promise<{ token: McpTokenDTO; plaintextToken: string }> {
  try {
    const plaintextToken = `chs_mcp_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = hashMcpToken(plaintextToken);
    const tokenPrefix = `${plaintextToken.slice(0, 14)}...`;

    const [row] = await db
      .insert(mcpTokens)
      .values({
        userId,
        label,
        tokenPrefix,
        tokenHash,
      })
      .returning();

    return {
      token: mapMcpToken(row),
      plaintextToken,
    };
  } catch (error) {
    console.error('Failed to create MCP token:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}

export async function verifyMcpBearerToken(
  rawToken: string,
): Promise<{ userId: number; tokenId: number } | null> {
  if (!rawToken || !rawToken.startsWith('chs_mcp_') || rawToken.length < 30) {
    return null;
  }
  try {
    const candidateHash = hashMcpToken(rawToken);
    const [row] = await db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.tokenHash, candidateHash))
      .limit(1);

    if (!row) return null;

    const a = Buffer.from(row.tokenHash, 'hex');
    const b = Buffer.from(candidateHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    // Update lastUsedAt asynchronously without blocking the RPC response
    void db
      .update(mcpTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpTokens.id, row.id))
      .catch(() => {});

    return { userId: row.userId, tokenId: row.id };
  } catch (error) {
    console.error('Failed to verify MCP token:', error);
    return null;
  }
}

export async function revokeMcpTokenForUser(
  userId: number,
  tokenId: number,
): Promise<boolean> {
  try {
    const deleted = await db
      .delete(mcpTokens)
      .where(and(eq(mcpTokens.id, tokenId), eq(mcpTokens.userId, userId)))
      .returning({ id: mcpTokens.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to revoke MCP token:', error);
    throw new Error(DB_ERROR_MSG, { cause: error });
  }
}
