import React, { useEffect, useRef, useState } from 'react';
import { VionPersona } from '../../packages/vion/types.ts';
import {
  DEFAULT_VION_CHARACTER_ASSETS,
  VionExpressionKey,
} from '../../packages/vion/characterAssets.ts';
import {
  COMPANION_STAGE_STATE_META,
  CompanionStageState,
  getStageMoodColors,
} from '../../shared/companionStagePreferences.ts';
import { EditorialMoodPaletteId } from '../../shared/editorialMoodPalettes.ts';

export interface LayeredAnimeStageProps {
  persona: VionPersona;
  companionName: string;
  stageState: CompanionStageState;
  mood: EditorialMoodPaletteId;
  audioLevelRef: React.RefObject<number>;
  transcript: string;
  pointerRef: React.RefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  onImageError?: () => void;
  className?: string;
}

interface SpringVal {
  value: number;
  velocity: number;
}

function stepSpring(s: SpringVal, target: number, stiffness: number, damping: number, dt: number): number {
  const force = (target - s.value) * stiffness;
  s.velocity = (s.velocity + force * dt) * Math.exp(-damping * dt);
  s.value += s.velocity * dt;
  return s.value;
}

/**
 * Maps each CompanionStageState to either the full hero portrait (default) or a
 * seamlessly crossfaded official anime expression tile from `public/assets/vion/`.
 */
function resolveArtworkForState(
  persona: VionPersona,
  state: CompanionStageState
): { url: string; expressionKey: VionExpressionKey | 'hero'; isCloseCrop: boolean } {
  const bundle = DEFAULT_VION_CHARACTER_ASSETS[persona] || DEFAULT_VION_CHARACTER_ASSETS.female;
  switch (state) {
    case 'THINKING':
      return { url: bundle.expressions.thinking, expressionKey: 'thinking', isCloseCrop: true };
    case 'CAPTURED':
      return { url: bundle.expressions.happy, expressionKey: 'happy', isCloseCrop: true };
    case 'SPEAKING':
      return { url: bundle.heroPortraitUrl, expressionKey: 'hero', isCloseCrop: false };
    case 'LISTENING':
      return { url: bundle.heroPortraitUrl, expressionKey: 'hero', isCloseCrop: false };
    case 'PAUSED':
      return { url: bundle.heroPortraitUrl, expressionKey: 'hero', isCloseCrop: false };
    case 'STANDBY':
    default:
      return { url: bundle.heroPortraitUrl, expressionKey: 'hero', isCloseCrop: false };
  }
}

const STATE_MOTION: Record<
  CompanionStageState,
  {
    tiltZ: number;
    pitchX: number;
    scale: number;
    yOffset: number;
    brightness: number;
    saturate: number;
    auraOpacity: number;
    breathAmp: number;
    breathFreq: number;
  }
> = {
  STANDBY: {
    tiltZ: 0,
    pitchX: 0,
    scale: 1.0,
    yOffset: 0,
    brightness: 1.02,
    saturate: 1.05,
    auraOpacity: 0.45,
    breathAmp: 3.4,
    breathFreq: 1.45,
  },
  LISTENING: {
    tiltZ: -2.2,
    pitchX: 3.0,
    scale: 1.055,
    yOffset: -4,
    brightness: 1.07,
    saturate: 1.12,
    auraOpacity: 0.82,
    breathAmp: 3.8,
    breathFreq: 1.9,
  },
  SPEAKING: {
    tiltZ: 1.2,
    pitchX: -1.4,
    scale: 1.045,
    yOffset: -3,
    brightness: 1.09,
    saturate: 1.14,
    auraOpacity: 0.9,
    breathAmp: 4.2,
    breathFreq: 2.35,
  },
  THINKING: {
    tiltZ: 2.8,
    pitchX: 1.6,
    scale: 1.03,
    yOffset: -2,
    brightness: 1.03,
    saturate: 1.06,
    auraOpacity: 0.72,
    breathAmp: 2.8,
    breathFreq: 1.25,
  },
  CAPTURED: {
    tiltZ: -1.6,
    pitchX: -2.0,
    scale: 1.07,
    yOffset: -6,
    brightness: 1.12,
    saturate: 1.18,
    auraOpacity: 0.95,
    breathAmp: 4.5,
    breathFreq: 2.2,
  },
  PAUSED: {
    tiltZ: 1.4,
    pitchX: 3.6,
    scale: 0.975,
    yOffset: 4,
    brightness: 0.84,
    saturate: 0.88,
    auraOpacity: 0.24,
    breathAmp: 2.6,
    breathFreq: 0.95,
  },
};

