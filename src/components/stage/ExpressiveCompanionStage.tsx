import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VionPersona } from '../../packages/vion/types.ts';
import {
  COMPANION_STAGE_STATES,
  COMPANION_STAGE_STATE_META,
  CompanionStageMode,
  CompanionStageState,
  detectWebGLSupport,
  getStageMoodColors,
} from '../../shared/companionStagePreferences.ts';
import {
  EditorialMoodPaletteId,
  loadEditorialMood,
  subscribeEditorialMood,
} from '../../shared/editorialMoodPalettes.ts';
import { LayeredAnimeStage } from './LayeredAnimeStage.tsx';
import { WebGLAuraCanvas } from './WebGLAuraCanvas.tsx';

export interface ExpressiveCompanionStageProps {
  persona: VionPersona;
  companionName: string;
  stageState: CompanionStageState;
  mode: CompanionStageMode;
  audioLevel?: number;
  transcript?: string;
  userId?: string | null;
  moodOverride?: EditorialMoodPaletteId;
  size?: 'hero' | 'dashboard';
  showStateBar?: boolean;
  onSelectState?: (state: CompanionStageState) => void;
  /** Optional future GLB/VRM 3D model URL hook (renders LayeredAnimeStage fallback until enabled). */
  customModelUrl?: string;
  className?: string;
}

/**
 * ExpressiveCompanionStage — High-craft anime/3D-feeling companion stage for RIVO & RIVA.
 *
 * Combines:
 * - Zero-dependency WebGL 3D orbital particle field (`WebGLAuraCanvas`) with safe
 *   CSS aura fallback when WebGL is unavailable or `prefers-reduced-motion` is on.
 * - Seamless official anime artwork + expression crossfade stage (`LayeredAnimeStage`)
 *   with 60 FPS damped spring breathing, gaze parallax, anticipation dip, rim glow,
 *   and audio/transcription-reactive harmonic aura — zero harsh cutout edges.
 * - Safe fallback to static Classic Portrait when `mode === 'classic-portrait'`.
 * - Distinct mood-reactive atmosphere across `obsidian-default` (#030712),
 *   `crimson-velvet`, `amber-gold`, and `violet-swirl`.
 */
