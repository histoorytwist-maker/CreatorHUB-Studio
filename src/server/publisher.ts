import fs from 'node:fs/promises';
import type {
  PlatformPublishResult,
  SocialProvider,
  VideoVisibility,
} from '../types.ts';
import type { connectedAccounts } from '../db/schema.ts';

type AccountRow = typeof connectedAccounts.$inferSelect;

async function publishToYouTube(params: {
  account: AccountRow;
  videoFilePath: string;
  videoMimeType: string;
  videoSizeBytes: number;
  title: string;
  description: string;
  hashtags: string;
  visibility: VideoVisibility;
  scheduledAt: Date | null;
}): Promise<PlatformPublishResult> {
  const fullDescription = [params.description, params.hashtags]
    .filter(Boolean)
    .join('\n\n');

  const statusPayload: Record<string, string> = {
    privacyStatus: params.scheduledAt ? 'private' : params.visibility,
  };
  if (params.scheduledAt) {
    statusPayload['publishAt'] = params.scheduledAt.toISOString();
  }

  try {
    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.account.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(params.videoSizeBytes),
          'X-Upload-Content-Type': params.videoMimeType,
        },
        body: JSON.stringify({
          snippet: {
            title: params.title.slice(0, 100),
            description: fullDescription.slice(0, 5000),
          },
          status: statusPayload,
        }),
      },
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      return {
        provider: 'youtube',
        status: 'failed',
        message: `YouTube rechazó el inicio de subida (${initRes.status}): ${errText.slice(0, 180)}`,
      };
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      return {
        provider: 'youtube',
        status: 'failed',
        message: 'YouTube no devolvió la URL de carga resumible.',
      };
    }

    const fileBuffer = await fs.readFile(params.videoFilePath);
    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.videoMimeType,
        'Content-Length': String(fileBuffer.byteLength),
      },
      body: fileBuffer,
    });

    const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!uploadRes.ok || !uploadJson.id) {
      return {
        provider: 'youtube',
        status: 'failed',
        message:
          uploadJson.error?.message ||
          `Error al subir el archivo a YouTube (${uploadRes.status}).`,
      };
    }

    return {
      provider: 'youtube',
      status: params.scheduledAt ? 'scheduled' : 'published',
      message: params.scheduledAt
        ? 'Vídeo subido y programado en YouTube.'
        : 'Vídeo publicado correctamente en YouTube.',
      externalId: uploadJson.id,
      externalUrl: `https://www.youtube.com/watch?v=${uploadJson.id}`,
    };
  } catch (err) {
    return {
      provider: 'youtube',
      status: 'failed',
      message:
        err instanceof Error
          ? err.message
          : 'Error de red al publicar en YouTube.',
    };
  }
}

async function uploadVideoChunksToTikTok(params: {
  uploadUrl: string;
  fileBuffer: Buffer;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
}): Promise<{ ok: boolean; status: number }> {
  const totalSize = params.fileBuffer.byteLength;
  for (let i = 0; i < params.totalChunks; i++) {
    const start = i * params.chunkSize;
    const isLast = i === params.totalChunks - 1;
    const endExclusive = isLast ? totalSize : start + params.chunkSize;
    const chunk = params.fileBuffer.subarray(start, endExclusive);
    const putRes = await fetch(params.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        'Content-Length': String(chunk.byteLength),
        'Content-Range': `bytes ${start}-${endExclusive - 1}/${totalSize}`,
      },
      body: new Uint8Array(chunk),
    });
    if (!putRes.ok) {
      return { ok: false, status: putRes.status };
    }
  }
  return { ok: true, status: 200 };
}

