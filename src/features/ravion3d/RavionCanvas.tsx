import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import {
  COMPANION_ASSETS,
  CompanionId,
  CompanionMode,
  LiveTelemetryRef,
  UIMachineState,
} from './types';
import { SceneController } from './SceneController';
import { CompanionHUD } from './CompanionHUD';
import { CanvasErrorBoundary } from './CanvasErrorBoundary';

export interface RavionCanvasProps {
  initialMode?: CompanionMode;
  initialCompanion?: CompanionId;
  forceReducedMotion?: boolean;
  webglFallbackEnabled?: boolean;
  showHUD?: boolean;
  compactHud?: boolean;
  /** @deprecated Use compactHud instead */
  compactHUD?: boolean;
  className?: string;
  onCompanionChange?: (id: CompanionId) => void;
  onModeChange?: (mode: CompanionMode) => void;
}

export const RavionCanvas: React.FC<RavionCanvasProps> = ({
  initialMode = 'single-vion',
  initialCompanion = 'vion',
  forceReducedMotion = false,
  webglFallbackEnabled = false,
  showHUD = true,
  compactHud,
  compactHUD = true,
  className = 'w-full h-full min-h-[380px]',
  onCompanionChange,
  onModeChange,
}) => {
  const resolvedCompactHud = compactHud ?? compactHUD;
  const [mode, setMode] = useState<CompanionMode>(initialMode);
  const desktopModeRef = useRef<CompanionMode>(initialMode === 'docked' ? 'single-vion' : initialMode);
  const [activeCompanion, setActiveCompanion] = useState<CompanionId>(initialCompanion);
  const [projecting, setProjecting] = useState<boolean>(false);
  const [uiState, setUiState] = useState<UIMachineState>('idle');
  const [contextLost, setContextLost] = useState<boolean>(false);

  const telemetryRef = useRef<LiveTelemetryRef>({
    speakingAmplitude: 0,
    alertIntensity: 0,
    streamValues: [0.45, 0.72, 0.36, 0.6],
  });

  // Sync controlled companion changes from host modal/dashboard
  useEffect(() => {
    setActiveCompanion(initialCompanion);
  }, [initialCompanion]);

  // Auto-dock companion stage on narrow/mobile viewports (max-width: 767px)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const apply = (narrow: boolean) => {
      if (narrow) {
        setMode((prev) => {
          if (prev !== 'docked') desktopModeRef.current = prev;
          return 'docked';
        });
      } else {
        setMode(desktopModeRef.current);
      }
    };
    apply(mq.matches);
    const handler = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Telemetry amplitude driver (updates ref only, zero React re-renders)
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = performance.now() * 0.001;
      telemetryRef.current.speakingAmplitude = forceReducedMotion
        ? 0
        : 0.25 + 0.2 * Math.sin(t * 3.1);
      telemetryRef.current.streamValues = [
        0.35 + 0.45 * Math.abs(Math.sin(t * 0.8)),
        0.3 + 0.5 * Math.abs(Math.sin(t * 1.15 + 1.0)),
        0.25 + 0.55 * Math.abs(Math.sin(t * 0.65 + 2.2)),
        0.4 + 0.4 * Math.abs(Math.sin(t * 1.4 + 0.4)),
      ];
    }, 120);
    return () => window.clearInterval(id);
  }, [forceReducedMotion]);

  // Note: Individual view unmounts must NOT call resourcePool.disposeAll();
  // child components (CompanionStage, SceneRig, ExtrudedPanel) release their own
  // ref-counted pooled geometries/textures on unmount so sibling stages stay intact.

  const handleChangeMode = useCallback(
    (nextMode: CompanionMode) => {
      setMode(nextMode);
      if (nextMode !== 'docked') desktopModeRef.current = nextMode;
      onModeChange?.(nextMode);
      if (nextMode === 'single-vion') {
        setActiveCompanion('vion');
        onCompanionChange?.('vion');
      }
      if (nextMode === 'single-riva') {
        setActiveCompanion('riva');
        onCompanionChange?.('riva');
      }
      setUiState('companion-switch');
      window.setTimeout(() => setUiState('idle'), 600);
    },
    [onCompanionChange, onModeChange]
  );

  const handleSelectCompanion = useCallback(
    (id: CompanionId) => {
      setActiveCompanion(id);
      onCompanionChange?.(id);
      if (mode !== 'dual-split' && mode !== 'docked') {
        const next: CompanionMode = id === 'vion' ? 'single-vion' : 'single-riva';
        setMode(next);
        desktopModeRef.current = next;
        onModeChange?.(next);
      }
      setUiState('companion-switch');
      window.setTimeout(() => setUiState('idle'), 600);
    },
    [mode, onCompanionChange, onModeChange]
  );

  const handleTriggerAlert = useCallback(() => {
    setUiState('alert');
    telemetryRef.current.alertIntensity = 1.0;
    window.setTimeout(() => {
      telemetryRef.current.alertIntensity = 0.0;
      setUiState('idle');
    }, 1400);
  }, []);

  const showStaticFallback = webglFallbackEnabled || contextLost;

  return (
    <div className={`relative flex flex-col overflow-hidden rounded-2xl border border-cyan-500/20 bg-gradient-to-b from-[#030712] via-[#050b18] to-[#081226] ${className}`}>
      <div className="relative flex-1 min-h-[300px] w-full">
        {showStaticFallback ? (
          <div
            role="status"
            aria-label="Static companion stage fallback"
            className="w-full h-full flex items-center justify-center gap-6 p-6"
          >
            {(mode === 'dual-split' || activeCompanion === 'vion') && (
              <img
                src={COMPANION_ASSETS.vion}
                alt="Vion companion"
                className="max-h-72 object-contain drop-shadow-[0_0_24px_rgba(0,229,255,0.4)]"
              />
            )}
            {(mode === 'dual-split' || activeCompanion === 'riva') && (
              <img
                src={COMPANION_ASSETS.riva}
                alt="Riva companion"
                className="max-h-72 object-contain drop-shadow-[0_0_24px_rgba(56,189,248,0.4)]"
              />
            )}
          </div>
        ) : (
          <CanvasErrorBoundary
            fallback={
              <div className="w-full h-full flex items-center justify-center p-6">
                <img
                  src={COMPANION_ASSETS[activeCompanion]}
                  alt={`${activeCompanion} companion`}
                  className="max-h-72 object-contain drop-shadow-[0_0_24px_rgba(0,229,255,0.4)]"
                />
              </div>
            }
          >
            <Canvas
              dpr={[1, 2]}
              camera={{ fov: 34, near: 0.1, far: 60, position: [0, 0.25, 7.2] }}
              gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
              onCreated={({ gl }) => {
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  setContextLost(true);
                });
              }}
            >
              <Suspense fallback={null}>
                <SceneController
                  mode={mode}
                  activeCompanion={activeCompanion}
                  uiState={uiState}
                  projecting={projecting}
                  forceReducedMotion={forceReducedMotion}
                  telemetryRef={telemetryRef}
                  onSelectCompanion={handleSelectCompanion}
                  onToggleProjection={() => setProjecting((prev) => !prev)}
                />
              </Suspense>
            </Canvas>
          </CanvasErrorBoundary>
        )}
      </div>

      {showHUD && (
        <div className="p-2.5 border-t border-white/10 bg-black/40">
          <CompanionHUD
            mode={mode}
            activeCompanion={activeCompanion}
            projecting={projecting}
            uiState={uiState}
            compact={resolvedCompactHud}
            onChangeMode={handleChangeMode}
            onToggleProjection={() => setProjecting((prev) => !prev)}
            onTriggerAlert={handleTriggerAlert}
          />
        </div>
      )}
    </div>
  );
};
