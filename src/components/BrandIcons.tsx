import React from 'react';
import type { SocialProvider } from '../types.ts';

export function StudioMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="6"
        fill="#16161c"
        stroke="#2e2e38"
        strokeWidth="1.5"
      />
      <path
        d="M11 8.75L20 14L11 19.25V8.75Z"
        fill="#f97316"
      />
      <rect x="7" y="9" width="2" height="10" rx="1" fill="#e4e4e7" />
    </svg>
  );
}

export function GoogleLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 5.04c1.66 0 3.15.57 4.33 1.7l3.24-3.24C17.6 1.66 15.05.6 12 .6 7.31.6 3.26 3.29 1.29 7.22l3.77 2.93C5.96 7.45 8.74 5.04 12 5.04z"
      />
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.72 2.89c2.18-2.01 3.7-4.96 3.7-8.71z"
      />
      <path
        fill="#FBBC05"
        d="M5.06 14.85A7.14 7.14 0 0 1 4.68 12c0-.99.18-1.95.38-2.85L1.29 6.22A11.87 11.87 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.77-2.53z"
      />
      <path
        fill="#34A853"
        d="M12 23.4c3.24 0 5.96-1.07 7.95-2.91l-3.72-2.89c-1.07.72-2.45 1.15-4.23 1.15-3.26 0-6.04-2.2-7.03-5.16l-3.77 2.93C3.26 20.71 7.31 23.4 12 23.4z"
      />
    </svg>
  );
}

export function PlatformIcon({
  provider,
  className = 'w-5 h-5',
}: {
  provider: SocialProvider;
  className?: string;
}) {
  if (provider === 'youtube') {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58 2.78 2.78 0 0 0 1.95 1.96C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.96A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58Z"
          fill="#FF0000"
        />
        <path d="M9.75 15.02L15.5 12L9.75 8.98v6.04Z" fill="#FFFFFF" />
      </svg>
    );
  }

  if (provider === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.28 6.34 6.34 0 0 0 9.49 21.6a6.34 6.34 0 0 0 6.33-6.34V8.81a8.27 8.27 0 0 0 4.77 1.52V6.9a4.85 4.85 0 0 1-1-.21Z"
          fill="#F4F4F5"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <rect
        x="2.5"
        y="2.5"
        width="19"
        height="19"
        rx="5.5"
        stroke="#E4E4E7"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="12" r="4.2" stroke="#F97316" strokeWidth="1.8" />
      <circle cx="17.5" cy="6.5" r="1.2" fill="#E4E4E7" />
    </svg>
  );
}