async function publishToTikTok(params: {
  account: AccountRow;
  videoFilePath: string;
  videoMimeType: string;
  videoSizeBytes: number;
  title: string;
  hashtags: string;
  visibility: VideoVisibility;
}): Promise<PlatformPublishResult> {
  const privacyLevel =
    params.visibility === 'public'
      ? 'PUBLIC_TO_EVERYONE'
      : params.visibility === 'unlisted'
        ? 'MUTUAL_FOLLOW_FRIENDS'
        : 'SELF_ONLY';

  const caption = [params.title, params.hashtags].filter(Boolean).join(' ').slice(0, 2200);
  const maxSingleChunk = 64 * 1024 * 1024; // 64 MB
  const defaultMultiChunk = 10 * 1024 * 1024; // 10 MB
  const totalChunks =
    params.videoSizeBytes <= maxSingleChunk
      ? 1
      : Math.floor(params.videoSizeBytes / defaultMultiChunk);
  const chunkSize =
    totalChunks === 1 ? params.videoSizeBytes : defaultMultiChunk;

  try {
    // 1. Try Direct Post (/v2/post/publish/video/init/)
    const directRes = await fetch(
      'https://open.tiktokapis.com/v2/post/publish/video/init/',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.account.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          post_info: {
            title: caption,
            privacy_level: privacyLevel,
          },
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: params.videoSizeBytes,
            chunk_size: chunkSize,
            total_chunk_count: totalChunks,
          },
        }),
      },
    );

    const directJson = (await directRes.json().catch(() => ({}))) as {
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    };

    let uploadUrl = directRes.ok ? directJson.data?.upload_url : undefined;
    let publishId = directRes.ok ? directJson.data?.publish_id : undefined;
    let usedInboxMode = false;

    // 2. If Direct Post fails because app is in Sandbox/unaudited or lacks video.publish,
    // automatically fall back to TikTok Inbox/Drafts (/v2/post/publish/inbox/video/init/)
    if (!uploadUrl) {
      const inboxRes = await fetch(
        'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.account.accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: JSON.stringify({
            source_info: {
              source: 'FILE_UPLOAD',
              video_size: params.videoSizeBytes,
              chunk_size: chunkSize,
              total_chunk_count: totalChunks,
            },
          }),
        },
      );

      const inboxJson = (await inboxRes.json().catch(() => ({}))) as {
        data?: { publish_id?: string; upload_url?: string };
        error?: { code?: string; message?: string };
      };

      if (inboxRes.ok && inboxJson.data?.upload_url) {
        uploadUrl = inboxJson.data.upload_url;
        publishId = inboxJson.data.publish_id;
        usedInboxMode = true;
      } else {
        const directErr =
          directJson.error?.message || directJson.error?.code || '';
        const inboxErr =
          inboxJson.error?.message || inboxJson.error?.code || '';
        return {
          provider: 'tiktok',
          status: 'failed',
          message:
            directErr ||
            inboxErr ||
            `TikTok rechazó la subida (${directRes.status}). Verifica los permisos de Content Posting API en TikTok Developers.`,
        };
      }
    }

    const fileBuffer = await fs.readFile(params.videoFilePath);
    const uploadResult = await uploadVideoChunksToTikTok({
      uploadUrl,
      fileBuffer,
      mimeType: params.videoMimeType,
      chunkSize,
      totalChunks,
    });

    if (!uploadResult.ok) {
      return {
        provider: 'tiktok',
        status: 'failed',
        message: `TikTok falló al recibir el archivo de vídeo (${uploadResult.status}).`,
      };
    }

    return {
      provider: 'tiktok',
      status: 'published',
      message: usedInboxMode
        ? 'Vídeo enviado a tus Borradores / Bandeja de entrada de TikTok (abre la notificación en la app de TikTok para publicarlo en 1 toque).'
        : 'Vídeo publicado correctamente en TikTok.',
      externalId: publishId,
    };
  } catch (err) {
    return {
      provider: 'tiktok',
      status: 'failed',
      message:
        err instanceof Error ? err.message : 'Error de red al publicar en TikTok.',
    };
  }
}

