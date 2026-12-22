import {
  createClipPayout,
  getConnectedAccountsWithTokens,
  listClipPayouts,
  listPublications,
  updateClipPayout,
} from '../db/queries.ts';
import type {
  ClipPayoutDTO,
  PayoutCurrency,
  PublicationDTO,
} from '../types.ts';
import { parseVideoSourceUrl } from './youtubeGemini.ts';

export type PayoutNetworkKey = 'youtube' | 'tiktok' | 'instagram' | 'facebook';

interface RemoteVideoMetric {
  provider: PayoutNetworkKey;
  externalId: string;
  title: string;
  url: string | null;
  views: number;
  publishedAt: string | null;
}

export interface ProviderSyncStatus {
  provider: PayoutNetworkKey;
  connected: boolean;
  ok: boolean;
  fetchedCount: number;
  matchedCount: number;
  note: string;
}

export interface PayoutSyncResult {
  payouts: ClipPayoutDTO[];
  createdFromPublications: number;
  importedFromAccounts: number;
  updatedVideos: number;
  providers: ProviderSyncStatus[];
}

function normalizeTitle(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/#\S+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titlesLookSimilar(a: string, b: string): boolean {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (
    na.length >= 10 &&
    nb.length >= 10 &&
    (na.includes(nb) || nb.includes(na))
  ) {
    return true;
  }
  const tokensA = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (tokensA.size < 2 || tokensB.size < 2) return false;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const ratio = overlap / Math.min(tokensA.size, tokensB.size);
  return overlap >= 3 && ratio >= 0.7;
}

function normalizeUrlForCompare(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${cleanPath.toLowerCase()}`;
  } catch {
    return null;
  }
}

function extractYouTubeIdSafe(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = parseVideoSourceUrl(raw.trim());
  if (
    parsed &&
    parsed.platform === 'youtube' &&
    /^[A-Za-z0-9_-]{11}$/.test(parsed.videoId)
  ) {
    return parsed.videoId;
  }
  return null;
}

function extractTikTokVideoId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/\/video\/(\d{6,25})/);
  return match ? match[1] : null;
}

function extractUrlsFromPublication(pub: PublicationDTO): {
  youtubeUrl: string | null;
  tiktokUrl: string | null;
  instagramUrl: string | null;
} {
  let youtubeUrl: string | null = null;
  let tiktokUrl: string | null = null;
  let instagramUrl: string | null = null;

  for (const r of pub.results ?? []) {
    if (r.status === 'failed') continue;
    if (r.provider === 'youtube') {
      youtubeUrl =
        r.externalUrl ||
        (r.externalId && /^[A-Za-z0-9_-]{11}$/.test(r.externalId)
          ? `https://www.youtube.com/watch?v=${r.externalId}`
          : null);
    } else if (r.provider === 'tiktok') {
      tiktokUrl = r.externalUrl || null;
    } else if (r.provider === 'instagram') {
      instagramUrl = r.externalUrl || null;
    }
  }
  return { youtubeUrl, tiktokUrl, instagramUrl };
}

function pickWorkspaceDefaultRate(existing: ClipPayoutDTO[]): {
  payAmount: number;
  perViews: number;
  strictStep: boolean;
  currency: PayoutCurrency;
} {
  const latest = existing[0];
  if (latest) {
    return {
      payAmount: latest.payAmount > 0 ? latest.payAmount : 1,
      perViews: latest.perViews > 0 ? latest.perViews : 1000,
      strictStep: latest.strictStep,
      currency: latest.currency,
    };
  }
  return {
    payAmount: 1,
    perViews: 1000,
    strictStep: true,
    currency: 'EUR',
  };
}

/**
 * Automatically creates or updates a Ganancias entry when a video is published from Studio.
 */
