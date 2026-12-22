import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Captions,
  CheckCircle2,
  Download,
  Eye,
  ExternalLink,
  Film,
  Flame,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  isWebClipCaptureSupported,
  startWebClipCapture,
  type WebClipCaptureHandle,
} from '../lib/captureWebClip.ts';
import type { StudioClipMediaController } from '../lib/useStudioClipMedia.ts';
import type {
  AccountBestTimeDTO,
  ConnectedAccountDTO,
  PublicationDTO,
  ScriptDTO,
  SocialProvider,
  SubtitleStyleId,
  VideoVisibility,
} from '../types.ts';
import { PlatformIcon } from './BrandIcons.tsx';
import {
  SOURCE_PLATFORM_META,
  getViralScoreStyle,
} from './ScriptGeneratorView.tsx';
import { VideoSubtitleOverlay } from './SubtitleStudioPanel.tsx';
import { VerticalClipPlayer } from './VerticalClipPlayer.tsx';
import { downloadOrShareMp4 } from '../lib/downloadVideo.ts';

interface PublisherViewProps {
  workspaceId: number;
  workspaceName: string;
  approvedScripts: ScriptDTO[];
  connectedAccounts: ConnectedAccountDTO[];
  publications: PublicationDTO[];
  initialScriptId: number | null;
  clipMedia: StudioClipMediaController;
  onPublished: () => Promise<void>;
  onGoToAccounts: () => void;
  onGoToReview: () => void;
  onGoToGenerator: () => void;
}

const ALL_PLATFORMS: Array<{ id: SocialProvider; label: string }> = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
];

const PLATFORM_LABELS: Record<SocialProvider, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
};

