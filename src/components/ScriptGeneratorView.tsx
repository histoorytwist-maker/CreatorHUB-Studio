import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Captions,
  Check,
  ClipboardCheck,
  Clock,
  Download,
  Film,
  Gauge,
  History,
  Layers,
  Link2,
  Loader2,
  Music,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { downloadOrShareMp4 } from '../lib/downloadVideo.ts';
import type { StudioClipMediaController } from '../lib/useStudioClipMedia.ts';
import type {
  ScriptDTO,
  ScriptFormatTone,
  ScriptStatus,
  SubtitleStyleId,
  VideoSourcePlatform,
} from '../types.ts';
import {
  SubtitleStudioPanel,
  SubtitleStylePickerGrid,
  VideoSubtitleOverlay,
} from './SubtitleStudioPanel.tsx';
import { VerticalClipPlayer } from './VerticalClipPlayer.tsx';
import {
  ChannelBadgesEditor,
  useChannelBadgesState,
} from './ChannelBadgesOverlay.tsx';

interface ScriptGeneratorViewProps {
  workspaceId: number;
  workspaceName: string;
  scripts: ScriptDTO[];
  clipMedia: StudioClipMediaController;
  onScriptsCreated: (scripts: ScriptDTO[]) => void;
  onScriptsChanged: () => void;
  onOpenInReview: (scriptId: number) => void;
  onGoToPublish: (scriptId: number) => void;
}

type GeneratorStep = 1 | 2 | 3;
type SegmentScopeId = 'all' | '30' | '60' | '120' | 'custom';
type ReviewFilterTab = 'todos' | 'in_review' | 'approved' | 'discarded';

const FORMAT_OPTIONS: Array<{
  id: ScriptFormatTone;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'short_60s',
    label: 'Short 60s',
    subtitle: 'Ritmo vertical de alta retención',
  },
  {
    id: 'long_video',
    label: 'Vídeo largo',
    subtitle: 'Estructura completa por bloques',
  },
  {
    id: 'educational_history',
    label: 'Educativo/Historia',
    subtitle: 'Narrativa documental con contexto',
  },
  {
    id: 'dynamic',
    label: 'Dinámico',
    subtitle: 'Tono ágil y conversacional',
  },
];

const QUICK_DURATION_CHIPS = [
  { seconds: 20, label: '20 s' },
  { seconds: 30, label: '30 s' },
  { seconds: 45, label: '45 s' },
  { seconds: 60, label: '60 s' },
  { seconds: 90, label: '90 s' },
  { seconds: 120, label: '2 min' },
];

const SEGMENT_SCOPE_OPTIONS: Array<{ id: SegmentScopeId; label: string }> = [
  { id: 'all', label: 'Todo' },
  { id: '30', label: '30 min' },
  { id: '60', label: '1 h' },
  { id: '120', label: '2 h' },
  { id: 'custom', label: 'Elegir tramo' },
];

export const SOURCE_PLATFORM_META: Record<
  VideoSourcePlatform,
  {
    label: string;
    accentText: string;
    accentBorder: string;
    accentBg: string;
  }
> = {
  youtube: {
    label: 'YouTube',
    accentText: 'text-red-400',
    accentBorder: 'border-red-500/40',
    accentBg: 'bg-red-500/10',
  },
  twitch: {
    label: 'Twitch',
    accentText: 'text-purple-400',
    accentBorder: 'border-purple-500/40',
    accentBg: 'bg-purple-500/10',
  },
  kick: {
    label: 'Kick',
    accentText: 'text-lime-400',
    accentBorder: 'border-lime-500/40',
    accentBg: 'bg-lime-500/10',
  },
  upload: {
    label: 'Vídeo subido',
    accentText: 'text-orange-400',
    accentBorder: 'border-orange-500/40',
    accentBg: 'bg-orange-500/10',
  },
};

const ORIGINAL_SUBTITLE_LABELS: Array<{ id: SubtitleStyleId; label: string }> = [
  { id: 'hormozi_cyan', label: 'Hormozi Cian' },
  { id: 'neon_green', label: 'Neón Verde Glow' },
  { id: 'christmas_dynamic', label: 'Navidad Dinámico' },
  { id: 'podcast_studio', label: 'Podcast Estudio' },
  { id: 'podcast_highlight', label: 'Podcast Resaltado' },
  { id: 'podcast_editorial', label: 'Podcast Minimal' },
  { id: 'lyrics_karaoke', label: 'Canción Karaoke' },
  { id: 'lyrics_apple', label: 'Canción Estilo Apple' },
  { id: 'lyrics_gold', label: 'Canción Estribillo Oro' },
  { id: 'none', label: 'Sin subtítulos' },
];