export async function ensurePayoutForPublication(
  workspaceId: number,
  publication: PublicationDTO,
): Promise<{ created: boolean; payout: ClipPayoutDTO | null }> {
  if (publication.status === 'failed') {
    return { created: false, payout: null };
  }

  const existing = await listClipPayouts(workspaceId);
  const { youtubeUrl, tiktokUrl, instagramUrl } =
    extractUrlsFromPublication(publication);

  const ytNorm = normalizeUrlForCompare(youtubeUrl);
  const ttNorm = normalizeUrlForCompare(tiktokUrl);
  const igNorm = normalizeUrlForCompare(instagramUrl);

  const matched = existing.find((p) => {
    if (publication.scriptId && p.scriptId === publication.scriptId) return true;
    if (ytNorm && normalizeUrlForCompare(p.youtubeUrl) === ytNorm) return true;
    if (ttNorm && normalizeUrlForCompare(p.tiktokUrl) === ttNorm) return true;
    if (igNorm && normalizeUrlForCompare(p.instagramUrl) === igNorm) return true;
    if (normalizeTitle(p.clipTitle) === normalizeTitle(publication.title))
      return true;
    return false;
  });

  if (matched) {
    const patch: Parameters<typeof updateClipPayout>[2] = {};
    if (youtubeUrl && !matched.youtubeUrl) patch.youtubeUrl = youtubeUrl;
    if (tiktokUrl && !matched.tiktokUrl) patch.tiktokUrl = tiktokUrl;
    if (instagramUrl && !matched.instagramUrl) patch.instagramUrl = instagramUrl;
    if (Object.keys(patch).length > 0) {
      const updated = await updateClipPayout(workspaceId, matched.id, patch);
      return { created: false, payout: updated ?? matched };
    }
    return { created: false, payout: matched };
  }

  const defaults = pickWorkspaceDefaultRate(existing);
  const created = await createClipPayout({
    workspaceId,
    scriptId: publication.scriptId,
    clipTitle: publication.title.slice(0, 120),
    platform: 'all',
    views: 0,
    payAmount: defaults.payAmount,
    perViews: defaults.perViews,
    strictStep: defaults.strictStep,
    currency: defaults.currency,
    youtubeUrl,
    youtubeViews: 0,
    tiktokUrl,
    tiktokViews: 0,
    instagramUrl,
    instagramViews: 0,
    facebookUrl: null,
    facebookViews: 0,
    notes: 'Añadido automáticamente al publicar desde CreatorHub Studio',
  });

  return { created: true, payout: created };
}

async function fetchPublicYouTubeViews(videoId: string): Promise<number | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!watchRes.ok) return null;
    const html = await watchRes.text();
    const match =
      html.match(/"viewCount"\s*:\s*"(\d+)"/) ||
      html.match(/itemprop="interactionCount"\s+content="(\d+)"/);
    if (!match) return null;
    return Math.max(0, Math.round(Number(match[1]) || 0));
  } catch {
    return null;
  }
}

async function fetchYouTubeVideos(
  accessToken: string,
  extraVideoIds: string[],
): Promise<{
  ok: boolean;
  videos: RemoteVideoMetric[];
  viewsById: Map<string, number>;
  note: string;
}> {
  const viewsById = new Map<string, number>();
  const videos: RemoteVideoMetric[] = [];

  try {
    const chanRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );

    const idsToFetch = new Set<string>(
      extraVideoIds.filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id)),
    );

    if (chanRes.ok) {
      const chanJson = (await chanRes.json()) as {
        items?: Array<{
          contentDetails?: { relatedPlaylists?: { uploads?: string } };
        }>;
      };
      const uploadsId =
        chanJson.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (uploadsId) {
        const plRes = await fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsId)}&maxResults=25`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(8000),
          },
        );
        if (plRes.ok) {
          const plJson = (await plRes.json()) as {
            items?: Array<{ contentDetails?: { videoId?: string } }>;
          };
          for (const item of plJson.items ?? []) {
            const vid = item.contentDetails?.videoId;
            if (vid && /^[A-Za-z0-9_-]{11}$/.test(vid)) {
              idsToFetch.add(vid);
            }
          }
        }
      }
    }

    const idList = Array.from(idsToFetch).slice(0, 50);
    if (idList.length > 0) {
      const vRes = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(idList.join(','))}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (vRes.ok) {
        const vJson = (await vRes.json()) as {
          items?: Array<{
            id: string;
            snippet?: { title?: string; publishedAt?: string };
            statistics?: { viewCount?: string };
          }>;
        };
        for (const item of vJson.items ?? []) {
          const views = Math.max(
            0,
            Math.round(Number(item.statistics?.viewCount ?? 0) || 0),
          );
          viewsById.set(item.id, views);
          videos.push({
            provider: 'youtube',
            externalId: item.id,
            title: item.snippet?.title?.trim() || 'Vídeo de YouTube',
            url: `https://www.youtube.com/watch?v=${item.id}`,
            views,
            publishedAt: item.snippet?.publishedAt ?? null,
          });
        }
        return {
          ok: true,
          videos,
          viewsById,
          note: `${videos.length} vídeos leídos desde YouTube.`,
        };
      }
    }

    if (!chanRes.ok) {
      return {
        ok: false,
        videos,
        viewsById,
        note: 'El token de YouTube caducó o falta permiso de lectura. Reconéctalo en Configuración.',
      };
    }

    return {
      ok: true,
      videos,
      viewsById,
      note: 'Canal de YouTube conectado (sin vídeos recientes detectados).',
    };
  } catch (err) {
    console.warn('YouTube payout sync error:', err);
    return {
      ok: false,
      videos,
      viewsById,
      note: 'Error de conexión al consultar YouTube.',
    };
  }
}