const SUBTITLE_STYLE_LABELS: Record<SubtitleStyleId, string> = {
  hormozi_cyan: 'Hormozi Cyan',
  neon_green: 'Neón Verde',
  christmas_dynamic: 'Navideño',
  podcast_studio: 'Podcast Estudio',
  podcast_highlight: 'Podcast Resaltado',
  podcast_editorial: 'Podcast Minimal',
  lyrics_karaoke: 'Letra Karaoke',
  lyrics_apple: 'Letra Apple',
  lyrics_gold: 'Letra Oro',
  none: 'Sin subtítulos',
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toDatetimeLocalValue(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nextOccurrenceLocalForHour(hour: number): string {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, 0, 0, 0);
  if (target.getTime() <= now.getTime() + 15 * 60 * 1000) {
    target.setDate(target.getDate() + 1);
  }
  return toDatetimeLocalValue(target.toISOString());
}

export function PublisherView({
  workspaceId,
  workspaceName,
  approvedScripts,
  connectedAccounts,
  publications,
  initialScriptId,
  clipMedia,
  onPublished,
  onGoToAccounts,
  onGoToReview,
  onGoToGenerator,
}: PublisherViewProps) {
  const {
    videoFile,
    videoPreviewUrl,
    videoDurationSec,
    videoLoadError,
    aspectRatio,
    subtitleStyle,
    subtitleBlocks,
    transcribing,
    renderingSubtitles,
    renderedVideoBlob,
    renderedVideoUrl,
    renderedIsFresh,
    previewMode,
    loadedClipScriptId,
    loadedClipAlreadyBurned,
    loadPreRenderedClipFile,
    clearVideoFile,
    setAspectRatio,
    setVideoDurationSec,
    setVideoLoadError,
    setPreviewMode,
  } = clipMedia;

  const [selectedScriptId, setSelectedScriptId] = useState<number | null>(
    initialScriptId,
  );
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [visibility, setVisibility] = useState<VideoVisibility>('public');
  const [publishMode, setPublishMode] = useState<'now' | 'schedule'>('now');
  const [perPlatformSchedule, setPerPlatformSchedule] = useState(true);
  const [scheduledAt, setScheduledAt] = useState('');
  const [scheduledByPlatform, setScheduledByPlatform] = useState<
    Partial<Record<SocialProvider, string>>
  >({});

  const [bestTimes, setBestTimes] = useState<AccountBestTimeDTO[] | null>(null);
  const [bestTimesLoading, setBestTimesLoading] = useState(false);
  const [bestTimesError, setBestTimesError] = useState<string | null>(null);
  const [bestTimesAppliedMsg, setBestTimesAppliedMsg] = useState<string | null>(null);

  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialProvider[]>([]);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);

  // Pre-publish review modal state
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewVideoCurrentTime, setReviewVideoCurrentTime] = useState(0);
  const [reviewVideoPlaying, setReviewVideoPlaying] = useState(false);

  const [publisherTab, setPublisherTab] = useState<'video' | 'story'>('video');

  // Stories (24h) state: supports photos (.jpg/.png/.webp) and vertical videos (.mp4/.mov)
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [storyPreviewUrl, setStoryPreviewUrl] = useState<string | null>(null);
  const [storyIsImage, setStoryIsImage] = useState(false);
  const [storyLabel, setStoryLabel] = useState('');
  const [storyShareFacebook, setStoryShareFacebook] = useState(false);
  const [storyScheduleMode, setStoryScheduleMode] = useState<'now' | 'schedule'>('now');
  const [storyScheduledAt, setStoryScheduledAt] = useState('');
  const [storySubmitting, setStorySubmitting] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);
  const [storyResult, setStoryResult] = useState<{
    publication: PublicationDTO;
    facebookResult?: { ok: boolean; message: string } | null;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [loadingClipVideo, setLoadingClipVideo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPublication, setLastPublication] = useState<PublicationDTO | null>(null);
  const [confirmDiscardTarget, setConfirmDiscardTarget] = useState<
    | { kind: 'card'; scriptId: number }
    | { kind: 'preview' }
    | { kind: 'modal' }
    | null
  >(null);
  const [discarding, setDiscarding] = useState(false);
  const [discardNotice, setDiscardNotice] = useState<string | null>(null);

  // Live web-clip capture state (for clips made from YouTube/Twitch/Kick without manual MP4 upload)
  const [capturingWebClip, setCapturingWebClip] = useState(false);
  const [captureElapsedSec, setCaptureElapsedSec] = useState(0);
  const [capturePlaySignal, setCapturePlaySignal] = useState(0);
  const [webClipAspectRatio, setWebClipAspectRatio] = useState<'9:16' | '1:1'>(
    '9:16',
  );
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [downloadingMp4, setDownloadingMp4] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const storyFileInputRef = useRef<HTMLInputElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const reviewVideoElRef = useRef<HTMLVideoElement | null>(null);
  const webClipFrameRef = useRef<HTMLDivElement | null>(null);
  const captureHandleRef = useRef<WebClipCaptureHandle | null>(null);
  const clipFetchSeqRef = useRef(0);

  const selectedScript = useMemo(
    () => approvedScripts.find((s) => s.id === selectedScriptId) ?? null,
    [approvedScripts, selectedScriptId],
  );
  const canPublishDirectlyFromServer = Boolean(
    !videoFile && selectedScript?.hasClipVideo,
  );
  const hasWebClipReadyToCapture = Boolean(
    !videoFile &&
      selectedScript &&
      !selectedScript.hasClipVideo &&
      selectedScript.sourcePlatform !== 'upload' &&
      selectedScript.sourceUrl,
  );
  const webClipDurationSec = selectedScript
    ? typeof selectedScript.clipStartSec === 'number' &&
      typeof selectedScript.clipEndSec === 'number' &&
      selectedScript.clipEndSec > selectedScript.clipStartSec
      ? Math.max(5, selectedScript.clipEndSec - selectedScript.clipStartSec)
      : Math.max(5, selectedScript.durationSeconds)
    : 30;
  const captureSupported = useMemo(() => isWebClipCaptureSupported(), []);

  const accountByProvider = useMemo(
    () => new Map(connectedAccounts.map((a) => [a.provider, a])),
    [connectedAccounts],
  );
  const instagramAccount = accountByProvider.get('instagram') ?? null;

  useEffect(() => {
    if (!storyFile) {
      setStoryPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(storyFile);
    setStoryPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [storyFile]);

  // Reset best-time analysis when switching workspaces
  useEffect(() => {
    setBestTimes(null);
    setBestTimesError(null);
    setBestTimesAppliedMsg(null);
  }, [workspaceId]);

  // Auto-select connected platforms by default when workspace accounts load
  useEffect(() => {
    setSelectedPlatforms((prev) => {
      const validPrev = prev.filter((p) => accountByProvider.has(p));
      if (validPrev.length > 0) return validPrev;
      return connectedAccounts.map((a) => a.provider);
    });
  }, [connectedAccounts, accountByProvider]);

  // Autofill when initialScriptId arrives or script is selected
  const applyScript = (script: ScriptDTO) => {
    setSelectedScriptId(script.id);
    setTitle(script.viralTitle);
    setDescription(script.description);
    setHashtags(script.hashtags);
    if (!videoFile) {
      setAspectRatio(script.formatTone === 'long_video' ? '16:9' : '9:16');
    }
    setError(null);

    if (script.hasClipVideo && loadedClipScriptId !== script.id) {
      const seq = ++clipFetchSeqRef.current;
      setLoadingClipVideo(true);
      void (async () => {
        try {
          const res = await authFetch(
            `/api/workspaces/${workspaceId}/scripts/${script.id}/clip-video`,
          );
          if (!res.ok) return;
          const blob = await res.blob();
          if (clipFetchSeqRef.current !== seq) return;
          const file = new File([blob], `clip_${script.id}.mp4`, {
            type: 'video/mp4',
          });
          loadPreRenderedClipFile(file, {
            scriptId: script.id,
            aspectRatio: '9:16',
            alreadyBurned: true,
          });
          setVideoCurrentTime(0);
        } catch {
          // Keep script metadata autofilled even if clip video cannot be fetched
        } finally {
          if (clipFetchSeqRef.current === seq) {
            setLoadingClipVideo(false);
          }
        }
      })();
    }
  };

  useEffect(() => {
    if (initialScriptId) {
      const match = approvedScripts.find((s) => s.id === initialScriptId);
      if (match) {
        applyScript(match);
      }
    }
  }, [initialScriptId, approvedScripts]);

  const activeScriptIdForDiscard = loadedClipScriptId ?? selectedScriptId;

  const resetLoadedEditorVideo = () => {
    clipFetchSeqRef.current += 1;
    setLoadingClipVideo(false);
    clearVideoFile();
    setVideoCurrentTime(0);
    setVideoPlaying(false);
    setReviewVideoCurrentTime(0);
    setReviewVideoPlaying(false);
    setReviewModalOpen(false);
    setLastPublication(null);
    setError(null);
  };

  const handleDiscardLoadedVideoOnly = () => {
    resetLoadedEditorVideo();
    setConfirmDiscardTarget(null);
    setDiscardNotice('Vídeo quitado de Publicar.');
  };

  const handleDiscardScript = async (scriptId: number) => {
    setError(null);
    setDiscardNotice(null);
    setDiscarding(true);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/${scriptId}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo descartar el vídeo.');
      }
      const wasLoaded =
        selectedScriptId === scriptId || loadedClipScriptId === scriptId;
      if (wasLoaded) {
        resetLoadedEditorVideo();
        setSelectedScriptId(null);
        setTitle('');
        setDescription('');
        setHashtags('');
      }
      setConfirmDiscardTarget(null);
      await onPublished();
      setDiscardNotice('Vídeo y guion descartados permanentemente.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al descartar el vídeo.',
      );
    } finally {
      setDiscarding(false);
    }
  };

  // 60fps currentTime sync while playing for crisp millisecond word highlighting
  useEffect(() => {
    if (!videoPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (videoElRef.current) {
        setVideoCurrentTime(videoElRef.current.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [videoPlaying]);

  // 60fps currentTime sync inside Pre-Publish Review Modal
  useEffect(() => {
    if (!reviewVideoPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (reviewVideoElRef.current) {
        setReviewVideoCurrentTime(reviewVideoElRef.current.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reviewVideoPlaying]);

  // Close review modal on Escape when not submitting
  useEffect(() => {
    if (!reviewModalOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !submitting) {
        setReviewModalOpen(false);
        setReviewVideoPlaying(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewModalOpen, submitting]);

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    const err = clipMedia.pickVideoFile(file);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setVideoCurrentTime(0);
  };

  const togglePlatform = (provider: SocialProvider) => {
    if (!accountByProvider.has(provider)) return;
    setSelectedPlatforms((prev) =>
      prev.includes(provider)
        ? prev.filter((p) => p !== provider)
        : [...prev, provider],
    );
  };

  const handleAnalyzeBestTime = async () => {
    setBestTimesLoading(true);
    setBestTimesError(null);
    setBestTimesAppliedMsg(null);
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/best-times?tzOffset=${encodeURIComponent(String(tzOffset))}`,
      );
      const data = (await res.json()) as {
        accounts?: AccountBestTimeDTO[];
        error?: string;
      };
      if (!res.ok || !data.accounts) {
        throw new Error(
          data.error || 'No se pudo analizar la mejor hora de tus cuentas.',
        );
      }

      setBestTimes(data.accounts);
      setPerPlatformSchedule(true);

      const nextMap: Partial<Record<SocialProvider, string>> = {
        ...scheduledByPlatform,
      };
      const appliedLabels: string[] = [];

      for (const acct of data.accounts) {
        if (acct.suggestedIso && acct.bestHourLabel) {
          nextMap[acct.provider] = toDatetimeLocalValue(acct.suggestedIso);
          if (selectedPlatforms.includes(acct.provider)) {
            appliedLabels.push(
              `${PLATFORM_LABELS[acct.provider]} ${acct.bestHourLabel}`,
            );
          }
        }
      }

      setScheduledByPlatform(nextMap);

      if (appliedLabels.length > 0) {
        setBestTimesAppliedMsg(
          `Horario pico aplicado por red: ${appliedLabels.join(' · ')}. Puedes ajustarlo manualmente debajo.`,
        );
      } else {
        setBestTimesAppliedMsg(
          'Análisis completado. Revisa el detalle de cada cuenta y elige tu hora por red debajo.',
        );
      }
    } catch (err) {
      setBestTimesError(
        err instanceof Error
          ? err.message
          : 'No se pudo analizar la mejor hora en este momento.',
      );
    } finally {
      setBestTimesLoading(false);
    }
  };

  const applyHourToPlatform = (provider: SocialProvider, hour: number) => {
    setPerPlatformSchedule(true);
    setScheduledByPlatform((prev) => ({
      ...prev,
      [provider]: nextOccurrenceLocalForHour(hour),
    }));
  };

  const validatePublishForm = (): {
    ok: boolean;
    platformIsoPayload: Partial<Record<SocialProvider, string>>;
  } => {
    const platformIsoPayload: Partial<Record<SocialProvider, string>> = {};
    if (!videoFile && !canPublishDirectlyFromServer) {
      setError(
        hasWebClipReadyToCapture
          ? 'Pulsa "Generar MP4 en Editor (1-clic)" arriba del vídeo (o "Auto-recortar grabación" / "Subir fuente") para dejarlo listo y publicar.'
          : 'Sube primero tu archivo de vídeo (.mp4, .mov o .webm) o elige un clip aprobado.',
      );
      return { ok: false, platformIsoPayload };
    }
    if (!title.trim()) {
      setError('Introduce un título para la publicación.');
      return { ok: false, platformIsoPayload };
    }
    if (selectedPlatforms.length === 0) {
      setError(
        'Marca al menos una red social conectada en este Workspace para publicar.',
      );
      return { ok: false, platformIsoPayload };
    }

    if (publishMode === 'schedule') {
      if (perPlatformSchedule) {
        const missing = selectedPlatforms.filter(
          (p) => !scheduledByPlatform[p]?.trim(),
        );
        if (missing.length > 0) {
          setError(
            `Elige la fecha y hora programada para: ${missing
              .map((p) => PLATFORM_LABELS[p])
              .join(', ')}.`,
          );
          return { ok: false, platformIsoPayload };
        }
        for (const p of selectedPlatforms) {
          const raw = scheduledByPlatform[p];
          if (raw) {
            const parsed = new Date(raw);
            if (Number.isNaN(parsed.getTime())) {
              setError(
                `La fecha/hora elegida para ${PLATFORM_LABELS[p]} no es válida.`,
              );
              return { ok: false, platformIsoPayload };
            }
            platformIsoPayload[p] = parsed.toISOString();
          }
        }
      } else if (!scheduledAt) {
        setError('Elige la fecha y hora para programar la publicación.');
        return { ok: false, platformIsoPayload };
      }
    }

    return { ok: true, platformIsoPayload };
  };

  const handleStartWebClipCapture = async () => {
    if (!selectedScript || !webClipFrameRef.current) return;
    setCaptureError(null);
    setError(null);
    setDiscardNotice(null);

    if (!isWebClipCaptureSupported()) {
      setCaptureError(
        'Tu navegador no permite capturar la pestaña. Abre CreatorHub Studio en Google Chrome en ordenador o sube el MP4.',
      );
      return;
    }

    try {
      setCapturingWebClip(true);
      setCaptureElapsedSec(0);
      const handle = await startWebClipCapture({
        frameElement: webClipFrameRef.current,
        filename: `clip_web_${selectedScript.id}.webm`,
        durationSec: webClipDurationSec,
        onProgress: (elapsed) => setCaptureElapsedSec(elapsed),
      });
      captureHandleRef.current = handle;

      // Restart the embedded web clip right at 0:00 with audio now that Chrome is recording
      setCapturePlaySignal((n) => n + 1);

      const capturedFile = await handle.promise;
      captureHandleRef.current = null;
      loadPreRenderedClipFile(capturedFile, {
        scriptId: selectedScript.id,
        aspectRatio: webClipAspectRatio,
        alreadyBurned: true,
      });
      setAspectRatio(webClipAspectRatio);
      setVideoCurrentTime(0);
      setDiscardNotice(
        'Clip capturado desde la web. Ya puedes revisarlo y publicarlo sin subir ningún MP4.',
      );
    } catch (err) {
      captureHandleRef.current = null;
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo capturar el clip de la web.';
      if (!/denied|cancel|abort/i.test(msg)) {
        setCaptureError(msg);
      }
    } finally {
      setCapturingWebClip(false);
    }
  };

  const handleStopWebClipCapture = () => {
    captureHandleRef.current?.stop();
  };

  const handleDownloadLoadedVideoMp4 = async () => {
    const sourceBlob =
      previewMode === 'burned' && renderedVideoBlob
        ? renderedVideoBlob
        : videoFile;
    if (!sourceBlob) return;
    setError(null);
    const baseName =
      (title.trim() || videoFile?.name || 'clip')
        .toLowerCase()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 44) || 'clip';

    const needsConvert =
      sourceBlob.type.toLowerCase().includes('webm') ||
      (videoFile &&
        videoFile.name.toLowerCase().endsWith('.webm') &&
        !(previewMode === 'burned' && renderedVideoBlob));

    if (!needsConvert) {
      await downloadOrShareMp4(sourceBlob, `${baseName}.mp4`);
      return;
    }

    setDownloadingMp4(true);
    try {
      const formData = new FormData();
      formData.append(
        'video',
        videoFile ?? new File([sourceBlob], `${baseName}.webm`, { type: 'video/webm' }),
      );
      formData.append('filename', `${baseName}.mp4`);
      const res = await authFetch('/api/clips/convert-to-mp4', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo convertir el vídeo a MP4.');
      }
      const mp4Blob = await res.blob();
      await downloadOrShareMp4(mp4Blob, `${baseName}.mp4`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo descargar el MP4.',
      );
    } finally {
      setDownloadingMp4(false);
    }
  };

  const openPrePublishReview = (requireFullValidation: boolean) => {
    setError(null);
    if (!videoFile && !canPublishDirectlyFromServer) {
      setError(
        hasWebClipReadyToCapture
          ? 'Pulsa "Generar MP4 en Editor (1-clic)" arriba del vídeo (o sube un archivo MP4) para revisarlo y publicar.'
          : 'Sube primero tu archivo de vídeo (.mp4, .mov o .webm) para poder revisarlo.',
      );
      return;
    }
    if (requireFullValidation) {
      const check = validatePublishForm();
      if (!check.ok) return;
    }
    if (!videoFile && canPublishDirectlyFromServer) {
      void executeConfirmedPublish();
      return;
    }
    if (videoElRef.current && !videoElRef.current.paused) {
      videoElRef.current.pause();
    }
    setVideoPlaying(false);
    setReviewVideoCurrentTime(0);
    setReviewVideoPlaying(false);
    setReviewModalOpen(true);
  };

  const handlePublishSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLastPublication(null);
    openPrePublishReview(true);
  };

  const executeConfirmedPublish = async () => {
    setError(null);
    setLastPublication(null);

    const check = validatePublishForm();
    if (!check.ok || (!videoFile && !canPublishDirectlyFromServer)) return;
    const { platformIsoPayload } = check;

    if (reviewVideoElRef.current && !reviewVideoElRef.current.paused) {
      reviewVideoElRef.current.pause();
    }
    setReviewVideoPlaying(false);
    setSubmitting(true);
    try {
      const formData = new FormData();
      const shouldBurnSubtitles =
        Boolean(videoFile) &&
        !loadedClipAlreadyBurned &&
        subtitleStyle !== 'none' &&
        subtitleBlocks.length > 0;

      if (videoFile) {
        if (shouldBurnSubtitles && renderedIsFresh && renderedVideoBlob) {
          const baseName = videoFile.name.replace(/\.[^.]+$/, '');
          const burnedFile = new File(
            [renderedVideoBlob],
            `${baseName}_subtitulado.mp4`,
            { type: 'video/mp4' },
          );
          formData.append('video', burnedFile);
        } else {
          formData.append('video', videoFile);
          if (shouldBurnSubtitles) {
            formData.append('subtitleStyle', subtitleStyle);
            formData.append('subtitleBlocks', JSON.stringify(subtitleBlocks));
          }
        }
      }

      formData.append('title', title.trim());
      formData.append('description', description.trim());
      formData.append('hashtags', hashtags.trim());
      formData.append('aspectRatio', aspectRatio);
      formData.append('visibility', visibility);
      formData.append('targetPlatforms', JSON.stringify(selectedPlatforms));
      if (selectedScriptId) {
        formData.append('scriptId', String(selectedScriptId));
      }
      if (publishMode === 'schedule') {
        if (perPlatformSchedule) {
          formData.append(
            'scheduledByPlatform',
            JSON.stringify(platformIsoPayload),
          );
          const earliest = Object.values(platformIsoPayload).sort()[0];
          if (earliest) {
            formData.append('scheduledAt', earliest);
          }
        } else if (scheduledAt) {
          formData.append('scheduledAt', new Date(scheduledAt).toISOString());
        }
      }

      const res = await authFetch(
        `/api/workspaces/${workspaceId}/publications`,
        {
          method: 'POST',
          body: formData,
        },
      );

      const data = (await res.json()) as {
        publication?: PublicationDTO;
        error?: string;
      };
      if (!res.ok || !data.publication) {
        throw new Error(data.error || 'Error al enviar la publicación.');
      }

      setLastPublication(data.publication);
      setReviewModalOpen(false);
      await onPublished();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error inesperado al publicar el vídeo.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickStoryFile = (file: File | null) => {
    setStoryError(null);
    setStoryResult(null);
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isImg =
      file.type.startsWith('image/') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.png') ||
      lower.endsWith('.webp');
    const isVid =
      file.type === 'video/mp4' ||
      file.type === 'video/quicktime' ||
      lower.endsWith('.mp4') ||
      lower.endsWith('.mov');
    if (!isImg && !isVid) {
      setStoryError(
        'Formato no soportado para Historia. Sube una foto (.jpg, .png, .webp) o un vídeo (.mp4, .mov).',
      );
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setStoryError('El archivo supera el límite de 100 MB para Historias.');
      return;
    }
    setStoryFile(file);
    setStoryIsImage(isImg);
  };

  const handleUseLoadedClipForStory = () => {
    if (!videoFile) return;
    if (renderedIsFresh && renderedVideoBlob) {
      const baseName = videoFile.name.replace(/\.[^.]+$/, '');
      const burned = new File([renderedVideoBlob], `${baseName}_historia.mp4`, {
        type: 'video/mp4',
      });
      handlePickStoryFile(burned);
    } else {
      handlePickStoryFile(videoFile);
    }
    if (title.trim() && !storyLabel.trim()) {
      setStoryLabel(title.trim().slice(0, 80));
    }
  };

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    setStoryError(null);
    setStoryResult(null);

    if (!instagramAccount) {
      setStoryError(
        'Conecta tu cuenta profesional de Instagram en Configuración para subir Historias.',
      );
      return;
    }
    if (!storyFile) {
      setStoryError(
        'Selecciona una foto (.jpg, .png, .webp) o un vídeo vertical (.mp4, .mov) para tu Historia.',
      );
      return;
    }
    if (storyScheduleMode === 'schedule' && !storyScheduledAt) {
      setStoryError('Elige la fecha y hora para programar la Historia.');
      return;
    }

    setStorySubmitting(true);
    try {
      const formData = new FormData();
      formData.append('media', storyFile);
      if (storyLabel.trim()) {
        formData.append('title', storyLabel.trim());
      }
      formData.append('shareToFacebook', storyShareFacebook ? 'true' : 'false');
      if (storyScheduleMode === 'schedule' && storyScheduledAt) {
        formData.append('scheduledAt', new Date(storyScheduledAt).toISOString());
      }

      const res = await authFetch(`/api/workspaces/${workspaceId}/stories`, {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as {
        publication?: PublicationDTO;
        facebookResult?: { ok: boolean; message: string } | null;
        error?: string;
      };
      if (!res.ok || !data.publication) {
        throw new Error(data.error || 'No se pudo subir la Historia.');
      }
      setStoryResult({
        publication: data.publication,
        facebookResult: data.facebookResult,
      });
      await onPublished();
    } catch (err) {
      setStoryError(
        err instanceof Error
          ? err.message
          : 'Error inesperado al publicar la Historia.',
      );
    } finally {
      setStorySubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Publicador Multiplataforma
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Publica vídeos, Reels, Shorts o <span className="text-zinc-200 font-medium">Historias (24h)</span> directamente desde{' '}
            <span className="text-zinc-200 font-medium">{workspaceName}</span>.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
          {approvedScripts.length} guiones aprobados · {connectedAccounts.length} redes activas
        </div>
      </div>

      {/* Mode Switcher: Video / Reel vs Subir Historia (24h) */}
      <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-[#111115] border border-zinc-800/90">
        <button
          type="button"
          onClick={() => setPublisherTab('video')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            publisherTab === 'video'
              ? 'bg-[#f97316] text-zinc-950'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Film className="w-3.5 h-3.5" />
          <span>Publicar Vídeo / Reel</span>
        </button>
        <button
          type="button"
          onClick={() => setPublisherTab('story')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            publisherTab === 'story'
              ? 'bg-[#f97316] text-zinc-950'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Subir Historia (24h)</span>
        </button>
      </div>

      {discardNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-emerald-950/35 border border-emerald-800/60 text-xs text-emerald-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{discardNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDiscardNotice(null)}
            aria-label="Cerrar aviso"
            className="text-emerald-300/70 hover:text-emerald-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {publisherTab === 'story' ? (
        <form
          onSubmit={handlePublishStory}
          className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
        >
          {/* Left: Story 9:16 Live Phone Frame Preview & File Picker */}
          <div className="xl:col-span-5 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                Foto o vídeo para Historia (9:16)
              </h2>
              {videoFile && (
                <button
                  type="button"
                  onClick={handleUseLoadedClipForStory}
                  className="text-xs font-medium text-orange-400 hover:text-orange-300 cursor-pointer"
                >
                  Usar clip cargado
                </button>
              )}
            </div>

            <input
              ref={storyFileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
              onChange={(e) => {
                handlePickStoryFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
              className="hidden"
            />

            {storyPreviewUrl && storyFile ? (
              <div className="space-y-4">
                <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
                  <div className="relative w-[240px] sm:w-[270px] aspect-[9/16] rounded-xl overflow-hidden bg-black border border-zinc-700 shadow-2xl">
                    {/* Story Progress Bar & Account Header Preview */}
                    <div className="absolute top-0 inset-x-0 z-20 p-2.5 bg-gradient-to-b from-black/70 via-black/30 to-transparent pointer-events-none space-y-2">
                      <div className="h-0.5 w-full bg-white/30 rounded-full overflow-hidden">
                        <div className="h-full w-1/3 bg-white rounded-full" />
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 p-[1.5px] shrink-0">
                          <div className="w-full h-full rounded-full bg-zinc-950 flex items-center justify-center">
                            <PlatformIcon provider="instagram" className="w-3 h-3" />
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-white truncate drop-shadow">
                          {instagramAccount?.accountHandle ||
                            instagramAccount?.accountName ||
                            '@tu_cuenta'}
                        </span>
                        <span className="text-[10px] text-white/75 font-mono">
                          Ahora
                        </span>
                      </div>
                    </div>

                    {storyIsImage ? (
                      <img
                        src={storyPreviewUrl}
                        alt="Vista previa de Historia"
                        className="w-full h-full object-cover bg-black"
                      />
                    ) : (
                      <video
                        key={storyPreviewUrl}
                        src={storyPreviewUrl}
                        playsInline
                        preload="metadata"
                        onClick={(e) => {
                          const el = e.currentTarget;
                          if (el.paused) {
                            void el.play().catch(() => {});
                          } else {
                            el.pause();
                          }
                        }}
                        className="w-full h-full object-cover bg-black cursor-pointer"
                      />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="text-zinc-200 font-medium truncate">
                      {storyFile.name}
                    </p>
                    <p className="text-zinc-500 font-mono tabular-nums mt-0.5">
                      {formatFileSize(storyFile.size)} ·{' '}
                      {storyIsImage ? 'Foto Historia' : 'Vídeo Historia'} · 9:16
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => storyFileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                    >
                      Cambiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStoryFile(null);
                        setStoryResult(null);
                      }}
                      className="px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
                    >
                      Quitar
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handlePickStoryFile(e.dataTransfer.files?.[0] ?? null);
                }}
                onClick={() => storyFileInputRef.current?.click()}
                className="rounded-xl border border-dashed border-zinc-700 hover:border-orange-500/70 bg-[#0b0b0e] p-10 text-center space-y-3 transition-colors cursor-pointer"
              >
                <div className="w-12 h-12 rounded-xl bg-[#16161c] border border-zinc-800 flex items-center justify-center mx-auto">
                  <ImageIcon className="w-5 h-5 text-orange-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-zinc-200">
                    Arrastra tu foto o vídeo vertical aquí
                  </p>
                  <p className="text-xs text-zinc-500 mt-1">
                    Fotos (.jpg, .png, .webp) o vídeos (.mp4, .mov, hasta 60s) · Máx. 100 MB
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Right: Story Destinations, Label, Schedule & Publish */}
          <div className="xl:col-span-7 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-6">
            {/* Connected Instagram Destination */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">
                  Destino de la Historia (visible 24 horas)
                </span>
                <button
                  type="button"
                  onClick={onGoToAccounts}
                  className="inline-flex items-center gap-1 text-xs text-orange-400 hover:text-orange-300 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Gestionar cuentas</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  className={`p-4 rounded-lg border ${
                    instagramAccount
                      ? 'bg-orange-500/10 border-orange-500/60'
                      : 'bg-[#0b0b0e] border-zinc-800 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <PlatformIcon provider="instagram" className="w-4 h-4 shrink-0" />
                      <span className="text-sm font-semibold text-zinc-100">
                        Instagram Stories
                      </span>
                    </div>
                    <span
                      className={`text-[11px] font-mono ${
                        instagramAccount ? 'text-emerald-400' : 'text-zinc-500'
                      }`}
                    >
                      {instagramAccount ? 'Activa' : 'Sin conectar'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5 truncate">
                    {instagramAccount
                      ? instagramAccount.accountHandle || instagramAccount.accountName
                      : 'Conecta Instagram en Configuración para subir Historias.'}
                  </p>
                </div>

                <label
                  className={`p-4 rounded-lg border flex items-start gap-3 transition-colors ${
                    instagramAccount
                      ? storyShareFacebook
                        ? 'bg-blue-500/12 border-blue-500/60 cursor-pointer'
                        : 'bg-[#0b0b0e] border-zinc-800 hover:border-zinc-700 cursor-pointer'
                      : 'bg-[#0b0b0e]/60 border-zinc-800/60 opacity-60 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={storyShareFacebook}
                    disabled={!instagramAccount}
                    onChange={(e) => setStoryShareFacebook(e.target.checked)}
                    className="mt-1 accent-[#3b82f6] w-4 h-4 rounded cursor-pointer disabled:cursor-not-allowed"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-zinc-100">
                      También en Historia de Facebook
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                      Publica en tu Página de Facebook vinculada al token Meta (EAA...).
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Optional Internal Label */}
            <div className="space-y-1.5 pt-4 border-t border-zinc-800/80">
              <label
                htmlFor="story-label-input"
                className="block text-xs font-medium text-zinc-300"
              >
                Etiqueta para tu historial (opcional)
              </label>
              <input
                id="story-label-input"
                type="text"
                maxLength={120}
                value={storyLabel}
                onChange={(e) => setStoryLabel(e.target.value)}
                placeholder="Ej. Promo clip nuevo · Link en bio"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100"
              />
              <p className="text-[11px] text-zinc-500">
                Solo sirve para identificarla en tu historial; las Historias de Instagram no muestran texto de descripción debajo.
              </p>
            </div>

            {/* Publish Now vs Schedule */}
            <div className="space-y-3 pt-4 border-t border-zinc-800/80">
              <label className="block text-xs font-medium text-zinc-300">
                Momento de publicación
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#0b0b0e] border border-zinc-800 max-w-xs">
                <button
                  type="button"
                  onClick={() => setStoryScheduleMode('now')}
                  className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    storyScheduleMode === 'now'
                      ? 'bg-[#1f1f28] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Subir ahora
                </button>
                <button
                  type="button"
                  onClick={() => setStoryScheduleMode('schedule')}
                  className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    storyScheduleMode === 'schedule'
                      ? 'bg-[#1f1f28] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Programar
                </button>
              </div>

              {storyScheduleMode === 'schedule' && (
                <div className="max-w-xs">
                  <input
                    type="datetime-local"
                    value={storyScheduledAt}
                    onChange={(e) => setStoryScheduledAt(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-xs font-mono text-zinc-100"
                  />
                </div>
              )}
            </div>

            {storyError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{storyError}</span>
              </div>
            )}

            {storyResult && (
              <div
                className={`p-4 rounded-lg border text-xs space-y-1.5 ${
                  storyResult.publication.status === 'failed'
                    ? 'bg-red-950/35 border-red-800/60 text-red-200'
                    : 'bg-emerald-950/35 border-emerald-800/60 text-emerald-200'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {storyResult.publication.status === 'failed' ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {storyResult.publication.status === 'published'
                      ? 'Historia publicada correctamente'
                      : storyResult.publication.status === 'scheduled'
                        ? 'Historia programada'
                        : 'No se pudo publicar la Historia'}
                  </span>
                </div>
                {storyResult.publication.results.map((r, i) => (
                  <p key={i} className="text-zinc-300 leading-relaxed">
                    {r.message}
                  </p>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500 font-mono">
                {storyIsImage ? 'Foto 9:16 (JPEG auto)' : 'Vídeo 9:16'} ·{' '}
                {storyShareFacebook ? 'Instagram + Facebook' : 'Instagram Stories'}
              </p>
              <button
                type="submit"
                disabled={storySubmitting || !storyFile || !instagramAccount}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {storySubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Subiendo Historia...</span>
                  </>
                ) : storyScheduleMode === 'schedule' ? (
                  <>
                    <CalendarClock className="w-4 h-4" />
                    <span>Programar Historia</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Subir Historia ahora</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <>
      {/* Approved Scripts Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">
            Guiones aprobados listos para subir
          </h2>
          {approvedScripts.length === 0 && (
            <button
              type="button"
              onClick={onGoToReview}
              className="text-xs font-medium text-orange-400 hover:text-orange-300 cursor-pointer"
            >
              Ir a Zona de Revisión
            </button>
          )}
        </div>

        {approvedScripts.length === 0 ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-5 text-sm text-zinc-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>
              No hay guiones aprobados todavía. Aprueba uno desde la Zona de Revisión para autorrellenar título, descripción y hashtags, o completa los campos manualmente.
            </span>
            <button
              type="button"
              onClick={onGoToReview}
              className="px-4 py-2 rounded-lg bg-[#1a1a22] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Revisar pendientes
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {approvedScripts.map((script) => {
              const selected = selectedScriptId === script.id;
              const confirmingCard =
                confirmDiscardTarget?.kind === 'card' &&
                confirmDiscardTarget.scriptId === script.id;
              return (
                <div
                  key={script.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setDiscardNotice(null);
                    setConfirmDiscardTarget(null);
                    applyScript(script);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setDiscardNotice(null);
                      setConfirmDiscardTarget(null);
                      applyScript(script);
                    }
                  }}
                  className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                    selected
                      ? 'bg-orange-500/12 border-orange-500/70'
                      : 'bg-[#111115] border-zinc-800/90 hover:border-zinc-700'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-sm font-semibold line-clamp-1 ${
                          selected ? 'text-orange-400' : 'text-zinc-100'
                        }`}
                      >
                        {script.viralTitle}
                      </p>
                      <span
                        className={`shrink-0 font-mono tabular-nums text-xs font-semibold ${getViralScoreStyle(script.viralScore).textClass}`}
                      >
                        {script.viralScore}/100
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span
                        className={`font-medium ${SOURCE_PLATFORM_META[script.sourcePlatform].accentText}`}
                      >
                        {SOURCE_PLATFORM_META[script.sourcePlatform].label}
                      </span>
                      {script.hasClipVideo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-mono text-emerald-400 shrink-0">
                            <Film className="w-3 h-3 shrink-0" />
                            <span>MP4 9:16</span>
                          </span>
                        </>
                      )}
                      {script.songSegmentLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-orange-300 truncate">
                            <Music className="w-3 h-3 shrink-0" />
                            <span className="truncate">{script.songSegmentLabel}</span>
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 line-clamp-2 mt-1.5">
                      {script.description}
                    </p>
                    <p className="text-[11px] font-mono text-zinc-500 truncate mt-2">
                      {script.hashtags}
                    </p>
                  </div>

                  <div
                    className="pt-2 border-t border-zinc-800/70 flex items-center justify-end gap-2"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    {confirmingCard ? (
                      <>
                        <span className="text-[11px] text-red-300 mr-auto">
                          ¿Eliminar?
                        </span>
                        <button
                          type="button"
                          disabled={discarding}
                          onClick={() => void handleDiscardScript(script.id)}
                          className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {discarding ? 'Eliminando...' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          disabled={discarding}
                          onClick={() => setConfirmDiscardTarget(null)}
                          className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={discarding || submitting}
                        onClick={() =>
                          setConfirmDiscardTarget({
                            kind: 'card',
                            scriptId: script.id,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-950/35 hover:bg-red-950/70 border border-red-900/60 text-[11px] font-medium text-red-300 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Descartar</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Main Publisher Form + Live 9:16 / 16:9 Preview */}
      <form
        onSubmit={handlePublishSubmit}
        className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
      >
        {/* Left: Video Upload & Preview */}
        <div className="xl:col-span-5 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">
              Vídeo del clip
            </h2>
            <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0b0b0e] border border-zinc-800">
              {(['9:16', '1:1', '16:9'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
                    aspectRatio === ratio
                      ? 'bg-[#f97316] text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/*"
            onChange={(e) => {
              handleFilePicked(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
            className="hidden"
          />

          {loadingClipVideo && (
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-orange-500/10 border border-orange-500/35 text-xs text-orange-200">
              <Loader2 className="w-4 h-4 text-orange-400 animate-spin shrink-0" />
              <span>Cargando clip 9:16 cortado automáticamente...</span>
            </div>
          )}

          {videoPreviewUrl && videoFile ? (
            <div className="space-y-4">
              <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
                <div
                  className={
                    aspectRatio === '16:9'
                      ? 'relative w-full aspect-video rounded-md overflow-hidden bg-black border border-zinc-800'
                      : 'relative w-[240px] sm:w-[270px] aspect-[9/16] rounded-md overflow-hidden bg-black border border-zinc-800'
                  }
                >
                  <div
                    className={
                      aspectRatio === '1:1' && previewMode === 'live'
                        ? 'absolute top-[16.875%] inset-x-0 h-[56.25%] overflow-hidden bg-black'
                        : 'absolute inset-0 overflow-hidden bg-black'
                    }
                  >
                    <video
                      key={
                        previewMode === 'burned' && renderedVideoUrl
                          ? renderedVideoUrl
                          : videoPreviewUrl
                      }
                      ref={videoElRef}
                      src={
                        previewMode === 'burned' && renderedVideoUrl
                          ? renderedVideoUrl
                          : videoPreviewUrl
                      }
                      playsInline
                      preload="metadata"
                      onClick={(e) => {
                        const el = e.currentTarget;
                        if (el.paused) {
                          void el.play().catch(() => {});
                        } else {
                          el.pause();
                        }
                      }}
                      onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        setVideoLoadError(null);
                        if (Number.isFinite(el.duration) && el.duration > 0) {
                          setVideoDurationSec(el.duration);
                        }
                        if (el.videoWidth > 0 && el.videoHeight > 0) {
                          const isSq =
                            Math.abs(el.videoWidth - el.videoHeight) /
                              Math.max(el.videoWidth, el.videoHeight) <=
                            0.12;
                          setAspectRatio(
                            isSq
                              ? '1:1'
                              : el.videoHeight >= el.videoWidth
                                ? '9:16'
                                : '16:9',
                          );
                        }
                      }}
                      onError={() => {
                        setVideoLoadError(
                          'Tu navegador no puede previsualizar este códec (.mov/HEVC). Convierte el vídeo a MP4 (H.264) para verlo aquí antes de publicar.',
                        );
                      }}
                      onPlay={() => setVideoPlaying(true)}
                      onPause={() => {
                        setVideoPlaying(false);
                        if (videoElRef.current) {
                          setVideoCurrentTime(videoElRef.current.currentTime);
                        }
                      }}
                      onEnded={() => setVideoPlaying(false)}
                      onTimeUpdate={(e) =>
                        setVideoCurrentTime(e.currentTarget.currentTime)
                      }
                      onSeeked={(e) =>
                        setVideoCurrentTime(e.currentTarget.currentTime)
                      }
                      className={`w-full h-full bg-black cursor-pointer ${
                        aspectRatio === '1:1' && previewMode === 'live'
                          ? 'object-cover'
                          : 'object-contain'
                      }`}
                    />
                  </div>
                  {previewMode === 'live' && !loadedClipAlreadyBurned && (
                    <VideoSubtitleOverlay
                      styleId={subtitleStyle}
                      blocks={subtitleBlocks}
                      currentTime={videoCurrentTime}
                      aspectRatio={aspectRatio}
                    />
                  )}
                </div>
              </div>
              {videoLoadError && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>{videoLoadError}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="text-zinc-200 font-medium truncate">
                    {videoFile.name}
                  </p>
                  <p className="text-zinc-500 font-mono tabular-nums mt-0.5">
                    {formatFileSize(videoFile.size)}
                    {videoDurationSec
                      ? ` · ${Math.floor(videoDurationSec / 60)}:${String(Math.round(videoDurationSec % 60)).padStart(2, '0')}`
                      : ''}{' '}
                    · Vista {aspectRatio}
                    {loadedClipAlreadyBurned
                      ? ' · Clip 9:16 listo'
                      : subtitleStyle !== 'none' && subtitleBlocks.length > 0
                        ? previewMode === 'burned' && renderedVideoUrl
                          ? ' · MP4 FFmpeg'
                          : ' · Subtítulos en vivo'
                        : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openPrePublishReview(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-xs font-semibold cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Revisar en grande</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingMp4}
                    onClick={() => void handleDownloadLoadedVideoMp4()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-300 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {downloadingMp4 ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Convirtiendo...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Descargar MP4</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                  >
                    Cambiar archivo
                  </button>
                  {confirmDiscardTarget?.kind === 'preview' &&
                  activeScriptIdForDiscard !== null ? (
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-[11px] text-red-300">
                        ¿Eliminar clip y guion?
                      </span>
                      <button
                        type="button"
                        disabled={discarding}
                        onClick={() =>
                          void handleDiscardScript(activeScriptIdForDiscard)
                        }
                        className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {discarding ? 'Eliminando...' : 'Confirmar'}
                      </button>
                      <button
                        type="button"
                        disabled={discarding}
                        onClick={() => setConfirmDiscardTarget(null)}
                        className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={discarding || submitting}
                      onClick={() => {
                        if (activeScriptIdForDiscard !== null) {
                          setConfirmDiscardTarget({ kind: 'preview' });
                        } else {
                          handleDiscardLoadedVideoOnly();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-950/40 hover:bg-red-950/70 border border-red-900/70 text-red-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Descartar</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : canPublishDirectlyFromServer && selectedScript ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-6 space-y-4 text-center">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-zinc-100">
                  Clip listo en el servidor (sin subir MP4)
                </p>
                <p className="text-xs text-zinc-400">
                  Al pulsar <strong className="text-zinc-200">Publicar</strong>, usaremos directamente el clip generado en la web.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => applyScript(selectedScript)}
                  className="px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  Cargar vista previa
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 cursor-pointer"
                >
                  Subir otro archivo
                </button>
              </div>
            </div>
          ) : hasWebClipReadyToCapture && selectedScript ? (
            <div className="space-y-4">
              <VerticalClipPlayer
                key={`pub-web-clip-${selectedScript.id}`}
                workspaceId={workspaceId}
                scriptId={selectedScript.id}
                hasSavedClipVideo={selectedScript.hasClipVideo}
                sourcePlatform={selectedScript.sourcePlatform}
                sourceVideoId={selectedScript.sourceVideoId}
                sourceUrl={selectedScript.sourceUrl}
                sourceTitle={selectedScript.sourceTitle}
                title={title || selectedScript.viralTitle}
                clipStartSec={selectedScript.clipStartSec}
                clipEndSec={selectedScript.clipEndSec}
                durationSeconds={selectedScript.durationSeconds}
                subtitleBlocks={selectedScript.clipSubtitleBlocks}
                fallbackScriptText={`${selectedScript.hook} ${selectedScript.body} ${selectedScript.cta}`}
                subtitleStyle={clipMedia.subtitleStyle}
                onSelectSubtitleStyle={clipMedia.selectSubtitleStyle}
                initialAspectRatio={aspectRatio === '1:1' ? '1:1' : '9:16'}
                frameRef={webClipFrameRef}
                capturePlaySignal={capturePlaySignal}
                onPlaybackEnded={() => {
                  if (capturingWebClip) {
                    handleStopWebClipCapture();
                  }
                }}
                onAspectRatioChange={(r) => setWebClipAspectRatio(r)}
                onClipVideoSaved={(blob, filename) => {
                  const mp4File = new File([blob], filename || `clip_${selectedScript.id}.mp4`, {
                    type: 'video/mp4',
                  });
                  loadPreRenderedClipFile(mp4File, {
                    scriptId: selectedScript.id,
                    aspectRatio: webClipAspectRatio,
                    alreadyBurned: true,
                  });
                  setAspectRatio(webClipAspectRatio);
                  setVideoCurrentTime(0);
                  setError(null);
                  setDiscardNotice('Clip MP4 listo en el Editor. Ya puedes pulsar Revisar y publicar.');
                  void onPublished();
                }}
              />

              {captureError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200"
                >
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>{captureError}</span>
                </div>
              )}

              {capturingWebClip ? (
                <div className="rounded-xl bg-[#0b0b0e] border border-orange-500/50 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium text-orange-300">
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                      Capturando clip de la web...
                    </span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {Math.round(captureElapsedSec)}s / {Math.round(webClipDurationSec)}s
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-[#f97316] transition-[width] duration-150"
                      style={{
                        width: `${Math.min(100, Math.round((captureElapsedSec / Math.max(1, webClipDurationSec)) * 100))}%`,
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleStopWebClipCapture}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Detener y usar clip ahora</span>
                  </button>
                </div>
              ) : captureSupported ? (
                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-4 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => void handleStartWebClipCapture()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <Video className="w-4 h-4" />
                    <span>Capturar clip de la web (sin subir MP4)</span>
                  </button>
                  <p className="text-[11px] text-zinc-400 text-center leading-relaxed">
                    Graba este recuadro con subtítulos, título y audio desde Chrome y lo deja listo para publicar. Al publicar se convierte automáticamente a MP4.
                  </p>
                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-2 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>O subir vídeo de galería / archivo</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-4 space-y-3">
                  <p className="text-xs text-zinc-300 text-center leading-relaxed">
                    En el móvil el navegador no permite capturar pestañas automáticamente. Usa tu grabación de pantalla o corta el vídeo en automático:
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Elegir vídeo o grabación de galería</span>
                  </button>
                  <button
                    type="button"
                    onClick={onGoToGenerator}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                    <span>Cortar clip en automático (Generador)</span>
                  </button>
                  <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
                    Consejo: pulsa el botón de ampliar del reproductor para verlo limpio y grábalo con el grabador de tu móvil. Al subirlo aquí se convierte a MP4 automáticamente.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFilePicked(e.dataTransfer.files?.[0] ?? null);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border border-dashed border-zinc-700 hover:border-orange-500/70 bg-[#0b0b0e] p-10 text-center space-y-3 transition-colors cursor-pointer"
            >
              <div className="w-12 h-12 rounded-xl bg-[#16161c] border border-zinc-800 flex items-center justify-center mx-auto">
                <Upload className="w-5 h-5 text-orange-400" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-200">
                  Elige un clip aprobado arriba o arrastra tu vídeo aquí
                </p>
                <p className="text-xs text-zinc-500 mt-1">
                  Sin subir MP4 para clips de la web · También admite .mp4, .mov o .webm (máx. 150 MB)
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right: Metadata, Platforms Checkboxes, Visibility & Scheduling */}
        <div className="xl:col-span-7 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-6">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Título de la publicación
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Selecciona un guion aprobado o escribe tu título"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Descripción
              </label>
              <textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Descripción optimizada del vídeo..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 leading-relaxed resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Hashtags
              </label>
              <input
                type="text"
                value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
                placeholder="#shorts #creadores #youtube"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-xs font-mono text-orange-300"
              />
            </div>
          </div>

          {/* Target Platforms Checkboxes */}
          <div className="pt-5 border-t border-zinc-800/80 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">
                Redes destino del Workspace
              </span>
              {connectedAccounts.length < 3 && (
                <button
                  type="button"
                  onClick={onGoToAccounts}
                  className="inline-flex items-center gap-1 text-xs text-orange-400 hover:text-orange-300 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Gestionar cuentas</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {ALL_PLATFORMS.map((plat) => {
                const account = accountByProvider.get(plat.id);
                const checked = selectedPlatforms.includes(plat.id);
                return (
                  <label
                    key={plat.id}
                    className={`flex items-start gap-3 p-3.5 rounded-lg border transition-colors ${
                      account
                        ? checked
                          ? 'bg-orange-500/12 border-orange-500/70 cursor-pointer'
                          : 'bg-[#0b0b0e] border-zinc-800 hover:border-zinc-700 cursor-pointer'
                        : 'bg-[#0b0b0e]/60 border-zinc-800/60 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!account}
                      onChange={() => togglePlatform(plat.id)}
                      className="mt-1 accent-[#f97316] w-4 h-4 rounded cursor-pointer disabled:cursor-not-allowed"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <PlatformIcon provider={plat.id} className="w-4 h-4 shrink-0" />
                        <span className="text-sm font-medium text-zinc-100">
                          {plat.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 truncate mt-1">
                        {account
                          ? account.accountHandle || account.accountName
                          : 'No conectada'}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Visibility & Schedule Controls */}
          <div className="pt-5 border-t border-zinc-800/80 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Visibilidad
              </label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as VideoVisibility)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100"
              >
                <option value="public">Público</option>
                <option value="unlisted">Oculto / Solo amigos</option>
                <option value="private">Privado</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Momento de publicación
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#0b0b0e] border border-zinc-800">
                <button
                  type="button"
                  onClick={() => setPublishMode('now')}
                  className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    publishMode === 'now'
                      ? 'bg-[#1f1f28] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Publicar ahora
                </button>
                <button
                  type="button"
                  onClick={() => setPublishMode('schedule')}
                  className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    publishMode === 'schedule'
                      ? 'bg-[#1f1f28] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Programar
                </button>
              </div>
            </div>
          </div>

          {/* Schedule Panel with Best Time Analyzer & Per-Network Hours */}
          {publishMode === 'schedule' && (
            <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#111115] border border-zinc-800 self-start">
                  <button
                    type="button"
                    onClick={() => setPerPlatformSchedule(true)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                      perPlatformSchedule
                        ? 'bg-[#1f1f28] text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Hora diferente por red
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerPlatformSchedule(false)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                      !perPlatformSchedule
                        ? 'bg-[#1f1f28] text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Misma hora para todas
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAnalyzeBestTime()}
                  disabled={bestTimesLoading || connectedAccounts.length === 0}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {bestTimesLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Analizando tus cuentas...</span>
                    </>
                  ) : (
                    <>
                      <Flame className="w-3.5 h-3.5 text-orange-400" />
                      <span>Programar a mejor hora</span>
                    </>
                  )}
                </button>
              </div>

              {bestTimesError && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{bestTimesError}</span>
                </div>
              )}

              {bestTimesAppliedMsg && (
                <p className="text-xs text-orange-300/90 leading-relaxed">
                  {bestTimesAppliedMsg}
                </p>
              )}

              {/* Real Account Explosion Hours Breakdown */}
              {bestTimes && (
                <div className="space-y-3 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-200">
                      Horas a las que explotaron tus cuentas
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleAnalyzeBestTime()}
                      disabled={bestTimesLoading}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Actualizar</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {bestTimes.map((acct) => {
                      const maxMetric =
                        acct.hourlyBreakdown.length > 0
                          ? Math.max(
                              ...acct.hourlyBreakdown.map((h) => h.avgMetric),
                              1,
                            )
                          : 1;
                      return (
                        <div
                          key={acct.provider}
                          className="rounded-lg bg-[#111115] border border-zinc-800/90 p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <PlatformIcon
                                provider={acct.provider}
                                className="w-4 h-4 shrink-0"
                              />
                              <span className="text-xs font-semibold text-zinc-100 truncate">
                                {PLATFORM_LABELS[acct.provider]}
                              </span>
                            </div>
                            {acct.bestHourLabel ? (
                              <span className="font-mono text-sm font-semibold tabular-nums text-orange-400 shrink-0">
                                {acct.bestHourLabel}
                              </span>
                            ) : (
                              <span className="text-[11px] text-zinc-500 shrink-0">
                                {acct.connected ? 'Sin datos' : 'Sin conectar'}
                              </span>
                            )}
                          </div>

                          {acct.accountHandle || acct.accountName ? (
                            <p className="text-[11px] text-zinc-500 truncate">
                              {acct.accountHandle || acct.accountName}
                              {acct.analyzedPosts > 0
                                ? ` · ${acct.analyzedPosts} vídeos`
                                : ''}
                            </p>
                          ) : null}

                          {acct.topPost ? (
                            <div className="pt-2 border-t border-zinc-800/70 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-zinc-400">
                                  Clip que más explotó
                                </span>
                                <span className="text-[11px] font-mono tabular-nums text-emerald-400 font-medium">
                                  {acct.topPost.metricValue.toLocaleString('es-ES')}{' '}
                                  {acct.topPost.metricLabel}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-1.5">
                                <p className="text-xs text-zinc-200 line-clamp-1">
                                  {acct.topPost.title}
                                </p>
                                {acct.topPost.url && (
                                  <a
                                    href={acct.topPost.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="Abrir vídeo"
                                    className="text-zinc-500 hover:text-orange-400 shrink-0"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <p className="text-[11px] font-mono tabular-nums text-zinc-500">
                                Publicado a las{' '}
                                {String(acct.topPost.localHour).padStart(2, '0')}
                                :00
                              </p>
                            </div>
                          ) : (
                            <p className="text-[11px] text-zinc-400 leading-relaxed pt-1">
                              {acct.note}
                            </p>
                          )}

                          {acct.hourlyBreakdown.length > 0 && (
                            <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
                              <p className="text-[10px] text-zinc-500">
                                Top horas (clic para aplicar)
                              </p>
                              {acct.hourlyBreakdown.slice(0, 4).map((slot) => {
                                const widthPct = Math.max(
                                  8,
                                  Math.round((slot.avgMetric / maxMetric) * 100),
                                );
                                return (
                                  <button
                                    key={slot.hour}
                                    type="button"
                                    onClick={() =>
                                      applyHourToPlatform(
                                        acct.provider,
                                        slot.hour,
                                      )
                                    }
                                    className="w-full flex items-center gap-2 text-left group cursor-pointer"
                                  >
                                    <span className="w-10 text-[11px] font-mono tabular-nums text-zinc-300 group-hover:text-orange-300 shrink-0">
                                      {slot.label}
                                    </span>
                                    <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-colors ${
                                          slot.hour === acct.bestHour
                                            ? 'bg-[#f97316]'
                                            : 'bg-zinc-600 group-hover:bg-orange-400/80'
                                        }`}
                                        style={{ width: `${widthPct}%` }}
                                      />
                                    </div>
                                    <span className="text-[10px] font-mono tabular-nums text-zinc-500 shrink-0">
                                      {slot.avgMetric.toLocaleString('es-ES')}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Date/Time Pickers: Per-Platform OR Unified */}
              {perPlatformSchedule ? (
                <div className="space-y-3 pt-2 border-t border-zinc-800/80">
                  <p className="text-xs font-medium text-zinc-300">
                    Fecha y hora por red seleccionada
                  </p>
                  {selectedPlatforms.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      Marca al menos una red social arriba para elegir su horario.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedPlatforms.map((provider) => {
                        const account = accountByProvider.get(provider);
                        const bestForProv = bestTimes?.find(
                          (b) => b.provider === provider,
                        );
                        return (
                          <div
                            key={provider}
                            className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 rounded-lg bg-[#111115] border border-zinc-800/90"
                          >
                            <div className="flex items-center gap-2 sm:w-44 shrink-0 min-w-0">
                              <PlatformIcon
                                provider={provider}
                                className="w-4 h-4 shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-zinc-100 truncate">
                                  {PLATFORM_LABELS[provider]}
                                </p>
                                <p className="text-[11px] text-zinc-500 truncate">
                                  {account?.accountHandle || account?.accountName}
                                </p>
                              </div>
                            </div>
                            <div className="relative flex-1">
                              <CalendarClock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="datetime-local"
                                value={scheduledByPlatform[provider] ?? ''}
                                onChange={(e) =>
                                  setScheduledByPlatform((prev) => ({
                                    ...prev,
                                    [provider]: e.target.value,
                                  }))
                                }
                                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-xs font-mono text-zinc-100"
                              />
                            </div>
                            {bestForProv?.bestHour !== null &&
                              bestForProv?.bestHour !== undefined && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyHourToPlatform(
                                      provider,
                                      bestForProv.bestHour!,
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-md bg-orange-500/12 hover:bg-orange-500/20 text-orange-300 text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Usar {bestForProv.bestHourLabel}
                                </button>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
                  <label className="block text-xs font-medium text-zinc-300">
                    Fecha y hora para todas las redes
                  </label>
                  <div className="relative">
                    <CalendarClock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#111115] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm font-mono text-zinc-100"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 p-4 rounded-lg bg-red-950/40 border border-red-800/70 text-sm text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {lastPublication && (
            <div className="p-4 rounded-lg bg-[#0b0b0e] border border-zinc-800 space-y-2.5">
              <p className="text-xs font-semibold text-zinc-200">
                Resultado del envío
              </p>
              <div className="space-y-2">
                {lastPublication.results.map((r) => (
                  <div
                    key={r.provider}
                    className="flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2">
                      {r.status === 'failed' ? (
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-semibold capitalize text-zinc-200">
                          {r.provider}:
                        </span>{' '}
                        <span
                          className={
                            r.status === 'failed'
                              ? 'text-red-300'
                              : 'text-zinc-300'
                          }
                        >
                          {r.message}
                        </span>
                      </div>
                    </div>
                    {r.externalUrl && (
                      <a
                        href={r.externalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-orange-400 hover:text-orange-300 shrink-0"
                      >
                        <span>Ver</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {connectedAccounts.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-lg bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200">
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>No hay ninguna red social conectada en este Workspace para publicar.</span>
              </span>
              <button
                type="button"
                onClick={onGoToAccounts}
                className="px-3 py-1.5 rounded-md bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold cursor-pointer shrink-0"
              >
                Conectar cuentas
              </button>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
            {videoFile && (
              <button
                type="button"
                onClick={() => openPrePublishReview(false)}
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-medium text-sm transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Eye className="w-4 h-4 text-orange-400" />
                <span>Ver vídeo antes de publicar</span>
              </button>
            )}
            <button
              type="submit"
              disabled={submitting || connectedAccounts.length === 0}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {subtitleStyle !== 'none' &&
                    subtitleBlocks.length > 0 &&
                    !renderedIsFresh
                      ? 'Renderizando subtítulos y enviando...'
                      : 'Subiendo y enviando...'}
                  </span>
                </>
              ) : (
                <>
                  <Eye className="w-4 h-4" />
                  <span>
                    {publishMode === 'schedule'
                      ? 'Revisar y programar'
                      : 'Revisar y publicar'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Compact Subtitles Status Bar (Subtitle Studio now lives directly in Generador) */}
      <section className="rounded-xl bg-[#111115] border border-zinc-800/90 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-orange-500/12 border border-orange-500/35 flex items-center justify-center shrink-0">
            <Captions className="w-4 h-4 text-orange-400" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-100">
              Subtítulos del clip desde el Generador
            </p>
            <p className="text-xs text-zinc-400 mt-0.5">
              {transcribing ? (
                'Transcribiendo audio automáticamente...'
              ) : renderingSubtitles ? (
                'Renderizando MP4 subtitulado con FFmpeg...'
              ) : !videoFile ? (
                'Sube tu clip aquí o en el Generador para añadir subtítulos automáticos directos.'
              ) : loadedClipAlreadyBurned ? (
                'Clip 9:16 cortado automáticamente con subtítulos centrados quemados (listo para publicar).'
              ) : subtitleStyle === 'none' ? (
                'Subtítulos desactivados para este clip.'
              ) : subtitleBlocks.length > 0 ? (
                <>
                  Estilo{' '}
                  <span className="text-zinc-200 font-medium">
                    {SUBTITLE_STYLE_LABELS[subtitleStyle]}
                  </span>{' '}
                  · {subtitleBlocks.length} bloques
                  {renderedIsFresh
                    ? ' · MP4 FFmpeg listo'
                    : ' · Se quemarán automáticamente al publicar'}
                </>
              ) : (
                `Estilo ${SUBTITLE_STYLE_LABELS[subtitleStyle]} seleccionado · Añade o revisa los bloques en Generador.`
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onGoToGenerator}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Captions className="w-3.5 h-3.5 text-orange-400" />
          <span>Editar subtítulos en Generador</span>
        </button>
      </section>
        </>
      )}

      {/* Workspace Publication History Table */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-zinc-200">
          Historial de publicaciones de {workspaceName}
        </h2>
        {publications.length === 0 ? (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-8 text-center text-sm text-zinc-500">
            <Film className="w-5 h-5 text-zinc-600 mx-auto mb-2" />
            Aún no se han enviado publicaciones desde este Workspace.
          </div>
        ) : (
          <div className="rounded-xl bg-[#111115] border border-zinc-800/90 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-800/80 text-xs text-zinc-400">
                  <th className="py-3 px-4 font-medium">Título y archivo</th>
                  <th className="py-3 px-4 font-medium">Redes</th>
                  <th className="py-3 px-4 font-medium">Formato</th>
                  <th className="py-3 px-4 font-medium">Estado</th>
                  <th className="py-3 px-4 font-medium text-right">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {publications.map((pub) => {
                  const perPlatEntries = pub.scheduledByPlatform
                    ? (Object.entries(pub.scheduledByPlatform) as Array<
                        [SocialProvider, string]
                      >)
                    : [];
                  return (
                    <tr
                      key={pub.id}
                      className="hover:bg-zinc-900/50 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <p className="font-medium text-zinc-100 line-clamp-1">
                          {pub.title}
                        </p>
                        <p className="text-xs font-mono text-zinc-500 mt-0.5">
                          {pub.videoFilename} · {formatFileSize(pub.videoSizeBytes)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-300 capitalize">
                        {pub.targetPlatforms.join(' · ')}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-400">
                        {pub.aspectRatio} · {pub.visibility}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            pub.status === 'published'
                              ? 'text-emerald-400 font-medium'
                              : pub.status === 'scheduled'
                                ? 'text-amber-400 font-medium'
                                : pub.status === 'partial'
                                  ? 'text-orange-400 font-medium'
                                  : 'text-red-400 font-medium'
                          }
                        >
                          {pub.status === 'published'
                            ? 'Publicado'
                            : pub.status === 'scheduled'
                              ? 'Programado'
                              : pub.status === 'partial'
                                ? 'Parcial'
                                : 'Error'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-400 text-right whitespace-nowrap">
                        {perPlatEntries.length > 0 ? (
                          <div className="space-y-0.5">
                            {perPlatEntries.map(([prov, iso]) => (
                              <div key={prov}>
                                <span className="text-zinc-500">
                                  {PLATFORM_LABELS[prov]}:
                                </span>{' '}
                                {new Date(iso).toLocaleString('es-ES', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </div>
                            ))}
                          </div>
                        ) : (
                          new Date(pub.scheduledAt || pub.createdAt).toLocaleString(
                            'es-ES',
                            { dateStyle: 'short', timeStyle: 'short' },
                          )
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
      {/* Pre-Publish Video Review Modal */}
      {reviewModalOpen && videoFile && videoPreviewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pre-publish-review-title"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => {
            if (!submitting) {
              setReviewModalOpen(false);
              setReviewVideoPlaying(false);
            }
          }}
        >
          <div
            className="w-full max-w-4xl rounded-2xl bg-[#111115] border border-zinc-800 shadow-2xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-zinc-800/80">
              <div>
                <h2
                  id="pre-publish-review-title"
                  className="font-display text-lg font-semibold text-zinc-50"
                >
                  Revisión final antes de publicar
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Comprueba el vídeo, audio, subtítulos y textos antes de enviarlo a tus redes.
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setReviewModalOpen(false);
                  setReviewVideoPlaying(false);
                }}
                className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer disabled:opacity-50"
                aria-label="Cerrar revisión"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start max-h-[75vh] overflow-y-auto">
              {/* Left: Full Review Video Player */}
              <div className="lg:col-span-6 space-y-3">
                <div className="flex justify-center bg-[#070709] rounded-xl border border-zinc-800/90 p-4">
                  <div
                    className={
                      aspectRatio === '16:9'
                        ? 'relative w-full aspect-video rounded-lg overflow-hidden bg-black border border-zinc-800'
                        : 'relative w-[260px] sm:w-[290px] aspect-[9/16] rounded-lg overflow-hidden bg-black border border-zinc-800'
                    }
                  >
                    <div
                      className={
                        aspectRatio === '1:1' && previewMode === 'live'
                          ? 'absolute top-[16.875%] inset-x-0 h-[56.25%] overflow-hidden bg-black'
                          : 'absolute inset-0 overflow-hidden bg-black'
                      }
                    >
                      <video
                        key={`review-${previewMode === 'burned' && renderedVideoUrl ? renderedVideoUrl : videoPreviewUrl}`}
                        ref={reviewVideoElRef}
                        src={
                          previewMode === 'burned' && renderedVideoUrl
                            ? renderedVideoUrl
                            : videoPreviewUrl
                        }
                        playsInline
                        preload="auto"
                        onClick={(e) => {
                          const el = e.currentTarget;
                          if (el.paused) {
                            void el.play().catch(() => {});
                          } else {
                            el.pause();
                          }
                        }}
                        onPlay={() => setReviewVideoPlaying(true)}
                        onPause={() => {
                          setReviewVideoPlaying(false);
                          if (reviewVideoElRef.current) {
                            setReviewVideoCurrentTime(
                              reviewVideoElRef.current.currentTime,
                            );
                          }
                        }}
                        onEnded={() => setReviewVideoPlaying(false)}
                        onTimeUpdate={(e) =>
                          setReviewVideoCurrentTime(e.currentTarget.currentTime)
                        }
                        onSeeked={(e) =>
                          setReviewVideoCurrentTime(e.currentTarget.currentTime)
                        }
                        className={`w-full h-full bg-black cursor-pointer ${
                          aspectRatio === '1:1' && previewMode === 'live'
                            ? 'object-cover'
                            : 'object-contain'
                        }`}
                      />
                    </div>
                    {previewMode === 'live' && !loadedClipAlreadyBurned && (
                      <VideoSubtitleOverlay
                        styleId={subtitleStyle}
                        blocks={subtitleBlocks}
                        currentTime={reviewVideoCurrentTime}
                        aspectRatio={aspectRatio}
                      />
                    )}
                  </div>
                </div>

                {/* Quick Playback Controls */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const el = reviewVideoElRef.current;
                      if (!el) return;
                      if (el.paused) {
                        void el.play().catch(() => {});
                      } else {
                        el.pause();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer"
                  >
                    {reviewVideoPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 text-orange-400" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 text-orange-400" />
                        <span>Reproducir</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const el = reviewVideoElRef.current;
                      if (!el) return;
                      el.currentTime = 0;
                      setReviewVideoCurrentTime(0);
                      void el.play().catch(() => {});
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Desde 0:00</span>
                  </button>
                  {renderedVideoUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewMode(previewMode === 'burned' ? 'live' : 'burned')
                      }
                      className="px-3 py-2 rounded-lg bg-orange-500/12 border border-orange-500/40 text-xs font-medium text-orange-300 cursor-pointer"
                    >
                      {previewMode === 'burned'
                        ? 'Viendo MP4 FFmpeg'
                        : 'Ver MP4 quemado'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={downloadingMp4}
                    onClick={() => void handleDownloadLoadedVideoMp4()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-300 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {downloadingMp4 ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Convirtiendo...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Descargar MP4</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Right: Metadata & Publishing Checklist */}
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-4 space-y-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-medium">
                      Título
                    </p>
                    <p className="text-sm font-semibold text-zinc-100 mt-0.5 break-words">
                      {title.trim() || (
                        <span className="text-amber-400 font-normal">
                          Sin título todavía (complétalo antes de confirmar)
                        </span>
                      )}
                    </p>
                  </div>

                  {description.trim() && (
                    <div className="pt-2.5 border-t border-zinc-800/70">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-medium">
                        Descripción
                      </p>
                      <p className="text-xs text-zinc-300 mt-1 whitespace-pre-line leading-relaxed max-h-28 overflow-y-auto">
                        {description.trim()}
                      </p>
                    </div>
                  )}

                  {hashtags.trim() && (
                    <div className="pt-2.5 border-t border-zinc-800/70">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-medium">
                        Hashtags
                      </p>
                      <p className="text-xs font-mono text-orange-300 mt-1 break-words">
                        {hashtags.trim()}
                      </p>
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-500">Workspace</span>
                    <span className="text-zinc-200 font-medium">{workspaceName}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-500">Archivo</span>
                    <span className="text-zinc-300 font-mono truncate max-w-[220px]">
                      {videoFile.name} ({formatFileSize(videoFile.size)})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-500">Formato y visibilidad</span>
                    <span className="text-zinc-200 font-mono">
                      {aspectRatio} ·{' '}
                      {visibility === 'public'
                        ? 'Público'
                        : visibility === 'unlisted'
                          ? 'Oculto'
                          : 'Privado'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-500">Subtítulos</span>
                    <span className="text-zinc-200">
                      {loadedClipAlreadyBurned
                        ? 'Quemados en clip 9:16'
                        : subtitleStyle !== 'none' && subtitleBlocks.length > 0
                          ? renderedIsFresh
                            ? 'Quemados (MP4 listo)'
                            : 'Se quemarán al publicar'
                          : 'Sin subtítulos'}
                    </span>
                  </div>
                  <div className="pt-2.5 border-t border-zinc-800/70 space-y-2">
                    <span className="text-zinc-500 block">Redes destino</span>
                    {selectedPlatforms.length === 0 ? (
                      <p className="text-amber-400">
                        No has marcado ninguna red social conectada.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedPlatforms.map((prov) => {
                          const acct = accountByProvider.get(prov);
                          const schedVal =
                            publishMode === 'schedule'
                              ? perPlatformSchedule
                                ? scheduledByPlatform[prov]
                                : scheduledAt
                              : null;
                          return (
                            <div
                              key={prov}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#111115] border border-zinc-800/80"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <PlatformIcon
                                  provider={prov}
                                  className="w-3.5 h-3.5 shrink-0"
                                />
                                <span className="text-zinc-200 font-medium">
                                  {PLATFORM_LABELS[prov]}
                                </span>
                                {acct && (
                                  <span className="text-zinc-500 truncate">
                                    {acct.accountHandle || acct.accountName}
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-mono text-orange-300 shrink-0">
                                {schedVal
                                  ? new Date(schedVal).toLocaleString('es-ES', {
                                      dateStyle: 'short',
                                      timeStyle: 'short',
                                    })
                                  : 'Ahora'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
                  >
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-zinc-800/80 bg-[#0d0d11]">
              <div className="flex flex-wrap items-center gap-2">
                {confirmDiscardTarget?.kind === 'modal' &&
                activeScriptIdForDiscard !== null ? (
                  <>
                    <span className="text-xs text-red-300">
                      ¿Eliminar clip y guion?
                    </span>
                    <button
                      type="button"
                      disabled={discarding || submitting}
                      onClick={() =>
                        void handleDiscardScript(activeScriptIdForDiscard)
                      }
                      className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {discarding ? 'Eliminando...' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      disabled={discarding}
                      onClick={() => setConfirmDiscardTarget(null)}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={discarding || submitting}
                    onClick={() => {
                      if (activeScriptIdForDiscard !== null) {
                        setConfirmDiscardTarget({ kind: 'modal' });
                      } else {
                        handleDiscardLoadedVideoOnly();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-900/70 text-xs font-medium text-red-300 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Descartar vídeo</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={submitting || discarding}
                  onClick={() => {
                    setConfirmDiscardTarget(null);
                    setReviewModalOpen(false);
                    setReviewVideoPlaying(false);
                  }}
                  className="px-4 py-2.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
                >
                  Volver a editar
                </button>
              </div>
              <button
                type="button"
                disabled={
                  submitting ||
                  !title.trim() ||
                  selectedPlatforms.length === 0 ||
                  connectedAccounts.length === 0
                }
                onClick={() => void executeConfirmedPublish()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {subtitleStyle !== 'none' &&
                      subtitleBlocks.length > 0 &&
                      !renderedIsFresh
                        ? 'Renderizando subtítulos y enviando...'
                        : 'Subiendo y enviando...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>
                      {publishMode === 'schedule'
                        ? 'Confirmar y programar'
                        : 'Confirmar y publicar ahora'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
