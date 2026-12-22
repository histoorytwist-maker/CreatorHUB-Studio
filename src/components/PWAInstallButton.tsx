import React, { useState } from 'react';
import { Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
}

export function PWAInstallButton({
  variant = 'sidebar',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  // In the compact top header, only show when Chrome exposes the native install prompt or on iOS
  if (variant === 'header' && !isInstallable && !isIOS) {
    return null;
  }

  const isInIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'header' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-[#18181f] hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Instalar CreatorHub Studio como app"
        >
          <Download className="w-3.5 h-3.5 text-orange-400 shrink-0" />
          <span className="hidden sm:inline">Instalar app</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
            isInstallable
              ? 'bg-orange-500/12 hover:bg-orange-500/20 border-orange-500/45 text-orange-300'
              : 'bg-[#14141a] hover:bg-zinc-800/80 border-zinc-800 text-zinc-300'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            {isIOS ? (
              <Smartphone className="w-4 h-4 text-orange-400 shrink-0" />
            ) : (
              <Download className="w-4 h-4 text-orange-400 shrink-0" />
            )}
            <span className="truncate">
              {isIOS ? 'Instalar en iPhone / iPad' : 'Instalar como app'}
            </span>
          </span>
        </button>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#111115] border border-zinc-800 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="pwa-install-guide-title"
                  className="font-display text-lg font-semibold text-zinc-50"
                >
                  {isIOS
                    ? 'Instalar en iPhone / iPad'
                    : 'Instalar CreatorHub Studio en Chrome'}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Ábrela en su propia ventana como una app nativa de escritorio o móvil.
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-sm text-zinc-300 list-decimal list-inside">
                <li>
                  Pulsa el botón <strong className="text-zinc-100">Compartir</strong> en la barra de Safari.
                </li>
                <li>
                  Baja y elige <strong className="text-zinc-100">Añadir a pantalla de inicio</strong>.
                </li>
                <li>
                  Pulsa <strong className="text-zinc-100">Añadir</strong> arriba a la derecha.
                </li>
              </ol>
            ) : (
              <div className="space-y-3 text-sm text-zinc-300">
                {isInIframe && (
                  <p className="p-3 rounded-lg bg-amber-950/35 border border-amber-800/60 text-xs text-amber-200 leading-relaxed">
                    Estás viendo la app dentro de una vista integrada. Chrome solo permite instalar cuando la abres en una pestaña independiente.
                  </p>
                )}
                <ol className="space-y-2 list-decimal list-inside">
                  <li>
                    Abre <strong className="text-zinc-100">CreatorHub Studio</strong> en una pestaña normal de Chrome.
                  </li>
                  <li>
                    En la barra de direcciones (arriba a la derecha), pulsa el icono de <strong className="text-zinc-100">Instalar</strong> o abre el menú <strong className="text-zinc-100">⋮ → Enviar, guardar y compartir → Instalar página como app</strong>.
                  </li>
                  <li>
                    En Android: menú <strong className="text-zinc-100">⋮ → Instalar aplicación</strong>.
                  </li>
                </ol>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-2">
              {!isIOS && isInIframe && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold"
                >
                  <span>Abrir en pestaña nueva</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