export function formatClipDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins} min`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatTimestampMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function buildYoutubeTimestampUrl(
  songUrl: string | null,
  startSec: number | null,
): string | null {
  if (!songUrl) return null;
  try {
    const parsed = new URL(songUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (typeof startSec === 'number' && Number.isFinite(startSec) && startSec > 0) {
      parsed.searchParams.set('t', `${Math.round(startSec)}s`);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getViralScoreStyle(score: number): {
  label: string;
  textClass: string;
  barClass: string;
  boxClass: string;
} {
  if (score >= 85) {
    return {
      label: 'Potencial viral alto',
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-500',
      boxClass: 'bg-emerald-500/10 border-emerald-500/40',
    };
  }
  if (score >= 70) {
    return {
      label: 'Muy sólido',
      textClass: 'text-orange-400',
      barClass: 'bg-[#f97316]',
      boxClass: 'bg-orange-500/10 border-orange-500/40',
    };
  }
  if (score >= 55) {
    return {
      label: 'Buen potencial',
      textClass: 'text-amber-400',
      barClass: 'bg-amber-500',
      boxClass: 'bg-amber-500/10 border-amber-500/40',
    };
  }
  return {
    label: 'Enfoque de nicho',
    textClass: 'text-zinc-300',
    barClass: 'bg-zinc-500',
    boxClass: 'bg-zinc-800/70 border-zinc-700',
  };
}

function previewYouTubeId(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com'
    ) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

interface DetectedClientSource {
  platform: VideoSourcePlatform;
  kindLabel: string;
  identifier: string;
  youtubeId?: string;
}

function detectClientVideoSource(raw: string): DetectedClientSource | null {
  const ytId = previewYouTubeId(raw);
  if (ytId) {
    return {
      platform: 'youtube',
      kindLabel: 'Vídeo de YouTube',
      identifier: ytId,
      youtubeId: ytId,
    };
  }

  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split('/').filter(Boolean);

    if (
      host === 'twitch.tv' ||
      host === 'www.twitch.tv' ||
      host === 'm.twitch.tv' ||
      host === 'clips.twitch.tv'
    ) {
      if (host === 'clips.twitch.tv' && parts[0]) {
        return {
          platform: 'twitch',
          kindLabel: 'Clip de Twitch',
          identifier: parts[0],
        };
      }
      if (parts[0] === 'videos' && parts[1] && /^\d{5,20}$/.test(parts[1])) {
        return {
          platform: 'twitch',
          kindLabel: 'VOD de Twitch',
          identifier: `#${parts[1]}`,
        };
      }
      if (parts.length >= 3 && parts[1] === 'clip') {
        return {
          platform: 'twitch',
          kindLabel: 'Clip de Twitch',
          identifier: `@${parts[0]} · ${parts[2]}`,
        };
      }
      if (parts.length >= 1 && /^[a-zA-Z0-9_]{2,40}$/.test(parts[0])) {
        return {
          platform: 'twitch',
          kindLabel: 'Canal / Directo de Twitch',
          identifier: `@${parts[0]}`,
        };
      }
    }

    if (host === 'kick.com' || host === 'www.kick.com') {
      const clipQuery = url.searchParams.get('clip');
      if (clipQuery && parts[0]) {
        return {
          platform: 'kick',
          kindLabel: 'Clip de Kick',
          identifier: `@${parts[0]} · ${clipQuery}`,
        };
      }
      if (parts[0] === 'video' && parts[1]) {
        return {
          platform: 'kick',
          kindLabel: 'VOD de Kick',
          identifier: parts[1].slice(0, 18),
        };
      }
      if (parts.length >= 3 && parts[1] === 'clips') {
        return {
          platform: 'kick',
          kindLabel: 'Clip de Kick',
          identifier: `@${parts[0]} · ${parts[2]}`,
        };
      }
      if (parts.length >= 3 && parts[1] === 'videos') {
        return {
          platform: 'kick',
          kindLabel: 'VOD de Kick',
          identifier: `@${parts[0]}`,
        };
      }
      if (parts.length >= 1 && /^[a-zA-Z0-9_-]{2,40}$/.test(parts[0])) {
        return {
          platform: 'kick',
          kindLabel: 'Canal / Directo de Kick',
          identifier: `@${parts[0]}`,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

function getStatusBadgeMeta(status: ScriptStatus): { label: string; cls: string } {
  if (status === 'approved') {
    return { label: 'Aprobado', cls: 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300' };
  }
  if (status === 'published') {
    return { label: 'Publicado', cls: 'bg-sky-500/12 border-sky-500/40 text-sky-300' };
  }
  if (status === 'discarded') {
    return { label: 'Descartado', cls: 'bg-zinc-800 border-zinc-700 text-zinc-400' };
  }
  return { label: 'Por revisar', cls: 'bg-amber-500/12 border-amber-500/40 text-amber-300' };
}

export function ScriptGeneratorView({
  workspaceId,
  workspaceName,
  scripts,
  clipMedia,
  onScriptsCreated,
  onScriptsChanged,
  onOpenInReview,
  onGoToPublish,
}: ScriptGeneratorViewProps) {
  const [step, setStep] = useState<GeneratorStep>(1);
  const [sourceMode, setSourceMode] = useState<'url' | 'upload'>('url');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceVideoFile, setSourceVideoFile] = useState<File | null>(null);
  const [songYoutubeUrl, setSongYoutubeUrl] = useState('');
  const [extraContext, setExtraContext] = useState('');
  const [segmentScope, setSegmentScope] = useState<SegmentScopeId>('all');
  const [customStartMin, setCustomStartMin] = useState<string>('0');
  const [customEndMin, setCustomEndMin] = useState<string>('30');
  const [formatTone, setFormatTone] = useState<ScriptFormatTone>('short_60s');
  const [clipDurationSeconds, setClipDurationSeconds] = useState<number>(30);
  const [clipCount, setClipCount] = useState<number>(4);
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState<number>(0);
  const [genElapsedSec, setGenElapsedSec] = useState<number>(0);
  const [genStageLabel, setGenStageLabel] = useState<string>('');
  const [genSourceLabel, setGenSourceLabel] = useState<string>('');
  const [liveClipsCounter, setLiveClipsCounter] = useState<string>('');
  const liveServerActiveRef = useRef(false);
  const [useAutoFaceUpload, setUseAutoFaceUpload] = useState(false);
  const [clipAspectRatio, setClipAspectRatio] = useState<'9:16' | '1:1'>('9:16');
  const [generatedClipAspect, setGeneratedClipAspect] = useState<'9:16' | '1:1'>('9:16');
  const [error, setError] = useState<string | null>(null);
  const [videoPickError, setVideoPickError] = useState<string | null>(null);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [lastResult, setLastResult] = useState<{
    scripts: ScriptDTO[];
    transcriptFound: boolean;
    sourcePlatform: VideoSourcePlatform;
    songMatched: boolean;
  } | null>(null);
  const [selectedReviewScriptId, setSelectedReviewScriptId] = useState<number | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilterTab>('todos');
  const [statusOverrides, setStatusOverrides] = useState<Record<number, ScriptStatus>>({});
  const [busyStatusId, setBusyStatusId] = useState<number | null>(null);
  const [generatedClipUrl, setGeneratedClipUrl] = useState<string | null>(null);
  const [loadingGeneratedClip, setLoadingGeneratedClip] = useState(false);
  const [convertingAspect, setConvertingAspect] = useState<'1:1' | '9:16' | null>(null);
  const [showSubStudio, setShowSubStudio] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceVideoInputRef = useRef<HTMLInputElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const generateAbortRef = useRef<AbortController | null>(null);
  const channelBadgesState = useChannelBadgesState();

  useEffect(() => {
    return () => {
      generateAbortRef.current?.abort();
    };
  }, []);

  // Merge latest server scripts with any freshly generated / status-toggled entries
  const poolScripts = useMemo(() => {
    const map = new Map<number, ScriptDTO>();
    for (const s of lastResult?.scripts ?? []) {
      map.set(s.id, s);
    }
    for (const s of scripts) {
      if (!map.has(s.id)) {
        map.set(s.id, s);
      } else if (s.hasClipVideo && !map.get(s.id)!.hasClipVideo) {
        map.set(s.id, s);
      }
    }
    return Array.from(map.values())
      .map((s) => (statusOverrides[s.id] ? { ...s, status: statusOverrides[s.id] } : s))
      .sort((a, b) => b.id - a.id);
  }, [lastResult?.scripts, scripts, statusOverrides]);

  const filteredReviewScripts = useMemo(() => {
    if (reviewFilter === 'todos') return poolScripts;
    return poolScripts.filter((s) => s.status === reviewFilter);
  }, [poolScripts, reviewFilter]);

  const activePreviewScript = useMemo(() => {
    if (selectedReviewScriptId) {
      const match = filteredReviewScripts.find((s) => s.id === selectedReviewScriptId);
      if (match) return match;
      const inAll = poolScripts.find((s) => s.id === selectedReviewScriptId);
      if (inAll && reviewFilter === 'todos') return inAll;
    }
    return filteredReviewScripts[0] ?? null;
  }, [filteredReviewScripts, poolScripts, reviewFilter, selectedReviewScriptId]);

  const reviewCounts = useMemo(
    () => ({
      todos: poolScripts.length,
      in_review: poolScripts.filter((s) => s.status === 'in_review').length,
      approved: poolScripts.filter((s) => s.status === 'approved').length,
      discarded: poolScripts.filter((s) => s.status === 'discarded').length,
    }),
    [poolScripts],
  );

  // Live 1% -> 96% progress ticker & elapsed clock in Step 2
  useEffect(() => {
    if (!generating) return;
    setGenProgress(1);
    setGenElapsedSec(0);
    setGenStageLabel(
      sourceMode === 'upload'
        ? 'Subiendo vídeo y extrayendo audio en la nube...'
        : 'Conectando con el vídeo en la nube y leyendo contenido...',
    );

    const startedAt = Date.now();
    const countForEstimate = Math.min(clipCount, sourceMode === 'upload' ? 5 : 10);
    const expectedMs =
      sourceMode === 'upload'
        ? 18_000 + countForEstimate * 10_000
        : 9_000 + countForEstimate * 2_200;

    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setGenElapsedSec(Math.floor(elapsed / 1000));
      // Do NOT overwrite real server progress messages when async job polling is active
      if (liveServerActiveRef.current) return;

      const ratio = elapsed / expectedMs;
      const eased = 1 - Math.exp(-2.6 * ratio);
      const nextPct = Math.max(1, Math.min(96, Math.round(1 + eased * 95)));
      setGenProgress((prev) => (nextPct > prev ? nextPct : prev));

      if (sourceMode === 'upload') {
        if (nextPct < 28) {
          setGenStageLabel('Subiendo vídeo y transcribiendo audio palabra por palabra...');
        } else if (nextPct < 55) {
          setGenStageLabel('IA detectando los mejores momentos virales...');
        } else if (nextPct < 85) {
          setGenStageLabel(
            `Cortando clips ${clipAspectRatio} y quemando subtítulos con FFmpeg...`,
          );
        } else {
          setGenStageLabel(`Finalizando archivos MP4 ${clipAspectRatio}...`);
        }
      } else {
        if (nextPct < 30) {
          setGenStageLabel('Analizando vídeo, audio y transcripción en servidor...');
        } else if (nextPct < 65) {
          setGenStageLabel('Detectando tramos virales exactos y ritmo del clip...');
        } else if (nextPct < 88) {
          setGenStageLabel('Creando guiones, subtítulos y puntuación 1–100...');
        } else {
          setGenStageLabel('Guardando clips listos para revisar y publicar...');
        }
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [generating, sourceMode, clipCount, clipAspectRatio]);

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

  const handlePickGeneratorVideo = (file: File | null) => {
    const err = clipMedia.pickVideoFile(file);
    setVideoPickError(err);
    if (!err && file) {
      setVideoCurrentTime(0);
      setVideoPlaying(false);
    }
  };

  const handlePickSourceVideoFile = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const validExt =
      lower.endsWith('.mp4') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.m4v') ||
      lower.endsWith('.mkv') ||
      lower.endsWith('.avi') ||
      lower.endsWith('.flv');
    const validMime = file.type.startsWith('video/');
    if (!validExt && !validMime) {
      setError('Formato no soportado. Sube un vídeo .mp4, .mov, .webm, .m4v o .mkv.');
      return;
    }
    setError(null);
    setGenProgress(0);
    setGenStageLabel('');
    setSourceVideoFile(file);
  };

  const handleSeekGeneratorVideo = (seconds: number) => {
    if (!videoElRef.current) return;
    const nextTime = Math.max(0, seconds);
    videoElRef.current.currentTime = nextTime;
    setVideoCurrentTime(nextTime);
    void videoElRef.current.play().catch(() => {});
  };

  const detectedSource = useMemo(() => detectClientVideoSource(sourceUrl), [sourceUrl]);
  const detectedSongId = useMemo(() => previewYouTubeId(songYoutubeUrl), [songYoutubeUrl]);

  const maxClipCount = sourceMode === 'upload' ? 5 : 10;
  const effectiveClipCount = Math.min(clipCount, maxClipCount);
  const estimatedWords = Math.round(clipDurationSeconds * 2.45);
  const durationPercent = ((clipDurationSeconds - 20) / (120 - 20)) * 100;
  const countPercent =
    maxClipCount > 1 ? ((effectiveClipCount - 1) / (maxClipCount - 1)) * 100 : 100;

  const buildCombinedExtraContext = (): string | undefined => {
    const parts: string[] = [];
    if (segmentScope === '30') {
      parts.push('Analiza únicamente los primeros 30 minutos del vídeo (0:00 a 30:00).');
    } else if (segmentScope === '60') {
      parts.push('Analiza únicamente la primera hora del vídeo (0:00 a 60:00).');
    } else if (segmentScope === '120') {
      parts.push('Analiza únicamente las primeras 2 horas del vídeo (0:00 a 120:00).');
    } else if (segmentScope === 'custom') {
      const fromMin = Math.max(0, Number(customStartMin) || 0);
      const toMin = Math.max(fromMin + 1, Number(customEndMin) || fromMin + 30);
      parts.push(
        `Analiza únicamente el tramo comprendido entre el minuto ${fromMin} y el minuto ${toMin}.`,
      );
    }
    if (extraContext.trim()) {
      parts.push(extraContext.trim());
    }
    return parts.length > 0 ? parts.join(' ').slice(0, 1150) : undefined;
  };

  const handleCancelGenerate = () => {
    generateAbortRef.current?.abort();
    generateAbortRef.current = null;
    setGenerating(false);
    setGenProgress(0);
    setGenStageLabel('');
    setError('Generación cancelada. Ya puedes elegir otro vídeo o ajustar opciones.');
  };

  const handleUpdateScriptStatus = async (
    scriptId: number,
    nextStatus: ScriptStatus,
  ): Promise<boolean> => {
    setBusyStatusId(scriptId);
    setError(null);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/${scriptId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo actualizar el estado del clip.');
      }
      setStatusOverrides((prev) => ({ ...prev, [scriptId]: nextStatus }));
      onScriptsChanged();
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error actualizando el estado del clip.',
      );
      return false;
    } finally {
      setBusyStatusId(null);
    }
  };

  const handleDirectGoToPublish = async (script: ScriptDTO) => {
    if (script.status === 'in_review' || script.status === 'discarded') {
      const ok = await handleUpdateScriptStatus(script.id, 'approved');
      if (!ok) return;
    }
    onGoToPublish(script.id);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;
    setError(null);

    const combinedContext = buildCombinedExtraContext();

    if (sourceMode === 'upload') {
      if (!sourceVideoFile) {
        setError(
          `Sube primero tu vídeo (.mp4 o .mov) para cortar los clips ${clipAspectRatio}.`,
        );
        return;
      }

      generateAbortRef.current?.abort();
      const controller = new AbortController();
      generateAbortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 300_000);

      setGenSourceLabel(sourceVideoFile.name);
      setStep(2);
      setGenProgress(1);
      setGenStageLabel('Subiendo vídeo y extrayendo audio en la nube...');
      setGenerating(true);
      try {
        const formData = new FormData();
        formData.append('video', sourceVideoFile);
        formData.append('formatTone', formatTone);
        formData.append('clipDurationSeconds', String(clipDurationSeconds));
        formData.append('clipCount', String(effectiveClipCount));
        formData.append('subtitleStyle', clipMedia.subtitleStyle);
        formData.append('aspectRatio', clipAspectRatio);
        formData.append('useAutoFace', useAutoFaceUpload ? 'true' : 'false');
        if (channelBadgesState.activeBadges.length > 0) {
          formData.append(
            'channelBadges',
            JSON.stringify(channelBadgesState.activeBadges),
          );
        }
        if (combinedContext) {
          formData.append('extraContext', combinedContext);
        }

        const res = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/generate-from-video`,
          {
            method: 'POST',
            body: formData,
            signal: controller.signal,
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          scripts?: ScriptDTO[];
          script?: ScriptDTO;
          transcriptFound?: boolean;
          sourcePlatform?: VideoSourcePlatform;
          error?: string;
        };

        const createdList =
          data.scripts && data.scripts.length > 0
            ? data.scripts
            : data.script
              ? [data.script]
              : [];

        if (!res.ok || createdList.length === 0) {
          throw new Error(
            data.error ||
              `No se pudieron cortar los clips ${clipAspectRatio} de tu vídeo.`,
          );
        }

        setGenProgress(100);
        setGenStageLabel(`¡${createdList.length} clips ${clipAspectRatio} listos!`);
        setGeneratedClipAspect(clipAspectRatio);
        setLastResult({
          scripts: createdList,
          transcriptFound: Boolean(data.transcriptFound),
          sourcePlatform: 'upload',
          songMatched: false,
        });
        setReviewFilter('todos');
        setSelectedReviewScriptId(createdList[0].id);
        onScriptsCreated(createdList);
        setExtraContext('');
        setStep(3);
      } catch (err) {
        setGenProgress(0);
        setGenStageLabel('');
        if (controller.signal.aborted) {
          setError(
            'El proceso tardó demasiado o fue cancelado. Prueba de nuevo o reduce el número de clips.',
          );
        } else {
          setError(
            err instanceof Error
              ? err.message
              : 'Error inesperado al cortar los clips del vídeo.',
          );
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (generateAbortRef.current === controller) {
          generateAbortRef.current = null;
        }
        setGenerating(false);
      }
      return;
    }

    if (!detectedSource) {
      setError(
        'Pega un enlace válido de YouTube, Twitch (VOD, clip o canal) o Kick (VOD, clip o canal).',
      );
      return;
    }

    if (songYoutubeUrl.trim() && !detectedSongId) {
      setError(
        'El enlace de la canción debe ser una URL válida de YouTube.',
      );
      return;
    }

    generateAbortRef.current?.abort();
    const controller = new AbortController();
    generateAbortRef.current = controller;
    // Generous 15-minute ceiling — polling keeps connection alive so it never dies at 3 min
    const timeoutId = window.setTimeout(() => controller.abort(), 900_000);

    liveServerActiveRef.current = true;
    setLiveClipsCounter('');
    setGenSourceLabel(`${detectedSource.kindLabel} · ${detectedSource.identifier}`);
    setStep(2);
    setGenProgress(3);
    setGenStageLabel('Iniciando análisis del enlace en el servidor...');
    setGenerating(true);
    try {
      const startRes = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/generate`,
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            async: true,
            sourceUrl: sourceUrl.trim(),
            songYoutubeUrl: songYoutubeUrl.trim() || undefined,
            extraContext: combinedContext,
            formatTone,
            clipDurationSeconds,
            clipCount: effectiveClipCount,
            subtitleStyle: clipMedia.subtitleStyle,
            aspectRatio: clipAspectRatio,
            channelBadges:
              channelBadgesState.activeBadges.length > 0
                ? channelBadgesState.activeBadges
                : undefined,
          }),
        },
      );
      const startData = (await startRes.json().catch(() => ({}))) as {
        jobId?: string;
        error?: string;
      };
      if (!startRes.ok || !startData.jobId) {
        throw new Error(startData.error || 'No se pudo iniciar la generación de clips.');
      }

      const jobId = startData.jobId;
      let finalPayload: {
        scripts?: ScriptDTO[];
        transcriptFound?: boolean;
        sourcePlatform?: VideoSourcePlatform;
        songMatched?: boolean;
        externalApiConfigured?: boolean;
        mp4GeneratedCount?: number;
        clipRenderError?: string | null;
      } | null = null;

      let lastPushedSig = '';
      while (!controller.signal.aborted) {
        await new Promise<void>((resolve, reject) => {
          const t = window.setTimeout(resolve, 1000);
          controller.signal.addEventListener(
            'abort',
            () => {
              window.clearTimeout(t);
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        });

        const pollRes = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/generate-progress/${encodeURIComponent(jobId)}`,
          { signal: controller.signal },
        );
        if (!pollRes.ok) continue;
        const p = (await pollRes.json().catch(() => null)) as {
          status?: 'running' | 'done' | 'error';
          percent?: number;
          label?: string;
          clipsCompleted?: number;
          totalClips?: number;
          scripts?: ScriptDTO[];
          mp4GeneratedCount?: number;
          transcriptFound?: boolean;
          sourcePlatform?: VideoSourcePlatform;
          songMatched?: boolean;
          externalApiConfigured?: boolean;
          clipRenderError?: string | null;
          error?: string | null;
        } | null;
        if (!p) continue;

        if (typeof p.percent === 'number') {
          setGenProgress(Math.max(3, Math.min(100, Math.round(p.percent))));
        }
        if (typeof p.label === 'string' && p.label.trim()) {
          setGenStageLabel(p.label.trim());
        }
        if (typeof p.totalClips === 'number' && p.totalClips > 0) {
          setLiveClipsCounter(`${p.clipsCompleted ?? 0}/${p.totalClips}`);
        }
        if (Array.isArray(p.scripts) && p.scripts.length > 0) {
          const sig = p.scripts
            .map((s) => `${s.id}:${s.hasClipVideo ? 1 : 0}`)
            .join(',');
          if (sig !== lastPushedSig) {
            lastPushedSig = sig;
            onScriptsCreated(p.scripts);
          }
        }

        if (p.status === 'error') {
          throw new Error(p.error || p.label || 'No se pudieron generar los clips.');
        }
        if (p.status === 'done') {
          finalPayload = p;
          break;
        }
      }

      const createdList = finalPayload?.scripts ?? [];
      if (!finalPayload || createdList.length === 0) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        throw new Error('No se pudieron generar los clips.');
      }

      if (finalPayload.clipRenderError) {
        setError(finalPayload.clipRenderError);
      } else if (
        !finalPayload.externalApiConfigured &&
        !(finalPayload.mp4GeneratedCount && finalPayload.mp4GeneratedCount > 0)
      ) {
        setError(
          'Se crearon los guiones (título, descripción y hashtags), pero 0 MP4: este servidor no tiene configurada una API de descarga (APIFY_API_TOKEN, COBALT_API_URL o CLIP_DOWNLOADER_API_URL) ni yt-dlp. Para generar el MP4 directo con FFmpeg aquí, sube el vídeo en «Subir vídeo (.mp4 / .mov) y cortar directo».',
        );
      }

      setGenProgress(100);
      setGenStageLabel(
        finalPayload.mp4GeneratedCount && finalPayload.mp4GeneratedCount > 0
          ? `¡${createdList.length} clips con MP4 listo para revisar y descargar!`
          : `Guiones creados (${createdList.length}) · 0 MP4 generados`,
      );
      setGeneratedClipAspect(clipAspectRatio);
      setLastResult({
        scripts: createdList,
        transcriptFound: Boolean(finalPayload.transcriptFound),
        sourcePlatform: finalPayload.sourcePlatform ?? detectedSource.platform,
        songMatched: Boolean(finalPayload.songMatched),
      });
      setReviewFilter('todos');
      setSelectedReviewScriptId(createdList[0].id);
      onScriptsCreated(createdList);
      setSourceUrl('');
      setSongYoutubeUrl('');
      setExtraContext('');
      setStep(3);
    } catch (err) {
      setGenProgress(0);
      setGenStageLabel('');
      if (controller.signal.aborted) {
        setError('Proceso cancelado. Si algún clip ya terminó, lo verás en Revisión.');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Error inesperado al generar los guiones.',
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      liveServerActiveRef.current = false;
      setLiveClipsCounter('');
      if (generateAbortRef.current === controller) {
        generateAbortRef.current = null;
      }
      setGenerating(false);
    }
  };

  useEffect(() => {
    if (!activePreviewScript?.hasClipVideo) {
      setGeneratedClipUrl(null);
      setLoadingGeneratedClip(false);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    setLoadingGeneratedClip(true);
    void (async () => {
      try {
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/${activePreviewScript.id}/clip-video`,
        );
        if (!res.ok) throw new Error('No se pudo cargar el clip.');
        const rawBlob = await res.blob();
        const blob =
          rawBlob.type === 'video/mp4'
            ? rawBlob
            : new Blob([rawBlob], { type: 'video/mp4' });
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setGeneratedClipUrl(objectUrl);
      } catch {
        if (active) setGeneratedClipUrl(null);
      } finally {
        if (active) setLoadingGeneratedClip(false);
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [workspaceId, activePreviewScript?.id, activePreviewScript?.hasClipVideo]);

  const handleConvertActiveClipAspect = async (targetAspect: '1:1' | '9:16') => {
    if (!activePreviewScript?.hasClipVideo || convertingAspect) return;
    setConvertingAspect(targetAspect);
    setError(null);
    try {
      const sourceRes = generatedClipUrl
        ? await fetch(generatedClipUrl)
        : await authFetch(
            `/api/workspaces/${workspaceId}/scripts/${activePreviewScript.id}/clip-video`,
          );
      if (!sourceRes.ok) {
        throw new Error('No se pudo leer el clip actual para convertirlo.');
      }
      const sourceBlob = await sourceRes.blob();
      const baseName =
        activePreviewScript.viralTitle
          .slice(0, 36)
          .replace(/[^a-zA-Z0-9]+/g, '_') || 'clip';

      const formData = new FormData();
      formData.append('video', sourceBlob, `${baseName}.mp4`);
      formData.append('filename', `${baseName}_${targetAspect === '1:1' ? '1x1' : '9x16'}.mp4`);
      formData.append('aspectRatio', targetAspect);
      formData.append('autoCrop', '1');
      formData.append('workspaceId', String(workspaceId));
      formData.append('scriptId', String(activePreviewScript.id));

      const res = await authFetch('/api/clips/convert-to-mp4', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          data.error ||
            `No se pudo convertir el clip a ${targetAspect === '1:1' ? '1:1 sobre 9:16' : '9:16'}.`,
        );
      }
      const rawConvertedBlob = await res.blob();
      const convertedBlob =
        rawConvertedBlob.type === 'video/mp4'
          ? rawConvertedBlob
          : new Blob([rawConvertedBlob], { type: 'video/mp4' });
      const nextUrl = URL.createObjectURL(convertedBlob);
      setGeneratedClipUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setGeneratedClipAspect(targetAspect);
      onScriptsChanged();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error inesperado al convertir el formato del clip.',
      );
    } finally {
      setConvertingAspect(null);
    }
  };

  const activeScoreStyle = activePreviewScript
    ? getViralScoreStyle(activePreviewScript.viralScore)
    : null;

  const activeStatusMeta = activePreviewScript
    ? getStatusBadgeMeta(activePreviewScript.status)
    : null;

  const activeSubStyleMeta =
    ORIGINAL_SUBTITLE_LABELS.find((s) => s.id === clipMedia.subtitleStyle) ??
    ORIGINAL_SUBTITLE_LABELS[0];

  return (
    <div className="space-y-6">
      {/* Header + 3-step Fábrica de Clips Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Fábrica de Scripts y Clips
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            100% web y móvil (sin encender el PC) ·{' '}
            <span className="text-zinc-200 font-medium">{workspaceName}</span>
          </p>
        </div>

        {/* 3-Step Stepper */}
        <nav
          aria-label="Pasos del generador"
          className="inline-flex items-center gap-1 sm:gap-2 p-1 rounded-xl bg-[#111115] border border-zinc-800 self-start lg:self-auto"
        >
          {(
            [
              { id: 1 as const, label: 'Elige fuente' },
              { id: 2 as const, label: 'Genera clips' },
              { id: 3 as const, label: `Revisa (${poolScripts.length})` },
            ]
          ).map((item, idx) => {
            const active = step === item.id;
            const disabled = item.id === 2 && !generating && genProgress === 0 && !error;
            return (
              <React.Fragment key={item.id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setStep(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${
                    active
                      ? 'bg-[#f97316] text-zinc-950'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-zinc-800/70'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full inline-flex items-center justify-center font-mono text-[10px] font-bold ${
                      active ? 'bg-zinc-950/20 text-zinc-950' : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    {item.id}
                  </span>
                  <span>{item.label}</span>
                </button>
                {idx < 2 && <span className="w-3 h-px bg-zinc-700/80 shrink-0" />}
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      {/* Live top status strip — always visible while generating so user sees exact current step */}
      {generating && (
        <div
          role="status"
          aria-live="polite"
          className="sticky top-2 z-30 rounded-xl bg-[#111115]/95 backdrop-blur border border-orange-500/45 px-4 py-3 shadow-lg space-y-2"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="w-4 h-4 text-orange-400 animate-spin shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">
                  {genStageLabel || 'Procesando en el servidor...'}
                </p>
                {genSourceLabel && (
                  <p className="text-[11px] text-zinc-400 truncate">
                    {genSourceLabel}
                    {liveClipsCounter ? ` · Clips: ${liveClipsCounter}` : ''}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono text-xs tabular-nums text-orange-400 font-bold">
                {genProgress}%
              </span>
              <span className="font-mono text-xs tabular-nums text-zinc-400">
                {formatTimestampMmSs(genElapsedSec)}
              </span>
              <button
                type="button"
                onClick={handleCancelGenerate}
                className="px-2.5 py-1 rounded-md bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-200 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-sm bg-zinc-900 overflow-hidden">
            <div
              className="h-full bg-[#f97316] transition-[width] duration-300 ease-out"
              style={{ width: `${Math.max(4, genProgress)}%` }}
            />
          </div>
        </div>
      )}

      {/* STEP 1: ELIGE FUENTE & OPCIONES */}
      {step === 1 && (
        <div className="space-y-6">
          <form
            onSubmit={handleGenerate}
            className="rounded-xl bg-[#111115] border border-zinc-800/90 p-5 sm:p-7 space-y-6"
          >
            {/* Source Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2 p-1 rounded-xl bg-[#0b0b0e] border border-zinc-800/90">
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  setSourceMode('url');
                  setError(null);
                }}
                className={`flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  sourceMode === 'url'
                    ? 'bg-[#1f1f28] text-orange-300 border border-orange-500/40'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Link2 className="w-4 h-4 shrink-0" />
                <span>Desde enlace (YouTube / Twitch / Kick)</span>
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  setSourceMode('upload');
                  setClipCount((c) => Math.min(5, c));
                  setError(null);
                }}
                className={`flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  sourceMode === 'upload'
                    ? 'bg-[#1f1f28] text-orange-300 border border-orange-500/40'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Scissors className="w-4 h-4 shrink-0" />
                <span>Subir vídeo (.mp4 / .mov) y cortar directo</span>
              </button>
            </div>

            {sourceMode === 'upload' ? (
              <div className="space-y-4">
                <input
                  ref={sourceVideoInputRef}
                  type="file"
                  accept=".mp4,.mov,.webm,.m4v,.mkv,.avi,.flv,video/*"
                  onChange={(e) => {
                    handlePickSourceVideoFile(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {sourceVideoFile ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#0b0b0e] border border-orange-500/40">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-orange-500/15 border border-orange-500/35 flex items-center justify-center shrink-0">
                        <Film className="w-5 h-5 text-orange-400" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-zinc-100 truncate">
                          {sourceVideoFile.name}
                        </p>
                        <p className="text-xs font-mono text-zinc-400 mt-0.5">
                          {(sourceVideoFile.size / (1024 * 1024)).toFixed(2)} MB · Se cortará en{' '}
                          {clipAspectRatio} con FFmpeg en la nube
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={generating}
                        onClick={() => sourceVideoInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                      >
                        Cambiar
                      </button>
                      <button
                        type="button"
                        disabled={generating}
                        onClick={() => setSourceVideoFile(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-400 cursor-pointer"
                      >
                        Quitar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      handlePickSourceVideoFile(e.dataTransfer.files?.[0] ?? null);
                    }}
                    onClick={() => sourceVideoInputRef.current?.click()}
                    className="rounded-xl border border-dashed border-zinc-700 hover:border-orange-500/70 bg-[#0b0b0e] p-7 text-center space-y-2 transition-colors cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#16161c] border border-zinc-800 flex items-center justify-center mx-auto">
                      <Scissors className="w-5 h-5 text-orange-400" />
                    </div>
                    <p className="text-sm font-medium text-zinc-200">
                      Sube tu vídeo largo o grabación de móvil (.mp4, .mov, .webm, .mkv)
                    </p>
                    <p className="text-xs text-zinc-500">
                      Procesado 100% en la nube con FFmpeg: recorta los mejores momentos en {clipAspectRatio} y quema el estilo de subtítulos que elijas
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">
                      Auto-cara IA en estos clips (opcional)
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Actívalo solo cuando quieras seguimiento facial automático para ahorrar cuota.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setUseAutoFaceUpload((v) => !v)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer shrink-0 ${
                      useAutoFaceUpload
                        ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                        : 'bg-[#0b0b0e] border-zinc-700 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {useAutoFaceUpload ? 'Activado' : 'Desactivado'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="source-url-input"
                      className="block text-sm font-medium text-zinc-200"
                    >
                      Pega el enlace del vídeo o directo (YouTube, Twitch o Kick)
                    </label>
                    <div className="flex items-center gap-2 text-[11px] font-medium">
                      <span className="text-red-400">YouTube</span>
                      <span className="text-zinc-700">·</span>
                      <span className="text-purple-400">Twitch</span>
                      <span className="text-zinc-700">·</span>
                      <span className="text-lime-400">Kick</span>
                    </div>
                  </div>
                  <div className="relative">
                    <Link2 className="w-5 h-5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="source-url-input"
                      type="url"
                      value={sourceUrl}
                      onChange={(e) => setSourceUrl(e.target.value)}
                      placeholder="https://youtube.com/watch?v=... · https://twitch.tv/videos/... · https://kick.com/..."
                      disabled={generating}
                      className="w-full pl-11 pr-4 py-3 rounded-lg bg-[#0b0b0e] border border-zinc-800 hover:border-zinc-700 focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500 text-sm text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>
                  {detectedSource && (
                    <div className="flex items-center gap-3 pt-1">
                      {detectedSource.youtubeId ? (
                        <img
                          src={`https://i.ytimg.com/vi/${detectedSource.youtubeId}/mqdefault.jpg`}
                          alt="Miniatura detectada"
                          referrerPolicy="no-referrer"
                          className="w-24 h-14 rounded object-cover border border-zinc-800 shrink-0"
                        />
                      ) : (
                        <div
                          className={`w-24 h-14 rounded border flex flex-col items-center justify-center shrink-0 ${SOURCE_PLATFORM_META[detectedSource.platform].accentBg} ${SOURCE_PLATFORM_META[detectedSource.platform].accentBorder}`}
                        >
                          <Tv className={`w-4 h-4 ${SOURCE_PLATFORM_META[detectedSource.platform].accentText}`} />
                          <span className={`text-[11px] font-semibold mt-0.5 ${SOURCE_PLATFORM_META[detectedSource.platform].accentText}`}>
                            {SOURCE_PLATFORM_META[detectedSource.platform].label}
                          </span>
                        </div>
                      )}
                      <div className="text-xs text-zinc-400 min-w-0">
                        <p className="text-zinc-200 font-medium">
                          {detectedSource.kindLabel} listo para analizar en la nube
                        </p>
                        <p className="font-mono text-zinc-500 mt-0.5 truncate">
                          {detectedSource.identifier}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Optional Song Sync */}
                <div className="pt-3 border-t border-zinc-800/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="song-youtube-input"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300"
                    >
                      <Music className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                      <span>Canción para sincronizar ritmo (opcional)</span>
                    </label>
                    {songYoutubeUrl.trim() && (
                      <button
                        type="button"
                        onClick={() => setSongYoutubeUrl('')}
                        className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                  <input
                    id="song-youtube-input"
                    type="url"
                    value={songYoutubeUrl}
                    onChange={(e) => setSongYoutubeUrl(e.target.value)}
                    placeholder="Enlace opcional de canción de YouTube..."
                    disabled={generating}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#0b0b0e] border border-zinc-800 hover:border-zinc-700 focus:border-orange-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                  />
                  {detectedSongId && (
                    <p className="text-[11px] text-emerald-400">
                      Canción detectada para sincronizar cada clip con distintas partes del tema.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Fábrica Options Grid: Clips / Duración / Qué parte analizar */}
            <div className="pt-5 border-t border-zinc-800/80 grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left: Clip count + Duration */}
              <div className="space-y-5">
                <div className="space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="clip-count-slider"
                      className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200"
                    >
                      <Layers className="w-4 h-4 text-orange-400 shrink-0" />
                      <span>Número de clips</span>
                    </label>
                    <span className="font-mono tabular-nums text-base font-semibold text-orange-400">
                      {effectiveClipCount}
                    </span>
                  </div>
                  <div className="relative pt-1">
                    <div className="relative h-2 rounded-full bg-zinc-800 overflow-hidden pointer-events-none">
                      <div
                        className="h-full bg-[#f97316]"
                        style={{ width: `${countPercent}%` }}
                      />
                    </div>
                    <input
                      id="clip-count-slider"
                      type="range"
                      min={1}
                      max={maxClipCount}
                      step={1}
                      value={effectiveClipCount}
                      disabled={generating}
                      onChange={(e) => setClipCount(Number(e.target.value))}
                      className="w-full -mt-2.5 h-5 appearance-none bg-transparent accent-[#f97316] cursor-pointer relative z-10 disabled:opacity-50"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="clip-duration-slider"
                      className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200"
                    >
                      <Clock className="w-4 h-4 text-orange-400 shrink-0" />
                      <span>Duración de cada clip</span>
                    </label>
                    <span className="font-mono tabular-nums text-sm font-semibold text-orange-400">
                      {formatClipDuration(clipDurationSeconds)}{' '}
                      <span className="text-[11px] text-zinc-500 font-normal">
                        (~{estimatedWords} pal.)
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_DURATION_CHIPS.map((chip) => {
                      const active = clipDurationSeconds === chip.seconds;
                      return (
                        <button
                          key={chip.seconds}
                          type="button"
                          disabled={generating}
                          onClick={() => setClipDurationSeconds(chip.seconds)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#f97316] border-[#f97316] text-zinc-950'
                              : 'bg-[#0b0b0e] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="relative pt-1">
                    <div className="relative h-1.5 rounded-full bg-zinc-800 overflow-hidden pointer-events-none">
                      <div
                        className="h-full bg-[#f97316]"
                        style={{ width: `${durationPercent}%` }}
                      />
                    </div>
                    <input
                      id="clip-duration-slider"
                      type="range"
                      min={20}
                      max={120}
                      step={5}
                      value={clipDurationSeconds}
                      disabled={generating}
                      onChange={(e) => setClipDurationSeconds(Number(e.target.value))}
                      className="w-full -mt-2 h-4 appearance-none bg-transparent accent-[#f97316] cursor-pointer relative z-10 disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>

              {/* Right: Segment scope + Aspect ratio + Notes */}
              <div className="space-y-5">
                <div className="space-y-2">
                  <span className="block text-sm font-medium text-zinc-200">
                    ¿Qué parte analizar?
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SEGMENT_SCOPE_OPTIONS.map((opt) => {
                      const active = segmentScope === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={generating}
                          onClick={() => setSegmentScope(opt.id)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                              : 'bg-[#0b0b0e] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {segmentScope === 'custom' && (
                    <div className="flex items-center gap-2 pt-1 text-xs text-zinc-400">
                      <span>Del minuto</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={customStartMin}
                        onChange={(e) => setCustomStartMin(e.target.value)}
                        className="w-20 px-2.5 py-1.5 rounded-lg bg-[#0b0b0e] border border-zinc-700 font-mono text-zinc-100 focus:border-orange-500 focus:outline-none"
                      />
                      <span>al</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={customEndMin}
                        onChange={(e) => setCustomEndMin(e.target.value)}
                        className="w-20 px-2.5 py-1.5 rounded-lg bg-[#0b0b0e] border border-zinc-700 font-mono text-zinc-100 focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="block text-sm font-medium text-zinc-200">
                    Formato del vídeo
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: '9:16' as const, label: '9:16 Vertical', sub: 'TikTok / Reels / Shorts' },
                        { id: '1:1' as const, label: '1:1 sobre 9:16', sub: 'Cuadrado centrado sobre fondo 9:16' },
                      ]
                    ).map((opt) => {
                      const active = clipAspectRatio === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={generating}
                          onClick={() => setClipAspectRatio(opt.id)}
                          className={`px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-orange-500/12 border-orange-500/70 text-zinc-50'
                              : 'bg-[#0b0b0e] border-zinc-800 text-zinc-400 hover:border-zinc-700'
                          }`}
                        >
                          <p className={`text-xs font-mono font-semibold ${active ? 'text-orange-400' : 'text-zinc-200'}`}>
                            {opt.label}
                          </p>
                          <p className="text-[11px] text-zinc-500 mt-0.5">{opt.sub}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="extra-context-input"
                    className="block text-xs font-medium text-zinc-400"
                  >
                    Qué momentos buscar (opcional)
                  </label>
                  <input
                    id="extra-context-input"
                    type="text"
                    maxLength={400}
                    value={extraContext}
                    onChange={(e) => setExtraContext(e.target.value)}
                    placeholder="Ej. gritos, jugadas épicas, frases polémicas, humor..."
                    disabled={generating}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#0b0b0e] border border-zinc-800 hover:border-zinc-700 focus:border-orange-500 focus:outline-none text-xs text-zinc-200 placeholder:text-zinc-600"
                  />
                </div>
              </div>
            </div>

            {/* ORIGINAL 9 ANIMATED SUBTITLE STYLES (available in BOTH link & upload mode) */}
            <div className="pt-5 border-t border-zinc-800/80 space-y-3">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200">
                  <Captions className="w-4 h-4 text-orange-400 shrink-0" />
                  <span>Estilo de subtítulos</span>
                </span>
                <p className="text-[11px] text-zinc-500">
                  Seleccionado:{' '}
                  <span className="text-orange-300 font-semibold">{activeSubStyleMeta.label}</span>
                  {' · '}Se generan y queman con la misma fuente al crear el clip (ya listos en Revisión).
                </p>
              </div>
              <SubtitleStylePickerGrid
                subtitleStyle={clipMedia.subtitleStyle}
                onSelectStyle={clipMedia.selectSubtitleStyle}
                disabled={generating}
                showNoneButton
              />
            </div>

            {/* Tone Selector */}
            <div className="pt-5 border-t border-zinc-800/80 space-y-2.5">
              <span className="block text-sm font-medium text-zinc-200">
                Tono del guion
              </span>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {FORMAT_OPTIONS.map((opt) => {
                  const active = formatTone === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={generating}
                      onClick={() => setFormatTone(opt.id)}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-orange-500/12 border-orange-500/70 text-zinc-50'
                          : 'bg-[#0b0b0e] border-zinc-800 hover:border-zinc-700 text-zinc-300'
                      }`}
                    >
                      <p className={`text-xs font-semibold ${active ? 'text-orange-400' : 'text-zinc-100'}`}>
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-zinc-500 mt-0.5">{opt.subtitle}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Channel Badges */}
            <div className="pt-5 border-t border-zinc-800/80">
              <ChannelBadgesEditor disabled={generating} />
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-zinc-800/80">
              <p className="text-xs text-zinc-500 font-mono tabular-nums">
                {effectiveClipCount} {effectiveClipCount === 1 ? 'clip' : 'clips'} ·{' '}
                {formatClipDuration(clipDurationSeconds)} c/u · {clipAspectRatio} ·{' '}
                {activeSubStyleMeta.label}
              </p>
              <button
                type="submit"
                disabled={
                  generating ||
                  (sourceMode === 'url' ? !sourceUrl.trim() : !sourceVideoFile)
                }
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {sourceMode === 'upload'
                    ? `Cortar ${effectiveClipCount} ${effectiveClipCount === 1 ? 'clip' : 'clips'} ${clipAspectRatio}`
                    : `Generar ${effectiveClipCount} ${effectiveClipCount === 1 ? 'clip' : 'clips'}`}
                </span>
              </button>
            </div>
          </form>

          {/* History of Clips */}
          {poolScripts.length > 0 && (
            <section className="rounded-xl bg-[#111115] border border-zinc-800/90 p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
                  <History className="w-4 h-4 text-orange-400" />
                  <span>Historial de clips ({poolScripts.length})</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="text-xs font-medium text-orange-400 hover:text-orange-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Ir a revisar todos</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {poolScripts.slice(0, 6).map((item) => {
                  const stMeta = getStatusBadgeMeta(item.status);
                  const sc = getViralScoreStyle(item.viralScore);
                  return (
                    <div
                      key={item.id}
                      className="rounded-lg bg-[#0b0b0e] border border-zinc-800 hover:border-zinc-700 p-3 flex flex-col justify-between gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReviewScriptId(item.id);
                          setReviewFilter('todos');
                          setStep(3);
                        }}
                        className="text-left space-y-1 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
                          <span className={`px-1.5 py-0.5 rounded border ${stMeta.cls}`}>
                            {stMeta.label}
                          </span>
                          <span className={`font-semibold ${sc.textClass}`}>
                            {item.viralScore}/100
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-zinc-100 line-clamp-2">
                          {item.viralTitle}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {SOURCE_PLATFORM_META[item.sourcePlatform].label} ·{' '}
                          {formatClipDuration(item.durationSeconds)}
                          {item.hasClipVideo ? ' · MP4 listo' : ''}
                        </p>
                      </button>
                      <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-800/70">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedReviewScriptId(item.id);
                            setReviewFilter('todos');
                            setStep(3);
                          }}
                          className="flex-1 py-1.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-200 cursor-pointer"
                        >
                          Revisar
                        </button>
                        <button
                          type="button"
                          disabled={busyStatusId === item.id}
                          onClick={() => void handleDirectGoToPublish(item)}
                          className="flex-1 py-1.5 rounded bg-[#f97316]/15 hover:bg-[#f97316]/25 border border-[#f97316]/45 text-[11px] font-semibold text-orange-300 inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          <span>Ir a Publicar</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* STEP 2: GENERA CLIPS */}
      {step === 2 && (
        <section className="rounded-xl bg-[#111115] border border-zinc-800/90 p-6 sm:p-10 space-y-6 max-w-2xl mx-auto">
          <div className="space-y-1.5">
            <p className="text-xs font-mono text-orange-400 uppercase tracking-wider">
              Procesando en la nube (sin PC)
            </p>
            <h2 className="font-display text-xl font-semibold text-zinc-50">
              {genSourceLabel || 'Preparando fuente...'}
            </h2>
            <p className="text-xs text-zinc-400">
              {genStageLabel || 'Analizando contenido y seleccionando los mejores clips...'}
            </p>
          </div>

          <div className="space-y-2">
            <div className="h-3 w-full rounded-sm bg-zinc-900 border border-zinc-800 overflow-hidden">
              <div
                className={`h-full transition-[width] duration-300 ease-out ${
                  genProgress === 100 && !generating ? 'bg-emerald-500' : 'bg-[#f97316]'
                }`}
                style={{ width: `${Math.max(generating ? 4 : 0, genProgress)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="text-orange-400 font-bold">{genProgress}%</span>
              <span className="text-zinc-400">{formatTimestampMmSs(genElapsedSec)}</span>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {generating ? (
              <button
                type="button"
                onClick={handleCancelGenerate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Cambiar fuente</span>
                </button>
                {poolScripts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                  >
                    <span>Ver clips</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* STEP 3: REVISA Y PUBLICA */}
      {step === 3 && (
        <section className="space-y-5">
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#111115] border border-zinc-800/90 p-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'todos' as const, label: `Todos (${reviewCounts.todos})` },
                  { id: 'in_review' as const, label: `Por revisar (${reviewCounts.in_review})` },
                  { id: 'approved' as const, label: `Aprobados (${reviewCounts.approved})` },
                  { id: 'discarded' as const, label: `Descartados (${reviewCounts.discarded})` },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReviewFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    reviewFilter === tab.id
                      ? 'bg-[#f97316] text-zinc-950'
                      : 'bg-[#0b0b0e] border border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Nuevo vídeo</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!activePreviewScript ? (
            <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-10 text-center space-y-3">
              <p className="text-sm text-zinc-300">
                No hay clips en este filtro todavía.
              </p>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Generar clips ahora</span>
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-5 sm:p-7 space-y-6">
              {/* Clip Strip */}
              {filteredReviewScripts.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {filteredReviewScripts.map((clip, idx) => {
                    const clipScoreTone = getViralScoreStyle(clip.viralScore);
                    const isActive = clip.id === activePreviewScript.id;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onClick={() => setSelectedReviewScriptId(clip.id)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2 ${
                          isActive
                            ? 'bg-[#1f1f28] text-zinc-100 border border-orange-500/60'
                            : 'bg-[#0b0b0e] text-zinc-400 border border-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        <span className="font-mono tabular-nums">Clip {idx + 1}</span>
                        <span className={`font-mono tabular-nums font-semibold ${clipScoreTone.textClass}`}>
                          {clip.viralScore}/100
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Title + Action Buttons (Approve, Discard, Review, Ir a Publicar!) */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {activeStatusMeta && (
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${activeStatusMeta.cls}`}>
                        {activeStatusMeta.label}
                      </span>
                    )}
                    <span className={`font-semibold ${SOURCE_PLATFORM_META[activePreviewScript.sourcePlatform].accentText}`}>
                      {SOURCE_PLATFORM_META[activePreviewScript.sourcePlatform].label}
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {formatClipDuration(activePreviewScript.durationSeconds)}
                    </span>
                    {typeof activePreviewScript.clipStartSec === 'number' &&
                      typeof activePreviewScript.clipEndSec === 'number' && (
                        <>
                          <span className="text-zinc-600">·</span>
                          <span className="font-mono tabular-nums text-orange-300">
                            Tramo {formatTimestampMmSs(activePreviewScript.clipStartSec)}–
                            {formatTimestampMmSs(activePreviewScript.clipEndSec)}
                          </span>
                        </>
                      )}
                  </div>
                  <h2 className="font-display text-xl font-semibold text-zinc-50">
                    {activePreviewScript.viralTitle}
                  </h2>
                  <p className="text-xs text-zinc-500 truncate">
                    Fuente: {activePreviewScript.sourceTitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activePreviewScript.status !== 'approved' &&
                    activePreviewScript.status !== 'published' && (
                      <button
                        type="button"
                        disabled={busyStatusId === activePreviewScript.id}
                        onClick={() =>
                          void handleUpdateScriptStatus(activePreviewScript.id, 'approved')
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Aprobar</span>
                      </button>
                    )}
                  {activePreviewScript.status !== 'discarded' &&
                    activePreviewScript.status !== 'published' && (
                      <button
                        type="button"
                        disabled={busyStatusId === activePreviewScript.id}
                        onClick={() =>
                          void handleUpdateScriptStatus(activePreviewScript.id, 'discarded')
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-400 hover:text-red-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Descartar</span>
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => onOpenInReview(activePreviewScript.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Editar guion</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyStatusId === activePreviewScript.id}
                    onClick={() => void handleDirectGoToPublish(activePreviewScript)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    <span>Ir a Publicar</span>
                  </button>
                </div>
              </div>

              {/* Viral Score Banner */}
              {activeScoreStyle && (
                <div
                  className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${activeScoreStyle.boxClass}`}
                >
                  <div className="flex items-center gap-3.5">
                    <div className="shrink-0 text-center min-w-[68px]">
                      <span className={`font-display text-2xl font-bold font-mono tabular-nums ${activeScoreStyle.textClass}`}>
                        {activePreviewScript.viralScore}
                      </span>
                      <span className="text-xs font-mono text-zinc-400">/100</span>
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Gauge className={`w-3.5 h-3.5 shrink-0 ${activeScoreStyle.textClass}`} />
                        <span className={`text-xs font-semibold ${activeScoreStyle.textClass}`}>
                          {activeScoreStyle.label}
                        </span>
                      </div>
                      {activePreviewScript.viralScoreReason && (
                        <p className="text-xs text-zinc-200 leading-relaxed">
                          {activePreviewScript.viralScoreReason}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Built-in Native MP4 Editor (NO external iframes or YouTube links!) */}
              {activePreviewScript.hasClipVideo ? (
                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-5 flex flex-col items-center gap-4">
                  {loadingGeneratedClip ? (
                    <div className="py-10 flex items-center gap-2.5 text-xs text-zinc-400">
                      <Loader2 className="w-4 h-4 text-orange-400 animate-spin" />
                      <span>Cargando clip MP4 en el Editor...</span>
                    </div>
                  ) : generatedClipUrl ? (
                    <>
                      <div className="w-full max-w-[320px] sm:max-w-[340px] aspect-[9/16] rounded-lg overflow-hidden bg-black border border-zinc-800">
                        <video
                          key={generatedClipUrl}
                          src={generatedClipUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-contain bg-black"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          disabled={convertingAspect !== null}
                          onClick={() => void handleConvertActiveClipAspect('1:1')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-orange-500/45 text-orange-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {convertingAspect === '1:1' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Film className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {convertingAspect === '1:1'
                              ? 'Convirtiendo...'
                              : 'Convertir a 1:1 sobre 9:16'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={convertingAspect !== null}
                          onClick={() => void handleConvertActiveClipAspect('9:16')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          {convertingAspect === '9:16' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Scissors className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {convertingAspect === '9:16' ? 'Convirtiendo...' : 'Convertir a 9:16'}
                          </span>
                        </button>
                        <a
                          href={generatedClipUrl}
                          download={`${activePreviewScript.viralTitle.slice(0, 36).replace(/[^a-zA-Z0-9]+/g, '_') || 'clip'}_${generatedClipAspect === '1:1' ? '1x1' : '9x16'}.mp4`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Descargar MP4</span>
                        </a>
                        <button
                          type="button"
                          disabled={convertingAspect !== null}
                          onClick={() => void handleDirectGoToPublish(activePreviewScript)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Ir a Publicar</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="py-4 text-center space-y-2.5">
                      <p className="text-xs text-amber-200 max-w-md mx-auto leading-relaxed">
                        El archivo MP4 de este clip anterior ya no está en el servidor. Súbelo en la Zona de Revisión o vuelve a cortarlo desde tu archivo.
                      </p>
                      <button
                        type="button"
                        onClick={() => onOpenInReview(activePreviewScript.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Subir MP4 en Revisión</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-5 space-y-4">
                  {/* Inline Subtitle Style Switcher inside Step 3 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
                    <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                      <Captions className="w-3.5 h-3.5 text-orange-400" />
                      <span>Subtítulos del clip:</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {ORIGINAL_SUBTITLE_LABELS.map((st) => {
                        const active = clipMedia.subtitleStyle === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => clipMedia.selectSubtitleStyle(st.id)}
                            className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                              active
                                ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                                : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {st.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <VerticalClipPlayer
                    key={`gen-clip-${activePreviewScript.id}`}
                    workspaceId={workspaceId}
                    scriptId={activePreviewScript.id}
                    hasSavedClipVideo={activePreviewScript.hasClipVideo}
                    sourcePlatform={activePreviewScript.sourcePlatform}
                    sourceVideoId={activePreviewScript.sourceVideoId}
                    sourceUrl={activePreviewScript.sourceUrl}
                    sourceTitle={activePreviewScript.sourceTitle}
                    title={activePreviewScript.viralTitle}
                    clipStartSec={activePreviewScript.clipStartSec}
                    clipEndSec={activePreviewScript.clipEndSec}
                    durationSeconds={activePreviewScript.durationSeconds}
                    subtitleBlocks={activePreviewScript.clipSubtitleBlocks}
                    fallbackScriptText={`${activePreviewScript.hook} ${activePreviewScript.body} ${activePreviewScript.cta}`}
                    subtitleStyle={clipMedia.subtitleStyle}
                    onSelectSubtitleStyle={clipMedia.selectSubtitleStyle}
                    initialAspectRatio={clipAspectRatio}
                    onClipVideoSaved={() => onScriptsChanged()}
                  />
                </div>
              )}

              {/* Script Copy Details */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8 space-y-4">
                  <div>
                    <h3 className="text-xs font-medium text-orange-400 mb-1">Gancho (0–5s)</h3>
                    <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">
                      {activePreviewScript.hook}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-zinc-800/80">
                    <h3 className="text-xs font-medium text-zinc-400 mb-1">Cuerpo</h3>
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                      {activePreviewScript.body}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-zinc-800/80">
                    <h3 className="text-xs font-medium text-zinc-400 mb-1">CTA</h3>
                    <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">
                      {activePreviewScript.cta}
                    </p>
                  </div>
                </div>
                <div className="lg:col-span-4 lg:border-l lg:border-zinc-800/80 lg:pl-6 space-y-4">
                  {activePreviewScript.songUrl && (
                    <div className="rounded-lg bg-[#0b0b0e] border border-orange-500/35 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-400">
                        <Music className="w-3.5 h-3.5 shrink-0" />
                        <span>Sincronización musical</span>
                      </div>
                      <p className="text-xs text-zinc-200 line-clamp-2">
                        {activePreviewScript.songTitle ?? 'Canción vinculada'}
                      </p>
                      {activePreviewScript.songSegmentLabel && (
                        <p className="text-[11px] font-mono text-emerald-400">
                          {activePreviewScript.songSegmentLabel}
                        </p>
                      )}
                      {activePreviewScript.songSyncNotes && (
                        <p className="text-[11px] text-zinc-400 leading-relaxed">
                          {activePreviewScript.songSyncNotes}
                        </p>
                      )}
                    </div>
                  )}
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400 mb-1">Descripción</h3>
                    <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
                      {activePreviewScript.description}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-zinc-800/80">
                    <h3 className="text-xs font-medium text-zinc-400 mb-1">Hashtags</h3>
                    <p className="text-xs font-mono text-orange-300 leading-relaxed">
                      {activePreviewScript.hashtags}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Collapsible Direct Subtitle Studio for standalone clip uploads */}
      <section className="rounded-xl bg-[#111115] border border-zinc-800/90 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Captions className="w-4 h-4 text-orange-400 shrink-0" />
              <span>Estudio de subtítulos sueltos (editor avanzado)</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Edita cada palabra, emojis y tiempos en un clip MP4/MOV concreto (los 9 estilos virales, podcast y canciones).
            </p>
          </div>
          <div className="flex items-center gap-2">
            {activePreviewScript && (
              <button
                type="button"
                onClick={() => void handleDirectGoToPublish(activePreviewScript)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f97316]/15 hover:bg-[#f97316]/25 border border-[#f97316]/45 text-orange-300 text-xs font-semibold cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ir a Publicar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSubStudio((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              {showSubStudio ? 'Ocultar editor' : 'Abrir editor de subtítulos'}
            </button>
          </div>
        </div>

        {showSubStudio && (
          <div className="space-y-4 pt-3 border-t border-zinc-800/80">
            <div className="flex justify-end">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0b0b0e] border border-zinc-800">
                {(['9:16', '1:1', '16:9'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => clipMedia.setAspectRatio(ratio)}
                    className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                      clipMedia.aspectRatio === ratio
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
              accept=".mp4,.mov,video/mp4,video/quicktime"
              onChange={(e) => {
                handlePickGeneratorVideo(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
              className="hidden"
            />

            {videoPickError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{videoPickError}</span>
              </div>
            )}

            {clipMedia.videoPreviewUrl && clipMedia.videoFile ? (
              <div className="space-y-3">
                <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
                  <div
                    className={
                      clipMedia.aspectRatio === '16:9'
                        ? 'relative w-full max-w-2xl aspect-video rounded-md overflow-hidden bg-black border border-zinc-800'
                        : 'relative w-full max-w-[320px] sm:max-w-[340px] aspect-[9/16] rounded-md overflow-hidden bg-black border border-zinc-800'
                    }
                  >
                    <video
                      key={
                        clipMedia.previewMode === 'burned' && clipMedia.renderedVideoUrl
                          ? clipMedia.renderedVideoUrl
                          : clipMedia.videoPreviewUrl
                      }
                      ref={videoElRef}
                      src={
                        clipMedia.previewMode === 'burned' && clipMedia.renderedVideoUrl
                          ? clipMedia.renderedVideoUrl
                          : clipMedia.videoPreviewUrl
                      }
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        clipMedia.setVideoLoadError(null);
                        if (Number.isFinite(el.duration) && el.duration > 0) {
                          clipMedia.setVideoDurationSec(el.duration);
                        }
                      }}
                      onPlay={() => setVideoPlaying(true)}
                      onPause={() => {
                        setVideoPlaying(false);
                        if (videoElRef.current) {
                          setVideoCurrentTime(videoElRef.current.currentTime);
                        }
                      }}
                      onEnded={() => setVideoPlaying(false)}
                      onTimeUpdate={(e) => setVideoCurrentTime(e.currentTarget.currentTime)}
                      onSeeked={(e) => setVideoCurrentTime(e.currentTarget.currentTime)}
                      className="w-full h-full object-contain bg-black"
                    />
                    {clipMedia.previewMode === 'live' && (
                      <VideoSubtitleOverlay
                        styleId={clipMedia.subtitleStyle}
                        blocks={clipMedia.subtitleBlocks}
                        currentTime={videoCurrentTime}
                        aspectRatio={clipMedia.aspectRatio}
                      />
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-300 truncate">{clipMedia.videoFile.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                    >
                      Cambiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clipMedia.clearVideoFile();
                        setVideoCurrentTime(0);
                        setVideoPlaying(false);
                      }}
                      className="px-3 py-1.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-400 cursor-pointer"
                    >
                      Quitar
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-dashed border-zinc-700 hover:border-orange-500/70 bg-[#0b0b0e] p-6 text-center space-y-1.5 cursor-pointer"
              >
                <Upload className="w-5 h-5 text-orange-400 mx-auto" />
                <p className="text-xs font-medium text-zinc-200">
                  Pulsa para subir un clip (.mp4 o .mov) y editar sus subtítulos palabra a palabra
                </p>
              </div>
            )}

            <SubtitleStudioPanel
              hasVideo={Boolean(clipMedia.videoFile)}
              subtitleStyle={clipMedia.subtitleStyle}
              blocks={clipMedia.subtitleBlocks}
              transcribing={clipMedia.transcribing}
              transcribeError={clipMedia.transcribeError}
              rendering={clipMedia.renderingSubtitles}
              renderError={clipMedia.renderError}
              renderedVideoUrl={clipMedia.renderedVideoUrl}
              renderedIsFresh={clipMedia.renderedIsFresh}
              previewMode={clipMedia.previewMode}
              onSelectStyle={clipMedia.selectSubtitleStyle}
              onUpdateBlocks={clipMedia.updateSubtitleBlocks}
              onTranscribe={clipMedia.retranscribe}
              onRenderPreview={clipMedia.renderSubtitledMp4}
              onChangePreviewMode={clipMedia.setPreviewMode}
              onSeekVideo={handleSeekGeneratorVideo}
            />
          </div>
        )}
      </section>
    </div>
  );
}
