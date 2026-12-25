/**
 * REVION VION Companion — Premium Cinematic Character Presentation (Phase 9C)
 *
 * Renders the official VION character artwork (Female & Male personas) grounded in the
 * supplied REVION character reference sheets:
 * - Portrait mode: High-resolution official hero portrait (/assets/vion/{persona}-hero.png)
 * - Expressions mode: State-mapped official expression tiles (/assets/vion/{persona}-{expr}.png)
 *   covering all 6 supplied reference expressions (NEUTRAL, SMILE, THINKING, HAPPY, FOCUSED, SURPRISED)
 * - Full Body mode: Full-body standing holographic figure (/assets/vion/{persona}-fullbody.png)
 *
 * Phase 9C Presentation & Truthfulness Guarantees:
 * - Clean, unobtrusive dark obsidian stage with subtle cyan/violet volumetric lighting
 * - Undistorted `object-contain` composition across Portrait, Expressions, and Full Body modes
 * - Restrained ambient glow and slow background particles (never over or animating the face)
 * - Strict separation between live application state (`liveState`) and user-selected preview (`inspectedState`)
 * - Explicit disclosure when an expression is a fallback because dedicated state artwork is unavailable
 */
import React, { useEffect, useState, useMemo } from 'react';
import { VionPersona, VionState, VION_STATE_CONFIGS, VionStateMeta } from './types.ts';
import { vionEngine, resolveCompanionDisplayName } from './stateEngine.ts';
import {
  VionViewVariant,
  getVionAssetBundle,
  getCharacterImageForVariant,
  preloadVionCharacterAssets,
  STATE_EXPRESSION_MAPPING_REPORT,
} from './characterAssets.ts';

export interface VionAvatarProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'hero';
  overrideState?: VionState;
  overridePersona?: VionPersona;
  interactive?: boolean;
  reducedMotion?: boolean;
  companionName?: string;
  variant?: VionViewVariant;
}

interface AmbientParticle {
  id: number;
  leftPercent: number;
  topPercent: number;
  sizePx: number;
  delaySec: number;
  durationSec: number;
  isCyan: boolean;
}

const AMBIENT_PARTICLES: AmbientParticle[] = [
  { id: 1, leftPercent: 14, topPercent: 20, sizePx: 3, delaySec: 0.0, durationSec: 6.8, isCyan: true },
  { id: 2, leftPercent: 86, topPercent: 18, sizePx: 2.5, delaySec: 1.2, durationSec: 7.6, isCyan: false },
  { id: 3, leftPercent: 10, topPercent: 52, sizePx: 2.5, delaySec: 2.1, durationSec: 7.2, isCyan: false },
  { id: 4, leftPercent: 89, topPercent: 48, sizePx: 3, delaySec: 0.7, durationSec: 6.4, isCyan: true },
  { id: 5, leftPercent: 16, topPercent: 78, sizePx: 2, delaySec: 2.8, durationSec: 8.2, isCyan: true },
  { id: 6, leftPercent: 84, topPercent: 74, sizePx: 2.5, delaySec: 1.6, durationSec: 7.4, isCyan: false },
  { id: 7, leftPercent: 24, topPercent: 12, sizePx: 2, delaySec: 3.2, durationSec: 8.6, isCyan: false },
  { id: 8, leftPercent: 76, topPercent: 14, sizePx: 2, delaySec: 0.4, durationSec: 7.9, isCyan: true },
];

const ALL_STATES: VionState[] = [
  'IDLE',
  'LISTENING',
  'THINKING',
  'PROCESSING',
  'EXECUTING',
  'SPEAKING',
  'SUCCESS',
  'WARNING',
  'ERROR',
  'FOCUSED',
  'SURPRISED',
  'HAPPY',
];