/**
 * LayeredAnimeStage — High-craft Live2D/3D-feeling anime companion stage powered by
 * RAVION's official RIVO & RIVA portrait and expression artwork.
 *
 * Features:
 * - Zero geometric/blocky SVG silhouette: uses genuine high-res anime portraits.
 * - Seamless radial & vertical edge feathering (`mask-image`) so artwork melts into
 *   the active mood canvas (`#030712` default, `crimson-velvet`, `amber-gold`, `violet-swirl`).
 * - 60 FPS damped spring physics (breathing, gaze parallax, anticipation dip,
 *   conversational nods, and audio/transcript-reactive halo & rim glow).
 * - Smooth crossfade into official expression tiles (`thinking`, `happy`) without
 *   double-face ghosting or hard cutout edges.
 * - Full `prefers-reduced-motion` compliance (renders crisp calm frame with zero loop).
 */
export const LayeredAnimeStage: React.FC<LayeredAnimeStageProps> = ({
  persona,
  companionName,
  stageState,
  mood,
  audioLevelRef,
  transcript,
  pointerRef,
  reducedMotion,
  onImageError,
  className = '',
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rimLayerRef = useRef<HTMLDivElement | null>(null);
  const heroLayerRef = useRef<HTMLDivElement | null>(null);
  const voiceRingRef = useRef<HTMLDivElement | null>(null);
  const gleamLayerRef = useRef<HTMLDivElement | null>(null);
  const sheenLayerRef = useRef<HTMLDivElement | null>(null);
  const fxThinkRef = useRef<HTMLDivElement | null>(null);
  const fxSparkleRef = useRef<HTMLDivElement | null>(null);

  const stateRef = useRef(stageState);
  const prevStateRef = useRef(stageState);
  const anticipationRef = useRef(0);
  const reducedRef = useRef(reducedMotion);
  const transcriptEnergyRef = useRef(0);
  const lastTranscriptRef = useRef('');

  if (stageState !== prevStateRef.current) {
    prevStateRef.current = stageState;
    anticipationRef.current = 0.16;
  }

  stateRef.current = stageState;
  reducedRef.current = reducedMotion;

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [persona]);

  useEffect(() => {
    const clean = transcript.trim();
    if (clean && clean !== lastTranscriptRef.current) {
      const delta = Math.abs(clean.length - lastTranscriptRef.current.length);
      transcriptEnergyRef.current = Math.min(1, 0.42 + delta * 0.12);
      lastTranscriptRef.current = clean;
    } else if (!clean) {
      lastTranscriptRef.current = '';
    }
  }, [transcript]);

  // Preload hero + expression PNGs so state transitions crossfade instantaneously
  useEffect(() => {
    if (typeof window === 'undefined' || typeof Image === 'undefined') return;
    const bundle = DEFAULT_VION_CHARACTER_ASSETS[persona];
    [bundle.heroPortraitUrl, bundle.expressions.thinking, bundle.expressions.happy].forEach(
      (url) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    );
  }, [persona]);

  useEffect(() => {
    const applyRestingFrame = () => {
      const motion = STATE_MOTION[stageState] || STATE_MOTION.STANDBY;
      if (heroLayerRef.current) {
        heroLayerRef.current.style.transform = `perspective(960px) translate3d(0px, ${motion.yOffset * 0.4}px, 0) scale(${Math.min(1.03, motion.scale)})`;
      }
      if (rimLayerRef.current) {
        rimLayerRef.current.style.opacity = String(motion.auraOpacity * 0.55);
        rimLayerRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1.04)';
      }
      if (voiceRingRef.current) {
        voiceRingRef.current.style.opacity =
          stageState === 'SPEAKING' || stageState === 'LISTENING' ? '0.65' : '0.18';
        voiceRingRef.current.style.transform = 'translate3d(-50%, 0, 0) scale(1)';
      }
      if (sheenLayerRef.current) {
        sheenLayerRef.current.style.opacity = '0.28';
      }
      if (gleamLayerRef.current) {
        gleamLayerRef.current.style.opacity = stageState === 'PAUSED' ? '0' : '0.22';
      }
    };

    if (reducedMotion) {
      applyRestingFrame();
      return;
    }

    const sp = {
      tx: { value: 0, velocity: 0 },
      ty: { value: 0, velocity: 0 },
      rx: { value: 0, velocity: 0 },
      ry: { value: 0, velocity: 0 },
      rz: { value: 0, velocity: 0 },
      scale: { value: 1, velocity: 0 },
      aura: { value: 0.45, velocity: 0 },
      audio: { value: 0, velocity: 0 },
      blink: { value: 0, velocity: 0 },
    };

    let rafId = 0;
    let t = 0;
    let lastTs = 0;
    let nextBlinkAt = 2.6 + Math.random() * 2.4;
    let blinkProg = -1;

    const tick = (ts: number) => {
      if (reducedRef.current) return;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      t += dt;

      const st = stateRef.current;
      const m = STATE_MOTION[st] || STATE_MOTION.STANDBY;
      const ptr = pointerRef.current || { x: 0, y: 0 };

      const ant = anticipationRef.current;
      anticipationRef.current = Math.max(0, ant - dt);
      const antDip = ant > 0.01 ? Math.sin((ant / 0.16) * Math.PI) : 0;

      transcriptEnergyRef.current = Math.max(0, transcriptEnergyRef.current - dt * 1.35);
      const rawAudio = Math.max(audioLevelRef.current ?? 0, transcriptEnergyRef.current);

      const breath = Math.sin(t * m.breathFreq);
      const speakCadence =
        st === 'SPEAKING' ? Math.sin(t * 5.6) * 0.55 + Math.sin(t * 8.8) * 0.45 : 0;
      const listenNod = st === 'LISTENING' ? Math.sin(t * 2.7) * 1.1 : 0;
      const idleFloat = Math.sin(t * 0.9) * 1.2;

      // Subtle atmospheric gleam blink pulse (soft light pulse only, no hard overlays)
      let blinkTarget = 0;
      if (t >= nextBlinkAt && blinkProg < 0) {
        blinkProg = 0;
      }
      if (blinkProg >= 0) {
        blinkProg += dt * 4.5;
        if (blinkProg < 1.0) {
          blinkTarget = Math.sin(blinkProg * Math.PI);
        } else {
          blinkProg = -1;
          nextBlinkAt = t + 2.8 + Math.random() * 2.8;
        }
      }

      const targetTx = ptr.x * 8.5 + idleFloat * 0.8;
      const targetTy =
        m.yOffset +
        breath * m.breathAmp +
        ptr.y * 5.0 +
        speakCadence * 1.6 +
        listenNod +
        antDip * 4.5;
      const targetRx = m.pitchX - ptr.y * 4.5 + speakCadence * 1.8 - antDip * 2.0;
      const targetRy = ptr.x * 6.5 + idleFloat * 0.65;
      const targetRz = m.tiltZ + ptr.x * 1.8 + speakCadence * 0.9;
      const targetScale = m.scale + breath * 0.011 + rawAudio * 0.018;

      const tx = stepSpring(sp.tx, targetTx, 38, 6.8, dt);
      const ty = stepSpring(sp.ty, targetTy, 36, 6.4, dt);
      const rx = stepSpring(sp.rx, targetRx, 42, 7.2, dt);
      const ry = stepSpring(sp.ry, targetRy, 42, 7.2, dt);
      const rz = stepSpring(sp.rz, targetRz, 34, 6.2, dt);
      const sc = stepSpring(sp.scale, targetScale, 46, 7.4, dt);
      const aura = stepSpring(sp.aura, Math.min(1, m.auraOpacity + rawAudio * 0.25), 28, 6.0, dt);
      const smoothAudio = stepSpring(sp.audio, rawAudio, 85, 11.0, dt);
      const blink = stepSpring(sp.blink, blinkTarget, 90, 12.0, dt);

      if (heroLayerRef.current) {
        heroLayerRef.current.style.transform = `perspective(960px) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      }

      // Opposing parallax depth layer behind the character (creates crisp 3D rim glow)
      if (rimLayerRef.current) {
        rimLayerRef.current.style.transform = `translate3d(${(-tx * 0.55).toFixed(2)}px, ${(ty * 0.35 - 4).toFixed(2)}px, 0) scale(${(sc * 1.07).toFixed(4)})`;
        rimLayerRef.current.style.opacity = Math.max(0.18, Math.min(0.85, aura * 0.72)).toFixed(3);
      }

      // Dynamic vocal / harmonic collar glow reacting to live audio & transcript energy
      if (voiceRingRef.current) {
        const ringScale = 0.92 + smoothAudio * 0.42 + (st === 'LISTENING' ? Math.sin(t * 4.5) * 0.08 : 0);
        const ringOpacity =
          st === 'PAUSED'
            ? 0.08
            : st === 'SPEAKING'
            ? 0.48 + smoothAudio * 0.52
            : st === 'LISTENING'
            ? 0.42 + smoothAudio * 0.35
            : st === 'CAPTURED'
            ? 0.72 + Math.sin(t * 5.2) * 0.16
            : 0.14 + (breath * 0.5 + 0.5) * 0.12;
        voiceRingRef.current.style.transform = `translate3d(-50%, 0, 0) scale(${ringScale.toFixed(3)})`;
        voiceRingRef.current.style.opacity = Math.max(0, Math.min(1, ringOpacity)).toFixed(3);
      }

      // Moving subtle diagonal specular lighting sweep responding to gaze & breath
      if (sheenLayerRef.current) {
        const sheenShift = (ptr.x * 16 + Math.sin(t * 0.95) * 6).toFixed(2);
        sheenLayerRef.current.style.transform = `translate3d(${sheenShift}%, 0, 0)`;
        sheenLayerRef.current.style.opacity = (st === 'PAUSED' ? 0.12 : 0.24 + aura * 0.16).toFixed(3);
      }

      // Soft ambient iris-level specular gleam (subtle, zero blocky overlay)
      if (gleamLayerRef.current) {
        const gleamOp =
          st === 'PAUSED'
            ? 0.04
            : Math.max(0.08, Math.min(0.65, 0.22 + smoothAudio * 0.35 - blink * 0.18));
        gleamLayerRef.current.style.opacity = gleamOp.toFixed(3);
        gleamLayerRef.current.style.transform = `translate3d(${(ptr.x * 2.5).toFixed(2)}px, ${(ptr.y * 1.8).toFixed(2)}px, 0)`;
      }

      // Subtle cinematic state FX
      if (fxThinkRef.current) {
        fxThinkRef.current.style.opacity = st === 'THINKING' ? '0.9' : '0';
        fxThinkRef.current.style.transform = `translate3d(0, ${(Math.sin(t * 2.8) * 5).toFixed(2)}px, 0)`;
      }
      if (fxSparkleRef.current) {
        fxSparkleRef.current.style.opacity = st === 'CAPTURED' ? (0.72 + Math.sin(t * 6.0) * 0.22).toFixed(2) : '0';
        fxSparkleRef.current.style.transform = `scale(${(0.95 + Math.sin(t * 5.2) * 0.08).toFixed(3)})`;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [audioLevelRef, pointerRef, reducedMotion, stageState]);

  const palette = getStageMoodColors(mood);
  const bundle = DEFAULT_VION_CHARACTER_ASSETS[persona] || DEFAULT_VION_CHARACTER_ASSETS.female;
  const resolved = resolveArtworkForState(persona, stageState);
  const motionMeta = STATE_MOTION[stageState] || STATE_MOTION.STANDBY;
  const stateMeta = COMPANION_STAGE_STATE_META[stageState] || COMPANION_STAGE_STATE_META.STANDBY;

  const isHero = !resolved.isCloseCrop;
  const heroMask =
    'radial-gradient(ellipse 68% 78% at 50% 42%, #000 50%, rgba(0,0,0,0.82) 66%, rgba(0,0,0,0.28) 84%, transparent 100%)';
  const closeCropMask =
    'radial-gradient(ellipse 64% 72% at 50% 46%, #000 46%, rgba(0,0,0,0.75) 66%, rgba(0,0,0,0.18) 86%, transparent 100%)';

  if (imgFailed) {
    return null;
  }

  return (
    <div
      ref={stageRef}
      className={`relative w-full h-full flex items-center justify-center overflow-hidden select-none ${className}`.trim()}
      data-testid="layered-anime-stage"
      data-artwork-expression={resolved.expressionKey}
      data-stage-persona={persona}
    >
      {/* Layer 1: Mood-tinted blurred rim-glow silhouette behind portrait for true 3D depth */}
      <div
        ref={rimLayerRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center will-change-transform"
        style={{ opacity: 0.45 }}
      >
        <img
          src={resolved.url}
          alt=""
          className="h-[96%] w-auto max-w-none object-contain select-none"
          style={{
            filter: `blur(24px) saturate(1.8) brightness(1.05)`,
            mixBlendMode: 'screen',
            maskImage:
              'radial-gradient(ellipse 56% 64% at 50% 42%, #000 32%, transparent 82%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 56% 64% at 50% 42%, #000 32%, transparent 82%)',
          }}
          draggable={false}
        />
      </div>

      {/* Layer 2: Primary Official High-Resolution Anime Artwork with 3D spring motion & seamless feather mask */}
      <div
        ref={heroLayerRef}
        className="relative z-10 h-full w-full flex items-end justify-center will-change-transform"
      >
        <div
          className={`relative h-full w-full flex items-center justify-center overflow-hidden ${
            isHero ? 'items-end' : 'items-center p-2'
          }`}
          style={{
            maskImage: isHero ? heroMask : closeCropMask,
            WebkitMaskImage: isHero ? heroMask : closeCropMask,
          }}
        >
          <img
            key={`${persona}-${resolved.expressionKey}`}
            src={resolved.url}
            alt={`${companionName} (${persona === 'male' ? 'RIVO' : 'RIVA'}) — ${stateMeta.label}`}
            data-testid="layered-anime-portrait-img"
            onError={() => {
              setImgFailed(true);
              onImageError?.();
            }}
            className={`transition-opacity duration-300 ease-out select-none ${
              isHero
                ? 'h-full w-auto max-w-full object-contain object-bottom'
                : 'h-[92%] w-auto max-w-full object-contain object-center'
            }`}
            style={{
              filter: `contrast(1.05) brightness(${motionMeta.brightness}) saturate(${motionMeta.saturate}) drop-shadow(0 12px 30px ${palette.primary}38)`,
            }}
            draggable={false}
          />

          {/* Subtle mood-reactive color harmonization veil (blends palette seamlessly onto anime hair/rim) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-opacity duration-500"
            style={{
              opacity: mood === 'obsidian-default' ? 0.12 : 0.24,
              background: `linear-gradient(155deg, ${palette.primary}55 0%, transparent 44%, ${palette.secondary}66 100%)`,
              mixBlendMode: 'soft-light',
            }}
          />

          {/* Subtle iris-level atmospheric gleam aligned to characterAssets.irisCoordinates (hero view only) */}
          {isHero && (
            <div
              ref={gleamLayerRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-opacity duration-300"
              style={{ opacity: 0.2 }}
            >
              <span
                className="absolute w-7 h-7 rounded-full blur-md"
                style={{
                  left: `${bundle.irisCoordinates.leftEye.xPercent}%`,
                  top: `${bundle.irisCoordinates.leftEye.yPercent}%`,
                  transform: 'translate(-50%, -50%)',
                  background: `radial-gradient(circle, ${palette.rim}aa 0%, transparent 72%)`,
                  mixBlendMode: 'screen',
                }}
              />
              <span
                className="absolute w-7 h-7 rounded-full blur-md"
                style={{
                  left: `${bundle.irisCoordinates.rightEye.xPercent}%`,
                  top: `${bundle.irisCoordinates.rightEye.yPercent}%`,
                  transform: 'translate(-50%, -50%)',
                  background: `radial-gradient(circle, ${palette.primary}aa 0%, transparent 72%)`,
                  mixBlendMode: 'screen',
                }}
              />
            </div>
          )}

          {/* Moving soft diagonal studio key-light sheen */}
          <div
            ref={sheenLayerRef}
            aria-hidden="true"
            className="pointer-events-none absolute -inset-y-8 -left-1/3 w-2/3 will-change-transform"
            style={{
              opacity: 0.24,
              background: `linear-gradient(110deg, transparent 22%, ${palette.rim}26 48%, transparent 74%)`,
              mixBlendMode: 'screen',
            }}
          />
        </div>
      </div>

      {/* Layer 3: Audio-reactive harmonic collar glow (SPEAKING / LISTENING / CAPTURED) */}
      <div
        ref={voiceRingRef}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-4 left-1/2 w-44 h-10 rounded-full blur-lg will-change-transform"
        style={{
          opacity: 0.16,
          transform: 'translate3d(-50%, 0, 0)',
          background: `radial-gradient(ellipse at center, ${palette.primary}cc 0%, ${palette.secondary}66 48%, transparent 78%)`,
        }}
      />

      {/* Layer 4: Subtle floating state FX (never blocks or covers the anime face) */}
      <div
        ref={fxThinkRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-6 right-5 z-20 flex items-center gap-1.5 transition-opacity duration-300"
        style={{ opacity: 0 }}
      >
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{ backgroundColor: palette.primary, boxShadow: `0 0 8px ${palette.primary}` }}
        />
        <span
          className="w-2 h-2 rounded-full"
          style={{ backgroundColor: palette.rim, boxShadow: `0 0 10px ${palette.rim}` }}
        />
        <span
          className="w-2.5 h-2.5 rounded-full"
          style={{ backgroundColor: palette.secondary, boxShadow: `0 0 12px ${palette.secondary}` }}
        />
      </div>

      <div
        ref={fxSparkleRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-5 left-5 right-5 z-20 flex items-center justify-between transition-opacity duration-300"
        style={{ opacity: 0 }}
      >
        <span
          className="text-base leading-none drop-shadow"
          style={{ color: palette.rim, textShadow: `0 0 12px ${palette.primary}` }}
        >
          ✦
        </span>
        <span
          className="text-sm leading-none drop-shadow"
          style={{ color: palette.primary, textShadow: `0 0 12px ${palette.secondary}` }}
        >
          ✧
        </span>
      </div>

      {/* Smooth obsidian bottom/edge vignette so stage always blends seamlessly */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[15]"
        style={{
          background: `
            linear-gradient(180deg, ${palette.canvas}55 0%, transparent 16%, transparent 74%, ${palette.canvas}ee 100%),
            radial-gradient(ellipse 74% 80% at 50% 46%, transparent 56%, ${palette.canvas}bb 100%)
          `,
        }}
      />
    </div>
  );
};
