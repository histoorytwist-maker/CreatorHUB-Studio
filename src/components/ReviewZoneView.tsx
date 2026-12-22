import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  Captions,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderArchive,
  Gauge,
  Loader2,
  Music,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { downloadOrShareMp4 } from '../lib/downloadVideo.ts';
import type { StudioClipMediaController } from '../lib/useStudioClipMedia.ts';
import {
  SOURCE_PLATFORM_META,
  buildYoutubeTimestampUrl,
  formatClipDuration,
  formatTimestampMmSs,
  getViralScoreStyle,
} from './ScriptGeneratorView.tsx';
import { VideoSubtitleOverlay } from './SubtitleStudioPanel.tsx';
import { VerticalClipPlayer } from './VerticalClipPlayer.tsx';
import type {
  ScriptDTO,
  ScriptFormatTone,
  ScriptStatus,
} from '../types.ts';

interface ReviewZoneViewProps {
  workspaceId: number;
  scripts: ScriptDTO[];
  initialSelectedId: number | null;
  clipMedia: StudioClipMediaController;
  onScriptsChanged: () => Promise<void>;
  onApprovedGoToPublish: (scriptId: number) => void;
  onGoToGenerator: () => void;
}

const TONE_LABELS: Record<ScriptFormatTone, string> = {
  short_60s: 'Short 60s',
  long_video: 'Vídeo largo',
  educational_history: 'Educativo/Historia',
  dynamic: 'Dinámico',
};

const STATUS_LABELS: Record<ScriptStatus, string> = {
  in_review: 'En Revisión',
  approved: 'Aprobado',
  published: 'Publicado',
  discarded: 'Descartado',
};

