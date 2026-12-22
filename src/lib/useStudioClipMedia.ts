import { useCallback, useEffect, useMemo, useState } from 'react';
import { authFetch } from './firebase.ts';
import { regroupSubtitleBlocksForStyle } from '../components/SubtitleStudioPanel.tsx';
import type {
  SubtitleBlock,
  SubtitleStyleId,
  SubtitleTranscriptionResult,
  VideoAspectRatio,
} from '../types.ts';

export interface StudioClipMediaController {
  videoFile: File | null;
  videoPreviewUrl: string | null;
  videoDurationSec: number | null;
  videoLoadError: string | null;
  aspectRatio: VideoAspectRatio;
  subtitleStyle: SubtitleStyleId;
  subtitleBlocks: SubtitleBlock[];
  transcribing: boolean;
  transcribeError: string | null;
  renderingSubtitles: boolean;
  renderError: string | null;
  renderedVideoBlob: Blob | null;
  renderedVideoUrl: string | null;
  renderedIsFresh: boolean;
  previewMode: 'live' | 'burned';
  loadedClipScriptId: number | null;
  loadedClipAlreadyBurned: boolean;
  setAspectRatio: (ratio: VideoAspectRatio) => void;
  setVideoDurationSec: (duration: number | null) => void;
  setVideoLoadError: (err: string | null) => void;
  setPreviewMode: (mode: 'live' | 'burned') => void;
  pickVideoFile: (file: File | null) => string | null;
  loadPreRenderedClipFile: (
    file: File,
    opts?: {
      scriptId?: number;
      aspectRatio?: VideoAspectRatio;
      alreadyBurned?: boolean;
    },
  ) => void;
  clearVideoFile: () => void;
  selectSubtitleStyle: (style: SubtitleStyleId) => void;
  updateSubtitleBlocks: (blocks: SubtitleBlock[]) => void;
  retranscribe: () => Promise<void>;
  renderSubtitledMp4: () => Promise<void>;
}