async function publishToInstagram(params: {
  account: AccountRow;
  title: string;
  description: string;
  hashtags: string;
  publicVideoUrl: string | null;
}): Promise<PlatformPublishResult> {
  if (!params.publicVideoUrl) {
    return {
      provider: 'instagram',
      status: 'failed',
      message:
        'Instagram Graph API requiere una URL HTTPS pública accesible por Meta para crear el contenedor de Reel.',
    };
  }

  const caption = [params.title, params.description, params.hashtags]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 2200);

  try {
    const igBase = params.account.accessToken.startsWith('EAA')
      ? 'https://graph.facebook.com/v22.0'
      : 'https://graph.instagram.com/v22.0';
    const createRes = await fetch(
      `${igBase}/${encodeURIComponent(params.account.externalAccountId)}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          media_type: 'REELS',
          video_url: params.publicVideoUrl,
          caption,
          share_to_feed: 'true',
          access_token: params.account.accessToken,
        }),
      },
    );

    const createJson = (await createRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!createRes.ok || !createJson.id) {
      return {
        provider: 'instagram',
        status: 'failed',
        message:
          createJson.error?.message ||
          `Instagram rechazó la creación del Reel (${createRes.status}).`,
      };
    }

    // Poll container status briefly until Instagram finishes processing the video
    for (let attempt = 0; attempt < 12; attempt++) {
      const statusRes = await fetch(
        `${igBase}/${encodeURIComponent(createJson.id)}?fields=status_code,status&access_token=${encodeURIComponent(params.account.accessToken)}`,
      );
      const statusJson = (await statusRes.json().catch(() => ({}))) as {
        status_code?: string;
        status?: string;
      };
      if (statusJson.status_code === 'FINISHED') break;
      if (statusJson.status_code === 'ERROR' || statusJson.status_code === 'EXPIRED') {
        return {
          provider: 'instagram',
          status: 'failed',
          message:
            statusJson.status ||
            'Instagram devolvió un error al procesar el vídeo del Reel.',
          externalId: createJson.id,
        };
      }
      await new Promise((r) => setTimeout(r, 2000));
    }

    const publishRes = await fetch(
      `${igBase}/${encodeURIComponent(params.account.externalAccountId)}/media_publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          creation_id: createJson.id,
          access_token: params.account.accessToken,
        }),
      },
    );

    const publishJson = (await publishRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!publishRes.ok || !publishJson.id) {
      return {
        provider: 'instagram',
        status: 'failed',
        message:
          publishJson.error?.message ||
          `Contenedor creado (${createJson.id}), pero falló la publicación en Instagram.`,
        externalId: createJson.id,
      };
    }

    return {
      provider: 'instagram',
      status: 'published',
      message: 'Reel publicado correctamente en Instagram.',
      externalId: publishJson.id,
    };
  } catch (err) {
    return {
      provider: 'instagram',
      status: 'failed',
      message:
        err instanceof Error
          ? err.message
          : 'Error de red al publicar en Instagram.',
    };
  }
}

export async function dispatchMultiPlatformPublish(params: {
  accounts: AccountRow[];
  targetPlatforms: SocialProvider[];
  videoFilePath: string;
  videoMimeType: string;
  videoSizeBytes: number;
  publicVideoUrl: string | null;
  title: string;
  description: string;
  hashtags: string;
  visibility: VideoVisibility;
  scheduledAt: Date | null;
  scheduledByPlatform?: Partial<Record<SocialProvider, Date>>;
}): Promise<PlatformPublishResult[]> {
  const accountMap = new Map(params.accounts.map((a) => [a.provider, a]));

  const results: PlatformPublishResult[] = [];
  for (const provider of params.targetPlatforms) {
    const account = accountMap.get(provider);
    if (!account) {
      results.push({
        provider,
        status: 'failed',
        message: `No hay una cuenta de ${provider} conectada en este Workspace.`,
      });
      continue;
    }

    const platformSchedule = params.scheduledByPlatform?.[provider] ?? params.scheduledAt;

    if (provider === 'youtube') {
      results.push(
        await publishToYouTube({
          account,
          videoFilePath: params.videoFilePath,
          videoMimeType: params.videoMimeType,
          videoSizeBytes: params.videoSizeBytes,
          title: params.title,
          description: params.description,
          hashtags: params.hashtags,
          visibility: params.visibility,
          scheduledAt: platformSchedule,
        }),
      );
    } else if (provider === 'tiktok') {
      if (platformSchedule) {
        results.push({
          provider: 'tiktok',
          status: 'scheduled',
          message: `Publicación programada en CreatorHub para ${platformSchedule.toLocaleString('es-ES')}.`,
        });
      } else {
        results.push(
          await publishToTikTok({
            account,
            videoFilePath: params.videoFilePath,
            videoMimeType: params.videoMimeType,
            videoSizeBytes: params.videoSizeBytes,
            title: params.title,
            hashtags: params.hashtags,
            visibility: params.visibility,
          }),
        );
      }
    } else if (provider === 'instagram') {
      if (platformSchedule) {
        results.push({
          provider: 'instagram',
          status: 'scheduled',
          message: `Reel programado en CreatorHub para ${platformSchedule.toLocaleString('es-ES')}.`,
        });
      } else {
        results.push(
          await publishToInstagram({
            account,
            title: params.title,
            description: params.description,
            hashtags: params.hashtags,
            publicVideoUrl: params.publicVideoUrl,
          }),
        );
      }
    }
  }

  return results;
}

