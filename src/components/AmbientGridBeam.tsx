import React, { useId } from 'react';

export interface AmbientGridBeamProps {
  /** Layout preset for landing hero backdrop or compact sheet headers. */
  variant?: 'hero' | 'compact';
  className?: string;
}

const CIRCUIT_PATH =
  'M31 .5h32M0 .5h32m30 31h32m-1 0h32m-1 31h32M62.5 32V0m62 63V31';

/**
 * AmbientGridBeam — Mood-reactive animated SVG circuit grid beam.
 *
 * Adapted from 21st.dev `Background Grid Beam` (id 3202, @minhxthanh/background-grid-beam)
 * for RAVION's `#030712` (`obsidian-default`) baseline and 4 mood palettes
 * (`obsidian-default`, `crimson-velvet`, `amber-gold`, `violet-swirl`).
 *
 * Implementation notes:
 * - Zero external animation runtime dependency (pure CSS transform/opacity).
 * - Uses SVG `<mask>` over the stroked circuit paths so the compositor-animated
 *   gradient `<rect>` (`transform: translate3d(...)`, `opacity`) illuminates the
 *   exact stepped hairlines cleanly across browsers.
 * - Strictly decorative (`aria-hidden`, `pointer-events-none`) inside an
 *   `overflow-hidden` wrapper so narrow mobile viewports never overflow.
 * - Honors `@media (prefers-reduced-motion: reduce)` with static hairline traces.
 */
export const AmbientGridBeam: React.FC<AmbientGridBeamProps> = ({
  variant = 'hero',
  className = '',
}) => {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const primaryMaskId = `revion-beam-mask-a-${safeId}`;
  const secondaryMaskId = `revion-beam-mask-b-${safeId}`;
  const gradPrimaryId = `revion-beam-grad-a-${safeId}`;
  const gradSecondaryId = `revion-beam-grad-b-${safeId}`;

  if (variant === 'compact') {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`.trim()}
      >
        <svg
          width="156"
          height="63"
          viewBox="0 0 156 63"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="absolute -top-1 right-6 w-[180px] h-[72px] opacity-65"
        >
          <defs>
            <mask id={primaryMaskId} maskUnits="userSpaceOnUse" x="-2" y="-2" width="160" height="67">
              <path d={CIRCUIT_PATH} stroke="#fff" strokeWidth="1.75" strokeLinecap="round" />
            </mask>
            <linearGradient id={gradPrimaryId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0" />
              <stop offset="35%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0.95" />
              <stop offset="68%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0.9" />
              <stop offset="100%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={CIRCUIT_PATH} className="revion-grid-beam-track" strokeWidth="1" />
          <g mask={`url(#${primaryMaskId})`}>
            <rect
              x="-120"
              y="-40"
              width="140"
              height="150"
              fill={`url(#${gradPrimaryId})`}
              className="revion-grid-beam-pulse"
            />
          </g>
        </svg>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`.trim()}
    >
      {/* Upper-left stepped circuit beam */}
      <svg
        width="156"
        height="63"
        viewBox="0 0 156 63"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute top-6 left-2 sm:left-8 lg:left-12 w-[160px] sm:w-[210px] h-auto opacity-80"
      >
        <defs>
          <mask id={primaryMaskId} maskUnits="userSpaceOnUse" x="-2" y="-2" width="160" height="67">
            <path d={CIRCUIT_PATH} stroke="#fff" strokeWidth="1.75" strokeLinecap="round" />
          </mask>
          <linearGradient id={gradPrimaryId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0" />
            <stop offset="32%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0.95" />
            <stop offset="68%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0.9" />
            <stop offset="100%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={CIRCUIT_PATH} className="revion-grid-beam-track" strokeWidth="1" />
        <g mask={`url(#${primaryMaskId})`}>
          <rect
            x="-120"
            y="-40"
            width="136"
            height="148"
            fill={`url(#${gradPrimaryId})`}
            className="revion-grid-beam-pulse"
          />
        </g>
      </svg>

      {/* Lower-right mirrored circuit beam */}
      <svg
        width="156"
        height="63"
        viewBox="0 0 156 63"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="hidden sm:block absolute bottom-10 right-4 lg:right-12 w-[180px] lg:w-[220px] h-auto opacity-70 -scale-x-100 -scale-y-100"
      >
        <defs>
          <mask id={secondaryMaskId} maskUnits="userSpaceOnUse" x="-2" y="-2" width="160" height="67">
            <path d={CIRCUIT_PATH} stroke="#fff" strokeWidth="1.75" strokeLinecap="round" />
          </mask>
          <linearGradient id={gradSecondaryId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0" />
            <stop offset="35%" stopColor="var(--revion-beam-b, #8b5cf6)" stopOpacity="0.92" />
            <stop offset="68%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0.95" />
            <stop offset="100%" stopColor="var(--revion-beam-a, #00e5ff)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={CIRCUIT_PATH} className="revion-grid-beam-track" strokeWidth="1" />
        <g mask={`url(#${secondaryMaskId})`}>
          <rect
            x="-120"
            y="-40"
            width="136"
            height="148"
            fill={`url(#${gradSecondaryId})`}
            className="revion-grid-beam-pulse-delayed"
          />
        </g>
      </svg>
    </div>
  );
};
