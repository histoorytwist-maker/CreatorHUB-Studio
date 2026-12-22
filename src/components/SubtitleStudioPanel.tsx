import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Captions,
  Check,
  Download,
  Loader2,
  Mic,
  Music,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { downloadOrShareMp4 } from '../lib/downloadVideo.ts';
import type {
  ChristmasEmojiKey,
  SubtitleBlock,
  SubtitleStyleId,
  SubtitleWord,
  VideoAspectRatio,
} from '../types.ts';

export const CHRISTMAS_EMOJI_OPTIONS: Array<{
  key: ChristmasEmojiKey;
  char: string;
  label: string;
}> = [
  { key: 'snowflake', char: '❄️', label: 'Copo de nieve' },
  { key: 'santa', char: '🎅', label: 'Papá Noel' },
  { key: 'star', char: '⭐', label: 'Estrella dorada' },
  { key: 'heart', char: '❤️', label: 'Corazón' },
  { key: 'tree', char: '🎄', label: 'Árbol de Navidad' },
  { key: 'gift', char: '🎁', label: 'Regalo' },
];

const CHRISTMAS_WORD_COLORS = ['#FFD600', '#00E676', '#FF1744'];

// Matching crisp vector artwork for both live browser preview and FFmpeg SVG overlays
export function ChristmasEmojiArtwork({
  emoji,
  className = 'w-10 h-10',
}: {
  emoji: ChristmasEmojiKey;
  className?: string;
}) {
  switch (emoji) {
    case 'snowflake':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Copo de nieve">
          <g
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path
              d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101"
              stroke="#0B3D5E"
              strokeWidth="16"
            />
            <path
              d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101"
              stroke="#38BDF8"
              strokeWidth="10"
            />
            <path
              d="M64 12v104M12 64h104M27 27l74 74M101 27L27 101"
              stroke="#FFFFFF"
              strokeWidth="4.5"
            />
            <path
              d="M50 24l14 12 14-12M50 104l14-12 14 12M24 50l12 14-12 14M104 50l-12 14 12 14"
              stroke="#E0F7FF"
              strokeWidth="6"
            />
          </g>
          <circle
            cx="64"
            cy="64"
            r="10"
            fill="#FFFFFF"
            stroke="#38BDF8"
            strokeWidth="4"
          />
        </svg>
      );
    case 'santa':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Papá Noel">
          <circle
            cx="64"
            cy="70"
            r="36"
            fill="#FFD1A9"
            stroke="#18181B"
            strokeWidth="5"
          />
          <path
            d="M26 56C28 24 56 12 92 22c12 4 18 16 14 28l-8 4-72 2z"
            fill="#EF4444"
            stroke="#18181B"
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <circle
            cx="106"
            cy="48"
            r="11"
            fill="#FFFFFF"
            stroke="#18181B"
            strokeWidth="4"
          />
          <rect
            x="22"
            y="46"
            width="84"
            height="16"
            rx="8"
            fill="#FFFFFF"
            stroke="#18181B"
            strokeWidth="4"
          />
          <path
            d="M28 74c0 24 14 42 36 42s36-18 36-42c-10 8-22 10-36 10s-26-2-36-10z"
            fill="#FFFFFF"
            stroke="#18181B"
            strokeWidth="4.5"
          />
          <circle cx="51" cy="70" r="4.5" fill="#18181B" />
          <circle cx="77" cy="70" r="4.5" fill="#18181B" />
          <ellipse cx="64" cy="79" rx="7" ry="5" fill="#F87171" />
          <path
            d="M44 86c8 7 32 7 40 0"
            fill="none"
            stroke="#E4E4E7"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'star':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Estrella dorada">
          <polygon
            points="64,10 80,45 118,50 90,76 97,114 64,95 31,114 38,76 10,50 48,45"
            fill="#FFD600"
            stroke="#18181B"
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <polygon
            points="64,22 76,49 105,53 84,72 89,101 64,87 39,101 44,72 23,53 52,49"
            fill="#FFF176"
          />
          <circle cx="56" cy="54" r="6" fill="#FFFFFF" opacity="0.85" />
        </svg>
      );
    case 'heart':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Corazón">
          <path
            d="M64 112S14 82 14 46c0-18 14-31 30-31 10 0 17 5 20 12 3-7 10-12 20-12 16 0 30 13 30 31 0 36-50 66-50 66z"
            fill="#FF1744"
            stroke="#18181B"
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <path
            d="M36 36c-6 5-8 14-6 21"
            fill="none"
            stroke="#FF8A80"
            strokeWidth="7"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'tree':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Árbol de Navidad">
          <rect
            x="54"
            y="96"
            width="20"
            height="22"
            rx="4"
            fill="#92400E"
            stroke="#18181B"
            strokeWidth="5"
          />
          <polygon
            points="64,18 22,98 106,98"
            fill="#00C853"
            stroke="#18181B"
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <polygon
            points="64,18 32,74 96,74"
            fill="#00E676"
            stroke="#18181B"
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <polygon
            points="64,6 69,18 82,19 72,27 75,39 64,32 53,39 56,27 46,19 59,18"
            fill="#FFD600"
            stroke="#18181B"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <circle cx="52" cy="60" r="6" fill="#FF1744" />
          <circle cx="76" cy="64" r="6" fill="#FFD600" />
          <circle cx="46" cy="84" r="6" fill="#38BDF8" />
          <circle cx="74" cy="86" r="6" fill="#FF1744" />
          <circle cx="62" cy="76" r="5" fill="#FFFFFF" />
        </svg>
      );
    case 'gift':
      return (
        <svg viewBox="0 0 128 128" className={className} aria-label="Regalo">
          <rect
            x="20"
            y="54"
            width="88"
            height="60"
            rx="8"
            fill="#EF4444"
            stroke="#18181B"
            strokeWidth="6"
          />
          <rect
            x="14"
            y="38"
            width="100"
            height="20"
            rx="6"
            fill="#DC2626"
            stroke="#18181B"
            strokeWidth="6"
          />
          <rect
            x="56"
            y="38"
            width="16"
            height="76"
            fill="#FFD600"
            stroke="#18181B"
            strokeWidth="4"
          />
          <path
            d="M64 38C46 38 34 28 38 18c4-9 18-6 26 14 8-20 22-23 26-14 4 10-8 20-26 20z"
            fill="#FFD600"
            stroke="#18181B"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

function splitWordsIntoLines(
  words: SubtitleWord[],
  preferTwoLines: boolean,
): SubtitleWord[][] {
  if (words.length <= 2) return [words];
  if (preferTwoLines || words.length >= 4) {
    const mid = Math.ceil(words.length / 2);
    return [words.slice(0, mid), words.slice(mid)];
  }
  return [words];
}

// ---------- Live Real-Time Overlay on the Uploaded Video Player ----------
interface VideoSubtitleOverlayProps {
  styleId: SubtitleStyleId;
  blocks: SubtitleBlock[];
  currentTime: number;
  aspectRatio: VideoAspectRatio;
}

export function VideoSubtitleOverlay({
  styleId,
  blocks,
  currentTime,
  aspectRatio,
}: VideoSubtitleOverlayProps) {
  if (styleId === 'none' || blocks.length === 0) return null;

  let activeBlockIdx = -1;
  for (let i = 0; i < blocks.length; i++) {
    if (
      currentTime >= blocks[i].startSec - 0.08 &&
      currentTime <= blocks[i].endSec + 0.12
    ) {
      activeBlockIdx = i;
      break;
    }
  }
  // Smoothly bridge short pauses (<= 0.55s) so subtitles don't flicker off between phrases
  if (activeBlockIdx === -1) {
    if (currentTime < blocks[0].startSec && blocks[0].startSec <= 2.0) {
      activeBlockIdx = 0;
    } else {
      for (let i = blocks.length - 1; i >= 0; i--) {
        if (currentTime > blocks[i].endSec) {
          const nextBlock = blocks[i + 1];
          const gapAfter = currentTime - blocks[i].endSec;
          if (gapAfter <= 0.55 || (nextBlock && nextBlock.startSec - blocks[i].endSec <= 0.7 && currentTime < nextBlock.startSec)) {
            activeBlockIdx = i;
          }
          break;
        }
      }
    }
  }
  if (activeBlockIdx === -1) return null;

  const block = blocks[activeBlockIdx];
  let activeWordIdx = 0;
  for (let wi = 0; wi < block.words.length; wi++) {
    const w = block.words[wi];
    const nextStart = block.words[wi + 1]?.startSec ?? block.endSec + 0.25;
    if (currentTime >= w.startSec - 0.05 && currentTime < nextStart) {
      activeWordIdx = wi;
      break;
    }
    if (currentTime >= w.startSec) {
      activeWordIdx = wi;
    }
  }

  let globalWordOffset = 0;
  for (let b = 0; b < activeBlockIdx; b++) {
    globalWordOffset += blocks[b].words.length;
  }

  const lines = splitWordsIntoLines(
    block.words,
    styleId === 'christmas_dynamic',
  );
  const isSquareInVertical = aspectRatio === '1:1';
  const centerPosClass = isSquareInVertical ? 'top-[81.5%]' : 'top-1/2';
  const podcastPosClass = isSquareInVertical ? 'top-[81.5%]' : 'top-[58%]';
  const compactSize = isSquareInVertical
    ? 'text-[15px]'
    : aspectRatio === '16:9'
      ? 'text-[22px]'
      : 'text-[19px]';

  if (styleId === 'hormozi_cyan') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-hormozi uppercase leading-[1.12] tracking-tight ${compactSize}`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-word-pop' : 'inline-block'}
                    style={{
                      color: isActive ? '#00E5FF' : '#FFFFFF',
                      WebkitTextStroke: '4px #000000',
                      paintOrder: 'stroke fill',
                      textShadow: '0 4px 10px rgba(0,0,0,0.9)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'neon_green') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-neon uppercase leading-[1.15] tracking-wide animate-sub-neon-pulse ${compactSize}`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-neon-word' : 'inline-block'}
                    style={{
                      color: isActive ? '#39FF14' : '#ECFFF0',
                      textShadow: isActive
                        ? '0 0 6px #39FF14, 0 0 14px #00FF41, 0 0 26px #00FF41'
                        : '0 0 5px #00FF41, 0 0 12px rgba(0,255,65,0.85), 0 0 22px rgba(57,255,20,0.55)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'podcast_studio') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${podcastPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-podcast leading-[1.2] tracking-tight ${
            isSquareInVertical ? 'px-2.5 py-1.5 text-[13.5px]' : 'px-3.5 py-2'
          } rounded-lg bg-zinc-950/85 border border-zinc-700/60 shadow-[0_8px_24px_rgba(0,0,0,0.75)] backdrop-blur-[2px] ${
            isSquareInVertical
              ? ''
              : aspectRatio === '16:9'
                ? 'text-[19px]'
                : 'text-[16px]'
          }`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                const isUpcoming = idx > activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-podcast-pop' : 'inline-block'}
                    style={{
                      color: isActive
                        ? '#FACC15'
                        : isUpcoming
                          ? 'rgba(228,228,231,0.62)'
                          : '#FAFAFA',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'podcast_highlight') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-hormozi uppercase leading-[1.2] tracking-tight ${
            isSquareInVertical
              ? 'text-[14.5px]'
              : aspectRatio === '16:9'
                ? 'text-[21px]'
                : 'text-[18px]'
          }`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={
                      isActive
                        ? 'animate-sub-podcast-pop px-1.5 py-0.5 rounded bg-orange-500 text-zinc-950 shadow-[0_4px_14px_rgba(249,115,22,0.55)]'
                        : 'inline-block text-white'
                    }
                    style={
                      isActive
                        ? undefined
                        : {
                            WebkitTextStroke: '3px #09090b',
                            paintOrder: 'stroke fill',
                            textShadow: '0 3px 10px rgba(0,0,0,0.9)',
                          }
                    }
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'podcast_editorial') {
    return (
      <div className={`pointer-events-none absolute inset-x-4 ${podcastPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-podcast leading-[1.22] tracking-normal ${
            isSquareInVertical
              ? 'text-[14px]'
              : aspectRatio === '16:9'
                ? 'text-[20px]'
                : 'text-[17px]'
          }`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                const isUpcoming = idx > activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-podcast-pop' : 'inline-block'}
                    style={{
                      color: isUpcoming ? 'rgba(255,255,255,0.46)' : '#FFFFFF',
                      textShadow:
                        '0 2px 10px rgba(0,0,0,0.95), 0 0 3px rgba(0,0,0,0.95)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'lyrics_karaoke') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-neon uppercase leading-[1.16] tracking-wide ${
            isSquareInVertical
              ? 'text-[14.5px]'
              : aspectRatio === '16:9'
                ? 'text-[21px]'
                : 'text-[18px]'
          }`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                const isSung = idx < activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-lyric-glow' : 'inline-block'}
                    style={{
                      color: isActive
                        ? '#FF3CAC'
                        : isSung
                          ? '#FBCFE8'
                          : 'rgba(255,255,255,0.58)',
                      textShadow: isActive
                        ? '0 0 8px #FF3CAC, 0 0 18px #EC4899, 0 0 28px rgba(236,72,153,0.75)'
                        : isSung
                          ? '0 0 8px rgba(236,72,153,0.65), 0 2px 8px rgba(0,0,0,0.9)'
                          : '0 2px 8px rgba(0,0,0,0.9)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'lyrics_apple') {
    return (
      <div className={`pointer-events-none absolute inset-x-4 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-lyrics leading-[1.2] tracking-tight animate-sub-lyric-rise ${
            isSquareInVertical
              ? 'text-[14.5px]'
              : aspectRatio === '16:9'
                ? 'text-[22px]'
                : 'text-[18px]'
          }`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                const isSung = idx < activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-lyric-glow' : 'inline-block'}
                    style={{
                      color: isActive
                        ? '#FFFFFF'
                        : isSung
                          ? 'rgba(255,255,255,0.92)'
                          : 'rgba(255,255,255,0.42)',
                      textShadow: isActive
                        ? '0 0 14px rgba(255,255,255,0.75), 0 3px 12px rgba(0,0,0,0.9)'
                        : '0 2px 10px rgba(0,0,0,0.88)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (styleId === 'lyrics_gold') {
    return (
      <div className={`pointer-events-none absolute inset-x-3 ${centerPosClass} -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}>
        <div
          key={block.id}
          className={`font-sub-hormozi italic uppercase leading-[1.15] tracking-tight ${compactSize}`}
        >
          {lines.map((line, li) => (
            <div
              key={li}
              className="flex flex-wrap items-center justify-center gap-x-1.5"
            >
              {line.map((w) => {
                const idx = block.words.indexOf(w);
                const isActive = idx === activeWordIdx;
                const isSung = idx < activeWordIdx;
                return (
                  <span
                    key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                    className={isActive ? 'animate-sub-lyric-glow' : 'inline-block'}
                    style={{
                      color: isActive
                        ? '#FBBF24'
                        : isSung
                          ? '#FDE68A'
                          : '#FFFBEB',
                      WebkitTextStroke: '3px #09090b',
                      paintOrder: 'stroke fill',
                      textShadow: isActive
                        ? '0 0 14px rgba(251,191,36,0.85), 0 4px 12px rgba(0,0,0,0.95)'
                        : '0 4px 10px rgba(0,0,0,0.95)',
                    }}
                  >
                    {w.word}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Estilo 3: Navidad Dinámico (Multicolor + Animated Christmas Emoji)
  return (
    <div
      className={`pointer-events-none absolute inset-x-3 ${
        isSquareInVertical ? 'top-[80%] gap-0.5' : 'top-1/2 gap-1.5'
      } -translate-y-1/2 flex flex-col items-center text-center select-none z-20`}
    >
      <div key={`emoji-${block.id}`} className="animate-sub-xmas-pop">
        <div className="animate-sub-xmas-float drop-shadow-[0_4px_10px_rgba(0,0,0,0.75)]">
          <ChristmasEmojiArtwork
            emoji={block.emoji}
            className={
              isSquareInVertical
                ? 'w-7 h-7'
                : aspectRatio === '16:9'
                  ? 'w-12 h-12'
                  : 'w-11 h-11'
            }
          />
        </div>
      </div>

      <div
        key={block.id}
        className={`font-sub-hormozi uppercase leading-[1.1] tracking-tight ${compactSize}`}
      >
        {lines.map((line, li) => (
          <div
            key={li}
            className="flex flex-wrap items-center justify-center gap-x-1.5"
          >
            {line.map((w) => {
              const idx = block.words.indexOf(w);
              const isActive = idx === activeWordIdx;
              const activeColor =
                CHRISTMAS_WORD_COLORS[
                  (globalWordOffset + idx) % CHRISTMAS_WORD_COLORS.length
                ];
              return (
                <span
                  key={`${block.id}-${idx}-${isActive ? 'on' : 'off'}`}
                  className={isActive ? 'animate-sub-word-pop' : 'inline-block'}
                  style={{
                    color: isActive ? activeColor : '#FFFFFF',
                    WebkitTextStroke: '4px #000000',
                    paintOrder: 'stroke fill',
                    textShadow: '0 4px 10px rgba(0,0,0,0.9)',
                  }}
                >
                  {w.word}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Looping Animated Style Preview Demos ----------
const HORMOZI_DEMO_LINES = [
  ['ESTE', 'TRUCO'],
  ['CAMBIA', 'TODO'],
];
const NEON_DEMO_LINES = [
  ['SUBE', 'TUS', 'VISTAS'],
  ['EN', 'SEGUNDOS'],
];
const XMAS_DEMO_BLOCKS: Array<{
  lines: string[][];
  emoji: ChristmasEmojiKey;
}> = [
  { lines: [['FELIZ', 'NAVIDAD'], ['A', 'TODOS']], emoji: 'santa' },
  { lines: [['REGALO', 'VIRAL'], ['DE', 'HOY']], emoji: 'gift' },
  { lines: [['BRILLA', 'COMO'], ['UNA', 'ESTRELLA']], emoji: 'star' },
  { lines: [['NIEVE', 'Y'], ['MAGIA']], emoji: 'snowflake' },
];
const PODCAST_STUDIO_DEMO_LINES = [
  ['Nadie', 'te', 'cuenta'],
  ['esto', 'en', 'directo'],
];
const PODCAST_HIGHLIGHT_DEMO_LINES = [
  ['LA', 'CLAVE', 'DEL'],
  ['ÉXITO', 'REAL'],
];
const PODCAST_MINIMAL_DEMO_LINES = [
  ['La', 'constancia', 'siempre'],
  ['gana', 'al', 'talento'],
];
const LYRICS_KARAOKE_DEMO_LINES = [
  ['SUBE', 'EL', 'VOLUMEN'],
  ['TODA', 'LA', 'NOCHE'],
];
const LYRICS_APPLE_DEMO_LINES = [
  ['Brillando', 'bajo'],
  ['luces', 'de', 'neón'],
];
const LYRICS_GOLD_DEMO_LINES = [
  ['ESTA', 'MELODÍA'],
  ['NO', 'SE', 'APAGA'],
];

function formatSecLabel(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

export function regroupSubtitleBlocksForStyle(
  blocks: SubtitleBlock[],
  styleId: SubtitleStyleId,
): SubtitleBlock[] {
  const allWords: SubtitleWord[] = blocks.flatMap((b) => b.words);
  if (allWords.length === 0) return [];
  const maxWords =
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
  const emojiKeys = CHRISTMAS_EMOJI_OPTIONS.map((o) => o.key);

  const next: SubtitleBlock[] = [];
  let bucket: SubtitleWord[] = [];
  const flush = () => {
    if (bucket.length === 0) return;
    const idx = next.length;
    const existing = blocks[idx];
    next.push({
      id: `blk-${idx + 1}`,
      startSec: bucket[0].startSec,
      endSec: bucket[bucket.length - 1].endSec,
      words: bucket,
      emoji: existing?.emoji ?? emojiKeys[idx % emojiKeys.length],
    });
    bucket = [];
  };

  for (const w of allWords) {
    const prev = bucket[bucket.length - 1];
    const gap = prev ? w.startSec - prev.endSec : 0;
    const prevEnds = prev ? /[.!?]$/.test(prev.word) : false;
    if (
      bucket.length >= maxWords ||
      (bucket.length >= 2 && (gap > 0.45 || prevEnds))
    ) {
      flush();
    }
    bucket.push(w);
  }
  flush();
  return next;
}

export interface SubtitleStylePickerGridProps {
  subtitleStyle: SubtitleStyleId;
  onSelectStyle: (style: SubtitleStyleId) => void;
  disabled?: boolean;
  showNoneButton?: boolean;
}

export function SubtitleStylePickerGrid({
  subtitleStyle,
  onSelectStyle,
  disabled = false,
  showNoneButton = false,
}: SubtitleStylePickerGridProps) {
  const [demoTick, setDemoTick] = useState(0);
  const [styleCategory, setStyleCategory] = useState<
    'all' | 'viral' | 'podcast' | 'songs'
  >('all');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDemoTick((t) => (t + 1) % 120);
    }, 430);
    return () => window.clearInterval(timer);
  }, []);

  const hormoziActiveIdx = demoTick % 4;
  const neonActiveIdx = demoTick % 5;
  const sixWordActiveIdx = demoTick % 6;
  const fiveWordActiveIdx = demoTick % 5;
  const xmasBlockIdx = Math.floor(demoTick / 4) % XMAS_DEMO_BLOCKS.length;
  const xmasWordIdx = demoTick % 4;
  const currentXmasDemo = XMAS_DEMO_BLOCKS[xmasBlockIdx];

  const showViral = styleCategory === 'all' || styleCategory === 'viral';
  const showPodcast = styleCategory === 'all' || styleCategory === 'podcast';
  const showSongs = styleCategory === 'all' || styleCategory === 'songs';

  return (
    <div className="space-y-5">
      {/* Category Tabs: All / Virales / Podcast / Canciones */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'Todos (9)' },
              { id: 'viral', label: 'Virales (3)' },
              { id: 'podcast', label: 'Podcast (3)', icon: 'mic' },
              { id: 'songs', label: 'Canciones (3)', icon: 'music' },
            ] as const
          ).map((tab) => {
            const active = styleCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={disabled}
                onClick={() => setStyleCategory(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                  active
                    ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                    : 'bg-[#0b0b0e] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                }`}
              >
                {'icon' in tab && tab.icon === 'mic' && (
                  <Mic className="w-3.5 h-3.5" />
                )}
                {'icon' in tab && tab.icon === 'music' && (
                  <Music className="w-3.5 h-3.5" />
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {showNoneButton && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelectStyle('none')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
              subtitleStyle === 'none'
                ? 'bg-zinc-800 text-zinc-100 border-zinc-600'
                : 'bg-[#0b0b0e] text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            Sin subtítulos
          </button>
        )}
      </div>

      {/* Section 1: Virales */}
      {showViral && (
        <div className="space-y-2.5">
          {styleCategory === 'all' && (
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              <Sparkles className="w-3.5 h-3.5 text-orange-400" />
              <span>Clips Virales</span>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Hormozi Cian */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('hormozi_cyan')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'hormozi_cyan'
                  ? 'border-[#00E5FF] bg-[#14171f] ring-1 ring-[#00E5FF]/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_35%,#1e2430_0%,#09090d_82%)] flex items-end justify-center pb-6 px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-hormozi uppercase text-[19px] leading-[1.12] tracking-tight text-center select-none">
                  {HORMOZI_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li * 2 + wi;
                        const active = flatIdx === hormoziActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-word-pop' : 'inline-block'}
                            style={{
                              color: active ? '#00E5FF' : '#FFFFFF',
                              WebkitTextStroke: '3.5px #000000',
                              paintOrder: 'stroke fill',
                              textShadow: '0 4px 10px rgba(0,0,0,0.9)',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'hormozi_cyan' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#00E5FF] text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Hormozi Cian
                  </span>
                  <span className="text-[11px] font-mono text-[#00E5FF]">
                    Viral
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Mayúsculas de impacto, trazo negro grueso y zoom-pop en azul cian por cada palabra.
                </p>
              </div>
            </button>

            {/* Card 2: Neón Verde Glow */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('neon_green')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'neon_green'
                  ? 'border-[#39FF14] bg-[#101812] ring-1 ring-[#39FF14]/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_50%,#092412_0%,#060807_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div
                  key={Math.floor(demoTick / 5)}
                  className="font-sub-neon uppercase text-[18px] leading-[1.18] tracking-wide text-center select-none animate-sub-neon-pulse"
                >
                  {NEON_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li === 0 ? wi : 3 + wi;
                        const active = flatIdx === neonActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-neon-word' : 'inline-block'}
                            style={{
                              color: active ? '#39FF14' : '#ECFFF0',
                              textShadow: active
                                ? '0 0 6px #39FF14, 0 0 14px #00FF41, 0 0 24px #00FF41'
                                : '0 0 5px #00FF41, 0 0 12px rgba(0,255,65,0.8), 0 0 20px rgba(57,255,20,0.45)',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'neon_green' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#39FF14] text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Neón Verde Glow
                  </span>
                  <span className="text-[11px] font-mono text-[#39FF14]">
                    Viral
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Resplandor neón fosforescente sin caja y pulso luminoso al ritmo de la voz.
                </p>
              </div>
            </button>

            {/* Card 3: Navidad Dinámico */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('christmas_dynamic')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'christmas_dynamic'
                  ? 'border-[#FFD600] bg-[#1a1512] ring-1 ring-[#FFD600]/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_30%,#27151a_0%,#0b0a0e_82%)] flex flex-col items-center justify-center gap-1.5 px-3 overflow-hidden border-b border-zinc-800/80">
                <div key={`demo-em-${xmasBlockIdx}`} className="animate-sub-xmas-pop">
                  <div className="animate-sub-xmas-float">
                    <ChristmasEmojiArtwork
                      emoji={currentXmasDemo.emoji}
                      className="w-9 h-9"
                    />
                  </div>
                </div>

                <div className="font-sub-hormozi uppercase text-[17px] leading-[1.1] tracking-tight text-center select-none">
                  {currentXmasDemo.lines.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li * 2 + wi;
                        const active = flatIdx === xmasWordIdx;
                        const color =
                          CHRISTMAS_WORD_COLORS[
                            (xmasBlockIdx * 4 + flatIdx) % CHRISTMAS_WORD_COLORS.length
                          ];
                        return (
                          <span
                            key={`${xmasBlockIdx}-${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-word-pop' : 'inline-block'}
                            style={{
                              color: active ? color : '#FFFFFF',
                              WebkitTextStroke: '3.5px #000000',
                              paintOrder: 'stroke fill',
                              textShadow: '0 4px 10px rgba(0,0,0,0.9)',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {subtitleStyle === 'christmas_dynamic' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#FFD600] text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Navidad Dinámico
                  </span>
                  <span className="text-[11px] font-mono text-[#FFD600]">
                    ❄️🎅🎄
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Multicolor amarillo, verde y rojo con emojis navideños animados sobre cada frase.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Section 2: Podcast */}
      {showPodcast && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-amber-400">
            <Mic className="w-3.5 h-3.5" />
            <span>Para Podcast y Entrevistas</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 4: Podcast Estudio */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('podcast_studio')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'podcast_studio'
                  ? 'border-[#FACC15] bg-[#18160f] ring-1 ring-[#FACC15]/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_35%,#272116_0%,#09090d_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-podcast text-[15px] leading-[1.25] text-center select-none px-3 py-2 rounded-lg bg-zinc-950/90 border border-zinc-700/70 shadow-lg">
                  {PODCAST_STUDIO_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li * 3 + wi;
                        const active = flatIdx === sixWordActiveIdx;
                        const upcoming = flatIdx > sixWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-podcast-pop' : 'inline-block'}
                            style={{
                              color: active
                                ? '#FACC15'
                                : upcoming
                                  ? 'rgba(228,228,231,0.55)'
                                  : '#FAFAFA',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'podcast_studio' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#FACC15] text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Podcast Estudio
                  </span>
                  <span className="text-[11px] font-mono text-[#FACC15]">
                    Podcast
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Caja oscura de estudio con lectura cómoda y palabra activa en amarillo cálido. Ideal para entrevistas.
                </p>
              </div>
            </button>

            {/* Card 5: Podcast Resaltado Naranja */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('podcast_highlight')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'podcast_highlight'
                  ? 'border-orange-500 bg-[#1a130e] ring-1 ring-orange-500/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_35%,#2b1910_0%,#09090d_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-hormozi uppercase text-[17px] leading-[1.28] tracking-tight text-center select-none">
                  {PODCAST_HIGHLIGHT_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li === 0 ? wi : 3 + wi;
                        const active = flatIdx === fiveWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={
                              active
                                ? 'animate-sub-podcast-pop px-1.5 py-0.5 rounded bg-orange-500 text-zinc-950'
                                : 'inline-block text-white'
                            }
                            style={
                              active
                                ? undefined
                                : {
                                    WebkitTextStroke: '3px #09090b',
                                    paintOrder: 'stroke fill',
                                  }
                            }
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'podcast_highlight' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-orange-500 text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Podcast Resaltado
                  </span>
                  <span className="text-[11px] font-mono text-orange-400">
                    Podcast
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Estilo clip de charla viral: marcador naranja en la palabra hablada con gran contraste sobre cualquier fondo.
                </p>
              </div>
            </button>

            {/* Card 6: Podcast Minimal */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('podcast_editorial')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'podcast_editorial'
                  ? 'border-zinc-200 bg-[#17171c] ring-1 ring-zinc-200/40'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_35%,#222229_0%,#09090d_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-podcast text-[16px] leading-[1.28] text-center select-none">
                  {PODCAST_MINIMAL_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li * 3 + wi;
                        const active = flatIdx === sixWordActiveIdx;
                        const upcoming = flatIdx > sixWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-podcast-pop' : 'inline-block'}
                            style={{
                              color: upcoming
                                ? 'rgba(255,255,255,0.42)'
                                : '#FFFFFF',
                              textShadow: '0 2px 10px rgba(0,0,0,0.95)',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'podcast_editorial' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-zinc-100 text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Podcast Minimal
                  </span>
                  <span className="text-[11px] font-mono text-zinc-300">
                    Podcast
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Limpio y elegante sin cajas ni estridencias: ilumina progresivamente cada frase mientras se habla.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Section 3: Canciones / Letras */}
      {showSongs && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-pink-400">
            <Music className="w-3.5 h-3.5" />
            <span>Para Canciones y Letras</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 7: Letra Karaoke Neón */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('lyrics_karaoke')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'lyrics_karaoke'
                  ? 'border-[#FF3CAC] bg-[#1c111a] ring-1 ring-[#FF3CAC]/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_45%,#2e1028_0%,#09080d_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-neon uppercase text-[16px] leading-[1.22] tracking-wide text-center select-none">
                  {LYRICS_KARAOKE_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li * 3 + wi;
                        const active = flatIdx === sixWordActiveIdx;
                        const sung = flatIdx < sixWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-lyric-glow' : 'inline-block'}
                            style={{
                              color: active
                                ? '#FF3CAC'
                                : sung
                                  ? '#FBCFE8'
                                  : 'rgba(255,255,255,0.5)',
                              textShadow: active
                                ? '0 0 8px #FF3CAC, 0 0 18px #EC4899'
                                : sung
                                  ? '0 0 8px rgba(236,72,153,0.6)'
                                  : 'none',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'lyrics_karaoke' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#FF3CAC] text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Canción Karaoke
                  </span>
                  <span className="text-[11px] font-mono text-pink-400">
                    Canción
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Barrido karaoke en rosa neón eléctrico: diferencia la letra cantada, el golpe actual y lo que viene.
                </p>
              </div>
            </button>

            {/* Card 8: Letra Estilo Apple */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('lyrics_apple')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'lyrics_apple'
                  ? 'border-sky-300 bg-[#131720] ring-1 ring-sky-300/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_40%,#1d2536_0%,#090a0f_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div
                  key={Math.floor(demoTick / 5)}
                  className="font-sub-lyrics text-[18px] leading-[1.24] tracking-tight text-center select-none animate-sub-lyric-rise"
                >
                  {LYRICS_APPLE_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li === 0 ? wi : 2 + wi;
                        const active = flatIdx === fiveWordActiveIdx;
                        const sung = flatIdx < fiveWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-lyric-glow' : 'inline-block'}
                            style={{
                              color: active
                                ? '#FFFFFF'
                                : sung
                                  ? 'rgba(255,255,255,0.9)'
                                  : 'rgba(255,255,255,0.38)',
                              textShadow: active
                                ? '0 0 14px rgba(255,255,255,0.85)'
                                : 'none',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'lyrics_apple' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-sky-300 text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Canción Estilo Apple
                  </span>
                  <span className="text-[11px] font-mono text-sky-300">
                    Canción
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Letras sincronizadas estilo Apple Music / Spotify con entrada suave y brillo cristalino palabra por palabra.
                </p>
              </div>
            </button>

            {/* Card 9: Letra Estribillo Oro */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectStyle('lyrics_gold')}
              className={`group rounded-xl border text-left overflow-hidden transition-all cursor-pointer disabled:opacity-50 flex flex-col ${
                subtitleStyle === 'lyrics_gold'
                  ? 'border-amber-400 bg-[#1a160d] ring-1 ring-amber-400/50'
                  : 'border-zinc-800/90 bg-[#0b0b0e] hover:border-zinc-700'
              }`}
            >
              <div className="relative h-36 w-full bg-[radial-gradient(circle_at_50%_40%,#2c210b_0%,#09090d_82%)] flex items-center justify-center px-3 overflow-hidden border-b border-zinc-800/80">
                <div className="font-sub-hormozi italic uppercase text-[17px] leading-[1.18] tracking-tight text-center select-none">
                  {LYRICS_GOLD_DEMO_LINES.map((line, li) => (
                    <div
                      key={li}
                      className="flex items-center justify-center gap-1.5"
                    >
                      {line.map((w, wi) => {
                        const flatIdx = li === 0 ? wi : 2 + wi;
                        const active = flatIdx === fiveWordActiveIdx;
                        const sung = flatIdx < fiveWordActiveIdx;
                        return (
                          <span
                            key={`${flatIdx}-${active ? 'on' : 'off'}`}
                            className={active ? 'animate-sub-lyric-glow' : 'inline-block'}
                            style={{
                              color: active
                                ? '#FBBF24'
                                : sung
                                  ? '#FDE68A'
                                  : '#FFFBEB',
                              WebkitTextStroke: '3px #09090b',
                              paintOrder: 'stroke fill',
                              textShadow: active
                                ? '0 0 14px rgba(251,191,36,0.85), 0 4px 10px rgba(0,0,0,0.9)'
                                : '0 4px 10px rgba(0,0,0,0.9)',
                            }}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {subtitleStyle === 'lyrics_gold' && (
                  <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-1 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    Canción Estribillo Oro
                  </span>
                  <span className="text-[11px] font-mono text-amber-400">
                    Canción
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Itálica cinematográfica con brillo dorado para edits musicales, estribillos, rap y lanzamientos.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface SubtitleStudioPanelProps {
  hasVideo: boolean;
  subtitleStyle: SubtitleStyleId;
  blocks: SubtitleBlock[];
  transcribing: boolean;
  transcribeError: string | null;
  rendering: boolean;
  renderError: string | null;
  renderedVideoUrl: string | null;
  renderedIsFresh: boolean;
  previewMode: 'live' | 'burned';
  onSelectStyle: (style: SubtitleStyleId) => void;
  onUpdateBlocks: (blocks: SubtitleBlock[]) => void;
  onTranscribe: () => Promise<void>;
  onRenderPreview: () => Promise<void>;
  onChangePreviewMode: (mode: 'live' | 'burned') => void;
  onSeekVideo: (seconds: number) => void;
}

export function SubtitleStudioPanel({
  hasVideo,
  subtitleStyle,
  blocks,
  transcribing,
  transcribeError,
  rendering,
  renderError,
  renderedVideoUrl,
  renderedIsFresh,
  previewMode,
  onSelectStyle,
  onUpdateBlocks,
  onTranscribe,
  onRenderPreview,
  onChangePreviewMode,
  onSeekVideo,
}: SubtitleStudioPanelProps) {

  const totalWordsCount = useMemo(
    () => blocks.reduce((sum, b) => sum + b.words.length, 0),
    [blocks],
  );

  const handleEditBlockText = (blockId: string, rawText: string) => {
    const updated = blocks.map((blk) => {
      if (blk.id !== blockId) return blk;
      const tokens = rawText
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean);
      if (tokens.length === 0) {
        return { ...blk, words: [{ word: '', startSec: blk.startSec, endSec: blk.endSec }] };
      }
      // If same word count, keep exact original millisecond timestamps!
      if (tokens.length === blk.words.length) {
        return {
          ...blk,
          words: tokens.map((word, idx) => ({
            ...blk.words[idx],
            word,
          })),
        };
      }
      // Otherwise redistribute block duration proportionally by character length
      const span = Math.max(0.15, blk.endSec - blk.startSec);
      const weights = tokens.map((t) => Math.max(2, t.length));
      const totalW = weights.reduce((a, b) => a + b, 0) || 1;
      let cursor = blk.startSec;
      const nextWords: SubtitleWord[] = tokens.map((word, idx) => {
        const dur = (weights[idx] / totalW) * span;
        const startSec = Number(cursor.toFixed(3));
        const endSec = Number(Math.min(blk.endSec, cursor + dur).toFixed(3));
        cursor += dur;
        return { word, startSec, endSec };
      });
      return { ...blk, words: nextWords };
    });
    onUpdateBlocks(updated);
  };

  const handleCycleEmoji = (blockId: string) => {
    const keys = CHRISTMAS_EMOJI_OPTIONS.map((o) => o.key);
    onUpdateBlocks(
      blocks.map((blk) => {
        if (blk.id !== blockId) return blk;
        const nextIdx = (keys.indexOf(blk.emoji) + 1) % keys.length;
        return { ...blk, emoji: keys[nextIdx] };
      }),
    );
  };

  const handleDeleteBlock = (blockId: string) => {
    onUpdateBlocks(blocks.filter((blk) => blk.id !== blockId));
  };

  return (
    <section className="rounded-xl bg-[#111115] border border-zinc-800/90 p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Captions className="w-4 h-4 text-orange-400 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-zinc-100">
              Generador de Subtítulos Automáticos
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Transcribe el audio palabra por palabra, elige un estilo viral con vista previa animada y quémalos en el .mp4 final con FFmpeg.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onSelectStyle('none')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              subtitleStyle === 'none'
                ? 'bg-zinc-800 text-zinc-100 border-zinc-600'
                : 'bg-[#0b0b0e] text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            Sin subtítulos
          </button>

          <button
            type="button"
            disabled={!hasVideo || transcribing}
            onClick={() => void onTranscribe()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/50 text-orange-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {transcribing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Transcribiendo audio...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {blocks.length > 0 ? 'Retranscribir audio' : 'Transcribir audio'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      <SubtitleStylePickerGrid
        subtitleStyle={subtitleStyle}
        onSelectStyle={onSelectStyle}
      />  {/* Status / Errors */}
      {transcribeError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{transcribeError}</span>
        </div>
      )}

      {renderError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{renderError}</span>
        </div>
      )}

      {/* Transcript Editor + FFmpeg Render Action Bar */}
      {!hasVideo ? (
        <p className="text-xs text-zinc-500">
          Sube tu archivo .mp4 o .mov arriba para transcribir el audio automáticamente y previsualizar los subtítulos animados en tiempo real sobre tu vídeo.
        </p>
      ) : transcribing ? (
        <div className="rounded-xl bg-[#0b0b0e] border border-zinc-800 p-5 flex items-center gap-3 text-sm text-zinc-300">
          <Loader2 className="w-5 h-5 text-orange-400 animate-spin shrink-0" />
          <div>
            <p className="font-medium text-zinc-100">
              Extrayendo audio y transcribiendo palabra por palabra...
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Detectando tiempos exactos para sincronizar las animaciones con la voz.
            </p>
          </div>
        </div>
      ) : blocks.length > 0 ? (
        <div className="space-y-4 pt-2 border-t border-zinc-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-zinc-200">
                Editor manual de texto transcrito ({blocks.length} bloques · {totalWordsCount} palabras)
              </h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                Corrige cualquier errata al instante. Haz clic en el tiempo para saltar a ese segundo en el reproductor.
              </p>
            </div>

            {subtitleStyle !== 'none' && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {renderedVideoUrl && (
                  <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0e] border border-zinc-800 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onChangePreviewMode('live')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                        previewMode === 'live'
                          ? 'bg-[#1f1f28] text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Vista en vivo
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangePreviewMode('burned')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                        previewMode === 'burned'
                          ? 'bg-emerald-600/30 text-emerald-300 font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      MP4 FFmpeg
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={rendering}
                  onClick={() => void onRenderPreview()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1a1a22] hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {rendering ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 text-orange-400 animate-spin" />
                      <span>Renderizando con FFmpeg...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5 text-orange-400" />
                      <span>
                        {renderedIsFresh
                          ? 'Re-renderizar MP4'
                          : 'Previsualizar MP4 quemado'}
                      </span>
                    </>
                  )}
                </button>

                {renderedVideoUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      void fetch(renderedVideoUrl)
                        .then((r) => r.blob())
                        .then((blob) => downloadOrShareMp4(blob, 'clip_subtitulado.mp4'));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Descargar MP4</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Scrollable Editable Blocks List */}
          <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
            {blocks.map((blk) => {
              const lineValue = blk.words.map((w) => w.word).join(' ');
              const emojiMeta =
                CHRISTMAS_EMOJI_OPTIONS.find((e) => e.key === blk.emoji) ??
                CHRISTMAS_EMOJI_OPTIONS[0];
              return (
                <div
                  key={blk.id}
                  className="flex items-center gap-2.5 p-2 rounded-lg bg-[#0b0b0e] border border-zinc-800/90 focus-within:border-orange-500/70"
                >
                  <button
                    type="button"
                    onClick={() => onSeekVideo(blk.startSec)}
                    title="Reproducir desde este bloque"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#14141a] hover:bg-zinc-800 text-[11px] font-mono tabular-nums text-zinc-400 hover:text-orange-300 shrink-0 cursor-pointer"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                    <span>{formatSecLabel(blk.startSec)}</span>
                  </button>

                  {subtitleStyle === 'christmas_dynamic' && (
                    <button
                      type="button"
                      onClick={() => handleCycleEmoji(blk.id)}
                      title={`Emoji: ${emojiMeta.label} (clic para cambiar)`}
                      className="w-8 h-8 rounded-md bg-[#14141a] hover:bg-zinc-800 border border-zinc-800 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChristmasEmojiArtwork
                        emoji={blk.emoji}
                        className="w-5 h-5"
                      />
                    </button>
                  )}

                  <input
                    type="text"
                    value={lineValue}
                    onChange={(e) => handleEditBlockText(blk.id, e.target.value)}
                    aria-label={`Subtítulo en ${formatSecLabel(blk.startSec)}`}
                    className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm font-medium text-zinc-100 focus:outline-none uppercase tracking-wide"
                  />

                  <button
                    type="button"
                    onClick={() => handleDeleteBlock(blk.id)}
                    title="Eliminar bloque"
                    className="p-1.5 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800/70 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {subtitleStyle !== 'none' && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Sparkles className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              <span>
                {renderedIsFresh
                  ? 'MP4 quemado con FFmpeg listo: se enviará directamente al publicar en YouTube, TikTok e Instagram.'
                  : 'Al pulsar Publicar o Programar, FFmpeg quemará automáticamente este estilo animado dentro del archivo .mp4 antes de subirlo.'}
              </span>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
