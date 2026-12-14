import React from 'react';

/** Brand mark: a rounded purple tile with a stylized office building. */
export default function Logo({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ocGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7B83EB" />
          <stop offset="1" stopColor="#5B5FC7" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#ocGrad)" />
      <rect x="9" y="14" width="14" height="13" rx="1.5" fill="#fff" />
      <rect x="13.5" y="17.5" width="5" height="9.5" rx="1" fill="#5B5FC7" />
      <rect x="7" y="9" width="18" height="5" rx="1.5" fill="#fff" opacity="0.92" />
      <rect x="10" y="11" width="3" height="1.6" rx="0.8" fill="#5B5FC7" />
      <rect x="19" y="11" width="3" height="1.6" rx="0.8" fill="#5B5FC7" />
    </svg>
  );
}