async function fetchTikTokVideos(accessToken: string): Promise<{
  ok: boolean;
  videos: RemoteVideoMetric[];
  note: string;
}> {
  try {
    const res = await fetch(
      'https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,view_count,share_url',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ max_count: 20 }),
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!res.ok) {
      return {
        ok: false,
        videos: [],
        note: 'TikTok requiere el permiso video.list autorizado o reconectar la cuenta para leer visitas automáticamente.',
      };
    }

    const json = (await res.json()) as {
      data?: {
        videos?: Array<{
          id?: string;
          title?: string;
          create_time?: number;
          view_count?: number;
          share_url?: string;
        }>;
      };
    };

    const videos: RemoteVideoMetric[] = (json.data?.videos ?? [])
      .filter((v) => Boolean(v.id))
      .map((v) => ({
        provider: 'tiktok' as const,
        externalId: String(v.id),
        title: v.title?.trim() || 'Vídeo de TikTok',
        url: v.share_url || null,
        views: Math.max(0, Math.round(Number(v.view_count ?? 0) || 0)),
        publishedAt: v.create_time
          ? new Date(v.create_time * 1000).toISOString()
          : null,
      }));

    return {
      ok: true,
      videos,
      note: `${videos.length} vídeos leídos desde TikTok.`,
    };
  } catch (err) {
    console.warn('TikTok payout sync error:', err);
    return {
      ok: false,
      videos: [],
      note: 'No se pudo consultar TikTok en este momento.',
    };
  }
}

async function fetchInstagramMediaWithViews(
  externalAccountId: string,
  accessToken: string,
): Promise<{
  ok: boolean;
  videos: RemoteVideoMetric[];
  note: string;
}> {
  const trimmedToken = accessToken.trim();
  const isMetaUnified = trimmedToken.startsWith('EAA');
  const graphBase = isMetaUnified
    ? 'https://graph.facebook.com/v22.0'
    : 'https://graph.instagram.com/v22.0';

  try {
    const mediaRes = await fetch(
      `${graphBase}/${encodeURIComponent(externalAccountId)}/media?fields=id,caption,media_type,permalink,timestamp&limit=20&access_token=${encodeURIComponent(trimmedToken)}`,
      { signal: AbortSignal.timeout(8500) },
    );

    if (!mediaRes.ok) {
      return {
        ok: false,
        videos: [],
        note: 'Instagram no devolvió tus publicaciones (verifica el token en Configuración).',
      };
    }

    const mediaJson = (await mediaRes.json()) as {
      data?: Array<{
        id?: string;
        caption?: string;
        media_type?: string;
        permalink?: string;
        timestamp?: string;
      }>;
    };

    const items = (mediaJson.data ?? []).filter((m) => Boolean(m.id));
    const videos: RemoteVideoMetric[] = [];
    let viewsMetricsRead = 0;

    const videoItems = items
      .filter(
        (m) =>
          !m.media_type ||
          m.media_type === 'VIDEO' ||
          m.media_type === 'REELS',
      )
      .slice(0, 15);

    for (let i = 0; i < videoItems.length; i += 5) {
      const chunk = videoItems.slice(i, i + 5);
      const chunkResults = await Promise.all(
        chunk.map(async (m) => {
          let views = 0;
          try {
            for (const metric of ['views', 'plays', 'reach']) {
              const insRes = await fetch(
                `${graphBase}/${encodeURIComponent(m.id!)}/insights?metric=${metric}&access_token=${encodeURIComponent(trimmedToken)}`,
                { signal: AbortSignal.timeout(5000) },
              );
              if (!insRes.ok) continue;
              const insJson = (await insRes.json()) as {
                data?: Array<{
                  name?: string;
                  values?: Array<{ value?: number }>;
                }>;
              };
              const val = insJson.data?.[0]?.values?.[0]?.value;
              if (typeof val === 'number' && Number.isFinite(val)) {
                views = Math.max(0, Math.round(val));
                viewsMetricsRead++;
                break;
              }
            }
          } catch {
            // keep 0 if insights aren't authorized
          }

          const firstLine = (m.caption || 'Reel de Instagram')
            .split('\n')[0]
            .trim()
            .slice(0, 100);
          return {
            provider: 'instagram' as const,
            externalId: m.id!,
            title: firstLine || 'Reel de Instagram',
            url: m.permalink || null,
            views,
            publishedAt: m.timestamp ?? null,
          };
        }),
      );
      videos.push(...chunkResults);
    }

    const note =
      videos.length === 0
        ? 'Instagram conectado (sin Reels recientes detectados).'
        : viewsMetricsRead > 0
          ? `${videos.length} Reels leídos con visitas reales desde Instagram.`
          : `${videos.length} Reels leídos desde Instagram (las visitas automáticas requieren permiso instagram_manage_insights).`;

    return { ok: true, videos, note };
  } catch (err) {
    console.warn('Instagram payout sync error:', err);
    return {
      ok: false,
      videos: [],
      note: 'No se pudo consultar Instagram en este momento.',
    };
  }
}

