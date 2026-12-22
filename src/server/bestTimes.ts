import type { connectedAccounts } from '../db/schema.ts';
import type { AccountBestTimeDTO, PeakPostSample, SocialProvider } from '../types.ts';

type AccountRow = typeof connectedAccounts.$inferSelect;

interface RawPostPoint {
  title: string;
  publishedAt: Date;
  metricValue: number;
  metricLabel: string;
  url?: string;
}

function getLocalHour(date: Date, tzOffsetMinutes: number): number {
  // JS Date.getTimezoneOffset() returns UTC - local in minutes (e.g., -60 for UTC+1)
  const localMs = date.getTime() - tzOffsetMinutes * 60 * 1000;
  return new Date(localMs).getUTCHours();
}

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function computeNextOccurrenceIso(targetLocalHour: number, tzOffsetMinutes: number): string {
  const nowUtcMs = Date.now();
  const localNowMs = nowUtcMs - tzOffsetMinutes * 60 * 1000;
  const localNow = new Date(localNowMs);

  const candidateLocal = new Date(localNowMs);
  candidateLocal.setUTCHours(targetLocalHour, 0, 0, 0);

  // If the target hour is within the next 15 minutes or already passed today, move to tomorrow
  if (candidateLocal.getTime() <= localNow.getTime() + 15 * 60 * 1000) {
    candidateLocal.setUTCDate(candidateLocal.getUTCDate() + 1);
  }

  const targetUtcMs = candidateLocal.getTime() + tzOffsetMinutes * 60 * 1000;
  return new Date(targetUtcMs).toISOString();
}

function buildBestTimeFromPosts(params: {
  provider: SocialProvider;
  account: AccountRow;
  posts: RawPostPoint[];
  tzOffsetMinutes: number;
  emptyNote: string;
}): AccountBestTimeDTO {
  if (params.posts.length === 0) {
    return {
      provider: params.provider,
      connected: true,
      accountName: params.account.accountName,
      accountHandle: params.account.accountHandle,
      analyzedPosts: 0,
      bestHour: null,
      bestHourLabel: null,
      suggestedIso: null,
      topPost: null,
      hourlyBreakdown: [],
      note: params.emptyNote,
    };
  }

  const buckets = new Map<number, { sum: number; count: number; peakPost: RawPostPoint }>();
  let overallTop: RawPostPoint = params.posts[0];

  for (const post of params.posts) {
    if (post.metricValue > overallTop.metricValue) {
      overallTop = post;
    }
    const hour = getLocalHour(post.publishedAt, params.tzOffsetMinutes);
    const existing = buckets.get(hour);
    if (!existing) {
      buckets.set(hour, { sum: post.metricValue, count: 1, peakPost: post });
    } else {
      existing.sum += post.metricValue;
      existing.count += 1;
      if (post.metricValue > existing.peakPost.metricValue) {
        existing.peakPost = post;
      }
    }
  }

  const hourlyBreakdown = Array.from(buckets.entries())
    .map(([hour, data]) => ({
      hour,
      label: formatHour(hour),
      avgMetric: Math.round(data.sum / data.count),
      postCount: data.count,
    }))
    .sort((a, b) => b.avgMetric - a.avgMetric);

  const bestBucket = hourlyBreakdown[0];
  const bestHour = bestBucket.hour;
  const topHourPost = buckets.get(bestHour)?.peakPost ?? overallTop;

  const topPost: PeakPostSample = {
    title: topHourPost.title,
    publishedAt: topHourPost.publishedAt.toISOString(),
    localHour: getLocalHour(topHourPost.publishedAt, params.tzOffsetMinutes),
    metricValue: topHourPost.metricValue,
    metricLabel: topHourPost.metricLabel,
    url: topHourPost.url,
  };

  return {
    provider: params.provider,
    connected: true,
    accountName: params.account.accountName,
    accountHandle: params.account.accountHandle,
    analyzedPosts: params.posts.length,
    bestHour,
    bestHourLabel: formatHour(bestHour),
    suggestedIso: computeNextOccurrenceIso(bestHour, params.tzOffsetMinutes),
    topPost,
    hourlyBreakdown: hourlyBreakdown.slice(0, 6),
    note: `Analizados ${params.posts.length} contenidos reales de tu cuenta. Tu pico más alto se registró a las ${formatHour(bestHour)}.`,
  };
}

