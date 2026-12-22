import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Type as TypeIcon,
  Upload,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { downloadOrShareMp4 } from '../lib/downloadVideo.ts';
import {
  isWebClipCaptureSupported,
  startWebClipCapture,
  type WebClipCaptureHandle,
} from '../lib/captureWebClip.ts';
import type {
  SubtitleBlock,
  SubtitleStyleId,
  VideoSourcePlatform,
} from '../types.ts';
import {
  VideoSubtitleOverlay,
  regroupSubtitleBlocksForStyle,
} from './SubtitleStudioPanel.tsx';
import {
  ChannelBadgesEditor,
  ChannelBadgesOverlay,
  useChannelBadgesState,
} from './ChannelBadgesOverlay.tsx';

interface YouTubePlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  unloadModule?: (moduleName: string) => void;
  setOption?: (moduleName: string, option: string, value: unknown) => void;
  destroy: () => void;
}

interface YouTubeNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (event: {
          data: number;
          target: YouTubePlayerInstance;
        }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YouTubePlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YouTubeNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YouTubeNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('No browser window'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YouTubeNamespace>((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') {
        try {
          previousReady();
        } catch {
          // ignore previous handler error
        }
      }
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        reject(new Error('YouTube IFrame API no disponible'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="youtube.com/iframe_api"]',
    );
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        ytApiPromise = null;
        reject(new Error('No se pudo cargar el reproductor de YouTube.'));
      };
      document.head.appendChild(tag);
    }

    const startedAt = Date.now();
    const poll = window.setInterval(() => {
      if (window.YT?.Player) {
        window.clearInterval(poll);
        resolve(window.YT);
      } else if (Date.now() - startedAt > 12_000) {
        window.clearInterval(poll);
        ytApiPromise = null;
        reject(new Error('Tiempo agotado cargando el reproductor de YouTube.'));
      }
    }, 150);
  });

  return ytApiPromise;
}

function forceDisableYouTubeCaptions(player: YouTubePlayerInstance | null) {
  if (!player) return;
  try {
    player.unloadModule?.('captions');
  } catch {
    // ignore
  }
  try {
    player.unloadModule?.('cc');
  } catch {
    // ignore
  }
  try {
    player.setOption?.('captions', 'track', {});
  } catch {
    // ignore
  }
}

function formatMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function buildFallbackSubtitleBlocks(
  text: string,
  totalDurationSec: number,
  styleId: SubtitleStyleId,
): SubtitleBlock[] {
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return [];

  const duration = Math.max(6, totalDurationSec);
  const wordsPerBlock =
    styleId === 'podcast_editorial' ||
    styleId === 'lyrics_karaoke' ||
    styleId === 'lyrics_apple'
      ? 5
      : styleId === 'neon_green' ||
          styleId === 'podcast_studio' ||
          styleId === 'podcast_highlight' ||
          styleId === 'lyrics_gold'
        ? 4
        : 3;
  const blocks: SubtitleBlock[] = [];
  const totalWords = words.length;
  const secPerWord = duration / totalWords;

  const emojis = ['star', 'snowflake', 'heart', 'tree', 'gift', 'santa'] as const;
  let wordCursor = 0;
  let blockIndex = 0;
  while (wordCursor < totalWords) {
    const chunk = words.slice(wordCursor, wordCursor + wordsPerBlock);
    const blockStart = wordCursor * secPerWord;
    const blockEnd = (wordCursor + chunk.length) * secPerWord;
    const timedWords = chunk.map((w, idx) => ({
      word: w,
      startSec: Number((blockStart + idx * secPerWord).toFixed(2)),
      endSec: Number((blockStart + (idx + 1) * secPerWord).toFixed(2)),
    }));
    blocks.push({
      id: `sim_${blockIndex}`,
      startSec: Number(blockStart.toFixed(2)),
      endSec: Number(blockEnd.toFixed(2)),
      words: timedWords,
      emoji: emojis[blockIndex % emojis.length],
    });
    blockIndex += 1;
    wordCursor += chunk.length;
  }

  return blocks;
}

function resolveTwitchEmbedUrl(sourceUrl: string): string | null {
  if (typeof window === 'undefined') return null;
  const parentHost = window.location.hostname || 'localhost';
  try {
    const u = new URL(sourceUrl);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean);
    if (host === 'clips.twitch.tv' && parts[0]) {
      return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parts[0])}&parent=${encodeURIComponent(parentHost)}&autoplay=false&muted=false`;
    }
    if (parts[0] === 'videos' && parts[1] && /^\d+$/.test(parts[1])) {
      return `https://player.twitch.tv/?video=${encodeURIComponent(parts[1])}&parent=${encodeURIComponent(parentHost)}&autoplay=false&muted=false`;
    }
    if (parts.length >= 3 && parts[1] === 'clip') {
      return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parts[2])}&parent=${encodeURIComponent(parentHost)}&autoplay=false&muted=false`;
    }
    if (parts[0]) {
      return `https://player.twitch.tv/?channel=${encodeURIComponent(parts[0])}&parent=${encodeURIComponent(parentHost)}&autoplay=false&muted=false`;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveKickEmbedUrl(sourceUrl: string): string | null {
  try {
    const u = new URL(sourceUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] && parts[0] !== 'video') {
      return `https://player.kick.com/${encodeURIComponent(parts[0])}`;
    }
  } catch {
    return null;
  }
  return null;
}

type CameraSide = 'left' | 'center' | 'right';
type FaceFocusMode = 'timeline' | 'left' | 'center' | 'right';

interface CameraCue {
  id: string;
  atSec: number;
  side: CameraSide;
  cropX: number; // 16..84 horizontal % of the 16:9 frame
  note?: string;
}

const SIDE_META: Record<
  CameraSide,
  {
    label: string;
    shortLabel: string;
    cropX: number;
    barClass: string;
    activeBtnClass: string;
  }
> = {
  left: {
    label: 'Cara Izq.',
    shortLabel: 'Izq.',
    cropX: 28,
    barClass: 'bg-sky-500/80',
    activeBtnClass: 'bg-sky-500/20 border-sky-400/60 text-sky-300',
  },
  center: {
    label: 'Centro',
    shortLabel: 'Centro',
    cropX: 50,
    barClass: 'bg-orange-500/80',
    activeBtnClass: 'bg-orange-500/20 border-orange-400/60 text-orange-300',
  },
  right: {
    label: 'Cara Der.',
    shortLabel: 'Der.',
    cropX: 72,
    barClass: 'bg-emerald-500/80',
    activeBtnClass: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300',
  },
};

function sideFromCropX(cropX: number): CameraSide {
  if (cropX <= 38) return 'left';
  if (cropX >= 62) return 'right';
  return 'center';
}

