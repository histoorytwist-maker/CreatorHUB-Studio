export interface WebClipCaptureHandle {
  stop: () => void;
  promise: Promise<File>;
}

interface CropTargetStatic {
  fromElement: (element: Element) => Promise<unknown>;
}

interface CroppableVideoTrack extends MediaStreamTrack {
  cropTo?: (cropTarget: unknown) => Promise<void>;
}

export function isWebClipCaptureSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

function pickSupportedRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (
      typeof MediaRecorder !== 'undefined' &&
      MediaRecorder.isTypeSupported(mime)
    ) {
      return mime;
    }
  }
  return '';
}

/**
 * Captures the live web clip frame (including YouTube/Twitch/Kick embed,
 * 5s hook title, real-time subtitles, and channel logo/@user) directly in
 * Chrome with audio — without requiring the user to upload an MP4 file.
 * Uses Region Capture (CropTarget) when supported, or crops precisely to the
 * element bounding box on a 720×1280 offscreen canvas as a fallback.
 */
export async function startWebClipCapture(params: {
  frameElement: HTMLElement;
  filename: string;
  durationSec: number;
  onProgress?: (elapsedSec: number) => void;
}): Promise<WebClipCaptureHandle> {
  if (!isWebClipCaptureSupported()) {
    throw new Error(
      'Tu navegador no permite capturar clips desde la pestaña. Usa Google Chrome en ordenador o sube el MP4.',
    );
  }

  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: { ideal: 30, max: 30 },
    } as MediaTrackConstraints,
    audio: true,
    // Chrome hints: prefer selecting the current tab with audio automatically
    ...({
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
      systemAudio: 'include',
    } as Record<string, unknown>),
  });

  const videoTrack = displayStream.getVideoTracks()[0] as
    | CroppableVideoTrack
    | undefined;
  if (!videoTrack) {
    displayStream.getTracks().forEach((t) => t.stop());
    throw new Error('No se recibió pista de vídeo al capturar la pestaña.');
  }

  let outputStream: MediaStream = displayStream;
  let canvasRafId = 0;
  let hiddenVideo: HTMLVideoElement | null = null;
  let usedRegionCrop = false;

  const cropTargetApi = (
    window as unknown as { CropTarget?: CropTargetStatic }
  ).CropTarget;

  if (cropTargetApi && typeof videoTrack.cropTo === 'function') {
    try {
      const target = await cropTargetApi.fromElement(params.frameElement);
      await videoTrack.cropTo(target);
      outputStream = displayStream;
      usedRegionCrop = true;
    } catch {
      usedRegionCrop = false;
    }
  }

  if (!usedRegionCrop) {
    // Fallback: crop the live tab video stream to the exact 9:16 frame rect on a 720×1280 canvas
    const outW = 720;
    const outH = 1280;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      displayStream.getTracks().forEach((t) => t.stop());
      throw new Error('No se pudo preparar el lienzo de captura.');
    }

    hiddenVideo = document.createElement('video');
    hiddenVideo.srcObject = displayStream;
    hiddenVideo.muted = true;
    hiddenVideo.playsInline = true;
    await hiddenVideo.play();

    const drawFrame = () => {
      if (!hiddenVideo || hiddenVideo.readyState < 2) {
        canvasRafId = window.requestAnimationFrame(drawFrame);
        return;
      }
      const rect = params.frameElement.getBoundingClientRect();
      const vw = hiddenVideo.videoWidth;
      const vh = hiddenVideo.videoHeight;
      const scaleX = vw / Math.max(1, window.innerWidth);
      const scaleY = vh / Math.max(1, window.innerHeight);

      const sx = Math.max(0, Math.round(rect.left * scaleX));
      const sy = Math.max(0, Math.round(rect.top * scaleY));
      const sw = Math.max(1, Math.min(vw - sx, Math.round(rect.width * scaleX)));
      const sh = Math.max(1, Math.min(vh - sy, Math.round(rect.height * scaleY)));

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(hiddenVideo, sx, sy, sw, sh, 0, 0, outW, outH);
      canvasRafId = window.requestAnimationFrame(drawFrame);
    };
    canvasRafId = window.requestAnimationFrame(drawFrame);

    const canvasStream = canvas.captureStream(30);
    for (const audioTrack of displayStream.getAudioTracks()) {
      canvasStream.addTrack(audioTrack);
    }
    outputStream = canvasStream;
  }

  const mimeType = pickSupportedRecorderMime();
  const recorder = mimeType
    ? new MediaRecorder(outputStream, {
        mimeType,
        videoBitsPerSecond: 3_500_000,
      })
    : new MediaRecorder(outputStream);

  const chunks: BlobPart[] = [];
  let finished = false;
  const startedAtMs = Date.now();
  const maxDurationMs = Math.max(4, params.durationSec + 1.5) * 1000;

  const progressTimer = window.setInterval(() => {
    const elapsed = Math.min(params.durationSec, (Date.now() - startedAtMs) / 1000);
    params.onProgress?.(elapsed);
  }, 150);

  const cleanupStreams = () => {
    window.clearInterval(progressTimer);
    if (canvasRafId) {
      window.cancelAnimationFrame(canvasRafId);
      canvasRafId = 0;
    }
    if (hiddenVideo) {
      hiddenVideo.pause();
      hiddenVideo.srcObject = null;
      hiddenVideo = null;
    }
    displayStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  };

  let stopFn = () => {
    if (finished) return;
    finished = true;
    try {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    } catch {
      cleanupStreams();
    }
  };

  const maxTimer = window.setTimeout(() => {
    stopFn();
  }, maxDurationMs);

  const promise = new Promise<File>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      window.clearTimeout(maxTimer);
      cleanupStreams();
      reject(new Error('Ocurrió un error al grabar el clip desde la web.'));
    };

    recorder.onstop = () => {
      window.clearTimeout(maxTimer);
      cleanupStreams();
      if (chunks.length === 0) {
        reject(new Error('La grabación salió vacía. Inténtalo de nuevo.'));
        return;
      }
      const actualMime = recorder.mimeType || mimeType || 'video/webm';
      const isMp4 = actualMime.includes('mp4');
      const ext = isMp4 ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: actualMime });
      const base = params.filename.replace(/\.[^.]+$/, '') || 'clip_web';
      resolve(new File([blob], `${base}.${ext}`, { type: blob.type }));
    };

    videoTrack.addEventListener('ended', () => {
      stopFn();
    });
  });

  recorder.start(250);

  return {
    stop: stopFn,
    promise,
  };
}
