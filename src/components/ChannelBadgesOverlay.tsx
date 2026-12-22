import React, { useEffect, useState } from 'react';
import { AtSign, Plus, X } from 'lucide-react';
import type { ChannelBadge, ChannelBadgePlatform } from '../types.ts';

export const CHANNEL_BADGE_STORAGE_KEY = 'creatorhub_channel_badges_v1';
const SYNC_EVENT = 'creatorhub:channel-badges-updated';

export interface ChannelPlatformMeta {
  id: ChannelBadgePlatform;
  label: string;
  placeholder: string;
  ringClass: string;
  activeBtnClass: string;
}

export const CHANNEL_BADGE_PLATFORMS: ChannelPlatformMeta[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    placeholder: '@TuCanal',
    ringClass: 'border-red-500/40',
    activeBtnClass: 'bg-red-500/15 border-red-500/60 text-red-200',
  },
  {
    id: 'twitch',
    label: 'Twitch',
    placeholder: 'tu_canal',
    ringClass: 'border-purple-500/40',
    activeBtnClass: 'bg-purple-500/15 border-purple-500/60 text-purple-200',
  },
  {
    id: 'kick',
    label: 'Kick',
    placeholder: 'tu_usuario',
    ringClass: 'border-lime-400/45',
    activeBtnClass: 'bg-lime-500/15 border-lime-400/60 text-lime-200',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    placeholder: '@tu_cuenta',
    ringClass: 'border-cyan-400/40',
    activeBtnClass: 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    placeholder: '@tu_perfil',
    ringClass: 'border-pink-500/45',
    activeBtnClass: 'bg-pink-500/15 border-pink-500/60 text-pink-200',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    placeholder: 'TuPagina',
    ringClass: 'border-blue-500/45',
    activeBtnClass: 'bg-blue-500/15 border-blue-500/60 text-blue-200',
  },
];

const VALID_PLATFORMS = new Set<ChannelBadgePlatform>(
  CHANNEL_BADGE_PLATFORMS.map((p) => p.id),
);

export function ChannelPlatformLogo({
  platform,
  className = 'w-4 h-4',
}: {
  platform: ChannelBadgePlatform;
  className?: string;
}) {
  switch (platform) {
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58 2.78 2.78 0 0 0 1.95 1.96C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.96A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58Z"
            fill="#FF0000"
          />
          <path d="M9.75 15.02L15.5 12L9.75 8.98v6.04Z" fill="#FFFFFF" />
        </svg>
      );
    case 'twitch':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M4.2 2L2 5.7V20h5.2v2.4l2.7-2.4h3.9l6.2-6.2V2H4.2z"
            fill="#9146FF"
          />
          <path
            d="M18.2 12.8l-3 3h-4l-2.5 2.4v-2.4H5.4V4h12.8v8.8z"
            fill="#FFFFFF"
          />
          <rect x="13.8" y="6.8" width="1.8" height="4.8" rx="0.4" fill="#9146FF" />
          <rect x="9.6" y="6.8" width="1.8" height="4.8" rx="0.4" fill="#9146FF" />
        </svg>
      );
    case 'kick':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <rect x="1.5" y="1.5" width="21" height="21" rx="4.5" fill="#0B0E0F" stroke="#53FC18" strokeWidth="1.5" />
          <path
            d="M6.2 5.2h3.9v4.1h1.5V7.4h2.1V5.2h4.1v4.4h-2v2h-2v1h2v2h2v4.2h-4.1v-2.1h-2.1v-2h-1.5v4.1H6.2V5.2z"
            fill="#53FC18"
          />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z"
            fill="#25F4EE"
            transform="translate(-0.7,-0.5)"
          />
          <path
            d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z"
            fill="#FE2C55"
            transform="translate(0.7,0.5)"
          />
          <path
            d="M19.8 7.1a4.7 4.7 0 0 1-3.6-4.1V2.4h-3.2v13.2a2.7 2.7 0 0 1-2.7 2.4 2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.3 0 .5 0 .8.1V9.3a6.1 6.1 0 0 0-.8-.1A6.1 6.1 0 0 0 4.2 15.3 6.1 6.1 0 0 0 10.3 21.4a6.1 6.1 0 0 0 6.1-6.1V9a8 8 0 0 0 4.6 1.5V7.3a4.6 4.6 0 0 1-1.2-.2z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="ig-badge-grad" x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FEDA75" />
              <stop offset="28%" stopColor="#FA7E1E" />
              <stop offset="58%" stopColor="#D62976" />
              <stop offset="84%" stopColor="#962FBF" />
              <stop offset="100%" stopColor="#4F5BD5" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="url(#ig-badge-grad)" />
          <rect x="5.5" y="5.5" width="13" height="13" rx="3.6" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="3.1" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="16.1" cy="7.9" r="1.1" fill="#FFFFFF" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#1877F2" />
          <path
            d="M15.4 12.8l.4-2.7h-2.6V8.3c0-.7.4-1.5 1.5-1.5h1.2V4.5s-1.1-.2-2.1-.2c-2.2 0-3.6 1.3-3.6 3.7v2.1H7.8v2.7h2.4v6.7c.5.1 1 .1 1.5.1s1 0 1.5-.1v-6.7h2.2z"
            fill="#FFFFFF"
          />
        </svg>
      );
  }
}