async function analyzeYouTubeAccount(
  account: AccountRow,
  tzOffsetMinutes: number,
): Promise<AccountBestTimeDTO> {
  try {
    const channelRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true',
      {
        headers: { Authorization: `Bearer ${account.accessToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!channelRes.ok) {
      return buildBestTimeFromPosts({
        provider: 'youtube',
        account,
        posts: [],
        tzOffsetMinutes,
        emptyNote:
          'No se pudo leer el historial de tu canal de YouTube (el token puede haber caducado; prueba reconectar en Cuentas Conectadas).',
      });
    }

    const channelJson = (await channelRes.json()) as {
      items?: Array<{
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    };
    const uploadsPlaylistId =
      channelJson.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

    if (!uploadsPlaylistId) {
      return buildBestTimeFromPosts({
        provider: 'youtube',
        account,
        posts: [],
        tzOffsetMinutes,
        emptyNote: 'Tu canal de YouTube todavía no tiene vídeos publicados para analizar.',
      });
    }

    const playlistRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsPlaylistId)}&maxResults=30`,
      {
        headers: { Authorization: `Bearer ${account.accessToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );
    const playlistJson = (await playlistRes.json()) as {
      items?: Array<{ contentDetails?: { videoId?: string } }>;
    };
    const videoIds = (playlistJson.items ?? [])
      .map((i) => i.contentDetails?.videoId)
      .filter((id): id is string => Boolean(id))
      .slice(0, 30);

    if (videoIds.length === 0) {
      return buildBestTimeFromPosts({
        provider: 'youtube',
        account,
        posts: [],
        tzOffsetMinutes,
        emptyNote: 'Tu canal de YouTube todavía no tiene vídeos publicados para analizar.',
      });
    }

    const videosRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(videoIds.join(','))}`,
      {
        headers: { Authorization: `Bearer ${account.accessToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );
    const videosJson = (await videosRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: { title?: string; publishedAt?: string };
        statistics?: { viewCount?: string };
      }>;
    };

    const posts: RawPostPoint[] = (videosJson.items ?? [])
      .filter((v) => v.snippet?.publishedAt)
      .map((v) => ({
        title: v.snippet?.title || 'Vídeo de YouTube',
        publishedAt: new Date(v.snippet!.publishedAt!),
        metricValue: Number(v.statistics?.viewCount ?? 0) || 0,
        metricLabel: 'visitas',
        url: `https://www.youtube.com/watch?v=${v.id}`,
      }))
      .filter((p) => !Number.isNaN(p.publishedAt.getTime()));

    return buildBestTimeFromPosts({
      provider: 'youtube',
      account,
      posts,
      tzOffsetMinutes,
      emptyNote: 'Tu canal de YouTube aún no tiene vídeos con métricas disponibles.',
    });
  } catch (err) {
    console.warn('YouTube best-time analysis failed:', err);
    return buildBestTimeFromPosts({
      provider: 'youtube',
      account,
      posts: [],
      tzOffsetMinutes,
      emptyNote: 'Error de red al consultar tus vídeos recientes de YouTube.',
    });
  }
}

async function analyzeTikTokAccount(
  account: AccountRow,
  tzOffsetMinutes: number,
): Promise<AccountBestTimeDTO> {
  try {
    const res = await fetch(
      'https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,view_count,like_count,share_url',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${account.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ max_count: 20 }),
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!res.ok) {
      return buildBestTimeFromPosts({
        provider: 'tiktok',
        account,
        posts: [],
        tzOffsetMinutes,
        emptyNote:
          'TikTok no devolvió el historial de vídeos (requiere ámbito video.list autorizado o vídeos públicos en tu cuenta). Puedes elegir su hora manualmente.',
      });
    }

    const json = (await res.json()) as {
      data?: {
        videos?: Array<{
          id?: string;
          title?: string;
          create_time?: number;
          view_count?: number;
          like_count?: number;
          share_url?: string;
        }>;
      };
    };

    const posts: RawPostPoint[] = (json.data?.videos ?? [])
      .filter((v) => typeof v.create_time === 'number' && v.create_time > 0)
      .map((v) => ({
        title: v.title?.trim() || 'Vídeo de TikTok',
        publishedAt: new Date(v.create_time! * 1000),
        metricValue: Number(v.view_count ?? v.like_count ?? 0) || 0,
        metricLabel: v.view_count !== undefined ? 'visitas' : 'me gusta',
        url: v.share_url,
      }));

    return buildBestTimeFromPosts({
      provider: 'tiktok',
      account,
      posts,
      tzOffsetMinutes,
      emptyNote: 'Tu cuenta de TikTok aún no tiene vídeos públicos analizados.',
    });
  } catch (err) {
    console.warn('TikTok best-time analysis failed:', err);
    return buildBestTimeFromPosts({
      provider: 'tiktok',
      account,
      posts: [],
      tzOffsetMinutes,
      emptyNote: 'No se pudo leer el historial reciente de TikTok en este momento.',
    });
  }
}

async function analyzeInstagramAccount(
  account: AccountRow,
  tzOffsetMinutes: number,
): Promise<AccountBestTimeDTO> {
  try {
    const res = await fetch(
      `https://graph.instagram.com/v22.0/${encodeURIComponent(account.externalAccountId)}/media?fields=id,caption,timestamp,like_count,comments_count,permalink&limit=30&access_token=${encodeURIComponent(account.accessToken)}`,
      { signal: AbortSignal.timeout(8000) },
    );

    if (!res.ok) {
      return buildBestTimeFromPosts({
        provider: 'instagram',
        account,
        posts: [],
        tzOffsetMinutes,
        emptyNote:
          'No se pudieron leer las publicaciones recientes de Instagram (reconecta la cuenta si caducó el token).',
      });
    }

    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        caption?: string;
        timestamp?: string;
        like_count?: number;
        comments_count?: number;
        permalink?: string;
      }>;
    };

    const posts: RawPostPoint[] = (json.data ?? [])
      .filter((m) => m.timestamp)
      .map((m) => {
        const likes = Number(m.like_count ?? 0) || 0;
        const comments = Number(m.comments_count ?? 0) || 0;
        return {
          title: (m.caption || 'Publicación de Instagram').split('\n')[0].slice(0, 72),
          publishedAt: new Date(m.timestamp!),
          metricValue: likes + comments * 3,
          metricLabel: 'interacciones',
          url: m.permalink,
        };
      })
      .filter((p) => !Number.isNaN(p.publishedAt.getTime()));

    return buildBestTimeFromPosts({
      provider: 'instagram',
      account,
      posts,
      tzOffsetMinutes,
      emptyNote: 'Tu cuenta de Instagram aún no tiene publicaciones recientes para analizar.',
    });
  } catch (err) {
    console.warn('Instagram best-time analysis failed:', err);
    return buildBestTimeFromPosts({
      provider: 'instagram',
      account,
      posts: [],
      tzOffsetMinutes,
      emptyNote: 'No se pudo consultar el historial de Instagram en este momento.',
    });
  }
}

export async function analyzeBestTimesForWorkspace(params: {
  accounts: AccountRow[];
  tzOffsetMinutes: number;
}): Promise<AccountBestTimeDTO[]> {
  const byProvider = new Map(params.accounts.map((a) => [a.provider, a]));
  const providers: SocialProvider[] = ['youtube', 'tiktok', 'instagram'];

  return Promise.all(
    providers.map(async (provider) => {
      const account = byProvider.get(provider);
      if (!account) {
        return {
          provider,
          connected: false,
          accountName: null,
          accountHandle: null,
          analyzedPosts: 0,
          bestHour: null,
          bestHourLabel: null,
          suggestedIso: null,
          topPost: null,
          hourlyBreakdown: [],
          note: 'Cuenta sin conectar en este Workspace.',
        } satisfies AccountBestTimeDTO;
      }

      if (provider === 'youtube') {
        return analyzeYouTubeAccount(account, params.tzOffsetMinutes);
      }
      if (provider === 'tiktok') {
        return analyzeTikTokAccount(account, params.tzOffsetMinutes);
      }
      return analyzeInstagramAccount(account, params.tzOffsetMinutes);
    }),
  );
}
