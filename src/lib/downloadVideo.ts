/**
 * Downloads an MP4 blob on desktop via <a download>, or opens the native
 * mobile share sheet ("Guardar vídeo" / Files / Photos) on iOS & Android
 * when the browser supports sharing video files directly.
 */
export async function downloadOrShareMp4(
  blob: Blob,
  filename: string,
): Promise<void> {
  const safeName = filename.toLowerCase().endsWith('.mp4')
    ? filename
    : `${filename.replace(/\.[^.]+$/, '') || 'clip'}.mp4`;
  const mp4Blob =
    blob.type === 'video/mp4' ? blob : new Blob([blob], { type: 'video/mp4' });

  const isMobileUa =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');

  if (
    isMobileUa &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const file = new File([mp4Blob], safeName, { type: 'video/mp4' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: safeName,
        });
        return;
      }
    } catch (err) {
      // Only stop when the user explicitly dismissed the share sheet.
      // On NotAllowedError (gesture expired after async fetch), fall through to <a download>.
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    }
  }

  const url = URL.createObjectURL(mp4Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