interface StoredChannelBadges {
  enabled: boolean;
  badges: ChannelBadge[];
}

function readStoredChannelBadges(): StoredChannelBadges {
  try {
    const raw = window.localStorage.getItem(CHANNEL_BADGE_STORAGE_KEY);
    if (!raw) return { enabled: true, badges: [] };
    const parsed = JSON.parse(raw) as Partial<StoredChannelBadges>;
    const badges = Array.isArray(parsed.badges)
      ? parsed.badges
          .filter(
            (b): b is ChannelBadge =>
              Boolean(b) &&
              typeof b === 'object' &&
              VALID_PLATFORMS.has(b.platform as ChannelBadgePlatform) &&
              typeof b.handle === 'string' &&
              b.handle.trim().length > 0,
          )
          .slice(0, 6)
          .map((b, idx) => ({
            id: typeof b.id === 'string' && b.id ? b.id : `badge_${idx}`,
            platform: b.platform,
            handle: b.handle.trim().slice(0, 40),
          }))
      : [];
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      badges,
    };
  } catch {
    return { enabled: true, badges: [] };
  }
}

function writeStoredChannelBadges(state: StoredChannelBadges) {
  try {
    window.localStorage.setItem(CHANNEL_BADGE_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: state }));
  } catch {
    // ignore storage errors
  }
}