export function useStudioClipMedia(
  workspaceId: number | null,
): StudioClipMediaController {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [videoLoadError, setVideoLoadError] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('9:16');

  const [subtitleStyle, setSubtitleStyle] =
    useState<SubtitleStyleId>('hormozi_cyan');
  const [subtitleBlocks, setSubtitleBlocks] = useState<SubtitleBlock[]>([]);
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [renderingSubtitles, setRenderingSubtitles] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderedVideoBlob, setRenderedVideoBlob] = useState<Blob | null>(null);
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);
  const [renderedFingerprint, setRenderedFingerprint] = useState<string | null>(
    null,
  );
  const [previewMode, setPreviewMode] = useState<'live' | 'burned'>('live');
  const [loadedClipScriptId, setLoadedClipScriptId] = useState<number | null>(
    null,
  );
  const [loadedClipAlreadyBurned, setLoadedClipAlreadyBurned] = useState(false);

  // Reset clip media when switching workspaces
  useEffect(() => {
    setVideoFile(null);
    setVideoDurationSec(null);
    setVideoLoadError(null);
    setSubtitleBlocks([]);
    setTranscribeError(null);
    setRenderError(null);
    setRenderedVideoBlob(null);
    setRenderedFingerprint(null);
    setPreviewMode('live');
    setLoadedClipScriptId(null);
    setLoadedClipAlreadyBurned(false);
  }, [workspaceId]);

  useEffect(() => {
    if (!videoFile) {
      setVideoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [videoFile]);

  useEffect(() => {
    if (!renderedVideoBlob) {
      setRenderedVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(renderedVideoBlob);
    setRenderedVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [renderedVideoBlob]);

  const currentSubtitleFingerprint = useMemo(
    () => `${aspectRatio}:${subtitleStyle}:${JSON.stringify(subtitleBlocks)}`,
    [aspectRatio, subtitleStyle, subtitleBlocks],
  );

  const renderedIsFresh = Boolean(
    renderedVideoBlob &&
      renderedFingerprint &&
      renderedFingerprint === currentSubtitleFingerprint &&
      subtitleStyle !== 'none' &&
      subtitleBlocks.length > 0,
  );

  const runTranscribeForFile = useCallback(
    async (file: File, activeStyle: SubtitleStyleId) => {
      if (!workspaceId) return;
      setTranscribing(true);
      setTranscribeError(null);
      setRenderError(null);
      try {
        const formData = new FormData();
        formData.append('video', file);
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/subtitles/transcribe`,
          {
            method: 'POST',
            body: formData,
          },
        );
        const data = (await res.json()) as {
          transcription?: SubtitleTranscriptionResult;
          error?: string;
        };
        if (!res.ok || !data.transcription) {
          throw new Error(
            data.error || 'No se pudo transcribir el audio del vídeo.',
          );
        }
        const nextBlocks =
          activeStyle !== 'none'
            ? regroupSubtitleBlocksForStyle(
                data.transcription.blocks,
                activeStyle,
              )
            : data.transcription.blocks;
        setSubtitleBlocks(nextBlocks);
        const w = data.transcription.width;
        const h = data.transcription.height;
        if (w > 0 && h > 0 && Math.abs(w - h) / Math.max(w, h) <= 0.12) {
          setAspectRatio('1:1');
        } else if (h >= w) {
          setAspectRatio('9:16');
        } else {
          setAspectRatio('16:9');
        }
      } catch (err) {
        setTranscribeError(
          err instanceof Error
            ? err.message
            : 'Error al transcribir el audio automáticamente.',
        );
      } finally {
        setTranscribing(false);
      }
    },
    [workspaceId],
  );

  const pickVideoFile = useCallback(
    (file: File | null): string | null => {
      if (!file) return null;
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith('.mp4') &&
        !lower.endsWith('.mov') &&
        !lower.endsWith('.webm') &&
        !lower.endsWith('.m4v') &&
        !file.type.startsWith('video/')
      ) {
        return 'Formato no soportado. Sube un vídeo desde tu galería (.mp4, .mov o .webm).';
      }
      setVideoFile(file);
      setVideoDurationSec(null);
      setVideoLoadError(null);
      setSubtitleBlocks([]);
      setTranscribeError(null);
      setRenderError(null);
      setRenderedVideoBlob(null);
      setRenderedFingerprint(null);
      setPreviewMode('live');
      setLoadedClipScriptId(null);
      setLoadedClipAlreadyBurned(false);
      void runTranscribeForFile(file, subtitleStyle);
      return null;
    },
    [runTranscribeForFile, subtitleStyle],
  );

  const loadPreRenderedClipFile = useCallback(
    (
      file: File,
      opts?: {
        scriptId?: number;
        aspectRatio?: VideoAspectRatio;
        alreadyBurned?: boolean;
      },
    ) => {
      setVideoFile(file);
      setVideoDurationSec(null);
      setVideoLoadError(null);
      setAspectRatio(opts?.aspectRatio ?? '9:16');
      setSubtitleBlocks([]);
      setTranscribeError(null);
      setRenderError(null);
      setRenderedVideoBlob(null);
      setRenderedFingerprint(null);
      setPreviewMode('live');
      setLoadedClipScriptId(opts?.scriptId ?? null);
      setLoadedClipAlreadyBurned(Boolean(opts?.alreadyBurned));
    },
    [],
  );

  const clearVideoFile = useCallback(() => {
    setVideoFile(null);
    setVideoDurationSec(null);
    setVideoLoadError(null);
    setSubtitleBlocks([]);
    setTranscribeError(null);
    setRenderError(null);
    setRenderedVideoBlob(null);
    setRenderedFingerprint(null);
    setPreviewMode('live');
    setLoadedClipScriptId(null);
    setLoadedClipAlreadyBurned(false);
  }, []);

  const selectSubtitleStyle = useCallback(
    (nextStyle: SubtitleStyleId) => {
      setSubtitleStyle(nextStyle);
      setPreviewMode('live');
      setRenderError(null);
      if (nextStyle !== 'none' && subtitleBlocks.length > 0) {
        setSubtitleBlocks(
          regroupSubtitleBlocksForStyle(subtitleBlocks, nextStyle),
        );
      }
    },
    [subtitleBlocks, subtitleStyle],
  );

  const updateSubtitleBlocks = useCallback((next: SubtitleBlock[]) => {
    setSubtitleBlocks(next);
    setPreviewMode('live');
  }, []);

  const retranscribe = useCallback(async () => {
    if (!videoFile) return;
    await runTranscribeForFile(videoFile, subtitleStyle);
  }, [videoFile, runTranscribeForFile, subtitleStyle]);

  const renderSubtitledMp4 = useCallback(async () => {
    if (
      !workspaceId ||
      !videoFile ||
      subtitleStyle === 'none' ||
      subtitleBlocks.length === 0
    ) {
      return;
    }
    setRenderingSubtitles(true);
    setRenderError(null);
    try {
      const formData = new FormData();
      formData.append('video', videoFile);
      formData.append('subtitleStyle', subtitleStyle);
      formData.append('subtitleBlocks', JSON.stringify(subtitleBlocks));
      formData.append('aspectRatio', aspectRatio);

      const res = await authFetch(
        `/api/workspaces/${workspaceId}/subtitles/render`,
        {
          method: 'POST',
          body: formData,
        },
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errData.error || 'Error al renderizar los subtítulos con FFmpeg.',
        );
      }
      const blob = await res.blob();
      setRenderedVideoBlob(blob);
      setRenderedFingerprint(currentSubtitleFingerprint);
      setPreviewMode('burned');
    } catch (err) {
      setRenderError(
        err instanceof Error
          ? err.message
          : 'No se pudo renderizar el MP4 subtitulado.',
      );
    } finally {
      setRenderingSubtitles(false);
    }
  }, [
    workspaceId,
    videoFile,
    subtitleStyle,
    subtitleBlocks,
    aspectRatio,
    currentSubtitleFingerprint,
  ]);

  return {
    videoFile,
    videoPreviewUrl,
    videoDurationSec,
    videoLoadError,
    aspectRatio,
    subtitleStyle,
    subtitleBlocks,
    transcribing,
    transcribeError,
    renderingSubtitles,
    renderError,
    renderedVideoBlob,
    renderedVideoUrl,
    renderedIsFresh,
    previewMode,
    loadedClipScriptId,
    loadedClipAlreadyBurned,
    setAspectRatio,
    setVideoDurationSec,
    setVideoLoadError,
    setPreviewMode,
    pickVideoFile,
    loadPreRenderedClipFile,
    clearVideoFile,
    selectSubtitleStyle,
    updateSubtitleBlocks,
    retranscribe,
    renderSubtitledMp4,
  };
}