export async function publishStoryToInstagram(params: {
  account: AccountRow;
  publicMediaUrl: string | null;
  isImage: boolean;
}): Promise<PlatformPublishResult> {
  if (!params.publicMediaUrl) {
    return {
      provider: 'instagram',
      status: 'failed',
      message:
        'Instagram Graph API requiere una URL HTTPS pública accesible por Meta para subir la Historia.',
    };
  }

  try {
    const igBase = params.account.accessToken.startsWith('EAA')
      ? 'https://graph.facebook.com/v22.0'
      : 'https://graph.instagram.com/v22.0';

    const form = new URLSearchParams({
      media_type: 'STORIES',
      access_token: params.account.accessToken,
    });
    if (params.isImage) {
      form.set('image_url', params.publicMediaUrl);
    } else {
      form.set('video_url', params.publicMediaUrl);
    }

    const createRes = await fetch(
      `${igBase}/${encodeURIComponent(params.account.externalAccountId)}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      },
    );

    const createJson = (await createRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!createRes.ok || !createJson.id) {
      return {
        provider: 'instagram',
        status: 'failed',
        message:
          createJson.error?.message ||
          `Instagram rechazó la creación de la Historia (${createRes.status}).`,
      };
    }

    // Poll container status until Instagram finishes processing the photo or video story
    const maxAttempts = params.isImage ? 8 : 18;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const statusRes = await fetch(
        `${igBase}/${encodeURIComponent(createJson.id)}?fields=status_code,status&access_token=${encodeURIComponent(params.account.accessToken)}`,
      );
      const statusJson = (await statusRes.json().catch(() => ({}))) as {
        status_code?: string;
        status?: string;
      };
      if (statusJson.status_code === 'FINISHED') break;
      if (
        statusJson.status_code === 'ERROR' ||
        statusJson.status_code === 'EXPIRED'
      ) {
        return {
          provider: 'instagram',
          status: 'failed',
          message:
            statusJson.status ||
            'Instagram devolvió un error al procesar el archivo de la Historia.',
          externalId: createJson.id,
        };
      }
      await new Promise((r) => setTimeout(r, 2000));
    }

    const publishRes = await fetch(
      `${igBase}/${encodeURIComponent(params.account.externalAccountId)}/media_publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          creation_id: createJson.id,
          access_token: params.account.accessToken,
        }),
      },
    );

    const publishJson = (await publishRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!publishRes.ok || !publishJson.id) {
      return {
        provider: 'instagram',
        status: 'failed',
        message:
          publishJson.error?.message ||
          `Contenedor creado (${createJson.id}), pero falló la publicación de la Historia en Instagram.`,
        externalId: createJson.id,
      };
    }

    return {
      provider: 'instagram',
      status: 'published',
      message: 'Historia publicada correctamente en Instagram (visible 24h).',
      externalId: publishJson.id,
    };
  } catch (err) {
    return {
      provider: 'instagram',
      status: 'failed',
      message:
        err instanceof Error
          ? err.message
          : 'Error de red al publicar la Historia en Instagram.',
    };
  }
}