export const VionAvatar: React.FC<VionAvatarProps> = ({
  className = '',
  size = 'hero',
  overrideState,
  overridePersona,
  interactive = true,
  reducedMotion: propReducedMotion,
  companionName,
  variant: initialVariant = 'portrait',
}) => {
  // Genuine live application state driven exclusively by real runtime activity
  const [liveState, setLiveState] = useState<VionState>(
    overrideState || vionEngine.getState()
  );
  // Separate user-selected preview state (never mutates or falsifies liveState)
  const [inspectedState, setInspectedState] = useState<VionState | null>(null);
  const [persona, setPersona] = useState<VionPersona>(
    overridePersona || vionEngine.getPersona()
  );
  const [activeVariant, setActiveVariant] = useState<VionViewVariant>(initialVariant);
  const [useSheetFallback, setUseSheetFallback] = useState<boolean>(false);
  const [audioWave, setAudioWave] = useState<number[]>([
    28, 52, 38, 76, 60, 88, 44, 72, 80, 48, 64, 34,
  ]);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);
  const [pointerParallax, setPointerParallax] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });

  // Preload all character portrait, expression, and full-body assets once on mount
  useEffect(() => {
    preloadVionCharacterAssets();
  }, []);

  useEffect(() => {
    setActiveVariant(initialVariant);
  }, [initialVariant]);

  // Detect system prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mediaQuery.matches);

    const listener = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mediaQuery.addEventListener?.('change', listener);
    return () => mediaQuery.removeEventListener?.('change', listener);
  }, []);

  const isMotionReduced = propReducedMotion ?? prefersReducedMotion;

  useEffect(() => {
    if (overrideState) {
      setLiveState(overrideState);
      setInspectedState(null);
    }
  }, [overrideState]);

  useEffect(() => {
    if (overridePersona) {
      setPersona(overridePersona);
      setUseSheetFallback(false);
    }
  }, [overridePersona]);

  useEffect(() => {
    if (overrideState || overridePersona) return;
    const unsub = vionEngine.subscribe((newState, _, newPersona) => {
      setLiveState((prevLive) => {
        if (prevLive !== newState) {
          // When genuine live application activity changes, return focus to live state
          setInspectedState(null);
        }
        return newState;
      });
      setPersona(newPersona);
    });
    return unsub;
  }, [overrideState, overridePersona]);

  // Visual state shown on stage (either user's preview state or actual live state)
  const visualState: VionState = inspectedState ?? liveState;
  const isPreviewMode = inspectedState !== null;

  // Waveform animation runs ONLY during genuine live microphone capture (LISTENING) or real speech playback (SPEAKING)
  const isGenuinelyAudioActive =
    !isPreviewMode && (liveState === 'SPEAKING' || liveState === 'LISTENING');

  useEffect(() => {
    if (isMotionReduced || !isGenuinelyAudioActive) return;
    const interval = setInterval(() => {
      setAudioWave(
        Array.from({ length: 12 }, () => Math.floor(Math.random() * 64) + 22)
      );
    }, 130);
    return () => clearInterval(interval);
  }, [isGenuinelyAudioActive, isMotionReduced]);

  const visualMeta: VionStateMeta =
    VION_STATE_CONFIGS[visualState] || VION_STATE_CONFIGS.IDLE;
  const liveMeta: VionStateMeta =
    VION_STATE_CONFIGS[liveState] || VION_STATE_CONFIGS.IDLE;
  const isFemale = persona === 'female';
  const displayName = resolveCompanionDisplayName(
    persona,
    companionName || vionEngine.getCompanionName()
  );

  const assetBundle = useMemo(() => getVionAssetBundle(persona), [persona]);
  const resolvedImage = useMemo(
    () => getCharacterImageForVariant(persona, visualState, activeVariant),
    [persona, visualState, activeVariant]
  );

  // Reset fallback flag when image source changes
  useEffect(() => {
    setUseSheetFallback(false);
  }, [resolvedImage.primaryUrl]);

  // Locked aspect-ratio stage containers preventing layout shift across modes and viewports
  const sizeDims = {
    sm: 'w-28 h-28 aspect-square rounded-xl',
    md: 'w-48 aspect-[4/5] rounded-2xl',
    lg: 'w-64 aspect-[4/5] rounded-2xl',
    hero: 'w-full max-w-[330px] sm:max-w-[360px] aspect-[4/5] rounded-2xl',
  }[size];

  // Restrained, gentle parallax & posture shift (never distorting or animating the face)
  const characterTransform = useMemo(() => {
    if (isMotionReduced) return 'none';
    const px = pointerParallax.x * 1.6;
    const py = pointerParallax.y * 1.6;
    return `translate3d(${px}px, ${py}px, 0)`;
  }, [isMotionReduced, pointerParallax]);

  // Balanced contrast and gentle state-tinted rim drop-shadow
  const characterOpticalFilter = useMemo(() => {
    switch (visualState) {
      case 'LISTENING':
      case 'EXECUTING':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(0, 229, 255, 0.22))';
      case 'SPEAKING':
      case 'HAPPY':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(138, 92, 255, 0.24))';
      case 'SUCCESS':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(0, 255, 153, 0.20))';
      case 'WARNING':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(255, 184, 0, 0.20))';
      case 'ERROR':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(255, 91, 110, 0.22))';
      case 'FOCUSED':
      case 'PROCESSING':
      case 'THINKING':
        return 'contrast(1.04) brightness(1.02) drop-shadow(0 8px 22px rgba(91, 124, 255, 0.22))';
      default:
        return 'contrast(1.03) brightness(1.01) drop-shadow(0 8px 20px rgba(0, 229, 255, 0.14))';
    }
  }, [visualState]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMotionReduced || !interactive) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setPointerParallax({
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
    });
  };

  const handlePointerLeave = () => {
    if (pointerParallax.x !== 0 || pointerParallax.y !== 0) {
      setPointerParallax({ x: 0, y: 0 });
    }
  };

  const handleSelectVariant = (mode: VionViewVariant) => {
    setActiveVariant(mode);
  };

  const handleInspectState = (targetState: VionState) => {
    if (inspectedState === targetState) {
      setInspectedState(null);
      return;
    }
    setInspectedState(targetState);
    // Switch from Portrait to Expressions mode so the state's expression tile is immediately visible
    if (activeVariant === 'portrait') {
      setActiveVariant('expression');
    }
  };

  const crop = assetBundle.heroSheetCrop;
  const mappingEntry = resolvedImage.mappingEntry;

  // Mode-specific undistorted image framing classes
  const imageFramingClass = useMemo(() => {
    if (activeVariant === 'fullbody') {
      return 'object-contain object-center pt-6 pb-8 px-4';
    }
    if (activeVariant === 'expression') {
      return 'object-contain object-center p-4 sm:p-5';
    }
    // Portrait mode: natural aspect ratio anchored cleanly to bottom of stage
    return 'object-contain object-bottom pt-3 px-1.5';
  }, [activeVariant]);

  return (
    <div
      className={`relative flex flex-col items-center justify-center select-none w-full ${className}`}
      role="region"
      aria-label={`${displayName} companion stage — Live state: ${liveMeta.label}`}
      data-testid="vion-avatar-root"
      data-vion-live-state={liveState}
      data-vion-state={visualState}
      data-vion-preview-state={inspectedState || ''}
      data-vion-persona={persona}
      data-vion-variant={activeVariant}
      data-vion-expression={resolvedImage.expressionKey}
      data-vion-is-fallback={String(mappingEntry.isFallbackExpression)}
    >
      {/* Cinematic Holographic Stage (Locked 4:5 Aspect Ratio — Zero Layout Shift) */}
      <div
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={`relative ${sizeDims} mx-auto shrink-0 overflow-hidden bg-gradient-to-b from-[#060B16] via-[#04070E] to-[#020408] border border-cyan-400/15 flex items-center justify-center transition-shadow duration-700`}
        style={{
          boxShadow: `0 16px 44px -16px ${visualMeta.auraGlowColor}, inset 0 1px 0 0 rgba(255, 255, 255, 0.07)`,
        }}
      >
        {/* Layer 1: Volumetric Cyan/Violet Backlight & Horizon Pedestal Glow (Behind Character) */}
        <div
          className={`absolute inset-0 pointer-events-none transition-all duration-700 ${
            isMotionReduced ? '' : 'animate-[vionAuraPulse_7s_ease-in-out_infinite]'
          }`}
          style={{
            background: `
              radial-gradient(circle at 50% 38%, ${visualMeta.auraGlowColor} 0%, rgba(138, 92, 255, 0.08) 42%, transparent 72%),
              radial-gradient(ellipse 72% 16% at 50% 94%, ${visualMeta.auraGlowColor} 0%, transparent 75%)
            `,
          }}
          aria-hidden="true"
        />

        {/* Layer 2: Restrained Holographic Orbital Arcs & Slow Ambient Particles (Strictly Behind Character) */}
        <div
          className="absolute inset-0 z-[5] pointer-events-none"
          style={{
            WebkitMaskImage:
              'radial-gradient(ellipse 38% 44% at 50% 46%, transparent 65%, rgba(0,0,0,0.5) 82%, black 98%)',
            maskImage:
              'radial-gradient(ellipse 38% 44% at 50% 46%, transparent 65%, rgba(0,0,0,0.5) 82%, black 98%)',
          }}
          aria-hidden="true"
        >
          <svg
            className="w-full h-full opacity-40"
            viewBox="0 0 240 300"
            preserveAspectRatio="xMidYMid slice"
          >
            <g
              style={{
                transformOrigin: '120px 136px',
                animation: isMotionReduced
                  ? 'none'
                  : `spin ${Math.max(18, visualMeta.ringSpeedSec * 1.8)}s linear infinite`,
              }}
            >
              <circle
                cx="120"
                cy="136"
                r="104"
                fill="none"
                stroke={visualMeta.primaryAccent}
                strokeWidth="0.65"
                strokeDasharray="8 14 2 10"
                opacity="0.55"
              />
              <circle
                cx="120"
                cy="136"
                r="92"
                fill="none"
                stroke={isFemale ? '#8A5CFF' : '#00E5FF'}
                strokeWidth="0.5"
                strokeDasharray="22 18"
                opacity="0.38"
              />
            </g>
          </svg>

          {AMBIENT_PARTICLES.map((p) => (
            <span
              key={p.id}
              className="absolute rounded-full"
              style={{
                left: `${p.leftPercent}%`,
                top: `${p.topPercent}%`,
                width: `${p.sizePx}px`,
                height: `${p.sizePx}px`,
                backgroundColor: p.isCyan ? '#00E5FF' : '#8A5CFF',
                boxShadow: `0 0 6px ${p.isCyan ? '#00E5FF' : '#8A5CFF'}`,
                opacity: isMotionReduced ? 0.32 : undefined,
                animation: isMotionReduced
                  ? 'none'
                  : `vionParticleDrift ${p.durationSec}s ease-in-out ${p.delaySec}s infinite`,
              }}
            />
          ))}
        </div>

        {/* Layer 3: Official VION Character Artwork (Undistorted, Preloaded, Zero Face Alteration) */}
        <div
          className={`relative z-10 w-full h-full flex items-center justify-center ${
            isMotionReduced ? '' : 'animate-[vionBreathe_6s_ease-in-out_infinite]'
          }`}
        >
          <div
            className="relative w-full h-full flex items-center justify-center transition-all duration-500 ease-out"
            style={{
              transform: characterTransform,
              filter: characterOpticalFilter,
            }}
          >
            {!useSheetFallback ? (
              <img
                src={resolvedImage.primaryUrl}
                alt={`${displayName} (${isFemale ? 'RIVA · Female' : 'RIVO · Male'}) — ${
                  activeVariant === 'fullbody'
                    ? 'Full Body Projection'
                    : activeVariant === 'expression'
                    ? `${mappingEntry.officialSheetTile} Expression${
                        mappingEntry.isFallbackExpression ? ' (Fallback)' : ''
                      }`
                    : 'Hero Portrait'
                }`}
                data-testid="vion-character-image"
                data-master-sheet={assetBundle.masterReferenceSheetUrl}
                data-expression-tile={mappingEntry.officialSheetTile}
                data-is-fallback={String(mappingEntry.isFallbackExpression)}
                loading="eager"
                decoding="async"
                onError={() => setUseSheetFallback(true)}
                className={`w-full h-full transition-opacity duration-300 ${imageFramingClass}`}
                draggable={false}
              />
            ) : (
              /* Direct Undistorted Crop from Supplied Master Reference Sheet in /assets/aistudio/ */
              <div className="relative w-full h-full overflow-hidden">
                <img
                  src={assetBundle.masterReferenceSheetUrl}
                  alt={`${displayName} Official Reference Sheet`}
                  data-testid="vion-character-image"
                  className="absolute max-w-none pointer-events-none"
                  style={{
                    width: `${(crop.sheetWidth / crop.width) * 100}%`,
                    height: `${(crop.sheetHeight / crop.height) * 100}%`,
                    left: `${-(crop.x / crop.width) * 100}%`,
                    top: `${-(crop.y / crop.height) * 100}%`,
                  }}
                  draggable={false}
                />
              </div>
            )}
          </div>
        </div>

        {/* Layer 4: Smooth Stage Vignette Blending Character Edges Into Obsidian Chamber */}
        <div
          className="absolute inset-0 z-20 pointer-events-none"
          style={{
            background:
              'linear-gradient(180deg, rgba(4,7,14,0.45) 0%, transparent 15%, transparent 72%, rgba(3,5,10,0.94) 100%), radial-gradient(circle at 50% 50%, transparent 64%, rgba(3,5,10,0.65) 100%)',
          }}
          aria-hidden="true"
        />

        {/* Layer 5: Honest Top Status Header (Separates Live Application State from Selected Preview State) */}
        {size !== 'sm' && (
          <div className="absolute top-2.5 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none text-[10px] font-mono">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0 transition-colors duration-300"
                style={{
                  backgroundColor: liveMeta.primaryAccent,
                  boxShadow: `0 0 8px ${liveMeta.primaryAccent}`,
                }}
              />
              <span
                className="font-semibold tracking-wider text-slate-100 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] truncate"
                data-testid="vion-live-status-label"
              >
                LIVE: {liveState}
              </span>
              {isPreviewMode && (
                <span
                  className="text-[9px] text-cyan-300 bg-cyan-950/80 px-1.5 py-0.5 rounded border border-cyan-400/40 shrink-0"
                  data-testid="vion-preview-status-label"
                >
                  PREVIEW: {inspectedState}
                </span>
              )}
            </div>

            <span className="text-[10px] tracking-widest text-slate-300/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] shrink-0">
              {isFemale ? 'FEMALE · AURA' : 'MALE · ORION'}
            </span>
          </div>
        )}

        {/* Layer 6: Genuine Live Audio Waveform (Active ONLY when real mic capture or speech playback is running) */}
        {isGenuinelyAudioActive && size !== 'sm' && (
          <div
            className="absolute bottom-8 left-6 right-6 z-30 flex items-end justify-center gap-1 h-4 pointer-events-none"
            data-testid="vion-active-waveform"
          >
            {audioWave.map((val, idx) => (
              <div
                key={idx}
                className="w-1 rounded-full transition-all duration-100"
                style={{
                  height: `${val}%`,
                  backgroundColor: liveMeta.primaryAccent,
                  boxShadow: `0 0 8px ${liveMeta.primaryAccent}`,
                }}
              />
            ))}
          </div>
        )}

        {/* Layer 7: Bottom Stage Caption (Identity & Explicit Fallback vs Dedicated Artwork Indicator) */}
        {size !== 'sm' && (
          <div className="absolute bottom-2.5 left-3.5 right-3.5 z-30 flex items-center justify-between gap-2 text-[11px] pointer-events-none">
            <span className="font-mono font-bold tracking-wider text-cyan-300 drop-shadow shrink-0">
              {displayName}
            </span>
            <span
              className="text-slate-300/90 truncate text-right drop-shadow text-[10px] font-mono"
              data-testid="vion-stage-caption"
            >
              {activeVariant === 'fullbody'
                ? 'FULL BODY · OFFICIAL'
                : activeVariant === 'expression'
                ? `${mappingEntry.officialSheetTile}${
                    mappingEntry.isFallbackExpression ? ' · FALLBACK TILE' : ' · DEDICATED TILE'
                  }`
                : visualMeta.label}
            </span>
          </div>
        )}
      </div>

      {/* Interactive Stage Controls (Fixed Heights — Zero Flicker or Layout Shift on Mobile & Desktop) */}
      {interactive && (
        <div className="mt-3 w-full space-y-2">
          {/* Row 1: Presentation Mode Selector (Portrait / Expressions / Full Body) & Form Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs min-h-[32px]">
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-xl bg-black/50 border border-white/10"
              role="group"
              aria-label="VION presentation mode"
            >
              {(
                [
                  { id: 'portrait', label: 'Portrait' },
                  { id: 'expression', label: 'Expressions' },
                  { id: 'fullbody', label: 'Full Body' },
                ] as { id: VionViewVariant; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => handleSelectVariant(mode.id)}
                  aria-pressed={activeVariant === mode.id}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-lg transition-colors cursor-pointer ${
                    activeVariant === mode.id
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {isPreviewMode && (
                <button
                  type="button"
                  onClick={() => setInspectedState(null)}
                  className="px-2 py-1 text-[10px] font-mono rounded-lg bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer"
                  title="Clear preview state and sync with live application state"
                >
                  Live Sync
                </button>
              )}
              <button
                type="button"
                onClick={() => vionEngine.togglePersona()}
                className="px-2.5 py-1 text-[11px] font-mono rounded-xl bg-white/5 hover:bg-white/10 text-violet-200 border border-violet-500/30 transition-colors cursor-pointer"
                title="Switch between RIVA (Female) and RIVO (Male) companions"
              >
                {isFemale ? 'RIVA · Female' : 'RIVO · Male'}
              </button>
            </div>
          </div>

          {/* Row 2: Honest State & Fallback Artwork Disclosure Bar */}
          <div
            className="min-h-[24px] py-1 px-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg bg-black/40 border border-white/5 text-[10px] font-mono"
            data-testid="vion-expression-mapping-bar"
          >
            <span className="text-slate-400 truncate">
              {isPreviewMode ? (
                <>
                  Preview <strong className="text-cyan-300">{inspectedState}</strong>{' '}
                  <span className="text-slate-500">(Live: {liveState})</span>
                </>
              ) : (
                <>
                  Live State <strong className="text-slate-200">{liveState}</strong>
                </>
              )}{' '}
              → <strong className="text-slate-200">{mappingEntry.officialSheetTile}</strong>
            </span>

            <span
              className={`shrink-0 ${
                mappingEntry.isFallbackExpression ? 'text-amber-300' : 'text-emerald-400'
              }`}
              title={mappingEntry.mappingNote}
              data-testid="vion-fallback-indicator"
            >
              {mappingEntry.isFallbackExpression
                ? `Fallback (${mappingEntry.officialSheetTile} tile · No dedicated ${visualState} art)`
                : `Dedicated ${mappingEntry.officialSheetTile} Art`}
            </span>
          </div>

          {/* Row 3: 12-State Expression Preview Grid (Separate from Live Application State) */}
          <div
            className="grid grid-cols-4 sm:grid-cols-6 gap-1"
            role="group"
            aria-label="Preview VION state expressions"
          >
            {ALL_STATES.map((st) => {
              const isSelectedPreview = inspectedState === st;
              const isLiveNow = liveState === st && !isPreviewMode;
              const entry = STATE_EXPRESSION_MAPPING_REPORT[st];
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleInspectState(st)}
                  aria-pressed={isSelectedPreview || isLiveNow}
                  className={`py-1.5 px-1 text-[10px] font-mono rounded-lg transition-colors truncate cursor-pointer flex items-center justify-center gap-1 ${
                    isSelectedPreview
                      ? 'bg-cyan-500/25 text-white border border-cyan-400/50 font-semibold'
                      : isLiveNow
                      ? 'bg-emerald-950/45 text-emerald-300 border border-emerald-500/35 font-semibold'
                      : 'bg-black/40 text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-white/5'
                  }`}
                  title={`${st} — ${entry.statusLabel}`}
                >
                  <span className="truncate">{st}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