/**
 * Reads Reels & Videos views from the Facebook Page linked to the user's connected Instagram
 * account when using a Meta Unified Login token (`EAA...`).
 */
async function fetchLinkedFacebookPageVideos(
  igAccountId: string,
  accessToken: string,
): Promise<{
  connected: boolean;
  ok: boolean;
  videos: RemoteVideoMetric[];
  note: string;
}> {
  const trimmedToken = accessToken.trim();
  if (!trimmedToken.startsWith('EAA')) {
    return {
      connected: false,
      ok: false,
      videos: [],
      note: 'Para leer visitas de tu Página de Facebook automáticamente, conecta Instagram con el token unificado de Meta (empieza por EAA...) y vincula tu Página de Facebook.',
    };
  }

  try {
    const pagesRes = await fetch(
      `https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token,instagram_business_account&access_token=${encodeURIComponent(trimmedToken)}`,
      { signal: AbortSignal.timeout(8000) },
    );

    if (!pagesRes.ok) {
      return {
        connected: false,
        ok: false,
        videos: [],
        note: 'Tu token de Meta no incluye permiso pages_read_engagement / pages_show_list para leer la Página de Facebook vinculada.',
      };
    }

    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        access_token?: string;
        instagram_business_account?: { id?: string };
      }>;
    };

    const pages = pagesJson.data ?? [];
    if (pages.length === 0) {
      return {
        connected: false,
        ok: false,
        videos: [],
        note: 'No se detectó ninguna Página de Facebook vinculada a este token de Meta.',
      };
    }

    // Prefer the Page linked to this exact Instagram Business Account, otherwise first Page
    const targetPage =
      pages.find((p) => p.instagram_business_account?.id === igAccountId) ??
      pages[0];

    if (!targetPage?.id) {
      return {
        connected: false,
        ok: false,
        videos: [],
        note: 'No se encontró la Página de Facebook vinculada.',
      };
    }

    const pageToken = targetPage.access_token || trimmedToken;
    const seenIds = new Set<string>();
    const videos: RemoteVideoMetric[] = [];

    // 1) Fetch Facebook Page Reels (`video_reels`)
    try {
      const reelsRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/video_reels?fields=id,description,permalink_url,views,created_time&limit=20&access_token=${encodeURIComponent(pageToken)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (reelsRes.ok) {
        const reelsJson = (await reelsRes.json()) as {
          data?: Array<{
            id?: string;
            description?: string;
            permalink_url?: string;
            views?: number;
            created_time?: string;
          }>;
        };
        for (const r of reelsJson.data ?? []) {
          if (!r.id || seenIds.has(r.id)) continue;
          seenIds.add(r.id);
          const rawUrl = r.permalink_url
            ? r.permalink_url.startsWith('http')
              ? r.permalink_url
              : `https://www.facebook.com${r.permalink_url}`
            : `https://www.facebook.com/reel/${r.id}`;
          const firstLine = (r.description || 'Reel de Facebook')
            .split('\n')[0]
            .trim()
            .slice(0, 100);
          videos.push({
            provider: 'facebook',
            externalId: r.id,
            title: firstLine || 'Reel de Facebook',
            url: rawUrl,
            views: Math.max(0, Math.round(Number(r.views ?? 0) || 0)),
            publishedAt: r.created_time ?? null,
          });
        }
      }
    } catch {
      // Fallback to /videos below
    }

    // 2) Fetch Facebook Page Videos (`videos`)
    try {
      const vidsRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/videos?fields=id,title,description,permalink_url,views,created_time&limit=20&access_token=${encodeURIComponent(pageToken)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (vidsRes.ok) {
        const vidsJson = (await vidsRes.json()) as {
          data?: Array<{
            id?: string;
            title?: string;
            description?: string;
            permalink_url?: string;
            views?: number;
            created_time?: string;
          }>;
        };
        for (const v of vidsJson.data ?? []) {
          if (!v.id || seenIds.has(v.id)) continue;
          seenIds.add(v.id);
          const rawUrl = v.permalink_url
            ? v.permalink_url.startsWith('http')
              ? v.permalink_url
              : `https://www.facebook.com${v.permalink_url}`
            : `https://www.facebook.com/${targetPage.id}/videos/${v.id}`;
          const firstLine = (v.title || v.description || 'Vídeo de Facebook')
            .split('\n')[0]
            .trim()
            .slice(0, 100);
          videos.push({
            provider: 'facebook',
            externalId: v.id,
            title: firstLine || 'Vídeo de Facebook',
            url: rawUrl,
            views: Math.max(0, Math.round(Number(v.views ?? 0) || 0)),
            publishedAt: v.created_time ?? null,
          });
        }
      }
    } catch {
      // Ignore if /videos endpoint fails
    }

    return {
      connected: true,
      ok: true,
      videos,
      note:
        videos.length > 0
          ? `Página "${targetPage.name || 'Facebook'}": ${videos.length} Reels/vídeos leídos automáticamente.`
          : `Página "${targetPage.name || 'Facebook'}" conectada (sin Reels recientes detectados aún).`,
    };
  } catch (err) {
    console.warn('Facebook linked page payout sync error:', err);
    return {
      connected: false,
      ok: false,
      videos: [],
      note: 'Error al consultar la Página de Facebook vinculada.',
    };
  }
}