export async function publishStoryToFacebookPage(params: {
  account: AccountRow;
  publicMediaUrl: string;
  isImage: boolean;
}): Promise<{ ok: boolean; message: string; externalId?: string }> {
  const token = params.account.accessToken.trim();
  if (!token.startsWith('EAA')) {
    return {
      ok: false,
      message:
        'Para publicar también en Historia de Facebook, conecta Instagram con el token unificado de Meta (empieza por EAA...) vinculado a tu Página de Facebook.',
    };
  }

  try {
    // Locate linked Facebook Page and its Page Access Token
    const pagesRes = await fetch(
      `https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token,instagram_business_account&access_token=${encodeURIComponent(token)}`,
    );
    const pagesJson = (await pagesRes.json().catch(() => ({}))) as {
      data?: Array<{
        id: string;
        name?: string;
        access_token?: string;
        instagram_business_account?: { id?: string };
      }>;
      error?: { message?: string };
    };

    if (!pagesRes.ok || !Array.isArray(pagesJson.data) || pagesJson.data.length === 0) {
      return {
        ok: false,
        message:
          pagesJson.error?.message ||
          'No se encontró ninguna Página de Facebook vinculada a este token de Meta.',
      };
    }

    const targetPage =
      pagesJson.data.find(
        (p) => p.instagram_business_account?.id === params.account.externalAccountId,
      ) ?? pagesJson.data[0];

    const pageToken = targetPage.access_token || token;

    if (params.isImage) {
      // 1. Upload unpublished photo to Page
      const photoRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/photos`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            url: params.publicMediaUrl,
            published: 'false',
            access_token: pageToken,
          }),
        },
      );
      const photoJson = (await photoRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!photoRes.ok || !photoJson.id) {
        return {
          ok: false,
          message:
            photoJson.error?.message ||
            'Facebook rechazó la carga previa de la foto para la Historia.',
        };
      }

      // 2. Publish as Facebook Page Photo Story
      const storyRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/photo_stories`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            photo_id: photoJson.id,
            access_token: pageToken,
          }),
        },
      );
      const storyJson = (await storyRes.json().catch(() => ({}))) as {
        post_id?: string;
        success?: boolean;
        error?: { message?: string };
      };
      if (!storyRes.ok || (!storyJson.post_id && !storyJson.success)) {
        return {
          ok: false,
          message:
            storyJson.error?.message ||
            'Facebook no pudo publicar la Historia de foto en tu Página.',
        };
      }

      return {
        ok: true,
        message: `Historia publicada también en tu Página de Facebook (${targetPage.name || targetPage.id}).`,
        externalId: storyJson.post_id,
      };
    } else {
      // 1. Initialize Facebook Page Video Story upload
      const startRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/video_stories`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            upload_phase: 'start',
            access_token: pageToken,
          }),
        },
      );
      const startJson = (await startRes.json().catch(() => ({}))) as {
        video_id?: string;
        upload_url?: string;
        error?: { message?: string };
      };
      if (!startRes.ok || !startJson.video_id || !startJson.upload_url) {
        return {
          ok: false,
          message:
            startJson.error?.message ||
            'Facebook no permitió iniciar la subida del vídeo para la Historia.',
        };
      }

      // 2. Transfer hosted video via file_url
      const transferRes = await fetch(startJson.upload_url, {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${pageToken}`,
          file_url: params.publicMediaUrl,
        },
      });
      const transferJson = (await transferRes.json().catch(() => ({}))) as {
        success?: boolean;
        error?: { message?: string };
      };
      if (!transferRes.ok && !transferJson.success) {
        return {
          ok: false,
          message:
            transferJson.error?.message ||
            `Error transfiriendo el vídeo de la Historia a Facebook (${transferRes.status}).`,
        };
      }

      // 3. Finish & publish Facebook Page Video Story
      const finishRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(targetPage.id)}/video_stories`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            upload_phase: 'finish',
            video_id: startJson.video_id,
            access_token: pageToken,
          }),
        },
      );
      const finishJson = (await finishRes.json().catch(() => ({}))) as {
        post_id?: string;
        success?: boolean;
        error?: { message?: string };
      };
      if (!finishRes.ok || (!finishJson.post_id && !finishJson.success)) {
        return {
          ok: false,
          message:
            finishJson.error?.message ||
            'Facebook no pudo finalizar la publicación de la Historia de vídeo.',
        };
      }

      return {
        ok: true,
        message: `Historia de vídeo publicada también en tu Página de Facebook (${targetPage.name || targetPage.id}).`,
        externalId: finishJson.post_id || startJson.video_id,
      };
    }
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : 'Error de red al publicar la Historia en Facebook.',
    };
  }
}