export const ExpressiveCompanionStage: React.FC<ExpressiveCompanionStageProps> = ({
  persona,
  companionName,
  stageState,
  mode,
  audioLevel = 0,
  transcript = '',
  userId,
  moodOverride,
  size = 'hero',
  showStateBar = false,
  onSelectState,
  className = '',
}) => {
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const audioLevelRef = useRef<number>(audioLevel);
  const [mood, setMood] = useState<EditorialMoodPaletteId>(
    () => moodOverride || loadEditorialMood(userId)
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);
  const [webglAvailable, setWebglAvailable] = useState<boolean>(() => detectWebGLSupport());
  const [portraitLoadFailed, setPortraitLoadFailed] = useState<boolean>(false);

  audioLevelRef.current = audioLevel;

  useEffect(() => {
    if (moodOverride) {
      setMood(moodOverride);
      return;
    }
    setMood(loadEditorialMood(userId));
    return subscribeEditorialMood((next) => setMood(next));
  }, [moodOverride, userId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  useEffect(() => {
    setPortraitLoadFailed(false);
  }, [persona]);

  const handleWebGLUnavailable = useCallback(() => {
    setWebglAvailable(false);
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (prefersReducedMotion) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      pointerRef.current = {
        x: Math.max(-1, Math.min(1, nx)),
        y: Math.max(-1, Math.min(1, ny)),
      };
    },
    [prefersReducedMotion]
  );

  const handlePointerLeave = useCallback(() => {
    pointerRef.current = { x: 0, y: 0 };
  }, []);

  const isClassic = mode === 'classic-portrait';
  const palette = getStageMoodColors(mood);
  const stateMeta = COMPANION_STAGE_STATE_META[stageState] || COMPANION_STAGE_STATE_META.STANDBY;
  const heroPortraitSrc = `/assets/vion/${persona}-hero.png`;

  const heightClass =
    size === 'dashboard'
      ? 'h-[310px] sm:h-[348px] xl:h-[354px] w-full'
      : 'h-64 sm:h-72 w-full';

  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden ${className}`.trim()}
      data-testid="expressive-companion-stage"
      data-stage-mode={isClassic ? 'classic-portrait' : 'expressive-3d'}
      data-stage-state={stageState}
      data-stage-mood={mood}
      data-stage-webgl={webglAvailable ? 'available' : 'fallback'}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* Screen-reader live state announcement */}
      <span className="sr-only" role="status" aria-live="polite">
        {companionName} is {stateMeta.label.toLowerCase()} — {stateMeta.cue}
      </span>

      <div
        className={`relative flex items-center justify-center overflow-hidden ${heightClass}`}
        style={{ backgroundColor: palette.canvas }}
      >
        {/* Base CSS volumetric aura (instant layer & WebGL fallback) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{
            opacity: stateMeta.auraIntensity,
            background: `radial-gradient(circle at 50% 42%, ${palette.primary}38 0%, ${palette.secondary}26 42%, transparent 74%)`,
          }}
        />

        {/* Real 3D WebGL Orbital Particle Field (safe fallback if WebGL unavailable) */}
        {!isClassic && webglAvailable && (
          <WebGLAuraCanvas
            mood={mood}
            stageState={stageState}
            audioLevelRef={audioLevelRef}
            pointerRef={pointerRef}
            reducedMotion={prefersReducedMotion}
            onWebGLUnavailable={handleWebGLUnavailable}
          />
        )}

        {/* Concentric 3D CSS perspective pedestal ring */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-28 flex items-end justify-center overflow-hidden"
        >
          <div
            className="w-60 h-60 sm:w-72 sm:h-72 rounded-full border transition-all duration-700 translate-y-24"
            style={{
              borderColor: `${palette.primary}40`,
              transform: 'perspective(900px) rotateX(74deg)',
              boxShadow: `0 0 32px ${palette.primary}28`,
            }}
          />
        </div>

        {/* Character Layer: High-Craft Layered Anime Stage OR Classic Portrait Fallback */}
        {!isClassic && !portraitLoadFailed ? (
          <LayeredAnimeStage
            persona={persona}
            companionName={companionName}
            stageState={stageState}
            mood={mood}
            audioLevelRef={audioLevelRef}
            transcript={transcript}
            pointerRef={pointerRef}
            reducedMotion={prefersReducedMotion}
            onImageError={() => setPortraitLoadFailed(true)}
          />
        ) : (
          <div className="relative z-10 h-full w-full flex items-end justify-center">
            <img
              src={heroPortraitSrc}
              alt={`${companionName} (${persona === 'male' ? 'Male' : 'Female'} RAVION Companion)`}
              className="h-full w-auto object-contain object-bottom select-none"
              style={{
                maskImage:
                  'radial-gradient(ellipse 74% 82% at 50% 45%, #000 54%, rgba(0,0,0,0.62) 76%, transparent 100%)',
                WebkitMaskImage:
                  'radial-gradient(ellipse 74% 82% at 50% 45%, #000 54%, rgba(0,0,0,0.62) 76%, transparent 100%)',
                filter: `drop-shadow(0 0 24px ${palette.primary}40)`,
              }}
              draggable={false}
            />
          </div>
        )}

        {/* Non-intrusive state & renderer mode pill */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-3 right-3 z-20 flex items-center justify-between gap-2 text-[10px] font-mono text-slate-200/90"
        >
          <span
            className="inline-flex items-center gap-1.5 rounded-full bg-black/65 border px-2.5 py-0.5 backdrop-blur-md min-w-0"
            style={{ borderColor: `${palette.primary}55` }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{
                backgroundColor: palette.primary,
                boxShadow: `0 0 8px ${palette.primary}`,
              }}
            />
            <span className="truncate font-semibold">{stateMeta.label.toUpperCase()}</span>
            <span className="hidden sm:inline text-slate-400 truncate">· {stateMeta.cue}</span>
          </span>
          <span className="rounded-full bg-black/65 border border-white/15 px-2 py-0.5 backdrop-blur-md shrink-0">
            {isClassic
              ? 'CLASSIC PORTRAIT'
              : prefersReducedMotion
              ? 'ANIME 3D · REDUCED'
              : webglAvailable
              ? 'ANIME 3D · LIVE'
              : 'ANIME 3D · FALLBACK'}
          </span>
        </div>
      </div>

      {/* Optional interactive state selector for showcase previews (LandingPage) */}
      {showStateBar && onSelectState && (
        <div
          role="group"
          aria-label="Preview companion state"
          className="relative z-20 flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-t border-white/10 bg-black/45"
        >
          {COMPANION_STAGE_STATES.map((st) => {
            const active = stageState === st;
            const meta = COMPANION_STAGE_STATE_META[st];
            return (
              <button
                key={st}
                type="button"
                aria-pressed={active}
                data-testid={`stage-state-${st.toLowerCase()}`}
                onClick={() => onSelectState(st)}
                title={meta.cue}
                className={`revion-swatch-pill px-2 py-1 rounded-md text-[10px] font-mono uppercase tracking-wider border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                  active
                    ? 'bg-white/15 border-white/40 text-white'
                    : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/25'
                }`}
              >
                {meta.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