export async function syncWorkspacePayoutsFromAccounts(
  workspaceId: number,
  options: { importExternal?: boolean } = {},
): Promise<PayoutSyncResult> {
  const importExternal = Boolean(options.importExternal);
  let createdFromPublications = 0;
  let importedFromAccounts = 0;
  let updatedVideos = 0;

  // 1) Ensure every published Studio video is already present in Ganancias
  const publications = await listPublications(workspaceId);
  for (const pub of publications) {
    if (pub.status === 'failed') continue;
    const res = await ensurePayoutForPublication(workspaceId, pub);
    if (res.created) createdFromPublications++;
  }

  let payouts = await listClipPayouts(workspaceId);
  const accounts = await getConnectedAccountsWithTokens(workspaceId);
  const byProvider = new Map(accounts.map((a) => [a.provider, a]));

  const extraYtIds = payouts
    .map((p) => extractYouTubeIdSafe(p.youtubeUrl))
    .filter((id): id is string => Boolean(id));

  const ytAcc = byProvider.get('youtube');
  const ttAcc = byProvider.get('tiktok');
  const igAcc = byProvider.get('instagram');

  const [ytFetch, ttFetch, igFetch, fbFetch] = await Promise.all([
    ytAcc
      ? fetchYouTubeVideos(ytAcc.accessToken, extraYtIds)
      : Promise.resolve({
          ok: false,
          videos: [] as RemoteVideoMetric[],
          viewsById: new Map<string, number>(),
          note: 'YouTube sin conectar en Configuración.',
        }),
    ttAcc
      ? fetchTikTokVideos(ttAcc.accessToken)
      : Promise.resolve({
          ok: false,
          videos: [] as RemoteVideoMetric[],
          note: 'TikTok sin conectar en Configuración.',
        }),
    igAcc
      ? fetchInstagramMediaWithViews(igAcc.externalAccountId, igAcc.accessToken)
      : Promise.resolve({
          ok: false,
          videos: [] as RemoteVideoMetric[],
          note: 'Instagram sin conectar en Configuración.',
        }),
    igAcc
      ? fetchLinkedFacebookPageVideos(igAcc.externalAccountId, igAcc.accessToken)
      : Promise.resolve({
          connected: false,
          ok: false,
          videos: [] as RemoteVideoMetric[],
          note: 'Conecta Instagram con Meta (token EAA...) vinculado a tu Página de Facebook para leer visitas de Facebook.',
        }),
  ]);

  // Public fallback for pasted YouTube links
  for (const vid of extraYtIds) {
    if (!ytFetch.viewsById.has(vid)) {
      const publicViews = await fetchPublicYouTubeViews(vid);
      if (publicViews !== null) {
        ytFetch.viewsById.set(vid, publicViews);
      }
    }
  }

  const matchedRemoteKeys = new Set<string>();
  let ytMatched = 0;
  let ttMatched = 0;
  let igMatched = 0;
  let fbMatched = 0;

  // 2) Update views & missing links on every existing Ganancias video
  for (const p of payouts) {
    const patch: Parameters<typeof updateClipPayout>[2] = {};
    let nextYt = p.youtubeViews;
    let nextTt = p.tiktokViews;
    let nextIg = p.instagramViews;
    let nextFb = p.facebookViews;

    // Match YouTube
    const existingYtId = extractYouTubeIdSafe(p.youtubeUrl);
    if (existingYtId && ytFetch.viewsById.has(existingYtId)) {
      const v = ytFetch.viewsById.get(existingYtId)!;
      matchedRemoteKeys.add(`youtube:${existingYtId}`);
      ytMatched++;
      if (v !== p.youtubeViews) {
        patch.youtubeViews = v;
        nextYt = v;
      }
    } else {
      const ytByTitle = ytFetch.videos.find((rv) =>
        titlesLookSimilar(rv.title, p.clipTitle),
      );
      if (ytByTitle) {
        matchedRemoteKeys.add(`youtube:${ytByTitle.externalId}`);
        ytMatched++;
        if (ytByTitle.url && !p.youtubeUrl) patch.youtubeUrl = ytByTitle.url;
        if (ytByTitle.views !== p.youtubeViews) {
          patch.youtubeViews = ytByTitle.views;
          nextYt = ytByTitle.views;
        }
      }
    }

    // Match TikTok
    const existingTtId = extractTikTokVideoId(p.tiktokUrl);
    const existingTtNorm = normalizeUrlForCompare(p.tiktokUrl);
    const ttMatch = ttFetch.videos.find((rv) => {
      if (existingTtId && rv.externalId === existingTtId) return true;
      if (existingTtNorm && normalizeUrlForCompare(rv.url) === existingTtNorm) {
        return true;
      }
      return titlesLookSimilar(rv.title, p.clipTitle);
    });
    if (ttMatch) {
      matchedRemoteKeys.add(`tiktok:${ttMatch.externalId}`);
      ttMatched++;
      if (ttMatch.url && !p.tiktokUrl) patch.tiktokUrl = ttMatch.url;
      if (ttMatch.views !== p.tiktokViews) {
        patch.tiktokViews = ttMatch.views;
        nextTt = ttMatch.views;
      }
    }

    // Match Instagram
    const existingIgNorm = normalizeUrlForCompare(p.instagramUrl);
    const igMatch = igFetch.videos.find((rv) => {
      if (existingIgNorm && normalizeUrlForCompare(rv.url) === existingIgNorm) {
        return true;
      }
      return titlesLookSimilar(rv.title, p.clipTitle);
    });
    if (igMatch) {
      matchedRemoteKeys.add(`instagram:${igMatch.externalId}`);
      igMatched++;
      if (igMatch.url && !p.instagramUrl) patch.instagramUrl = igMatch.url;
      if (igMatch.views > 0 && igMatch.views !== p.instagramViews) {
        patch.instagramViews = igMatch.views;
        nextIg = igMatch.views;
      }
    }

    // Match Facebook (linked Page Reels/Videos)
    const existingFbNorm = normalizeUrlForCompare(p.facebookUrl);
    const fbMatch = fbFetch.videos.find((rv) => {
      if (existingFbNorm && normalizeUrlForCompare(rv.url) === existingFbNorm) {
        return true;
      }
      return titlesLookSimilar(rv.title, p.clipTitle);
    });
    if (fbMatch) {
      matchedRemoteKeys.add(`facebook:${fbMatch.externalId}`);
      fbMatched++;
      if (fbMatch.url && !p.facebookUrl) patch.facebookUrl = fbMatch.url;
      if (fbMatch.views !== p.facebookViews) {
        patch.facebookViews = fbMatch.views;
        nextFb = fbMatch.views;
      }
    }

    if (Object.keys(patch).length > 0) {
      patch.views = nextYt + nextTt + nextIg + nextFb;
      await updateClipPayout(workspaceId, p.id, patch);
      updatedVideos++;
    }
  }

  // 3) Optionally import recent videos posted outside Studio directly from connected accounts
  if (importExternal) {
    const defaults = pickWorkspaceDefaultRate(payouts);
    const allUnmatched = [
      ...ytFetch.videos,
      ...ttFetch.videos,
      ...igFetch.videos,
      ...fbFetch.videos,
    ].filter((rv) => !matchedRemoteKeys.has(`${rv.provider}:${rv.externalId}`));

    const groups: Array<{
      title: string;
      youtube?: RemoteVideoMetric;
      tiktok?: RemoteVideoMetric;
      instagram?: RemoteVideoMetric;
      facebook?: RemoteVideoMetric;
    }> = [];

    for (const rv of allUnmatched.slice(0, 40)) {
      const existingGroup = groups.find(
        (g) => !g[rv.provider] && titlesLookSimilar(g.title, rv.title),
      );
      if (existingGroup) {
        existingGroup[rv.provider] = rv;
      } else {
        groups.push({
          title: rv.title.slice(0, 120),
          [rv.provider]: rv,
        });
      }
    }

    for (const g of groups.slice(0, 15)) {
      const ytV = g.youtube?.views ?? 0;
      const ttV = g.tiktok?.views ?? 0;
      const igV = g.instagram?.views ?? 0;
      const fbV = g.facebook?.views ?? 0;
      await createClipPayout({
        workspaceId,
        scriptId: null,
        clipTitle: g.title,
        platform: 'all',
        views: ytV + ttV + igV + fbV,
        payAmount: defaults.payAmount,
        perViews: defaults.perViews,
        strictStep: defaults.strictStep,
        currency: defaults.currency,
        youtubeUrl: g.youtube?.url ?? null,
        youtubeViews: ytV,
        tiktokUrl: g.tiktok?.url ?? null,
        tiktokViews: ttV,
        instagramUrl: g.instagram?.url ?? null,
        instagramViews: igV,
        facebookUrl: g.facebook?.url ?? null,
        facebookViews: fbV,
        notes: 'Importado automáticamente desde tus cuentas conectadas',
      });
      importedFromAccounts++;
    }
  }

  payouts = await listClipPayouts(workspaceId);

  const providers: ProviderSyncStatus[] = [
    {
      provider: 'youtube',
      connected: Boolean(ytAcc),
      ok: ytAcc ? ytFetch.ok : ytFetch.viewsById.size > 0,
      fetchedCount: ytFetch.videos.length,
      matchedCount: ytMatched,
      note: ytFetch.note,
    },
    {
      provider: 'tiktok',
      connected: Boolean(ttAcc),
      ok: ttFetch.ok,
      fetchedCount: ttFetch.videos.length,
      matchedCount: ttMatched,
      note: ttFetch.note,
    },
    {
      provider: 'instagram',
      connected: Boolean(igAcc),
      ok: igFetch.ok,
      fetchedCount: igFetch.videos.length,
      matchedCount: igMatched,
      note: igFetch.note,
    },
    {
      provider: 'facebook',
      connected: fbFetch.connected,
      ok: fbFetch.ok,
      fetchedCount: fbFetch.videos.length,
      matchedCount: fbMatched,
      note: fbFetch.note,
    },
  ];

  return {
    payouts,
    createdFromPublications,
    importedFromAccounts,
    updatedVideos,
    providers,
  };
}
