/**
 * REVION Official Brand Logo Component
 *
 * Renders the flagship aerodynamic geometric "R" brand mark in electric cyan (#00E5FF)
 * to vibrant violet (#8B5CF6) gradient with the glowing four-point star accent in the
 * negative space of the R, paired with wide-tracked futuristic REVION typography and
 * optional "INTELLIGENCE. EVOLVED." tagline.
 */
import React, { useId } from 'react';

interface RavionLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  showSubtitle?: boolean;
  showTagline?: boolean;
  layout?: 'horizontal' | 'stacked';
  animated?: boolean;
  isAnimated?: boolean;
  className?: string;
}

export const RavionLogo: React.FC<RavionLogoProps> = ({
  size = 'md',
  showWordmark = true,
  showSubtitle = false,
  showTagline = false,
  layout = 'horizontal',
  animated = false,
  isAnimated = false,
  className = '',
}) => {
  const effectiveShowSubtitle = showSubtitle || showTagline;
  const effectiveAnimated = animated || isAnimated;
  const uid = useId().replace(/:/g, '');

  const iconSizes: Record<NonNullable<RavionLogoProps['size']>, string> = {
    xs: 'w-6 h-6',
    sm: 'w-8 h-8',
    md: 'w-11 h-11',
    lg: 'w-16 h-16',
    xl: 'w-24 h-24',
  };

  const wordmarkSizes: Record<NonNullable<RavionLogoProps['size']>, string> = {
    xs: 'text-sm tracking-[0.22em]',
    sm: 'text-base tracking-[0.26em]',
    md: 'text-xl tracking-[0.28em]',
    lg: 'text-3xl tracking-[0.3em]',
    xl: 'text-4xl tracking-[0.34em]',
  };

  const subtitleSizes: Record<NonNullable<RavionLogoProps['size']>, string> = {
    xs: 'text-[7px] tracking-[0.2em]',
    sm: 'text-[8px] tracking-[0.22em]',
    md: 'text-[9px] tracking-[0.24em]',
    lg: 'text-[11px] tracking-[0.28em]',
    xl: 'text-xs tracking-[0.32em]',
  };

  const upperGradId = `revionUpper-${uid}`;
  const legGradId = `revionLeg-${uid}`;
  const starGradId = `revionStar-${uid}`;
  const glowFilterId = `revionGlow-${uid}`;

  const isStacked = layout === 'stacked';

  return (
    <div
      className={`inline-flex ${
        isStacked ? 'flex-col items-center text-center gap-1.5' : 'flex-row items-center gap-2.5'
      } select-none ${className}`}
    >
      {/* Aerodynamic Geometric "R" SVG Brand Mark */}
      <div className={`relative shrink-0 ${iconSizes[size]}`}>
        <svg
          viewBox="0 0 120 120"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`w-full h-full overflow-visible ${
            effectiveAnimated ? 'drop-shadow-[0_0_16px_rgba(0,229,255,0.5)]' : 'drop-shadow-[0_0_10px_rgba(0,229,255,0.38)]'
          }`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={upperGradId} x1="18" y1="16" x2="98" y2="76" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1D4ED8" />
              <stop offset="35%" stopColor="#00E5FF" />
              <stop offset="72%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#4338CA" />
            </linearGradient>

            <linearGradient id={legGradId} x1="18" y1="46" x2="92" y2="112" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38F2FF" />
              <stop offset="38%" stopColor="#3B82F6" />
              <stop offset="78%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#E9D5FF" />
            </linearGradient>

            <radialGradient id={starGradId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="45%" stopColor="#7DF9FF" />
              <stop offset="100%" stopColor="#00E5FF" stopOpacity="0.85" />
            </radialGradient>

            <filter id={glowFilterId} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Upper Aerodynamic Sweeping R Arch */}
          <path
            d="M22 18 H70 C92 18 103 30 103 48 C103 65 92 77 73 79 L62 63 H70 C80 63 86 57 86 48 C86 39 80 34 69 34 H36 L22 18 Z"
            fill={`url(#${upperGradId})`}
            stroke="rgba(165, 243, 252, 0.45)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />

          {/* Lower Diagonal Sweeping Blade Leg */}
          <path
            d="M19 46 H42 L94 108 L55 86 L19 46 Z"
            fill={`url(#${legGradId})`}
            stroke="rgba(221, 214, 254, 0.55)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />

          {/* Specular Top Edge Highlight */}
          <path
            d="M24 19 H70 C89 19 100 29 101 44"
            stroke="rgba(224, 249, 255, 0.65)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Glowing Four-Point Star Accent in Counter Space */}
          <path
            d="M59 38 C59.8 44.5 61.5 46.2 68 47 C61.5 47.8 59.8 49.5 59 56 C58.2 49.5 56.5 47.8 50 47 C56.5 46.2 58.2 44.5 59 38 Z"
            fill={`url(#${starGradId})`}
            filter={`url(#${glowFilterId})`}
            className={effectiveAnimated ? 'animate-pulse' : ''}
          />
        </svg>
      </div>

      {/* Futuristic Wide-Tracked RAVION Wordmark & Tagline */}
      {showWordmark && (
        <div className={`flex flex-col ${isStacked ? 'items-center' : 'items-start'} leading-none`}>
          <span
            className={`font-display font-bold uppercase text-transparent bg-clip-text bg-gradient-to-r from-white via-cyan-50 to-slate-200 ${wordmarkSizes[size]}`}
            style={{ textShadow: '0 0 18px rgba(0, 229, 255, 0.25)' }}
          >
            RAVION
          </span>

          {effectiveShowSubtitle && (
            <div className="flex items-center gap-1.5 mt-1.5">
              {isStacked && (
                <span className="h-[1px] w-3 bg-gradient-to-r from-transparent to-cyan-400/80" />
              )}
              <span
                className={`font-mono font-semibold uppercase text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-400 whitespace-nowrap ${subtitleSizes[size]}`}
              >
                INTELLIGENCE. EVOLVED.
              </span>
              {isStacked && (
                <span className="h-[1px] w-3 bg-gradient-to-l from-transparent to-violet-400/80" />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