export function ReviewZoneView({
  workspaceId,
  scripts,
  initialSelectedId,
  clipMedia,
  onScriptsChanged,
  onApprovedGoToPublish,
  onGoToGenerator,
}: ReviewZoneViewProps) {
  const [filterStatus, setFilterStatus] = useState<
    'all' | 'in_review' | 'approved' | 'discarded' | 'published'
  >('all');
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId);
  const [confirmDiscardId, setConfirmDiscardId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<
    'save' | 'approve' | 'discard' | 'restore' | 'zip' | null
  >(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignSecondsLeft, setCampaignSecondsLeft] = useState(30 * 60);

  const [viewerTab, setViewerTab] = useState<'clip_mp4' | 'script_preview' | 'source'>(
    'clip_mp4',
  );
  const [replacedScriptId, setReplacedScriptId] = useState<number | null>(null);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [serverClipBlob, setServerClipBlob] = useState<Blob | null>(null);
  const [serverClipUrl, setServerClipUrl] = useState<string | null>(null);
  const [serverClipAspect, setServerClipAspect] = useState<'9:16' | '1:1'>('9:16');
  const [serverClipLoading, setServerClipLoading] = useState(false);
  const [serverClipError, setServerClipError] = useState<string | null>(null);
  const [convertingAspect, setConvertingAspect] = useState<'1:1' | '9:16' | null>(null);

  const reviewFileInputRef = useRef<HTMLInputElement | null>(null);
  const reviewVideoRef = useRef<HTMLVideoElement | null>(null);

  const [draft, setDraft] = useState({
    viralTitle: '',
    hook: '',
    body: '',
    cta: '',
    description: '',
    hashtags: '',
  });

  const filteredScripts = useMemo(
    () =>
      filterStatus === 'all'
        ? scripts
        : scripts.filter((s) => s.status === filterStatus),
    [scripts, filterStatus],
  );

  useEffect(() => {
    if (!campaignModalOpen) return;
    setCampaignSecondsLeft(30 * 60);
    const timer = window.setInterval(() => {
      setCampaignSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [campaignModalOpen]);

  useEffect(() => {
    if (initialSelectedId) {
      const target = scripts.find((s) => s.id === initialSelectedId);
      if (target) {
        if (
          target.status === 'in_review' ||
          target.status === 'approved' ||
          target.status === 'discarded' ||
          target.status === 'published'
        ) {
          setFilterStatus(target.status);
        }
        setSelectedId(target.id);
      }
    }
  }, [initialSelectedId, scripts]);

  const activeScript = useMemo(() => {
    const match = filteredScripts.find((s) => s.id === selectedId);
    return match ?? filteredScripts[0] ?? null;
  }, [filteredScripts, selectedId]);

  useEffect(() => {
    if (activeScript) {
      setDraft({
        viralTitle: activeScript.viralTitle,
        hook: activeScript.hook,
        body: activeScript.body,
        cta: activeScript.cta,
        description: activeScript.description,
        hashtags: activeScript.hashtags,
      });
      setConfirmDiscardId(null);
    }
  }, [activeScript?.id, activeScript?.updatedAt]);

  // Fetch real FFmpeg-cut 9:16 MP4 clip whenever the active script has one on the server
  useEffect(() => {
    if (!activeScript?.hasClipVideo) {
      setServerClipBlob(null);
      setServerClipUrl(null);
      setServerClipLoading(false);
      setServerClipError(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setServerClipLoading(true);
    setServerClipError(null);
    setServerClipAspect('9:16');
    setViewerTab('clip_mp4');

    void (async () => {
      try {
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/${activeScript.id}/clip-video`,
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            errJson.error || 'No se pudo cargar el archivo MP4 cortado de este clip.',
          );
        }
        const rawBlob = await res.blob();
        const blob =
          rawBlob.type === 'video/mp4'
            ? rawBlob
            : new Blob([rawBlob], { type: 'video/mp4' });
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setServerClipBlob(blob);
        setServerClipUrl(objectUrl);
      } catch (err) {
        if (!cancelled) {
          setServerClipBlob(null);
          setServerClipUrl(null);
          setServerClipError(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el vídeo del clip.',
          );
        }
      } finally {
        if (!cancelled) setServerClipLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [workspaceId, activeScript?.id, activeScript?.hasClipVideo]);

  // Clear per-script local replacement flag when switching clips
  useEffect(() => {
    setReplacedScriptId(null);
  }, [activeScript?.id]);

  // Switch automatically to MP4 tab if user attaches a video or clip has a saved MP4
  useEffect(() => {
    if (clipMedia.videoFile || activeScript?.hasClipVideo) {
      setViewerTab('clip_mp4');
    }
  }, [clipMedia.videoFile, activeScript?.hasClipVideo]);

  // 60fps sync for MP4 subtitle preview
  useEffect(() => {
    if (!videoPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (reviewVideoRef.current) {
        setVideoCurrentTime(reviewVideoRef.current.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [videoPlaying]);

  const hasYoutubeSource =
    activeScript?.sourcePlatform === 'youtube' &&
    /^[a-zA-Z0-9_-]{11}$/.test(activeScript.sourceVideoId);

  const counts = useMemo(
    () => ({
      all: scripts.length,
      in_review: scripts.filter((s) => s.status === 'in_review').length,
      approved: scripts.filter((s) => s.status === 'approved').length,
      discarded: scripts.filter((s) => s.status === 'discarded').length,
      published: scripts.filter((s) => s.status === 'published').length,
    }),
    [scripts],
  );

  const copyToClipboard = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
      setFeedback({ type: 'success', text: `${label} copiado al portapapeles.` });
    } catch {
      setFeedback({
        type: 'error',
        text: 'No se pudo copiar automáticamente. Selecciónalo y cópialo manualmente.',
      });
    }
  };

  const buildFullPublishText = (s: {
    viralTitle: string;
    description: string;
    hashtags: string;
  }): string => {
    return [s.viralTitle.trim(), s.description.trim(), s.hashtags.trim()]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleSave = async () => {
    if (!activeScript) return;
    setFeedback(null);
    setBusyAction('save');
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/${activeScript.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(draft),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudieron guardar los cambios.');
      }
      await onScriptsChanged();
      setFeedback({ type: 'success', text: 'Cambios guardados en el guion.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al guardar cambios.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const loadServerClipIntoPublisher = (script: ScriptDTO, blob: Blob) => {
    const safeName =
      script.viralTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 42) || `clip_${script.id}`;
    const suffix = serverClipAspect === '1:1' ? '1x1' : '9x16';
    const file = new File([blob], `${safeName}_${suffix}.mp4`, {
      type: 'video/mp4',
    });
    clipMedia.loadPreRenderedClipFile(file, {
      scriptId: script.id,
      aspectRatio: serverClipAspect,
      alreadyBurned: true,
    });
  };

  const handleDownloadActiveClip = async () => {
    if (!activeScript) return;
    const baseName =
      activeScript.viralTitle
        .slice(0, 36)
        .replace(/[^a-zA-Z0-9]+/g, '_') || `clip_${activeScript.id}`;

    if (serverClipBlob) {
      const suffix = serverClipAspect === '1:1' ? '1x1' : '9x16';
      await downloadOrShareMp4(serverClipBlob, `${baseName}_${suffix}.mp4`);
      return;
    }

    if (clipMedia.renderedVideoUrl && clipMedia.renderedIsFresh) {
      const res = await fetch(clipMedia.renderedVideoUrl);
      const blob = await res.blob();
      const suffix = clipMedia.aspectRatio === '1:1' ? '1x1' : clipMedia.aspectRatio === '16:9' ? '16x9' : '9x16';
      await downloadOrShareMp4(blob, `${baseName}_${suffix}_sub.mp4`);
      return;
    }

    if (clipMedia.videoFile) {
      await downloadOrShareMp4(clipMedia.videoFile, clipMedia.videoFile.name || `${baseName}.mp4`);
      return;
    }

    setFeedback({
      type: 'error',
      text: 'Primero genera o sube un clip MP4 en este guion para poder descargarlo.',
    });
  };

  const handleConvertServerClipAspect = async (targetAspect: '1:1' | '9:16') => {
    if (!activeScript || !serverClipBlob || convertingAspect) return;
    setConvertingAspect(targetAspect);
    setFeedback(null);
    try {
      const baseName =
        activeScript.viralTitle
          .slice(0, 36)
          .replace(/[^a-zA-Z0-9]+/g, '_') || `clip_${activeScript.id}`;
      const formData = new FormData();
      formData.append('video', serverClipBlob, `${baseName}.mp4`);
      formData.append(
        'filename',
        `${baseName}_${targetAspect === '1:1' ? '1x1' : '9x16'}.mp4`,
      );
      formData.append('aspectRatio', targetAspect);
      formData.append('autoCrop', '1');
      formData.append('workspaceId', String(workspaceId));
      formData.append('scriptId', String(activeScript.id));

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
      setServerClipBlob(convertedBlob);
      setServerClipUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setServerClipAspect(targetAspect);
      await onScriptsChanged();
      setFeedback({
        type: 'success',
        text:
          targetAspect === '1:1'
            ? 'Clip convertido a 1:1 sobre 9:16 y listo para descargar.'
            : 'Clip convertido a 9:16 vertical y listo para descargar.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Error inesperado al convertir el formato del clip.',
      });
    } finally {
      setConvertingAspect(null);
    }
  };

  const handleApprove = async () => {
    if (!activeScript) return;
    setFeedback(null);
    setBusyAction('approve');
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/${activeScript.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            ...draft,
            status: 'approved',
          }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo aprobar el guion.');
      }
      const approvedId = activeScript.id;
      if (activeScript.hasClipVideo && serverClipBlob) {
        loadServerClipIntoPublisher(activeScript, serverClipBlob);
      }
      await onScriptsChanged();
      onApprovedGoToPublish(approvedId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al aprobar el guion.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadForCampaign = async () => {
    if (!activeScript) return;
    const text = buildFullPublishText(draft);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Ignore clipboard failure silently so download still proceeds
    }
    await handleDownloadActiveClip();
    if (serverClipBlob || clipMedia.videoFile) {
      setCampaignModalOpen(true);
    }
  };

  const handleDownloadApprovedZip = async () => {
    const approvedList = scripts.filter((s) => s.status === 'approved');
    if (approvedList.length === 0) {
      setFeedback({
        type: 'error',
        text: 'No hay clips aprobados todavía para empaquetar en .zip.',
      });
      return;
    }

    setBusyAction('zip');
    setFeedback(null);
    try {
      const zip = new JSZip();
      let mp4Count = 0;
      const summaryLines: string[] = [];

      for (let i = 0; i < approvedList.length; i++) {
        const s = approvedList[i];
        const safeName =
          s.viralTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
            .slice(0, 38) || `clip_${s.id}`;
        const prefix = `${String(i + 1).padStart(2, '0')}_${safeName}`;

        const txtContent = [
          `TÍTULO:\n${s.viralTitle}`,
          `DESCRIPCIÓN:\n${s.description}`,
          `HASHTAGS:\n${s.hashtags}`,
          `GANCHO (0-5s):\n${s.hook}`,
          `CUERPO:\n${s.body}`,
          `CTA:\n${s.cta}`,
        ].join('\n\n');

        zip.file(`${prefix}_texto.txt`, txtContent);
        summaryLines.push(
          `${i + 1}. ${s.viralTitle}\n   Hashtags: ${s.hashtags}\n   MP4: ${s.hasClipVideo ? 'Incluido' : 'Pendiente de subir'}`,
        );

        if (s.hasClipVideo) {
          try {
            const res = await authFetch(
              `/api/workspaces/${workspaceId}/scripts/${s.id}/clip-video`,
            );
            if (res.ok) {
              const blob = await res.blob();
              zip.file(`${prefix}.mp4`, blob);
              mp4Count += 1;
            }
          } catch {
            // Skip unavailable temporary MP4 and continue packing others
          }
        } else if (activeScript?.id === s.id && clipMedia.videoFile) {
          zip.file(`${prefix}.mp4`, clipMedia.videoFile);
          mp4Count += 1;
        }
      }

      zip.file(
        '00_RESUMEN_CLIPS_APROBADOS.txt',
        `CLIPS APROBADOS (${approvedList.length} · ${mp4Count} vídeos MP4 incluidos)\n\n${summaryLines.join('\n\n')}\n`,
      );

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `clips_aprobados_${approvedList.length}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      setFeedback({
        type: 'success',
        text: `ZIP descargado con ${approvedList.length} textos (título, descripción y hashtags) y ${mp4Count} archivo${mp4Count === 1 ? '' : 's'} MP4.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo generar el archivo .zip de aprobados.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestore = async () => {
    if (!activeScript) return;
    setFeedback(null);
    setBusyAction('restore');
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/scripts/${activeScript.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: 'in_review' }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'No se pudo restaurar el clip.');
      }
      await onScriptsChanged();
      setFilterStatus('in_review');
      setSelectedId(activeScript.id);
      setFeedback({ type: 'success', text: 'Clip restaurado a Por revisar.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al restaurar el clip.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscard = async () => {
    if (!activeScript) return;
    setFeedback(null);
    setBusyAction('discard');
    try {
      if (activeScript.status === 'discarded') {
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/${activeScript.id}`,
          { method: 'DELETE' },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || 'No se pudo eliminar el guion.');
        }
        setConfirmDiscardId(null);
        setSelectedId(null);
        await onScriptsChanged();
        setFeedback({ type: 'success', text: 'Guion eliminado definitivamente.' });
      } else {
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/scripts/${activeScript.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ status: 'discarded' }),
          },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || 'No se pudo descartar el guion.');
        }
        setConfirmDiscardId(null);
        await onScriptsChanged();
        setFeedback({
          type: 'success',
          text: 'Clip movido a Descartados. Puedes restaurarlo cuando quieras.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al descartar el guion.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + ZIP Approved + Paso 3 Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-zinc-800/80">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-50 tracking-tight text-balance">
            Zona de Revisión
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Revisa clips, edita título, descripción y hashtags, descárgalos sueltos o en .zip y súbelos directo.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 self-start lg:self-auto">
          {counts.approved > 0 && (
            <button
              type="button"
              disabled={busyAction === 'zip'}
              onClick={() => void handleDownloadApprovedZip()}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-emerald-500/45 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {busyAction === 'zip' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderArchive className="w-3.5 h-3.5" />
              )}
              <span>
                {busyAction === 'zip'
                  ? 'Creando .zip...'
                  : `Descargar aprobados (.zip)`}
              </span>
            </button>
          )}

          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#111115] border border-zinc-800 shrink-0">
            {(
              [
                { id: 'all', label: 'Todos', count: counts.all },
                { id: 'in_review', label: 'Por revisar', count: counts.in_review },
                { id: 'approved', label: 'Aprobados', count: counts.approved },
                { id: 'discarded', label: 'Descartados', count: counts.discarded },
                { id: 'published', label: 'Publicados', count: counts.published },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilterStatus(tab.id);
                  setFeedback(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  filterStatus === tab.id
                    ? 'bg-[#f97316] text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    filterStatus === tab.id ? 'text-zinc-900' : 'text-zinc-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-3 p-4 rounded-lg border text-sm ${
            feedback.type === 'error'
              ? 'bg-red-950/40 border-red-800/70 text-red-200'
              : 'bg-emerald-950/35 border-emerald-800/60 text-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {filteredScripts.length === 0 ? (
        <div className="rounded-xl bg-[#111115] border border-zinc-800/90 p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#18181f] border border-zinc-800 flex items-center justify-center mx-auto">
            <ClipboardCheck className="w-6 h-6 text-zinc-400" />
          </div>
          <div className="max-w-md mx-auto">
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              {filterStatus === 'in_review'
                ? 'No hay clips por revisar'
                : filterStatus === 'approved'
                  ? 'Aún no hay clips aprobados'
                  : filterStatus === 'discarded'
                    ? 'No hay clips descartados'
                    : filterStatus === 'published'
                      ? 'Aún no hay clips publicados'
                      : 'Todavía no has generado ningún clip'}
            </h2>
            <p className="mt-1.5 text-sm text-zinc-400">
              {filterStatus === 'in_review' || filterStatus === 'all'
                ? 'Pega cualquier enlace de YouTube, Twitch o Kick en el Generador de Scripts para crear tu próximo clip.'
                : 'Los clips aparecerán aquí automáticamente según cambies su estado.'}
            </p>
          </div>
          {(filterStatus === 'in_review' || filterStatus === 'all') && (
            <button
              type="button"
              onClick={onGoToGenerator}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Ir al Generador de Scripts</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Script Queue List */}
          <div className="xl:col-span-4 rounded-xl bg-[#111115] border border-zinc-800/90 divide-y divide-zinc-800/80 overflow-hidden">
            {filteredScripts.map((script) => {
              const isSelected = activeScript?.id === script.id;
              return (
                <button
                  key={script.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(script.id);
                    setFeedback(null);
                  }}
                  className={`w-full p-4 text-left transition-colors cursor-pointer flex gap-3.5 ${
                    isSelected
                      ? 'bg-[#1a1a22]'
                      : 'hover:bg-[#15151b]'
                  }`}
                >
                  {script.sourceThumbnail && (
                    <img
                      src={script.sourceThumbnail}
                      alt={script.sourceTitle}
                      referrerPolicy="no-referrer"
                      className="w-16 h-12 rounded object-cover border border-zinc-800 shrink-0 mt-0.5"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-sm font-semibold line-clamp-2 leading-snug ${
                          isSelected ? 'text-orange-400' : 'text-zinc-100'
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
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                      <span
                        className={`font-medium ${SOURCE_PLATFORM_META[script.sourcePlatform].accentText}`}
                      >
                        {SOURCE_PLATFORM_META[script.sourcePlatform].label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{TONE_LABELS[script.formatTone]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-zinc-400">
                        {formatClipDuration(script.durationSeconds)}
                      </span>
                      {script.hasClipVideo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[10px] font-semibold text-emerald-400">
                            MP4 9:16
                          </span>
                        </>
                      )}
                      {script.songUrl && (
                        <>
                          <span aria-hidden="true">·</span>
                          <Music
                            className="w-3 h-3 text-orange-400 shrink-0"
                            aria-label="Con canción sincronizada"
                          />
                        </>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Script Full Editor */}
          {activeScript && (
            <div className="xl:col-span-8 rounded-xl bg-[#111115] border border-zinc-800/90 p-6 sm:p-7 space-y-6">
              {/* Top Meta & Source Link */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-zinc-800/80">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    <span
                      className={
                        activeScript.status === 'approved'
                          ? 'text-emerald-400 font-medium'
                          : activeScript.status === 'in_review'
                            ? 'text-amber-400 font-medium'
                            : 'text-zinc-300 font-medium'
                      }
                    >
                      {STATUS_LABELS[activeScript.status]}
                    </span>
                    <span className="text-zinc-600" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`font-semibold ${SOURCE_PLATFORM_META[activeScript.sourcePlatform].accentText}`}
                    >
                      {SOURCE_PLATFORM_META[activeScript.sourcePlatform].label}
                    </span>
                    <span className="text-zinc-600" aria-hidden="true">
                      ·
                    </span>
                    <span>{TONE_LABELS[activeScript.formatTone]}</span>
                    <span className="text-zinc-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {formatClipDuration(activeScript.durationSeconds)}
                    </span>
                    {typeof activeScript.clipStartSec === 'number' &&
                      typeof activeScript.clipEndSec === 'number' && (
                        <>
                          <span className="text-zinc-600" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-orange-300">
                            Tramo {formatTimestampMmSs(activeScript.clipStartSec)}–
                            {formatTimestampMmSs(activeScript.clipEndSec)}
                          </span>
                        </>
                      )}
                    <span className="text-zinc-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-zinc-500">
                      Editado{' '}
                      {new Date(activeScript.updatedAt).toLocaleString('es-ES', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5 truncate">
                    {activeScript.sourcePlatform === 'upload' ? 'Origen' : 'Referencia'}:{' '}
                    {activeScript.sourceTitle}
                  </p>
                </div>

                {/* Viral Score Compact Pill */}
                <div
                  className={`shrink-0 rounded-lg border px-3.5 py-2 flex items-center gap-2.5 ${getViralScoreStyle(activeScript.viralScore).boxClass}`}
                >
                  <Gauge
                    className={`w-4 h-4 shrink-0 ${getViralScoreStyle(activeScript.viralScore).textClass}`}
                  />
                  <div>
                    <div className="flex items-baseline gap-0.5 leading-none">
                      <span
                        className={`font-mono tabular-nums text-lg font-bold ${getViralScoreStyle(activeScript.viralScore).textClass}`}
                      >
                        {activeScript.viralScore}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">/100</span>
                    </div>
                    <p className="text-[10px] text-zinc-300 mt-0.5">
                      {getViralScoreStyle(activeScript.viralScore).label}
                    </p>
                  </div>
                </div>
              </div>

              {activeScript.viralScoreReason && (
                <p className="text-xs text-zinc-300 bg-[#0b0b0e] border border-zinc-800/80 rounded-lg px-3.5 py-2.5 leading-relaxed">
                  <span className="font-medium text-zinc-200">Evaluación viral:</span>{' '}
                  {activeScript.viralScoreReason}
                </p>
              )}

              {activeScript.songUrl && (
                <div className="rounded-lg bg-[#0b0b0e] border border-orange-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    {activeScript.songThumbnail && (
                      <img
                        src={activeScript.songThumbnail}
                        alt={activeScript.songTitle ?? 'Canción de YouTube'}
                        referrerPolicy="no-referrer"
                        className="w-16 h-11 rounded object-cover border border-zinc-800 shrink-0 mt-0.5"
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1 font-semibold text-orange-400">
                          <Music className="w-3.5 h-3.5" />
                          <span>Canción sincronizada</span>
                        </span>
                        {activeScript.songSegmentLabel && (
                          <span className="font-mono text-emerald-400">
                            {activeScript.songSegmentLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-medium text-zinc-100 truncate">
                        {activeScript.songTitle ?? 'Canción de YouTube'}
                      </p>
                      {activeScript.songSyncNotes && (
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {activeScript.songSyncNotes}
                        </p>
                      )}
                    </div>
                  </div>
                  {buildYoutubeTimestampUrl(
                    activeScript.songUrl,
                    activeScript.songStartSec,
                  ) && (
                    <a
                      href={
                        buildYoutubeTimestampUrl(
                          activeScript.songUrl,
                          activeScript.songStartSec,
                        ) ?? activeScript.songUrl
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1a1a22] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-orange-300 whitespace-nowrap shrink-0 transition-colors self-start sm:self-center"
                    >
                      <span>
                        Escuchar ({formatTimestampMmSs(activeScript.songStartSec ?? 0)})
                      </span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              )}

              {/* Interactive Clip Viewer inside Zona de Revisión */}
              <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800/90 p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Film className="w-4 h-4 text-orange-400 shrink-0" />
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Vista previa del clip generado
                    </h2>
                  </div>
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#111115] border border-zinc-800 self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setViewerTab('clip_mp4');
                      }}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        viewerTab === 'clip_mp4'
                          ? 'bg-[#1f1f28] text-orange-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {activeScript.hasClipVideo
                        ? `Clip ${serverClipAspect} cortado ✓`
                        : `Archivo MP4${clipMedia.videoFile ? ' ✓' : ''}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setViewerTab('script_preview');
                        if (reviewVideoRef.current) reviewVideoRef.current.pause();
                        setVideoPlaying(false);
                      }}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        viewerTab === 'script_preview'
                          ? 'bg-[#1f1f28] text-orange-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Clip 9:16 (Vídeo + Audio)
                    </button>
                    {activeScript.sourcePlatform !== 'upload' && (
                      <button
                        type="button"
                        onClick={() => {
                          setViewerTab('source');
                          if (reviewVideoRef.current) reviewVideoRef.current.pause();
                          setVideoPlaying(false);
                        }}
                        className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          viewerTab === 'source'
                            ? 'bg-[#1f1f28] text-orange-300'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Vídeo completo
                      </button>
                    )}
                  </div>
                </div>

                <input
                  ref={reviewFileInputRef}
                  type="file"
                  accept=".mp4,.mov,video/mp4,video/quicktime"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    const err = clipMedia.pickVideoFile(file);
                    if (err) {
                      setFeedback({ type: 'error', text: err });
                    } else if (file && activeScript) {
                      setReplacedScriptId(activeScript.id);
                      const mp4Blob =
                        file.type === 'video/mp4'
                          ? file
                          : new Blob([file], { type: 'video/mp4' });
                      const instantUrl = URL.createObjectURL(mp4Blob);
                      setServerClipBlob(mp4Blob);
                      setServerClipUrl((prev) => {
                        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
                        return instantUrl;
                      });
                      setServerClipError(null);
                      if (file.size <= 35 * 1024 * 1024) {
                        const fd = new FormData();
                        fd.append('video', file, file.name);
                        void authFetch(
                          `/api/workspaces/${workspaceId}/scripts/${activeScript.id}/clip-video`,
                          { method: 'POST', body: fd },
                        )
                          .then(async (res) => {
                            if (res.ok) {
                              setReplacedScriptId(null);
                              await onScriptsChanged();
                            }
                          })
                          .catch(() => {});
                      }
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {viewerTab === 'clip_mp4' && (
                  activeScript.hasClipVideo && replacedScriptId !== activeScript.id ? (
                    serverClipLoading ? (
                      <div className="rounded-lg bg-[#070709] border border-zinc-800/80 p-10 flex items-center justify-center gap-2.5 text-xs text-zinc-300">
                        <Loader2 className="w-4 h-4 text-orange-400 animate-spin" />
                        <span>Cargando clip 9:16 generado con FFmpeg...</span>
                      </div>
                    ) : serverClipUrl && serverClipBlob ? (
                      <div className="space-y-3">
                        <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
                          <div className="relative w-full max-w-[320px] sm:max-w-[340px] aspect-[9/16] rounded-md overflow-hidden bg-black border border-zinc-800">
                            <video
                              key={`srv-${serverClipUrl}`}
                              ref={reviewVideoRef}
                              src={serverClipUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-contain bg-black"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="text-zinc-200 font-medium truncate">
                              Clip {serverClipAspect} cortado automáticamente
                              {typeof activeScript.clipStartSec === 'number' &&
                              typeof activeScript.clipEndSec === 'number'
                                ? ` (${formatTimestampMmSs(activeScript.clipStartSec)}–${formatTimestampMmSs(activeScript.clipEndSec)})`
                                : ''}
                            </p>
                            <p className="text-emerald-400/90 font-mono mt-0.5">
                              {(serverClipBlob.size / (1024 * 1024)).toFixed(2)} MB · Subtítulos centrados quemados
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={convertingAspect !== null}
                              onClick={() => void handleConvertServerClipAspect('1:1')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#18181f] hover:bg-zinc-800 border border-orange-500/45 text-orange-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {convertingAspect === '1:1' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Film className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {convertingAspect === '1:1'
                                  ? 'Convirtiendo...'
                                  : '1:1 sobre 9:16'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={convertingAspect !== null}
                              onClick={() => void handleConvertServerClipAspect('9:16')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {convertingAspect === '9:16' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Film className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {convertingAspect === '9:16' ? 'Convirtiendo...' : '9:16'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={convertingAspect !== null}
                              onClick={() => {
                                loadServerClipIntoPublisher(activeScript, serverClipBlob);
                                setFeedback({
                                  type: 'success',
                                  text: `Clip ${serverClipAspect} cargado en Publicar. Pulsa "Aprobar y pasar a Publicar" cuando quieras.`,
                                });
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <Film className="w-3.5 h-3.5" />
                              <span>Cargar en Publicar</span>
                            </button>
                            <a
                              href={serverClipUrl}
                              download={`${activeScript.viralTitle.slice(0, 36).replace(/[^a-zA-Z0-9]+/g, '_') || 'clip'}_${serverClipAspect === '1:1' ? '1x1' : '9x16'}.mp4`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Descargar MP4</span>
                            </a>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 p-5 text-center space-y-3">
                        <p className="text-xs text-amber-200 max-w-md mx-auto leading-relaxed">
                          {serverClipError ||
                            'El archivo MP4 de este clip anterior no estaba guardado en la base de datos. Súbelo aquí para que quede guardado permanentemente en la web y la vista previa.'}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => reviewFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Subir clip (.mp4 / .mov)</span>
                          </button>
                          <button
                            type="button"
                            onClick={onGoToGenerator}
                            className="px-3.5 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                          >
                            Volver al Generador
                          </button>
                        </div>
                      </div>
                    )
                  ) : clipMedia.videoPreviewUrl && clipMedia.videoFile ? (
                    <div className="space-y-3">
                      <div className="flex justify-center bg-[#070709] rounded-lg border border-zinc-800/80 p-4">
                        <div
                          className={
                            clipMedia.aspectRatio === '16:9'
                              ? 'relative w-full aspect-video rounded-md overflow-hidden bg-black border border-zinc-800'
                              : 'relative w-full max-w-[320px] sm:max-w-[340px] aspect-[9/16] rounded-md overflow-hidden bg-black border border-zinc-800'
                          }
                        >
                          <div
                            className={
                              clipMedia.aspectRatio === '1:1' &&
                              clipMedia.previewMode === 'live'
                                ? 'absolute top-[16.875%] inset-x-0 h-[56.25%] overflow-hidden bg-black'
                                : 'absolute inset-0 overflow-hidden bg-black'
                            }
                          >
                            <video
                              key={`rev-${clipMedia.previewMode === 'burned' && clipMedia.renderedVideoUrl ? clipMedia.renderedVideoUrl : clipMedia.videoPreviewUrl}`}
                              ref={reviewVideoRef}
                              src={
                                clipMedia.previewMode === 'burned' &&
                                clipMedia.renderedVideoUrl
                                  ? clipMedia.renderedVideoUrl
                                  : clipMedia.videoPreviewUrl
                              }
                              controls
                              playsInline
                              preload="metadata"
                              onPlay={() => setVideoPlaying(true)}
                              onPause={() => {
                                setVideoPlaying(false);
                                if (reviewVideoRef.current) {
                                  setVideoCurrentTime(reviewVideoRef.current.currentTime);
                                }
                              }}
                              onEnded={() => setVideoPlaying(false)}
                              onTimeUpdate={(e) =>
                                setVideoCurrentTime(e.currentTarget.currentTime)
                              }
                              onSeeked={(e) =>
                                setVideoCurrentTime(e.currentTarget.currentTime)
                              }
                              className={`w-full h-full bg-black ${
                                clipMedia.aspectRatio === '1:1' &&
                                clipMedia.previewMode === 'live'
                                  ? 'object-cover'
                                  : 'object-contain'
                              }`}
                            />
                          </div>
                          {clipMedia.previewMode === 'live' && (
                            <VideoSubtitleOverlay
                              styleId={clipMedia.subtitleStyle}
                              blocks={
                                clipMedia.subtitleBlocks.length > 0
                                  ? clipMedia.subtitleBlocks
                                  : activeScript.clipSubtitleBlocks
                              }
                              currentTime={videoCurrentTime}
                              aspectRatio={clipMedia.aspectRatio}
                            />
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="text-zinc-200 font-medium truncate">
                            {clipMedia.videoFile.name}
                          </p>
                          <p className="text-zinc-500 font-mono mt-0.5">
                            {clipMedia.subtitleStyle !== 'none' &&
                            (clipMedia.subtitleBlocks.length > 0 ||
                              activeScript.clipSubtitleBlocks.length > 0)
                              ? clipMedia.renderedIsFresh
                                ? 'Subtítulos quemados (MP4 FFmpeg)'
                                : 'Subtítulos listos en vivo en Revisión'
                              : 'Sin subtítulos activos'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {clipMedia.renderedVideoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                clipMedia.setPreviewMode(
                                  clipMedia.previewMode === 'burned' ? 'live' : 'burned',
                                )
                              }
                              className="px-2.5 py-1.5 rounded-md bg-orange-500/12 border border-orange-500/40 text-orange-300 text-xs font-medium cursor-pointer"
                            >
                              {clipMedia.previewMode === 'burned'
                                ? 'Viendo MP4 FFmpeg'
                                : 'Ver MP4 quemado'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={onGoToGenerator}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                          >
                            <Captions className="w-3.5 h-3.5 text-orange-400" />
                            <span>Editar subtítulos</span>
                          </button>
                          <a
                            href={
                              clipMedia.previewMode === 'burned' && clipMedia.renderedVideoUrl
                                ? clipMedia.renderedVideoUrl
                                : clipMedia.videoPreviewUrl
                            }
                            download={clipMedia.videoFile.name || 'clip.mp4'}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Descargar MP4</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => reviewFileInputRef.current?.click()}
                            className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                          >
                            Cambiar vídeo
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-amber-700/60 bg-[#0b0b0e] p-6 text-center space-y-3">
                      <p className="text-sm font-semibold text-zinc-100">
                        Este clip todavía no tiene un archivo MP4
                      </p>
                      <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                        Sin una API extractora configurada en el servidor, un enlace por sí solo no genera el MP4 automáticamente. Sube tu archivo .mp4/.mov aquí y aparecerá al instante en el reproductor de Chrome con los 3 puntos (⋮) y descarga directa.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => reviewFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Subir clip (.mp4 / .mov)</span>
                        </button>
                      </div>
                    </div>
                  )
                )}

                {viewerTab === 'script_preview' && (
                  <VerticalClipPlayer
                    key={`rev-clip-${activeScript.id}`}
                    workspaceId={workspaceId}
                    scriptId={activeScript.id}
                    hasSavedClipVideo={activeScript.hasClipVideo}
                    sourcePlatform={activeScript.sourcePlatform}
                    sourceVideoId={activeScript.sourceVideoId}
                    sourceUrl={activeScript.sourceUrl}
                    sourceTitle={activeScript.sourceTitle}
                    title={draft.viralTitle || activeScript.viralTitle}
                    clipStartSec={activeScript.clipStartSec}
                    clipEndSec={activeScript.clipEndSec}
                    durationSeconds={activeScript.durationSeconds}
                    subtitleBlocks={activeScript.clipSubtitleBlocks}
                    fallbackScriptText={`${draft.hook} ${draft.body} ${draft.cta}`}
                    subtitleStyle={clipMedia.subtitleStyle}
                    onSelectSubtitleStyle={clipMedia.selectSubtitleStyle}
                    onClipVideoSaved={() => void onScriptsChanged()}
                  />
                )}

                {viewerTab === 'source' && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg bg-[#111115] border border-zinc-800">
                    <div className="flex items-center gap-3 min-w-0">
                      {activeScript.sourceThumbnail && (
                        <img
                          src={activeScript.sourceThumbnail}
                          alt={activeScript.sourceTitle}
                          referrerPolicy="no-referrer"
                          className="w-28 h-16 rounded object-cover border border-zinc-800 shrink-0"
                        />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold text-zinc-100 truncate">
                          {activeScript.sourceTitle}
                        </p>
                        <p className="text-xs text-zinc-400">
                          Fuente de {SOURCE_PLATFORM_META[activeScript.sourcePlatform].label}
                        </p>
                        {typeof activeScript.clipStartSec === 'number' &&
                          typeof activeScript.clipEndSec === 'number' && (
                            <p className="text-[11px] font-mono tabular-nums text-orange-300">
                              Tramo seleccionado:{' '}
                              {formatTimestampMmSs(activeScript.clipStartSec)} –{' '}
                              {formatTimestampMmSs(activeScript.clipEndSec)}
                            </p>
                          )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewerTab('script_preview')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold cursor-pointer"
                      >
                        <span>Ir al Editor MP4</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Editable Script Fields (Título, Descripción y Hashtags con copiar 1 clic) */}
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                  <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                    Copy del clip (Título, Descripción y Hashtags)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyToClipboard(
                        'all',
                        buildFullPublishText(draft),
                        'Título, descripción y hashtags',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-orange-300 cursor-pointer"
                  >
                    {copiedKey === 'all' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'all' ? '¡Copiado!' : 'Copiar todo el texto'}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-zinc-300">
                      Título viral
                    </label>
                    <button
                      type="button"
                      onClick={() => void copyToClipboard('title', draft.viralTitle, 'Título')}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-orange-300 cursor-pointer"
                    >
                      {copiedKey === 'title' ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'title' ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={draft.viralTitle}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, viralTitle: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm font-medium text-zinc-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-orange-400">
                    Gancho (0–5 segundos)
                  </label>
                  <textarea
                    rows={3}
                    value={draft.hook}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, hook: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 leading-relaxed resize-y"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-300">
                    Cuerpo del guion
                  </label>
                  <textarea
                    rows={8}
                    value={draft.body}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, body: e.target.value }))
                    }
                    className="w-full px-3.5 py-3 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 leading-relaxed resize-y"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-300">
                    Llamada a la acción (CTA)
                  </label>
                  <textarea
                    rows={2}
                    value={draft.cta}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, cta: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 leading-relaxed resize-y"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-zinc-300">
                        Descripción para publicación
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard('desc', draft.description, 'Descripción')
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-orange-300 cursor-pointer"
                      >
                        {copiedKey === 'desc' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === 'desc' ? 'Copiada' : 'Copiar'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={draft.description}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, description: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-sm text-zinc-100 leading-relaxed resize-y"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-zinc-300">
                        Hashtags
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard('tags', draft.hashtags, 'Hashtags')
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-orange-300 cursor-pointer"
                      >
                        {copiedKey === 'tags' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === 'tags' ? 'Copiados' : 'Copiar'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={draft.hashtags}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, hashtags: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 focus:border-orange-500 focus:outline-none text-xs font-mono text-orange-300 leading-relaxed resize-y"
                    />
                  </div>
                </div>
              </div>

              {/* Action Bar */}
              <div className="pt-5 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {activeScript.status === 'discarded' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRestore()}
                        disabled={busyAction !== null}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/45 text-xs font-semibold text-sky-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>{busyAction === 'restore' ? 'Restaurando...' : 'Restaurar'}</span>
                      </button>
                      {confirmDiscardId === activeScript.id ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-red-300">¿Eliminar para siempre?</span>
                          <button
                            type="button"
                            onClick={handleDiscard}
                            disabled={busyAction !== null}
                            className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {busyAction === 'discard' ? 'Eliminando...' : 'Confirmar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDiscardId(null)}
                            className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDiscardId(activeScript.id)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-900/70 text-xs font-medium text-red-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Eliminar definitivamente</span>
                        </button>
                      )}
                    </>
                  ) : confirmDiscardId === activeScript.id ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-red-300">¿Mover a descartados?</span>
                      <button
                        type="button"
                        onClick={handleDiscard}
                        disabled={busyAction !== null}
                        className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {busyAction === 'discard' ? 'Moviendo...' : 'Confirmar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDiscardId(null)}
                        className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDiscardId(activeScript.id)}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-900/70 text-xs font-medium text-red-300 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Descartar</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#1a1a22] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {busyAction === 'save' ? 'Guardando...' : 'Guardar cambios'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(serverClipBlob || clipMedia.videoFile) && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDownloadActiveClip()}
                        disabled={busyAction !== null || convertingAspect !== null}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Download className="w-4 h-4" />
                        <span>Descargar MP4</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadForCampaign()}
                        disabled={busyAction !== null || convertingAspect !== null}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>Campaña (descargar + copiar)</span>
                      </button>
                    </>
                  )}

                  {activeScript.status === 'in_review' ? (
                    <button
                      type="button"
                      onClick={handleApprove}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {busyAction === 'approve'
                          ? 'Aprobando...'
                          : 'Aprobar y pasar a Publicación'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onApprovedGoToPublish(activeScript.id)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>Usar en Publicar</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Clip listo para la campaña (from pasted HTML) */}
      {campaignModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="titulo-campana"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setCampaignModalOpen(false)}
        >
          <div
            className="relative w-full max-w-md rounded-xl bg-[#111115] border border-zinc-700 p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Cerrar"
              onClick={() => setCampaignModalOpen(false)}
              className="absolute top-3.5 right-3.5 p-1.5 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="space-y-1.5 pr-8">
              <h2 id="titulo-campana" className="font-display text-xl font-semibold text-zinc-50">
                Clip listo para la campaña
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                El vídeo se está descargando y el texto (título, descripción y hashtags) ya está en el portapapeles. Súbelo a tu red y envía el enlace a Content Rewards en menos de 30 minutos.
              </p>
            </div>

            <div className="rounded-lg bg-[#0b0b0e] border border-orange-500/40 p-4 text-center">
              <span className="block font-mono tabular-nums text-3xl font-bold text-orange-400">
                {`${String(Math.floor(campaignSecondsLeft / 60)).padStart(2, '0')}:${String(campaignSecondsLeft % 60).padStart(2, '0')}`}
              </span>
              <span className="text-[11px] text-zinc-400">para enviarlo a la campaña</span>
            </div>

            <ol className="space-y-2 text-xs text-zinc-300 list-decimal list-inside leading-relaxed">
              <li>Abre tu campaña en Content Rewards (antes Whop).</li>
              <li>
                Pulsa <b className="text-zinc-100">Submit clip</b> y pega el enlace.
              </li>
              <li>
                La cuenta tiene que estar conectada <b className="text-zinc-100">dentro de Content Rewards</b>.
              </li>
            </ol>

            <p className="text-[11px] text-zinc-400 bg-[#0b0b0e] border border-zinc-800 rounded-lg p-3 leading-relaxed">
              <b className="text-zinc-200">Un clip, una cuenta.</b> Si subes el mismo vídeo en varias cuentas, Instagram y TikTok lo detectan como repetido y la segunda subida casi no recibe visitas. Para otra cuenta, usa otro clip.
            </p>

            <a
              href="https://contentrewards.com/c/discover"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 font-semibold text-sm transition-colors"
            >
              <span>Abrir Content Rewards</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