const PODCAST_DETECT_REGEX =
  /\b(podcast|entrevista|charla|tertulia|episodio|ep\.?\s*#?\d|invitado|debate|conversaci[oó]n|wild project|club 113|nude project|tengo un plan|worldcast|b3tter|kapra|jordi wild)\b/i;

export interface VerticalClipPlayerProps {
  workspaceId?: number | null;
  scriptId?: number | null;
  hasSavedClipVideo?: boolean;
  sourcePlatform: VideoSourcePlatform;
  sourceVideoId: string;
  sourceUrl: string;
  sourceTitle?: string;
  title: string;
  clipStartSec: number | null;
  clipEndSec: number | null;
  durationSeconds: number;
  subtitleBlocks: SubtitleBlock[];
  fallbackScriptText: string;
  subtitleStyle: SubtitleStyleId;
  onSelectSubtitleStyle?: (style: SubtitleStyleId) => void;
  initialAspectRatio?: '9:16' | '1:1';
  frameRef?: React.RefObject<HTMLDivElement | null>;
  capturePlaySignal?: number;
  onPlaybackEnded?: () => void;
  onAspectRatioChange?: (ratio: '9:16' | '1:1') => void;
  onClipVideoSaved?: (blob: Blob, filename: string) => void;
}

const STYLE_TOGGLES: Array<{ id: SubtitleStyleId; label: string }> = [
  { id: 'hormozi_cyan', label: 'Hormozi Cian' },
  { id: 'neon_green', label: 'Neón Verde' },
  { id: 'christmas_dynamic', label: 'Navideño' },
  { id: 'podcast_studio', label: 'Podcast Estudio' },
  { id: 'podcast_highlight', label: 'Podcast Naranja' },
  { id: 'podcast_editorial', label: 'Podcast Minimal' },
  { id: 'lyrics_karaoke', label: 'Canción Karaoke' },
  { id: 'lyrics_apple', label: 'Canción Apple' },
  { id: 'lyrics_gold', label: 'Canción Oro' },
  { id: 'none', label: 'Sin subtítulos' },
];

const FOCUS_OPTIONS: Array<{ id: FaceFocusMode; label: string }> = [
  { id: 'timeline', label: 'Por tiempo' },
  { id: 'left', label: 'Fijo Izq.' },
  { id: 'center', label: 'Fijo Centro' },
  { id: 'right', label: 'Fijo Der.' },
];

export function VerticalClipPlayer({
  workspaceId = null,
  scriptId = null,
  hasSavedClipVideo = false,
  sourcePlatform,
  sourceVideoId,
  sourceUrl,
  sourceTitle = '',
  title,
  clipStartSec,
  clipEndSec,
  durationSeconds,
  subtitleBlocks,
  fallbackScriptText,
  subtitleStyle,
  onSelectSubtitleStyle,
  initialAspectRatio = '9:16',
  frameRef,
  capturePlaySignal = 0,
  onPlaybackEnded,
  onAspectRatioChange,
  onClipVideoSaved,
}: VerticalClipPlayerProps) {
  const [clipAspectRatio, setClipAspectRatio] = useState<'9:16' | '1:1'>(
    initialAspectRatio,
  );
  useEffect(() => {
    setClipAspectRatio(initialAspectRatio);
  }, [initialAspectRatio]);
  useEffect(() => {
    onAspectRatioChange?.(clipAspectRatio);
  }, [clipAspectRatio, onAspectRatioChange]);
  const internalFrameRef = useRef<HTMLDivElement | null>(null);
  const activeFrameRef = frameRef ?? internalFrameRef;
  const mobileVideoInputRef = useRef<HTMLInputElement | null>(null);
  const androidAutoCropInputRef = useRef<HTMLInputElement | null>(null);
  const downloadHandleRef = useRef<WebClipCaptureHandle | null>(null);
  const [dlState, setDlState] = useState<
    'idle' | 'recording' | 'transcribing' | 'converting'
  >('idle');
  const [dlElapsedSec, setDlElapsedSec] = useState(0);
  const [dlProgressPct, setDlProgressPct] = useState(0);
  const [dlProgressLabel, setDlProgressLabel] = useState('');
  const [dlProgressDone, setDlProgressDone] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [showMobileDlPanel, setShowMobileDlPanel] = useState(false);
  const [cobaltCopied, setCobaltCopied] = useState(false);
  const [externalApiConfigured, setExternalApiConfigured] = useState(false);
  const [externalApiProvider, setExternalApiProvider] = useState<string | null>(null);
  const dlDoneTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dlDoneTimerRef.current) {
        window.clearTimeout(dlDoneTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void authFetch('/api/clips/download-api-status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; provider?: string | null } | null) => {
        if (active && data) {
          setExternalApiProvider(data.provider ?? null);
          setExternalApiConfigured(
            Boolean(data.configured) &&
              (data.provider === 'apify' ||
                data.provider === 'cobalt' ||
                data.provider === 'custom'),
          );
        }
      })
      .catch(() => {
        // leave default false
      });
    return () => {
      active = false;
    };
  }, []);

  const youtubeId =
    sourcePlatform === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(sourceVideoId)
      ? sourceVideoId
      : null;

  const isLikelyPodcast = useMemo(
    () => PODCAST_DETECT_REGEX.test(`${sourceTitle} ${title} ${fallbackScriptText.slice(0, 300)}`),
    [sourceTitle, title, fallbackScriptText],
  );

  const startSec = Math.max(0, Math.round(clipStartSec ?? 0));
  const clipDuration = useMemo(() => {
    if (
      typeof clipStartSec === 'number' &&
      typeof clipEndSec === 'number' &&
      clipEndSec > clipStartSec + 2
    ) {
      return Math.round(clipEndSec - clipStartSec);
    }
    return Math.max(10, Math.round(durationSeconds || 45));
  }, [clipStartSec, clipEndSec, durationSeconds]);

  const endSec = startSec + clipDuration;

  const resolvedSubtitleBlocks = useMemo(() => {
    let base: SubtitleBlock[] = [];
    if (subtitleBlocks.length > 0) {
      const first = subtitleBlocks[0];
      const last = subtitleBlocks[subtitleBlocks.length - 1];
      let normalized = subtitleBlocks;

      // Normalize if timestamps were accidentally stored relative to full source video instead of 0..clipDuration
      if (
        startSec > 5 &&
        first &&
        last &&
        first.startSec >= startSec - 2 &&
        last.endSec > clipDuration + 3
      ) {
        normalized = subtitleBlocks.map((b) => ({
          ...b,
          startSec: Math.max(0, Number((b.startSec - startSec).toFixed(2))),
          endSec: Math.max(0.2, Number((b.endSec - startSec).toFixed(2))),
          words: b.words.map((w) => ({
            ...w,
            startSec: Math.max(0, Number((w.startSec - startSec).toFixed(2))),
            endSec: Math.max(0.15, Number((w.endSec - startSec).toFixed(2))),
          })),
        }));
      }

      const hasOverlap = normalized.some(
        (b) => b.endSec >= 0 && b.startSec <= clipDuration + 2,
      );
      if (hasOverlap) {
        base = normalized;
      }
    }
    if (base.length === 0) {
      base = buildFallbackSubtitleBlocks(
        fallbackScriptText || title,
        clipDuration,
        subtitleStyle,
      );
    }
    if (base.length > 0 && subtitleStyle !== 'none') {
      return regroupSubtitleBlocksForStyle(base, subtitleStyle);
    }
    return base;
  }, [subtitleBlocks, fallbackScriptText, title, clipDuration, subtitleStyle, startSec]);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YouTubePlayerInstance | null>(null);
  const pendingPlayRef = useRef(false);
  const mutedRef = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);
  const hasPlayedOnceRef = useRef(false);
  const userWantsPlayRef = useRef(false);
  const iframePrewarmedRef = useRef(false);
  const prewarmTimerRef = useRef<number | null>(null);
  const playStartedAtRef = useRef<number | null>(null);
  const seekBaselineSecRef = useRef<number>(startSec);

  const cueStorageKey = `creatorhub_cam_cues_v4_${sourceVideoId}_${startSec}_${endSec}`;

  const [playerReady, setPlayerReady] = useState(false);
  const [iframeRevealed, setIframeRevealed] = useState(false);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [detectingFaces, setDetectingFaces] = useState(false);
  const [detectProgress, setDetectProgress] = useState(1);
  const [detectStage, setDetectStage] = useState('');
  const [detectCompleted, setDetectCompleted] = useState(false);
  const [detectFacesNote, setDetectFacesNote] = useState<string | null>(null);
  const [showManualAdjust, setShowManualAdjust] = useState(false);
  const [cameraCues, setCameraCues] = useState<CameraCue[]>(() => [
    { id: 'cam_0', atSec: 0, side: 'center', cropX: 50 },
  ]);
  const [focusMode, setFocusMode] = useState<FaceFocusMode>('timeline');
  const [showTitleBox5s, setShowTitleBox5s] = useState(true);
  const [cleanExpanded, setCleanExpanded] = useState(false);
  const [showRawYouTubePreview, setShowRawYouTubePreview] = useState(false);
  const [editorVideoUrl, setEditorVideoUrl] = useState<string | null>(null);
  const [editorVideoBlob, setEditorVideoBlob] = useState<Blob | null>(null);
  const [editorVideoName, setEditorVideoName] = useState<string>('clip.mp4');
  const [editorPlaying, setEditorPlaying] = useState(false);
  const [editorCurrentTime, setEditorCurrentTime] = useState(0);
  const [editorDuration, setEditorDuration] = useState(0);
  const [editorMuted, setEditorMuted] = useState(false);
  const [editorLoadingSaved, setEditorLoadingSaved] = useState(false);
  const editorVideoRef = useRef<HTMLVideoElement | null>(null);
  const editorObjectUrlRef = useRef<string | null>(null);
  const autoPlayEditorRef = useRef(false);
  const channelBadgesState = useChannelBadgesState();

  const attachEditorClipBlob = (
    blob: Blob,
    filename: string,
    notifyParent = true,
    autoPlay = false,
  ) => {
    if (editorObjectUrlRef.current) {
      URL.revokeObjectURL(editorObjectUrlRef.current);
      editorObjectUrlRef.current = null;
    }
    const url = URL.createObjectURL(blob);
    editorObjectUrlRef.current = url;
    autoPlayEditorRef.current = autoPlay;
    setEditorVideoBlob(blob);
    setEditorVideoName(filename);
    setEditorVideoUrl(url);
    setEditorPlaying(false);
    setEditorCurrentTime(0);
    setShowRawYouTubePreview(false);
    if (notifyParent) {
      onClipVideoSaved?.(blob, filename);
    }
  };

  useEffect(() => {
    if (!editorVideoUrl || !autoPlayEditorRef.current) return;
    autoPlayEditorRef.current = false;
    const el = editorVideoRef.current;
    if (el) {
      void el.play().catch(() => {});
    }
  }, [editorVideoUrl]);

  useEffect(() => {
    return () => {
      if (editorObjectUrlRef.current) {
        URL.revokeObjectURL(editorObjectUrlRef.current);
        editorObjectUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (editorObjectUrlRef.current) {
      URL.revokeObjectURL(editorObjectUrlRef.current);
      editorObjectUrlRef.current = null;
    }
    setEditorVideoUrl(null);
    setEditorVideoBlob(null);
    setEditorPlaying(false);
    setEditorCurrentTime(0);
    setEditorDuration(0);
    setShowRawYouTubePreview(false);
  }, [scriptId, sourceUrl]);

  useEffect(() => {
    if (!hasSavedClipVideo || !workspaceId || !scriptId) return;
    let cancelled = false;
    setEditorLoadingSaved(true);
    void authFetch(`/api/workspaces/${workspaceId}/scripts/${scriptId}/clip-video`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob || blob.size < 1024) return;
        const safeBase =
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
            .slice(0, 40) || `clip_${scriptId}`;
        attachEditorClipBlob(blob, `${safeBase}.mp4`, false);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setEditorLoadingSaved(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSavedClipVideo, workspaceId, scriptId]);

  const persistCameraCues = (next: CameraCue[]) => {
    const sorted = [...next]
      .map((c) => {
        const safeCropX = Math.max(
          16,
          Math.min(84, Math.round(Number.isFinite(c.cropX) ? c.cropX : SIDE_META[c.side].cropX)),
        );
        return {
          ...c,
          atSec: Math.max(
            0,
            Math.min(clipDuration, Math.round(c.atSec * 10) / 10),
          ),
          cropX: safeCropX,
          side: sideFromCropX(safeCropX),
        };
      })
      .sort((a, b) => a.atSec - b.atSec);
    if (sorted.length === 0 || sorted[0].atSec !== 0) {
      sorted.unshift({
        id: 'cam_0',
        atSec: 0,
        side: sorted[0]?.side ?? 'center',
        cropX: sorted[0]?.cropX ?? 50,
      });
    }
    setCameraCues(sorted);
    try {
      window.localStorage.setItem(cueStorageKey, JSON.stringify(sorted));
    } catch {
      // ignore quota errors
    }
  };

  const applyDetectedCues = (
    rawCues: Array<{
      atSec: number;
      cropX: number;
      side: CameraSide;
      note?: string;
    }>,
  ) => {
    const mapped: CameraCue[] = rawCues.map((c, idx) => {
      const safeX = Math.max(16, Math.min(84, Math.round(c.cropX)));
      return {
        id: `ai_${Date.now()}_${idx}`,
        atSec: Math.max(0, Math.min(clipDuration, Math.round(c.atSec * 10) / 10)),
        cropX: safeX,
        side: sideFromCropX(safeX),
        note: c.note,
      };
    });
    persistCameraCues(mapped);
    setFocusMode('timeline');
    setDetectProgress(100);
    setDetectCompleted(true);
    setDetectStage(
      `Auto-cara IA listo · ${mapped.length} ${mapped.length === 1 ? 'plano' : 'cambios de plano'} aplicados`,
    );
    setDetectFacesNote(
      `La IA aplicó ${mapped.length} ${mapped.length === 1 ? 'encuadre facial' : 'cambios de cámara faciales'} automáticamente.`,
    );
  };

  const handleDetectFacesWithAI = async () => {
    if (!youtubeId) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setDetectingFaces(true);
    setDetectCompleted(false);
    setDetectProgress(1);
    setDetectStage('Iniciando análisis profundo de caras con IA...');
    setDetectFacesNote(null);

    try {
      const res = await authFetch('/api/clips/detect-faces-stream', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          sourceUrl,
          clipStartSec: startSec,
          clipEndSec: endSec,
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errData.error || 'No se pudieron detectar las caras automáticamente.',
        );
      }

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('text/event-stream') || !res.body) {
        const data = (await res.json().catch(() => ({}))) as {
          cues?: Array<{
            atSec: number;
            cropX: number;
            side: CameraSide;
            note?: string;
          }>;
          error?: string;
        };
        if (!Array.isArray(data.cues) || data.cues.length === 0) {
          throw new Error(
            data.error || 'No se pudieron detectar las caras automáticamente.',
          );
        }
        applyDetectedCues(data.cues);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedFinal = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const dataLines = rawEvent
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;

          try {
            const payload = JSON.parse(dataLines.join('\n')) as {
              percent?: number;
              stage?: string;
              done?: boolean;
              cues?: Array<{
                atSec: number;
                cropX: number;
                side: CameraSide;
                note?: string;
              }>;
              error?: string;
            };

            if (payload.error) {
              throw new Error(payload.error);
            }
            if (typeof payload.percent === 'number') {
              setDetectProgress(
                Math.max(1, Math.min(100, Math.round(payload.percent))),
              );
            }
            if (typeof payload.stage === 'string' && payload.stage) {
              setDetectStage(payload.stage);
            }
            if (
              payload.done &&
              Array.isArray(payload.cues) &&
              payload.cues.length > 0
            ) {
              receivedFinal = true;
              applyDetectedCues(payload.cues);
            }
          } catch (parseErr) {
            if (
              parseErr instanceof Error &&
              !(parseErr instanceof SyntaxError)
            ) {
              throw parseErr;
            }
          }
        }
      }

      if (!receivedFinal && !controller.signal.aborted) {
        throw new Error('El análisis se interrumpió antes de terminar. Pulsa Re-analizar con IA.');
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setDetectFacesNote(
        err instanceof Error
          ? err.message
          : 'No se pudo analizar el vídeo; puedes volver a intentarlo o ajustar abajo.',
      );
    } finally {
      if (!controller.signal.aborted) {
        setDetectingFaces(false);
      }
    }
  };

  // Restore saved AI camera cues for this clip, or run AI Auto-cara automatically on every YouTube clip
  useEffect(() => {
    scanAbortRef.current?.abort();
    setDetectingFaces(false);
    setDetectCompleted(false);
    setDetectProgress(1);
    setDetectStage('');
    setDetectFacesNote(null);
    try {
      const raw = window.localStorage.getItem(cueStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid: CameraCue[] = parsed
            .filter(
              (c): c is CameraCue =>
                Boolean(c) &&
                typeof c === 'object' &&
                typeof (c as CameraCue).atSec === 'number' &&
                ((c as CameraCue).side === 'left' ||
                  (c as CameraCue).side === 'center' ||
                  (c as CameraCue).side === 'right'),
            )
            .map((c, idx): CameraCue => {
              const cropX = Number.isFinite(Number(c.cropX))
                ? Math.max(16, Math.min(84, Math.round(Number(c.cropX))))
                : SIDE_META[c.side].cropX;
              return {
                id: typeof c.id === 'string' && c.id ? c.id : `cam_${idx}`,
                atSec: Math.max(0, Math.min(clipDuration, Math.round(c.atSec * 10) / 10)),
                side: sideFromCropX(cropX),
                cropX,
                ...(typeof c.note === 'string' ? { note: c.note } : {}),
              };
            })
            .sort((a, b) => a.atSec - b.atSec);
          if (valid.length > 0) {
            if (valid[0].atSec !== 0) {
              valid.unshift({
                id: 'cam_0',
                atSec: 0,
                side: valid[0].side,
                cropX: valid[0].cropX,
              });
            }
            setCameraCues(valid);
            setFocusMode('timeline');
            setDetectProgress(100);
            setDetectCompleted(true);
            setDetectStage(
              `Auto-cara IA aplicado · ${valid.length} ${valid.length === 1 ? 'plano' : 'cambios de plano'} guardados`,
            );
            return;
          }
        }
      }
    } catch {
      // ignore storage errors
    }

    setCameraCues([{ id: 'cam_0', atSec: 0, side: 'center', cropX: 50 }]);
    setFocusMode('timeline');

    return () => {
      if (scanAbortRef.current && !scanAbortRef.current.signal.aborted) {
        scanAbortRef.current.abort();
      }
    };
  }, [cueStorageKey, clipDuration, youtubeId]);

  const handleMarkCameraAtCurrentTime = (side: CameraSide) => {
    const targetSec = Math.max(0, Math.min(clipDuration, Math.round(elapsedSec)));
    const nextCropX = SIDE_META[side].cropX;
    setFocusMode('timeline');
    const existingIdx = cameraCues.findIndex(
      (c) => Math.abs(c.atSec - targetSec) <= 1,
    );
    if (existingIdx >= 0) {
      const updated = cameraCues.map((c, i) =>
        i === existingIdx ? { ...c, side, cropX: nextCropX } : c,
      );
      persistCameraCues(updated);
    } else {
      persistCameraCues([
        ...cameraCues,
        {
          id: `cam_${Date.now()}_${targetSec}`,
          atSec: targetSec,
          side,
          cropX: nextCropX,
        },
      ]);
    }
  };

  const handleFineTuneCurrentCropX = (nextCropX: number) => {
    const clampedX = Math.max(16, Math.min(84, Math.round(nextCropX)));
    const nextSide = sideFromCropX(clampedX);
    setFocusMode('timeline');
    // Update the currently active cue in place
    let activeIdx = 0;
    for (let i = 0; i < cameraCues.length; i++) {
      if (elapsedSec + 0.05 >= cameraCues[i].atSec) {
        activeIdx = i;
      } else {
        break;
      }
    }
    const updated = cameraCues.map((c, i) =>
      i === activeIdx ? { ...c, cropX: clampedX, side: nextSide } : c,
    );
    persistCameraCues(updated);
  };

  const handleUpdateCueSide = (cueId: string, side: CameraSide) => {
    setFocusMode('timeline');
    persistCameraCues(
      cameraCues.map((c) =>
        c.id === cueId ? { ...c, side, cropX: SIDE_META[side].cropX } : c,
      ),
    );
  };

  const handleUpdateCueSecond = (cueId: string, newSec: number) => {
    if (!Number.isFinite(newSec)) return;
    const clamped = Math.max(0, Math.min(clipDuration, Math.round(newSec)));
    setFocusMode('timeline');
    persistCameraCues(
      cameraCues.map((c) => (c.id === cueId ? { ...c, atSec: clamped } : c)),
    );
  };

  const handleRemoveCue = (cueId: string) => {
    const remaining = cameraCues.filter((c) => c.id !== cueId);
    persistCameraCues(remaining);
  };

  const handleResetTimeline = () => {
    const initial: CameraCue[] = [
      { id: 'cam_0', atSec: 0, side: 'center', cropX: 50 },
    ];
    setCameraCues(initial);
    setDetectFacesNote(null);
    try {
      window.localStorage.removeItem(cueStorageKey);
    } catch {
      // ignore
    }
    setFocusMode('timeline');
  };

  const handleJumpToRelativeSec = (relSec: number) => {
    const clamped = Math.max(0, Math.min(clipDuration, relSec));
    setElapsedSec(clamped);
    const p = playerRef.current;
    if (p && playerReady) {
      try {
        p.seekTo(startSec + clamped, true);
      } catch {
        // ignore
      }
    }
  };

  // Close clean full-view mode on Escape
  useEffect(() => {
    if (!cleanExpanded) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setCleanExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cleanExpanded]);

  // Active camera cue & exact horizontal face cropX%
  const activeCameraCue = useMemo(() => {
    if (focusMode === 'left') {
      return { id: 'fixed_l', atSec: 0, side: 'left' as CameraSide, cropX: SIDE_META.left.cropX };
    }
    if (focusMode === 'right') {
      return { id: 'fixed_r', atSec: 0, side: 'right' as CameraSide, cropX: SIDE_META.right.cropX };
    }
    if (focusMode === 'center') {
      return { id: 'fixed_c', atSec: 0, side: 'center' as CameraSide, cropX: SIDE_META.center.cropX };
    }
    let active: CameraCue = cameraCues[0] ?? {
      id: 'cam_0',
      atSec: 0,
      side: 'center',
      cropX: 50,
    };
    for (const cue of cameraCues) {
      // Lead by 0.12s to compensate YouTube IFrame getCurrentTime polling latency so cuts hit right on the frame
      if (elapsedSec + 0.12 >= cue.atSec) {
        active = cue;
      } else {
        break;
      }
    }
    return active;
  }, [focusMode, cameraCues, elapsedSec]);

  const activeCameraSide = activeCameraCue.side;
  const activeCropXPercent = activeCameraCue.cropX;
  const effectiveCropX =
    clipAspectRatio === '1:1'
      ? Math.max(17, Math.min(83, activeCropXPercent))
      : activeCropXPercent;
  const overscanClass =
    clipAspectRatio === '1:1' ? 'w-[306%] h-[172%]' : 'w-[468%] h-[148%]';

  // Keep a clean 16:9 poster synced with the video ID so YouTube's pre-play button/title never show
  useEffect(() => {
    if (!youtubeId) {
      setPosterUrl(null);
      return;
    }
    setPosterUrl(`https://i.ytimg.com/vi/${youtubeId}/maxresdefault.jpg`);
  }, [youtubeId]);

  // Fast reveal only when user clicked Play before silent pre-warm finished
  useEffect(() => {
    if (!isPlaying || iframeRevealed) {
      if (!isPlaying) {
        playStartedAtRef.current = null;
      }
      return;
    }
    // If already pre-warmed silently, YouTube's play button is already gone → reveal immediately (0ms)
    if (iframePrewarmedRef.current) {
      const p = playerRef.current;
      try {
        if (p && typeof p.getPlayerState === 'function' && p.getPlayerState() === 1) {
          hasPlayedOnceRef.current = true;
          playStartedAtRef.current = null;
          setIsBuffering(false);
          setIframeRevealed(true);
          return;
        }
      } catch {
        // fall through to polling
      }
    }
    if (playStartedAtRef.current === null) {
      playStartedAtRef.current = performance.now();
    }
    const interval = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getPlayerState !== 'function' || typeof p.getCurrentTime !== 'function') {
        return;
      }
      try {
        if (p.getPlayerState() !== 1) {
          return;
        }
        const cur = p.getCurrentTime();
        const baseline = seekBaselineSecRef.current;
        const waitedMs = performance.now() - (playStartedAtRef.current ?? performance.now());
        if (Number.isFinite(cur) && cur > baseline + 0.25 && waitedMs >= 450) {
          window.clearInterval(interval);
          hasPlayedOnceRef.current = true;
          iframePrewarmedRef.current = true;
          playStartedAtRef.current = null;
          setIsBuffering(false);
          setIframeRevealed(true);
        }
      } catch {
        // ignore transient iframe read error
      }
    }, 50);
    return () => window.clearInterval(interval);
  }, [isPlaying, iframeRevealed]);

  // Initialize official YouTube IFrame Player ONLY when user explicitly opts into raw YouTube preview
  useEffect(() => {
    if (!youtubeId || !showRawYouTubePreview || Boolean(editorVideoUrl)) {
      setPlayerReady(false);
      setIframeRevealed(false);
      setIsPlaying(false);
      setEmbedError(null);
      return;
    }

    let cancelled = false;
    hasPlayedOnceRef.current = false;
    userWantsPlayRef.current = false;
    iframePrewarmedRef.current = false;
    playStartedAtRef.current = null;
    seekBaselineSecRef.current = startSec;
    if (prewarmTimerRef.current) {
      window.clearInterval(prewarmTimerRef.current);
      prewarmTimerRef.current = null;
    }
    setPlayerReady(false);
    setIframeRevealed(false);
    setIsPlaying(false);
    setIsBuffering(false);
    setElapsedSec(0);
    setEmbedError(null);
    pendingPlayRef.current = false;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;

        hostRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.style.width = '100%';
        mountEl.style.height = '100%';
        hostRef.current.appendChild(mountEl);

        const instance = new YT.Player(mountEl, {
          videoId: youtubeId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            mute: 1,
            controls: 0,
            cc_load_policy: 0,
            modestbranding: 1,
            showinfo: 0,
            rel: 0,
            playsinline: 1,
            fs: 0,
            iv_load_policy: 3,
            disablekb: 1,
            enablejsapi: 1,
            start: startSec,
            origin: window.location.origin,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              playerRef.current = ev.target;
              setPlayerReady(true);
              forceDisableYouTubeCaptions(ev.target);
              try {
                if (pendingPlayRef.current) {
                  pendingPlayRef.current = false;
                  userWantsPlayRef.current = true;
                  seekBaselineSecRef.current = startSec;
                  if (!mutedRef.current) {
                    ev.target.unMute();
                    ev.target.setVolume(100);
                    setIsMuted(false);
                  }
                  ev.target.playVideo();
                } else {
                  // Silent muted pre-warm behind the poster so YouTube dismisses its red play button BEFORE user clicks
                  ev.target.mute();
                  ev.target.playVideo();
                  prewarmTimerRef.current = window.setInterval(() => {
                    if (cancelled || userWantsPlayRef.current) {
                      if (prewarmTimerRef.current) {
                        window.clearInterval(prewarmTimerRef.current);
                        prewarmTimerRef.current = null;
                      }
                      return;
                    }
                    try {
                      if (ev.target.getPlayerState() === 1) {
                        const c = ev.target.getCurrentTime();
                        if (Number.isFinite(c) && c >= startSec + 0.65) {
                          iframePrewarmedRef.current = true;
                        }
                        if (Number.isFinite(c) && c >= startSec + 2.2) {
                          ev.target.seekTo(startSec, true);
                        }
                      }
                    } catch {
                      // ignore
                    }
                  }, 120);
                }
              } catch {
                // ignore initial seek error
              }
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              const state = ev.data;
              if (state === YT.PlayerState.PLAYING) {
                forceDisableYouTubeCaptions(ev.target);
                if (!userWantsPlayRef.current) {
                  // Silent background pre-warm: keep UI paused & poster locked cleanly
                  return;
                }
                try {
                  const curAtPlay = ev.target.getCurrentTime();
                  if (Number.isFinite(curAtPlay)) {
                    seekBaselineSecRef.current = curAtPlay;
                  }
                } catch {
                  // ignore
                }
                playStartedAtRef.current = performance.now();
                setIsPlaying(true);
                setIsBuffering(false);
                if (iframePrewarmedRef.current) {
                  hasPlayedOnceRef.current = true;
                  setIframeRevealed(true);
                }
              } else if (state === YT.PlayerState.BUFFERING) {
                forceDisableYouTubeCaptions(ev.target);
                if (!userWantsPlayRef.current) return;
                playStartedAtRef.current = null;
                setIsBuffering(true);
                setIframeRevealed(false);
              } else if (
                state === YT.PlayerState.ENDED ||
                state === YT.PlayerState.CUED ||
                state === YT.PlayerState.UNSTARTED
              ) {
                if (!userWantsPlayRef.current) return;
                playStartedAtRef.current = null;
                setIframeRevealed(false);
                setIsPlaying(false);
                setIsBuffering(false);
              } else if (state === YT.PlayerState.PAUSED) {
                if (!userWantsPlayRef.current) return;
                playStartedAtRef.current = null;
                setIsPlaying(false);
                setIsBuffering(false);
                setIframeRevealed(false);
              }
            },
            onError: (ev) => {
              if (cancelled) return;
              setIsPlaying(false);
              setIsBuffering(false);
              setIframeRevealed(false);
              if (ev.data === 101 || ev.data === 150) {
                setEmbedError(
                  'El propietario de este vídeo de YouTube bloqueó la reproducción incrustada. Ábrelo en YouTube o sube el archivo MP4.',
                );
              } else {
                setEmbedError(
                  'No se pudo cargar el vídeo de YouTube en este momento.',
                );
              }
            },
          },
        });

        playerRef.current = instance;
      })
      .catch((err) => {
        if (!cancelled) {
          setEmbedError(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el reproductor de YouTube.',
          );
        }
      });

    return () => {
      cancelled = true;
      if (prewarmTimerRef.current) {
        window.clearInterval(prewarmTimerRef.current);
        prewarmTimerRef.current = null;
      }
      const prev = playerRef.current;
      playerRef.current = null;
      if (prev) {
        try {
          prev.destroy();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, [youtubeId, startSec, showRawYouTubePreview, editorVideoUrl]);

  // 60fps time sync directly from the real YouTube video player
  useEffect(() => {
    if (!isPlaying || !youtubeId) return;
    let rafId = 0;
    const tick = () => {
      const p = playerRef.current;
      if (p && typeof p.getCurrentTime === 'function') {
        try {
          const absTime = p.getCurrentTime();
          if (Number.isFinite(absTime)) {
            if (absTime >= endSec) {
              userWantsPlayRef.current = false;
              setIframeRevealed(false);
              p.mute();
              p.pauseVideo();
              setElapsedSec(clipDuration);
              setIsPlaying(false);
              onPlaybackEnded?.();
              downloadHandleRef.current?.stop();
              return;
            }
            const rel = Math.max(0, Math.min(clipDuration, absTime - startSec));
            setElapsedSec(rel);
          }
        } catch {
          // ignore transient iframe read error
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, youtubeId, startSec, endSec, clipDuration, onPlaybackEnded]);

  const handleTogglePlay = () => {
    if (!youtubeId) return;
    if (!showRawYouTubePreview) {
      setShowRawYouTubePreview(true);
      pendingPlayRef.current = true;
      userWantsPlayRef.current = true;
      setIsBuffering(true);
      return;
    }
    const p = playerRef.current;
    if (!p || !playerReady) {
      pendingPlayRef.current = true;
      userWantsPlayRef.current = true;
      setIsBuffering(true);
      return;
    }
    try {
      forceDisableYouTubeCaptions(p);
      if (isPlaying) {
        userWantsPlayRef.current = false;
        setIframeRevealed(false);
        p.mute();
        p.pauseVideo();
        setIsPlaying(false);
      } else {
        userWantsPlayRef.current = true;
        if (prewarmTimerRef.current) {
          window.clearInterval(prewarmTimerRef.current);
          prewarmTimerRef.current = null;
        }
        const atEnd = elapsedSec >= clipDuration - 0.25;
        const targetSec = atEnd ? startSec : startSec + elapsedSec;
        const cur = p.getCurrentTime();
        if (!Number.isFinite(cur) || Math.abs(cur - targetSec) > 0.35) {
          seekBaselineSecRef.current = targetSec;
          p.seekTo(targetSec, true);
        } else {
          seekBaselineSecRef.current = cur;
        }
        if (atEnd) {
          setElapsedSec(0);
        }
        if (!mutedRef.current) {
          p.unMute();
          p.setVolume(100);
        }
        p.playVideo();
        if (iframePrewarmedRef.current && p.getPlayerState() === 1) {
          hasPlayedOnceRef.current = true;
          playStartedAtRef.current = null;
          setIsPlaying(true);
          setIsBuffering(false);
          setIframeRevealed(true);
        } else {
          setIsBuffering(true);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleRestart = () => {
    if (!youtubeId) return;
    const p = playerRef.current;
    userWantsPlayRef.current = true;
    if (prewarmTimerRef.current) {
      window.clearInterval(prewarmTimerRef.current);
      prewarmTimerRef.current = null;
    }
    playStartedAtRef.current = null;
    seekBaselineSecRef.current = startSec;
    setElapsedSec(0);
    if (!p || !playerReady) {
      pendingPlayRef.current = true;
      setIframeRevealed(false);
      setIsBuffering(true);
      return;
    }
    try {
      forceDisableYouTubeCaptions(p);
      if (!mutedRef.current) {
        p.unMute();
        p.setVolume(100);
      }
      p.seekTo(startSec, true);
      p.playVideo();
      if (iframePrewarmedRef.current && p.getPlayerState() === 1) {
        hasPlayedOnceRef.current = true;
        setIsPlaying(true);
        setIsBuffering(false);
        setIframeRevealed(true);
      } else {
        setIframeRevealed(false);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!capturePlaySignal) return;
    setIsMuted(false);
    mutedRef.current = false;
    handleRestart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturePlaySignal]);

  const handleDownloadClipMp4 = async () => {
    setDlError(null);
    const safeBase =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40) || 'clip';

    // 1. Preferred 1-click path (works identically on desktop & mobile, NO recording, NO manual MP4 upload!)
    let apiReady = externalApiConfigured;
    if (!apiReady && sourceUrl) {
      try {
        const statusRes = await authFetch('/api/clips/download-api-status');
        if (statusRes.ok) {
          const statusData = (await statusRes.json()) as {
            configured?: boolean;
            provider?: string | null;
          };
          setExternalApiProvider(statusData.provider ?? null);
          if (
            statusData.configured === true &&
            (statusData.provider === 'apify' ||
              statusData.provider === 'cobalt' ||
              statusData.provider === 'custom')
          ) {
            apiReady = true;
            setExternalApiConfigured(true);
          }
        }
      } catch {
        // leave apiReady false and open Cobalt 2-step panel cleanly
      }
    }

    if (apiReady && sourceUrl) {
      setShowMobileDlPanel(false);
      setDlProgressDone(false);
      setDlElapsedSec(0);
      setDlProgressPct(4);
      setDlProgressLabel('Iniciando descarga en el servidor...');
      setDlState('converting');
      if (dlDoneTimerRef.current) {
        window.clearTimeout(dlDoneTimerRef.current);
        dlDoneTimerRef.current = null;
      }

      const startedAt = Date.now();
      const elapsedTimer = window.setInterval(() => {
        setDlElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 500);

      try {
        // Non-blocking background job so long Apify + FFmpeg runs never time out on mobile/PC
        const startRes = await authFetch('/api/clips/jobs/start-from-url', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId,
            scriptId,
            sourceUrl,
            sourceVideoId,
            startSec,
            endSec,
            aspectRatio: clipAspectRatio,
            subtitleStyle,
            subtitleBlocks: resolvedSubtitleBlocks,
            title: showTitleBox5s ? title : '',
            cameraCues:
              focusMode === 'left'
                ? [{ atSec: 0, cropX: SIDE_META.left.cropX }]
                : focusMode === 'right'
                  ? [{ atSec: 0, cropX: SIDE_META.right.cropX }]
                  : focusMode === 'center'
                    ? [{ atSec: 0, cropX: SIDE_META.center.cropX }]
                    : cameraCues.map((c) => ({ atSec: c.atSec, cropX: c.cropX })),
            channelBadges: channelBadgesState.activeBadges,
          }),
        });
        if (!startRes.ok) {
          const data = (await startRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            data.error || 'No se pudo iniciar la descarga desde la API externa.',
          );
        }
        const startData = (await startRes.json()) as { jobId?: string };
        const jobId = startData.jobId;
        if (!jobId) {
          throw new Error('El servidor no devolvió un ID de trabajo válido.');
        }

        // Poll until done or error (max ~8 min)
        let jobFinished = false;
        for (let attempt = 0; attempt < 420; attempt += 1) {
          await new Promise((r) => setTimeout(r, 1100));
          const progRes = await authFetch(
            `/api/clips/download-progress/${encodeURIComponent(jobId)}`,
          );
          if (!progRes.ok) continue;
          const p = (await progRes.json().catch(() => null)) as {
            percent?: number;
            label?: string;
            status?: 'running' | 'done' | 'error';
            error?: string | null;
          } | null;
          if (!p) continue;
          if (typeof p.percent === 'number' && p.percent > 0) {
            setDlProgressPct((prev) => Math.max(prev, Math.min(91, Math.round(p.percent!))));
          }
          if (typeof p.label === 'string' && p.label.trim()) {
            setDlProgressLabel(p.label.trim());
          }
          if (p.status === 'error') {
            throw new Error(
              p.error || p.label || 'No se pudo descargar el clip desde el enlace.',
            );
          }
          if (p.status === 'done') {
            jobFinished = true;
            break;
          }
        }
        if (!jobFinished) {
          throw new Error('Tiempo de espera agotado generando el clip en el servidor.');
        }

        setDlProgressPct(92);
        setDlProgressLabel('Cargando MP4 en el Editor...');
        const fileRes = await authFetch(
          `/api/clips/download-file/${encodeURIComponent(jobId)}`,
        );
        if (!fileRes.ok) {
          const errData = (await fileRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || 'No se pudo recuperar el MP4 generado.');
        }
        const contentLength = Number(fileRes.headers.get('content-length') || 0);
        let mp4Blob: Blob;
        if (fileRes.body && typeof fileRes.body.getReader === 'function') {
          const reader = fileRes.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const mbRec = (received / (1024 * 1024)).toFixed(1);
              if (contentLength > 0) {
                const mbTot = (contentLength / (1024 * 1024)).toFixed(1);
                const frac = Math.min(1, received / contentLength);
                setDlProgressPct(Math.round(92 + frac * 7));
                setDlProgressLabel(`Cargando MP4 (${mbRec} / ${mbTot} MB)...`);
              } else {
                setDlProgressPct(95);
                setDlProgressLabel(`Cargando MP4 (${mbRec} MB)...`);
              }
            }
          }
          mp4Blob = new Blob(chunks as BlobPart[], { type: 'video/mp4' });
        } else {
          mp4Blob = await fileRes.blob();
        }

        const outFilename = `${safeBase}.mp4`;
        attachEditorClipBlob(mp4Blob, outFilename, true, true);
        setDlProgressPct(100);
        setDlProgressLabel('¡Listo en el Editor sin botón de play!');
        setDlProgressDone(true);
        await downloadOrShareMp4(mp4Blob, outFilename);
        dlDoneTimerRef.current = window.setTimeout(() => {
          setDlProgressDone(false);
          setDlProgressPct(0);
          setDlProgressLabel('');
        }, 4000);
      } catch (err) {
        setDlProgressDone(false);
        setDlProgressPct(0);
        setDlProgressLabel('');
        setDlError(
          err instanceof Error
            ? err.message
            : 'No se pudo descargar y montar el clip MP4.',
        );
      } finally {
        window.clearInterval(elapsedTimer);
        setDlState('idle');
      }
      return;
    }

    // Fallback when no external download API is configured: open file picker to build clip in native Editor
    mobileVideoInputRef.current?.click();
  };

  const handleStartDesktopTabRecord = async () => {
    setDlError(null);
    setShowMobileDlPanel(false);
    const safeBase =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40) || 'clip';

    if (!isWebClipCaptureSupported() || !activeFrameRef.current) return;

    try {
      setDlState('recording');
      setDlElapsedSec(0);
      const handle = await startWebClipCapture({
        frameElement: activeFrameRef.current,
        filename: `${safeBase}.webm`,
        durationSec: clipDuration,
        onProgress: (el) => setDlElapsedSec(el),
      });
      downloadHandleRef.current = handle;

      setIsMuted(false);
      mutedRef.current = false;
      handleRestart();

      const recordedFile = await handle.promise;
      downloadHandleRef.current = null;

      setDlState('converting');
      const formData = new FormData();
      formData.append('video', recordedFile);
      formData.append('filename', `${safeBase}.mp4`);
      if (workspaceId) formData.append('workspaceId', String(workspaceId));
      if (scriptId) formData.append('scriptId', String(scriptId));

      const res = await authFetch('/api/clips/convert-to-mp4', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo convertir el vídeo a MP4.');
      }
      const mp4Blob = await res.blob();
      const outFilename = `${safeBase}.mp4`;
      attachEditorClipBlob(mp4Blob, outFilename, true, true);
      await downloadOrShareMp4(mp4Blob, outFilename);
    } catch (err) {
      downloadHandleRef.current = null;
      const msg =
        err instanceof Error ? err.message : 'No se pudo descargar el vídeo.';
      if (!/denied|cancel|abort/i.test(msg)) {
        setDlError(msg);
      }
    } finally {
      setShowRawYouTubePreview(false);
      setDlState('idle');
    }
  };

  const handleAndroidAutoCropFile = async (file: File | null) => {
    if (!file) return;
    setDlError(null);
    setShowMobileDlPanel(false);
    setDlProgressDone(false);
    setDlElapsedSec(0);
    setDlProgressPct(18);
    setDlProgressLabel('Subiendo grabación y detectando bordes...');
    setDlState('converting');
    const startedAt = Date.now();
    const elapsedTimer = window.setInterval(() => {
      setDlElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    const safeBase =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40) || 'clip';

    try {
      const formData = new FormData();
      formData.append('video', file);
      formData.append('filename', `${safeBase}.mp4`);
      formData.append('autoCrop', '1');
      formData.append('aspectRatio', clipAspectRatio);
      if (workspaceId) formData.append('workspaceId', String(workspaceId));
      if (scriptId) formData.append('scriptId', String(scriptId));

      setDlProgressPct(52);
      setDlProgressLabel(`Auto-recortando a ${clipAspectRatio} (sin bordes)...`);
      const res = await authFetch('/api/clips/convert-to-mp4', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo auto-recortar el vídeo.');
      }
      setDlProgressPct(90);
      setDlProgressLabel('Guardando MP4 en el Editor...');
      const mp4Blob = await res.blob();
      const outFilename = `${safeBase}.mp4`;
      attachEditorClipBlob(mp4Blob, outFilename, true);
      setDlProgressPct(100);
      setDlProgressLabel('¡MP4 auto-recortado y listo en el Editor!');
      setDlProgressDone(true);
      await downloadOrShareMp4(mp4Blob, outFilename);
      dlDoneTimerRef.current = window.setTimeout(() => {
        setDlProgressDone(false);
        setDlProgressPct(0);
        setDlProgressLabel('');
      }, 4000);
    } catch (err) {
      setDlProgressDone(false);
      setDlProgressPct(0);
      setDlProgressLabel('');
      setDlError(
        err instanceof Error
          ? err.message
          : 'No se pudo auto-recortar la grabación.',
      );
    } finally {
      window.clearInterval(elapsedTimer);
      setDlState('idle');
    }
  };

  const handleCopyLinkForCobalt = () => {
    if (!sourceUrl) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(sourceUrl).catch(() => {});
      }
    } catch {
      // Clipboard may be blocked in some contexts; link stays visible to copy manually
    }
    setCobaltCopied(true);
    window.setTimeout(() => setCobaltCopied(false), 3500);
  };

  const handleCobaltSourceFileToClip = async (file: File | null) => {
    if (!file) return;
    setDlError(null);
    const safeBase =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40) || 'clip';

    try {
      setDlState('converting');
      const formData = new FormData();
      formData.append('video', file);
      formData.append('startSec', String(startSec));
      formData.append('endSec', String(endSec));
      formData.append('aspectRatio', clipAspectRatio);
      formData.append('subtitleStyle', subtitleStyle);
      formData.append('subtitleBlocks', JSON.stringify(resolvedSubtitleBlocks));
      formData.append('title', showTitleBox5s ? title : '');
      formData.append(
        'cameraCues',
        JSON.stringify(
          focusMode === 'left'
            ? [{ atSec: 0, cropX: SIDE_META.left.cropX }]
            : focusMode === 'right'
              ? [{ atSec: 0, cropX: SIDE_META.right.cropX }]
              : focusMode === 'center'
                ? [{ atSec: 0, cropX: SIDE_META.center.cropX }]
                : cameraCues.map((c) => ({ atSec: c.atSec, cropX: c.cropX })),
        ),
      );
      formData.append(
        'channelBadges',
        JSON.stringify(channelBadgesState.activeBadges),
      );
      if (workspaceId) formData.append('workspaceId', String(workspaceId));
      if (scriptId) formData.append('scriptId', String(scriptId));

      const res = await authFetch('/api/clips/render-from-uploaded-source', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          data.error || 'No se pudo montar el clip desde el vídeo subido.',
        );
      }
      const mp4Blob = await res.blob();
      const outFilename = `${safeBase}.mp4`;
      attachEditorClipBlob(mp4Blob, outFilename, true);
      setShowMobileDlPanel(false);
      await downloadOrShareMp4(mp4Blob, outFilename);
    } catch (err) {
      setDlError(
        err instanceof Error
          ? err.message
          : 'No se pudo procesar el vídeo descargado de Cobalt.',
      );
    } finally {
      setDlState('idle');
    }
  };

  const handleMobileGalleryFileToMp4 = async (file: File | null) => {
    if (!file) return;
    setDlError(null);
    const safeBase =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40) || 'clip';
    try {
      const wantsSubtitles = Boolean(workspaceId) && subtitleStyle !== 'none';
      let blocksToBurn = resolvedSubtitleBlocks;

      if (wantsSubtitles) {
        setDlState('transcribing');
        try {
          const txData = new FormData();
          txData.append('video', file);
          const txRes = await authFetch(
            `/api/workspaces/${workspaceId}/subtitles/transcribe`,
            {
              method: 'POST',
              body: txData,
            },
          );
          if (txRes.ok) {
            const parsed = (await txRes.json()) as {
              transcription?: { blocks?: SubtitleBlock[] };
            };
            if (
              Array.isArray(parsed.transcription?.blocks) &&
              parsed.transcription.blocks.length > 0
            ) {
              blocksToBurn = regroupSubtitleBlocksForStyle(
                parsed.transcription.blocks,
                subtitleStyle,
              );
            }
          }
        } catch {
          // Fall back cleanly to clip blocks if real transcription fails
        }
      }

      setDlState('converting');
      const formData = new FormData();
      formData.append('video', file);
      let endpoint = '/api/clips/convert-to-mp4';
      if (wantsSubtitles && blocksToBurn.length > 0) {
        endpoint = `/api/workspaces/${workspaceId}/subtitles/render`;
        formData.append('subtitleStyle', subtitleStyle);
        formData.append('subtitleBlocks', JSON.stringify(blocksToBurn));
        formData.append('aspectRatio', clipAspectRatio);
      } else {
        formData.append('filename', `${safeBase}.mp4`);
      }

      const res = await authFetch(endpoint, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          data.error || 'No se pudo generar el vídeo MP4 en el servidor.',
        );
      }
      const mp4Blob = await res.blob();
      setShowMobileDlPanel(false);
      await downloadOrShareMp4(mp4Blob, `${safeBase}.mp4`);
    } catch (err) {
      setDlError(
        err instanceof Error ? err.message : 'No se pudo procesar el vídeo en el móvil.',
      );
    } finally {
      setDlState('idle');
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    mutedRef.current = nextMuted;
    const p = playerRef.current;
    if (p && playerReady) {
      try {
        if (nextMuted) {
          p.mute();
        } else {
          p.unMute();
          p.setVolume(100);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleSeekPercent = (percent: number) => {
    const clampedPct = Math.max(1, Math.min(100, percent));
    const nextElapsed = ((clampedPct - 1) / 99) * clipDuration;
    setElapsedSec(nextElapsed);
    const p = playerRef.current;
    if (p && playerReady) {
      try {
        p.seekTo(startSec + nextElapsed, true);
      } catch {
        // ignore
      }
    }
  };

  const progressPercent = Math.max(
    1,
    Math.min(100, Math.round((elapsedSec / Math.max(1, clipDuration)) * 100) || 1),
  );

  // 5-second title box visibility & smooth fade-out at 4.4s -> 5.0s
  const titleBoxVisible = showTitleBox5s && Boolean(title.trim()) && elapsedSec <= 5.0;
  const titleBoxFading = elapsedSec > 4.4 && elapsedSec <= 5.0;

  // Twitch / Kick live embed fallback (real video player, never a static thumbnail)
  const externalEmbedUrl = useMemo(() => {
    if (youtubeId) return null;
    if (sourcePlatform === 'twitch') return resolveTwitchEmbedUrl(sourceUrl);
    if (sourcePlatform === 'kick') return resolveKickEmbedUrl(sourceUrl);
    return null;
  }, [youtubeId, sourcePlatform, sourceUrl]);

  const handleDownloadEditorMp4 = () => {
    if (!editorVideoBlob) return;
    void downloadOrShareMp4(editorVideoBlob, editorVideoName);
  };

  const handleToggleEditorPlay = () => {
    const el = editorVideoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const topDownloadBar = (
    <div className="max-w-md mx-auto space-y-2">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {dlState === 'recording' ? (
          <button
            type="button"
            onClick={() => downloadHandleRef.current?.stop()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span className="font-mono tabular-nums">
              Parar y bajar ({Math.round(dlElapsedSec)}s/{Math.round(clipDuration)}s)
            </span>
          </button>
        ) : dlState === 'transcribing' ? (
          <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-950/50 border border-orange-500/40 text-orange-300 text-xs font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Sincronizando subtítulos...</span>
          </span>
        ) : dlState === 'converting' ? (
          <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 text-xs font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>
              {dlProgressLabel || (externalApiConfigured
                ? `Generando MP4 (${externalApiProvider === 'apify' ? 'Apify' : 'API'})...`
                : 'Generando MP4...')}
            </span>
          </span>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void handleDownloadClipMp4()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-300 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {externalApiConfigured
                  ? `Generar MP4 en Editor (${externalApiProvider === 'apify' ? '1-clic' : 'Directo'})`
                  : 'Subir vídeo al Editor MP4'}
              </span>
            </button>
            {isWebClipCaptureSupported() ? (
              <button
                type="button"
                onClick={() => {
                  if (!showRawYouTubePreview && youtubeId) {
                    setShowRawYouTubePreview(true);
                  }
                  void handleStartDesktopTabRecord();
                }}
                title="Captura el clip en vivo sin Apify ni webs externas y lo convierte a MP4"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-orange-300 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Grabar MP4 local</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => androidAutoCropInputRef.current?.click()}
                title="Sube tu grabación de pantalla de Android y la app recorta los bordes sola a 9:16 o 1:1"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-orange-300 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Auto-recortar grabación</span>
              </button>
            )}
            {externalApiConfigured && (
              <button
                type="button"
                onClick={() => mobileVideoInputRef.current?.click()}
                title="Sube un vídeo descargado de tu dispositivo y la app lo corta al tramo exacto con subtítulos"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Subir fuente</span>
              </button>
            )}
          </>
        )}
      </div>
      <input
        ref={androidAutoCropInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.m4v"
        onChange={(e) => {
          void handleAndroidAutoCropFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
        className="hidden"
      />
      {(dlState === 'converting' || dlProgressDone) && (
        <div className="rounded-lg bg-[#111115] border border-zinc-800 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium truncate">
              {dlProgressDone ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f97316] shrink-0" />
              )}
              <span className="truncate">
                {dlProgressLabel || 'Preparando descarga MP4...'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-[#f97316] shrink-0">
              {dlProgressPct}%{!dlProgressDone && dlElapsedSec > 0 ? ` · ${dlElapsedSec}s` : ''}
            </span>
          </div>
          <div className="w-full h-2 rounded-sm bg-zinc-900 border border-zinc-800 overflow-hidden">
            <div
              className={`h-full transition-[width] duration-500 ease-out ${
                dlProgressDone ? 'bg-emerald-500' : 'bg-[#f97316]'
              }`}
              style={{ width: `${Math.max(dlProgressDone ? 100 : 4, dlProgressPct)}%` }}
            />
          </div>
        </div>
      )}
      {dlError && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-950/40 border border-amber-800/60 text-[11px] text-amber-200">
          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>{dlError}</span>
        </div>
      )}
    </div>
  );

  // Built-in native MP4 Clip Editor (ZERO YouTube iframe, ZERO red play button, instant download & publish!)
  if (editorVideoUrl) {
    const edDur = Math.max(0.1, editorDuration || clipDuration);
    const edPct = Math.max(0, Math.min(100, Math.round((editorCurrentTime / edDur) * 100)));
    return (
      <div className="space-y-3">
        <div className="max-w-md mx-auto flex flex-wrap items-center justify-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 text-xs font-semibold">
            <Check className="w-3.5 h-3.5" />
            <span>Editor MP4 · Sin botón de play · Listo para publicar</span>
          </span>
          <button
            type="button"
            onClick={handleDownloadEditorMp4}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Descargar MP4</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (editorObjectUrlRef.current) {
                URL.revokeObjectURL(editorObjectUrlRef.current);
                editorObjectUrlRef.current = null;
              }
              setEditorVideoUrl(null);
              setEditorVideoBlob(null);
              setEditorPlaying(false);
              setEditorCurrentTime(0);
              setShowRawYouTubePreview(false);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Volver a editar</span>
          </button>
        </div>

        <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-3 sm:p-4">
          <div className="relative w-full max-w-[320px] sm:max-w-[340px] aspect-[9/16] rounded-lg overflow-hidden bg-black border border-zinc-800 select-none">
            <video
              ref={editorVideoRef}
              src={editorVideoUrl}
              controls
              playsInline
              muted={editorMuted}
              onPlay={() => setEditorPlaying(true)}
              onPause={() => setEditorPlaying(false)}
              onEnded={() => {
                setEditorPlaying(false);
                onPlaybackEnded?.();
              }}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setEditorDuration(d);
              }}
              onTimeUpdate={(e) => {
                setEditorCurrentTime(e.currentTarget.currentTime);
              }}
              className="w-full h-full object-contain bg-black"
            />
          </div>
        </div>

        <div className="max-w-sm mx-auto space-y-2 px-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
            <span className="text-zinc-200">
              {formatMmSs(editorCurrentTime)} / {formatMmSs(edDur)}
            </span>
            <span className="text-orange-400 font-semibold">{edPct}%</span>
          </div>
          <div className="relative flex items-center">
            <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden pointer-events-none">
              <div
                className="h-full bg-[#f97316] transition-[width] duration-75"
                style={{ width: `${edPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={edPct}
              aria-label="Posición del clip MP4"
              onChange={(e) => {
                const el = editorVideoRef.current;
                if (!el) return;
                const next = (Number(e.target.value) / 100) * edDur;
                el.currentTime = next;
                setEditorCurrentTime(next);
              }}
              className="absolute inset-0 w-full h-4 -top-1 opacity-0 cursor-pointer"
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleToggleEditorPlay}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              {editorPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pausar</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Reproducir</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                const el = editorVideoRef.current;
                if (!el) return;
                el.currentTime = 0;
                setEditorCurrentTime(0);
                void el.play().catch(() => {});
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>0:00</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMuted((m) => !m)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                editorMuted
                  ? 'bg-zinc-900 border-zinc-700 text-zinc-400'
                  : 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {editorMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{editorMuted ? 'Silenciado' : 'Audio'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (editorLoadingSaved) {
    return (
      <div className="max-w-md mx-auto rounded-xl bg-[#0b0b0e] border border-zinc-800 p-8 text-center space-y-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#f97316] mx-auto" />
        <p className="text-xs text-zinc-300">Cargando clip MP4 en el Editor...</p>
      </div>
    );
  }

  if (!youtubeId && externalEmbedUrl) {
    return (
      <div className="space-y-3">
        {topDownloadBar}
        <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
          <div
            ref={activeFrameRef}
            className="relative w-[250px] sm:w-[280px] aspect-[9/16] rounded-lg overflow-hidden bg-black border border-zinc-800"
          >
            <div
              className={
                clipAspectRatio === '1:1'
                  ? 'absolute top-[16.875%] inset-x-0 h-[56.25%] overflow-hidden bg-black'
                  : 'absolute inset-0 overflow-hidden bg-black'
              }
            >
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center bg-gradient-to-b from-zinc-900 via-zinc-950 to-black space-y-2.5">
                <p className="text-[11px] font-mono uppercase tracking-wider text-orange-400">
                  {sourcePlatform === 'twitch' ? 'Twitch' : sourcePlatform === 'kick' ? 'Kick' : 'Clip'}
                </p>
                <p className="text-xs font-semibold text-zinc-100 line-clamp-3">
                  {sourceTitle || title}
                </p>
                <p className="text-[11px] font-mono tabular-nums text-zinc-400">
                  {formatMmSs(startSec)} – {formatMmSs(endSec)}
                </p>
                <p className="text-[10px] text-zinc-500 leading-relaxed max-w-[200px]">
                  Sin reproductor externo ni botón de play. Genera o sube el MP4 arriba para verlo en el Editor.
                </p>
              </div>
            </div>
            {showTitleBox5s && title.trim() && (
              <div
                className={`absolute inset-x-3.5 z-20 pointer-events-none ${
                  clipAspectRatio === '1:1'
                    ? 'top-[16%] -translate-y-full'
                    : 'top-[14%]'
                }`}
              >
                <div className="rounded-lg bg-white/95 text-zinc-950 border-2 border-black shadow-[0_6px_22px_rgba(0,0,0,0.65)] px-3 py-1.5 text-center">
                  <p className="text-[11px] sm:text-xs font-extrabold leading-tight line-clamp-2">
                    {title}
                  </p>
                </div>
              </div>
            )}
            {subtitleStyle !== 'none' && resolvedSubtitleBlocks.length > 0 && (
              <div className="absolute inset-0 z-20 pointer-events-none">
                <VideoSubtitleOverlay
                  styleId={subtitleStyle}
                  blocks={resolvedSubtitleBlocks}
                  currentTime={resolvedSubtitleBlocks[0]?.startSec ?? 0}
                  aspectRatio={clipAspectRatio}
                />
              </div>
            )}
            <ChannelBadgesOverlay
              badges={channelBadgesState.activeBadges}
              framedSquare={clipAspectRatio === '1:1'}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#111115] border border-zinc-800">
            {(['9:16', '1:1'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setClipAspectRatio(ratio)}
                className={`px-2 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                  clipAspectRatio === ratio
                    ? 'bg-[#f97316] text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
          {FOCUS_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFocusMode(opt.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                focusMode === opt.id
                  ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                  : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <input
          ref={mobileVideoInputRef}
          type="file"
          accept="video/*,.mp4,.mov,.webm,.m4v"
          onChange={(e) => {
            void handleCobaltSourceFileToClip(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
          className="hidden"
        />
        <div className="max-w-md mx-auto">
          <ChannelBadgesEditor compact />
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        cleanExpanded
          ? 'fixed inset-0 z-50 bg-black/95 backdrop-blur-sm flex flex-col items-center justify-center p-4 gap-3 overflow-y-auto'
          : 'space-y-3'
      }
      onClick={cleanExpanded ? () => setCleanExpanded(false) : undefined}
    >
      {!cleanExpanded && topDownloadBar}
      {/* 9:16 Pure Unobstructed Video Canvas (NO app interface overlays inside!) */}
      <div
        className={
          cleanExpanded
            ? 'flex justify-center'
            : 'flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-3 sm:p-4'
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div
          ref={activeFrameRef}
          className={
            cleanExpanded
              ? 'relative isolate h-[74vh] max-h-[680px] aspect-[9/16] rounded-xl overflow-hidden bg-black border border-zinc-800 select-none shadow-2xl'
              : 'relative isolate w-[250px] sm:w-[280px] aspect-[9/16] rounded-lg overflow-hidden bg-black border border-zinc-800 select-none'
          }
        >
          {/* Real 16:9 YouTube Video overscanned (h-[148%] in 9:16, h-[172%] in 1:1 centered at -50%)
              so YouTube's top title bar AND bottom CC/chrome are completely cropped out & face framing tracks speakers.
              Hidden behind the clean cropped poster while UNSTARTED/CUED/ENDED so YouTube's red play button & title never show. */}
          {youtubeId && !embedError && (
            <div
              className={
                clipAspectRatio === '1:1'
                  ? 'absolute top-[16.875%] inset-x-0 h-[56.25%] overflow-hidden bg-black isolate'
                  : 'absolute inset-0 overflow-hidden bg-black isolate'
              }
            >
              {showRawYouTubePreview && (
                <div
                  className={`relative z-0 w-full h-full ${
                    iframeRevealed
                      ? 'opacity-100 visible transition-none'
                      : 'opacity-0 invisible pointer-events-none transition-none'
                  }`}
                >
                  <div
                    ref={hostRef}
                    className={`absolute top-1/2 left-1/2 ${overscanClass} pointer-events-none transition-none`}
                    style={{
                      transform: `translate(-${effectiveCropX}%, -50%)`,
                    }}
                  />
                </div>
              )}

              {/* Clean pixel-aligned poster cover (zero YouTube button, zero YouTube title, zero app play button) */}
              {(!showRawYouTubePreview || !iframeRevealed) && (
                <div
                  className="absolute inset-0 z-[5] bg-black overflow-hidden pointer-events-none"
                  style={{ transform: 'translateZ(0)' }}
                >
                  {posterUrl && (
                    <img
                      src={posterUrl}
                      alt=""
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        // YouTube serves a 120x90 grey placeholder when maxresdefault is missing
                        if (
                          img.naturalWidth < 320 &&
                          posterUrl.includes('maxresdefault.jpg')
                        ) {
                          setPosterUrl(
                            `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`,
                          );
                        }
                      }}
                      onError={() => {
                        if (posterUrl.includes('maxresdefault.jpg')) {
                          setPosterUrl(
                            `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`,
                          );
                        } else {
                          setPosterUrl(null);
                        }
                      }}
                      className={`absolute top-1/2 left-1/2 ${overscanClass} max-w-none object-cover select-none`}
                      style={{
                        transform: `translate(-${effectiveCropX}%, -50%)`,
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Completely clean click surface: ONLY interactive when user opted into raw YouTube preview */}
          {youtubeId && !embedError && showRawYouTubePreview && (
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={isPlaying ? 'Pausar vídeo' : 'Reproducir vídeo con audio'}
              className="absolute inset-0 z-10 w-full h-full flex items-center justify-center bg-transparent cursor-pointer"
            >
              {isBuffering && iframeRevealed && !cleanExpanded && dlState !== 'recording' ? (
                <Loader2 className="w-5 h-5 text-orange-400/80 animate-spin drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]" />
              ) : null}
            </button>
          )}

          {/* Embed Error Fallback */}
          {embedError && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-5 text-center bg-zinc-950/95 space-y-3">
              <AlertCircle className="w-6 h-6 text-amber-400" />
              <p className="text-xs text-zinc-200 leading-relaxed">{embedError}</p>
              <button
                type="button"
                onClick={() => mobileVideoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Subir MP4 al Editor</span>
              </button>
            </div>
          )}

          {/* 5-Second Hook Title Box ONLY (lowered into social-platform safe zone below top UI) */}
          {titleBoxVisible && !embedError && (
            <div
              className={`absolute inset-x-3.5 z-20 pointer-events-none transition-opacity duration-500 ${
                clipAspectRatio === '1:1'
                  ? 'top-[16%] -translate-y-full'
                  : 'top-[14%]'
              } ${titleBoxFading ? 'opacity-0' : 'opacity-100'}`}
            >
              <div className="rounded-lg bg-white/95 text-zinc-950 border-2 border-black shadow-[0_6px_22px_rgba(0,0,0,0.65)] px-3 py-1.5 text-center">
                <p className="text-[11px] sm:text-xs font-extrabold leading-tight line-clamp-2">
                  {title}
                </p>
              </div>
            </div>
          )}

          {/* Centered Real-Time Viral Subtitles Overlay (visible at 0:00 preview & synced during playback) */}
          {subtitleStyle !== 'none' && resolvedSubtitleBlocks.length > 0 && (
            <div className="absolute inset-0 z-20 pointer-events-none">
              <VideoSubtitleOverlay
                styleId={subtitleStyle}
                blocks={resolvedSubtitleBlocks}
                currentTime={
                  !isPlaying && elapsedSec <= 0.05
                    ? (resolvedSubtitleBlocks[0]?.startSec ?? 0)
                    : elapsedSec
                }
                aspectRatio={clipAspectRatio}
              />
            </div>
          )}

          {/* Optional Multi-Platform Channel Logo + Username Watermark Badges */}
          {!embedError && (
            <ChannelBadgesOverlay
              badges={channelBadgesState.activeBadges}
              framedSquare={clipAspectRatio === '1:1'}
            />
          )}
        </div>
      </div>

      {/* All Controls Cleanly OUTSIDE the Video Frame */}
      <div
        className={
          cleanExpanded
            ? 'w-full max-w-md space-y-2.5 bg-[#111115]/95 border border-zinc-800 rounded-xl p-3.5'
            : 'space-y-3'
        }
        onClick={(e) => e.stopPropagation()}
      >
        {/* Interactive 1% – 100% Playback Progress Bar + Exact Segment Info */}
        {youtubeId && !embedError && (
          <div className="max-w-sm mx-auto space-y-1.5 px-1">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-zinc-400">
                Tramo {formatMmSs(startSec)}–{formatMmSs(endSec)} ·{' '}
                <span className="text-zinc-200">
                  {formatMmSs(elapsedSec)} / {formatMmSs(clipDuration)}
                </span>
              </span>
              <span className="text-orange-400 font-semibold">
                {progressPercent}%
              </span>
            </div>
            <div className="relative flex items-center">
              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden pointer-events-none">
                <div
                  className="h-full bg-[#f97316] transition-[width] duration-75"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <input
                type="range"
                min={1}
                max={100}
                step={1}
                value={progressPercent}
                aria-label="Progreso del clip (1% a 100%)"
                onChange={(e) => handleSeekPercent(Number(e.target.value))}
                className="absolute inset-0 w-full h-4 -top-1 opacity-0 cursor-pointer"
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-zinc-600">
              <span>1%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>
        )}

        {/* Primary Editor Actions & Frame Controls (NO raw YouTube play-button iframe!) */}
        {youtubeId && !embedError && (
          <div className="space-y-2">
            {!showRawYouTubePreview && (
              <p className="max-w-sm mx-auto text-center text-[11px] text-amber-300/90 leading-relaxed">
                {externalApiConfigured
                  ? 'Pulsa "Generar MP4 en Editor" arriba para crear el archivo y verlo con los controles de Chrome (⋮ → Descargar).'
                  : 'Este clip solo tiene enlace (no hay API extractora en el servidor). Sube el vídeo .mp4/.mov arriba para verlo y descargarlo directo con los controles de Chrome (⋮).'}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {showRawYouTubePreview ? (
                <>
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pausar captura</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Iniciar captura</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>0:00</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      isMuted
                        ? 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                        : 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                    }`}
                  >
                    {isMuted ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>Silenciado</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Audio</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRawYouTubePreview(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cerrar captura</span>
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => setShowTitleBox5s((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  showTitleBox5s
                    ? 'bg-orange-500/15 border-orange-500/45 text-orange-300'
                    : 'bg-[#18181f] border-zinc-700 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <TypeIcon className="w-3.5 h-3.5" />
                <span>Título 5s</span>
              </button>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#18181f] border border-zinc-700">
                {(['9:16', '1:1'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setClipAspectRatio(ratio)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                      clipAspectRatio === ratio
                        ? 'bg-[#f97316] text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setCleanExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {cleanExpanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 text-orange-400" />
                    <span>Salir</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-orange-400" />
                    <span>Ver sin interfaz</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
        <input
          ref={mobileVideoInputRef}
          type="file"
          accept="video/*,.mp4,.mov,.webm,.m4v"
          onChange={(e) => {
            void handleCobaltSourceFileToClip(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
          className="hidden"
        />

        {/* Automatic Deep 2-Pass AI Auto-cara + 1% to 100% Live Progress Bar */}
        {youtubeId && !embedError && (
          <div className="max-w-md mx-auto rounded-lg bg-[#111115] border border-zinc-800/90 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <UserRound className="w-3.5 h-3.5 text-orange-400" />
                <span>Auto-cara IA (bajo demanda)</span>
                <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                  · {SIDE_META[activeCameraSide].shortLabel} ({activeCropXPercent}%)
                </span>
              </span>
              <button
                type="button"
                disabled={detectingFaces}
                onClick={() => void handleDetectFacesWithAI()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                {detectingFaces ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{detectProgress}%</span>
                  </>
                ) : detectCompleted ? (
                  <>
                    <Sparkles className="w-3 h-3" />
                    <span>Re-analizar IA</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3" />
                    <span>Activar Auto-cara IA</span>
                  </>
                )}
              </button>
            </div>

            {/* Live 1% -> 100% AI Auto-cara Progress Bar */}
            {(detectingFaces || detectCompleted) && (
              <div className="rounded-md bg-[#0b0b0e] border border-zinc-800/80 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-zinc-300 truncate">
                    {detectStage || 'Analizando caras y cambios de cámara...'}
                  </span>
                  <span className="font-mono font-bold text-orange-400 tabular-nums shrink-0">
                    {detectProgress}%
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-[width] duration-300 ${
                      detectProgress >= 100 ? 'bg-emerald-500' : 'bg-[#f97316]'
                    }`}
                    style={{ width: `${Math.max(1, Math.min(100, detectProgress))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                  <span>1%</span>
                  <span>50%</span>
                  <span>100%</span>
                </div>
              </div>
            )}

            {detectFacesNote && !detectingFaces && (
              <p className="text-[11px] text-zinc-400 leading-snug">
                {detectFacesNote}
              </p>
            )}

            {/* Compact Color-Coded Camera Timeline Track (always visible so AI cuts are clear at a glance) */}
            {focusMode === 'timeline' && (
              <div className="relative h-4 w-full rounded bg-zinc-900 border border-zinc-800 overflow-hidden flex">
                {cameraCues.map((cue, idx) => {
                  const nextAt =
                    idx < cameraCues.length - 1
                      ? cameraCues[idx + 1].atSec
                      : clipDuration;
                  const segDur = Math.max(0.5, nextAt - cue.atSec);
                  const widthPct = (segDur / Math.max(1, clipDuration)) * 100;
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onClick={() => handleJumpToRelativeSec(cue.atSec)}
                      title={`${formatMmSs(cue.atSec)} – ${SIDE_META[cue.side].label} (${cue.cropX}%)${cue.note ? ` · ${cue.note}` : ''}`}
                      style={{ width: `${widthPct}%` }}
                      className={`h-full border-r border-black/40 text-[9px] font-mono font-bold text-zinc-950 truncate px-1 cursor-pointer hover:brightness-110 transition-all ${SIDE_META[cue.side].barClass}`}
                    >
                      {widthPct >= 14 ? SIDE_META[cue.side].shortLabel : ''}
                    </button>
                  );
                })}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] pointer-events-none"
                  style={{
                    left: `${Math.min(100, (elapsedSec / Math.max(1, clipDuration)) * 100)}%`,
                  }}
                />
              </div>
            )}

            {/* Toggle for optional manual per-second overrides */}
            <div className="flex items-center justify-between pt-0.5">
              <button
                type="button"
                onClick={() => setShowManualAdjust((v) => !v)}
                className="text-[11px] text-zinc-400 hover:text-orange-300 transition-colors cursor-pointer"
              >
                {showManualAdjust
                  ? 'Ocultar ajuste manual por tiempo'
                  : 'Ajustar por tiempo manualmente (opcional)'}
              </button>
              <span className="text-[10px] font-mono text-zinc-500">
                {cameraCues.length} {cameraCues.length === 1 ? 'plano' : 'planos'}
              </span>
            </div>

            {showManualAdjust && (
              <div className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                {/* Mode Switcher */}
                <div className="flex flex-wrap items-center gap-1">
                  {FOCUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFocusMode(opt.id)}
                      className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                        focusMode === opt.id
                          ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                          : 'bg-[#0b0b0e] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Instant 1-Tap Perspective Cut Buttons at Current Timestamp */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-mono text-zinc-400 mr-0.5">
                    En {formatMmSs(elapsedSec)}:
                  </span>
                  {(['left', 'center', 'right'] as CameraSide[]).map((side) => (
                    <button
                      key={side}
                      type="button"
                      onClick={() => handleMarkCameraAtCurrentTime(side)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                        focusMode === 'timeline' && activeCameraSide === side
                          ? SIDE_META[side].activeBtnClass
                          : 'bg-[#0b0b0e] border-zinc-700/80 text-zinc-200 hover:border-orange-500/50'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{SIDE_META[side].label}</span>
                    </button>
                  ))}
                </div>

                {/* Precision Horizontal Face Fine-Tune Slider for Active Cue */}
                {focusMode === 'timeline' && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                      <span>Ajuste fino horizontal de este plano</span>
                      <span className="text-orange-300 tabular-nums">
                        {activeCropXPercent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={16}
                      max={84}
                      step={1}
                      value={activeCropXPercent}
                      aria-label="Posición horizontal de la cara"
                      onChange={(e) => handleFineTuneCurrentCropX(Number(e.target.value))}
                      className="w-full h-1.5 accent-[#f97316] cursor-pointer"
                    />
                    <div className="flex justify-between text-[9px] font-mono text-zinc-600">
                      <span>Izquierda</span>
                      <span>Centro</span>
                      <span>Derecha</span>
                    </div>
                  </div>
                )}

                {/* Editable Timestamp Cut Rows */}
                {focusMode === 'timeline' && (
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                    {cameraCues.map((cue, idx) => (
                      <div
                        key={cue.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0b0b0e] border border-zinc-800/80 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => handleJumpToRelativeSec(cue.atSec)}
                            className="font-mono text-orange-300 hover:underline cursor-pointer tabular-nums shrink-0"
                            title="Ir a este segundo"
                          >
                            {formatMmSs(cue.atSec)}
                          </button>
                          {idx > 0 && (
                            <input
                              type="number"
                              min={1}
                              max={clipDuration}
                              value={cue.atSec}
                              aria-label="Segundo del cambio de cámara"
                              onChange={(e) =>
                                handleUpdateCueSecond(cue.id, Number(e.target.value))
                              }
                              className="w-11 px-1 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[11px] font-mono tabular-nums text-zinc-200 focus:border-orange-500 focus:outline-none shrink-0"
                            />
                          )}
                          {cue.note && (
                            <span className="text-[10px] text-zinc-500 truncate">
                              {cue.note}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(['left', 'center', 'right'] as CameraSide[]).map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => handleUpdateCueSide(cue.id, s)}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium border cursor-pointer ${
                                cue.side === s
                                  ? SIDE_META[s].activeBtnClass
                                  : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-200'
                              }`}
                            >
                              {SIDE_META[s].shortLabel}
                            </button>
                          ))}
                          {idx > 0 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveCue(cue.id)}
                              aria-label="Eliminar corte de cámara"
                              className="p-0.5 text-zinc-500 hover:text-red-400 cursor-pointer ml-0.5"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {cameraCues.length > 1 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleResetTimeline}
                      className="text-[10px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      Reiniciar cortes
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Multi-Platform Channel Logo + Username Badges Editor */}
        {!cleanExpanded && (
          <div className="max-w-md mx-auto">
            <ChannelBadgesEditor compact />
          </div>
        )}

        {/* Quick Centered Subtitle Style Selector */}
        {onSelectSubtitleStyle && (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {STYLE_TOGGLES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectSubtitleStyle(opt.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  subtitleStyle === opt.id
                    ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                    : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
