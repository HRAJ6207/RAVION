import React from 'react';

export interface GlowingTelemetryCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Small eyebrow label above the main value. */
  label: string;
  /** Primary display value (tabular-nums applied automatically). */
  value: string;
  /** Optional supplementary description beneath the value. */
  detail?: string;
  /** Visual emphasis tint aligned to RAVION mood palette. */
  accent?: 'default' | 'primary';
  /** Delay index for staggered dot orbit timing. */
  orbitDelay?: 'none' | 'delayed';
}

/**
 * GlowingTelemetryCard — Dark-mode architectural stat/spec tile with an
 * orbiting luminous perimeter node, diagonal specular ray, and hairline
 * cross-grid framing.
 *
 * Adapted from 21st.dev `Glowing Card` (id 5328, @ravikatiyar162/glowing-card)
 * for RAVION's `#030712` (`obsidian-default`) baseline and 4 mood palettes
 * (`obsidian-default`, `crimson-velvet`, `amber-gold`, `violet-swirl`).
 *
 * Implementation notes:
 * - Orbit animation uses GPU-composited `transform: translate3d(...)` ONLY
 *   (no `top`/`right` layout thrash).
 * - Decorative layers are `aria-hidden` and `pointer-events-none`.
 * - Honors `@media (prefers-reduced-motion: reduce)`.
 */
export const GlowingTelemetryCard: React.FC<GlowingTelemetryCardProps> = ({
  label,
  value,
  detail,
  accent = 'default',
  orbitDelay = 'none',
  className = '',
  ...rest
}) => {
  return (
    <div
      className={`revion-glow-card relative rounded-xl p-[1px] overflow-hidden min-w-0 ${className}`.trim()}
      {...rest}
    >
      {/* Inner obsidian frosted surface */}
      <div className="revion-glow-card-surface relative rounded-[11px] px-3.5 py-2.5 overflow-hidden min-w-0 h-full">
        {/* Diagonal ambient specular ray */}
        <span aria-hidden="true" className="revion-glow-card-ray" />

        {/* Recessed architectural crosshair hairlines */}
        <span aria-hidden="true" className="revion-glow-card-line revion-glow-card-line-top" />
        <span aria-hidden="true" className="revion-glow-card-line revion-glow-card-line-bottom" />
        <span aria-hidden="true" className="revion-glow-card-line revion-glow-card-line-left" />
        <span aria-hidden="true" className="revion-glow-card-line revion-glow-card-line-right" />

        {/* Content */}
        <div className="relative z-10 min-w-0">
          <p className="text-[11px] font-mono tracking-[0.06em] text-slate-400 truncate">
            {label}
          </p>
          <p
            className={`mt-0.5 text-xs sm:text-sm font-semibold tabular-nums revion-wrap-anywhere truncate ${
              accent === 'primary' ? 'revion-glow-card-accent-text' : 'text-white'
            }`}
          >
            {value}
          </p>
          {detail && (
            <p className="mt-0.5 text-[10px] text-slate-400 truncate">{detail}</p>
          )}
        </div>
      </div>

      {/* Compositor-only orbiting luminous perimeter dot */}
      <span
        aria-hidden="true"
        className={`revion-glow-card-dot-track ${
          orbitDelay === 'delayed' ? 'revion-glow-card-dot-delayed' : ''
        }`}
      >
        <span className="revion-glow-card-dot" />
      </span>
    </div>
  );
};