export function useChannelBadgesState() {
  const [state, setState] = useState<StoredChannelBadges>(() =>
    readStoredChannelBadges(),
  );

  useEffect(() => {
    const onSync = (event: Event) => {
      const custom = event as CustomEvent<StoredChannelBadges>;
      if (custom.detail && Array.isArray(custom.detail.badges)) {
        setState(custom.detail);
      } else {
        setState(readStoredChannelBadges());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHANNEL_BADGE_STORAGE_KEY) {
        setState(readStoredChannelBadges());
      }
    };
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setEnabled = (enabled: boolean) => {
    const next: StoredChannelBadges = { ...state, enabled };
    setState(next);
    writeStoredChannelBadges(next);
  };

  const addBadge = (platform: ChannelBadgePlatform, rawHandle: string) => {
    const handle = rawHandle.trim().slice(0, 40);
    if (!handle) return false;
    const withoutDup = state.badges.filter(
      (b) => !(b.platform === platform && b.handle.toLowerCase() === handle.toLowerCase()),
    );
    const nextBadges = [
      ...withoutDup,
      {
        id: `cb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        platform,
        handle,
      },
    ].slice(0, 6);
    const next: StoredChannelBadges = { enabled: true, badges: nextBadges };
    setState(next);
    writeStoredChannelBadges(next);
    return true;
  };

  const removeBadge = (id: string) => {
    const next: StoredChannelBadges = {
      ...state,
      badges: state.badges.filter((b) => b.id !== id),
    };
    setState(next);
    writeStoredChannelBadges(next);
  };

  const clearBadges = () => {
    const next: StoredChannelBadges = { ...state, badges: [] };
    setState(next);
    writeStoredChannelBadges(next);
  };

  return {
    enabled: state.enabled,
    badges: state.badges,
    activeBadges: state.enabled ? state.badges : [],
    setEnabled,
    addBadge,
    removeBadge,
    clearBadges,
  };
}

export function ChannelBadgesOverlay({
  badges,
  compact = false,
  framedSquare = false,
}: {
  badges: ChannelBadge[];
  compact?: boolean;
  framedSquare?: boolean;
}) {
  if (!badges || badges.length === 0) return null;

  const bottomClass = framedSquare
    ? compact
      ? 'bottom-[5.5%] inset-x-2'
      : 'bottom-[6.5%] inset-x-3'
    : compact
      ? 'bottom-[16%] inset-x-2'
      : 'bottom-[18%] inset-x-3';

  return (
    <div
      className={`absolute ${bottomClass} z-20 pointer-events-none flex flex-wrap items-center justify-center gap-x-3 gap-y-1`}
    >
      {badges.map((badge) => (
        <div
          key={badge.id}
          className="inline-flex items-center gap-1.5 max-w-[92%]"
        >
          <ChannelPlatformLogo
            platform={badge.platform}
            className={`${
              compact || framedSquare ? 'w-3.5 h-3.5' : 'w-[18px] h-[18px]'
            } shrink-0 drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]`}
          />
          <span
            className={`${
              compact || framedSquare ? 'text-[10.5px]' : 'text-[12px]'
            } font-extrabold tracking-tight text-white truncate [text-shadow:0_1px_4px_rgba(0,0,0,0.98),0_0_2px_rgba(0,0,0,0.95)]`}
          >
            {badge.handle}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ChannelBadgesEditor({
  compact = false,
  disabled = false,
}: {
  compact?: boolean;
  disabled?: boolean;
}) {
  const { enabled, badges, setEnabled, addBadge, removeBadge, clearBadges } =
    useChannelBadgesState();
  const [selectedPlatform, setSelectedPlatform] =
    useState<ChannelBadgePlatform>('youtube');
  const [handleInput, setHandleInput] = useState('');

  const activePlatformMeta =
    CHANNEL_BADGE_PLATFORMS.find((p) => p.id === selectedPlatform) ??
    CHANNEL_BADGE_PLATFORMS[0];

  const handleAdd = () => {
    if (!handleInput.trim() || disabled) return;
    const ok = addBadge(selectedPlatform, handleInput);
    if (ok) {
      setHandleInput('');
    }
  };

  return (
    <div
      className={`rounded-lg bg-[#111115] border border-zinc-800/90 ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AtSign className="w-3.5 h-3.5 text-orange-400 shrink-0" />
          <span
            className={`${
              compact ? 'text-[11px]' : 'text-sm'
            } font-semibold text-zinc-200`}
          >
            Nombre del canal / redes en el vídeo (opcional)
          </span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setEnabled(!enabled)}
          className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
            enabled
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-[#0b0b0e] border-zinc-700 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {enabled ? 'Visible en el vídeo' : 'Oculto'}
        </button>
      </div>

      <p className="text-[11px] text-zinc-500 leading-snug">
        Elige una o varias redes, escribe tu usuario y aparecerá en el clip con su logo oficial (YouTube, Twitch, Kick, TikTok, Instagram o Facebook).
      </p>

      {/* 6-Platform Selector with Official Logos */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
        {CHANNEL_BADGE_PLATFORMS.map((p) => {
          const isSelected = selectedPlatform === p.id;
          return (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => setSelectedPlatform(p.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                isSelected
                  ? p.activeBtnClass
                  : 'bg-[#0b0b0e] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
              }`}
            >
              <ChannelPlatformLogo platform={p.id} className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{p.label}</span>
            </button>
          );
        })}
      </div>

      {/* Username Input + Add Button */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <div className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
            <ChannelPlatformLogo
              platform={selectedPlatform}
              className="w-4 h-4"
            />
          </div>
          <input
            type="text"
            maxLength={40}
            value={handleInput}
            disabled={disabled || badges.length >= 6}
            onChange={(e) => setHandleInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              }
            }}
            placeholder={`Usuario de ${activePlatformMeta.label} (ej. ${activePlatformMeta.placeholder})`}
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0b0b0e] border border-zinc-800 hover:border-zinc-700 focus:border-orange-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
          />
        </div>
        <button
          type="button"
          disabled={disabled || !handleInput.trim() || badges.length >= 6}
          onClick={handleAdd}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-45 text-zinc-950 text-xs font-semibold cursor-pointer shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Añadir</span>
        </button>
      </div>

      {/* Added Channel Badges List */}
      {badges.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {badges.map((badge) => (
              <div
                key={badge.id}
                className={`inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-md bg-[#0b0b0e] border border-zinc-700/90 text-xs text-zinc-100 ${
                  enabled ? 'opacity-100' : 'opacity-50'
                }`}
              >
                <ChannelPlatformLogo
                  platform={badge.platform}
                  className="w-3.5 h-3.5 shrink-0"
                />
                <span className="font-medium max-w-[160px] truncate">
                  {badge.handle}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => removeBadge(badge.id)}
                  aria-label={`Quitar ${badge.handle}`}
                  className="p-0.5 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          {badges.length > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={disabled}
                onClick={clearBadges}
                className="text-[10px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
              >
                Quitar todos
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
