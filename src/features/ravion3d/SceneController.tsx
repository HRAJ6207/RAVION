import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import * as THREE from 'three';
import {
  CompanionId,
  CompanionMode,
  DEPTH_ZONES,
  LiveTelemetryRef,
  RAVION_TOKENS,
  UIMachineState,
} from './types';
import { SceneRig } from './SceneRig';
import { CompanionStage } from './CompanionStage';
import { ExtrudedPanel } from './InteractivePrimitives';

gsap.registerPlugin(useGSAP);

interface SceneControllerProps {
  mode: CompanionMode;
  activeCompanion: CompanionId;
  uiState: UIMachineState;
  projecting: boolean;
  forceReducedMotion?: boolean;
  telemetryRef: React.MutableRefObject<LiveTelemetryRef>;
  onSelectCompanion: (id: CompanionId) => void;
  onToggleProjection: () => void;
}

export const SceneController: React.FC<SceneControllerProps> = ({
  mode,
  activeCompanion,
  uiState,
  projecting,
  forceReducedMotion = false,
  telemetryRef,
  onSelectCompanion,
  onToggleProjection,
}) => {
  const worldRef = useRef<THREE.Group>(null);
  const commandRef = useRef<THREE.Group>(null);
  const inspectorRef = useRef<THREE.Group>(null);
  const barRefs = useRef<(THREE.Mesh | null)[]>([]);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      mm.add('(prefers-reduced-motion: no-preference)', () => {
        if (!commandRef.current) return;
        if (forceReducedMotion) {
          gsap.set(commandRef.current.position, { z: DEPTH_ZONES.midground });
          return;
        }
        gsap.fromTo(
          commandRef.current.position,
          { z: DEPTH_ZONES.midground - 0.65 },
          {
            z: DEPTH_ZONES.midground,
            duration: RAVION_TOKENS.bootDuration,
            ease: RAVION_TOKENS.easeSettle,
          }
        );
      });

      mm.add('(prefers-reduced-motion: reduce)', () => {
        if (commandRef.current) {
          gsap.set(commandRef.current.position, { z: DEPTH_ZONES.midground });
        }
      });

      return () => mm.revert();
    },
    { scope: worldRef, dependencies: [forceReducedMotion] }
  );

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      const apply = (instant: boolean) => {
        if (!inspectorRef.current) return;
        const dur = instant || forceReducedMotion ? 0 : RAVION_TOKENS.panelDuration;
        gsap.to(inspectorRef.current.position, {
          x: projecting ? 1.12 : 1.88,
          z: projecting ? DEPTH_ZONES.projectionCard : DEPTH_ZONES.midground - 0.4,
          duration: dur,
          ease: RAVION_TOKENS.easeSettle,
          overwrite: 'auto',
        });
        gsap.to(inspectorRef.current.scale, {
          x: projecting ? 1 : 0.84,
          y: projecting ? 1 : 0.84,
          z: 1,
          duration: dur,
          ease: RAVION_TOKENS.easeSettle,
          overwrite: 'auto',
        });
      };

      mm.add('(prefers-reduced-motion: no-preference)', () => apply(forceReducedMotion));
      mm.add('(prefers-reduced-motion: reduce)', () => apply(true));
      return () => mm.revert();
    },
    { scope: worldRef, dependencies: [projecting, forceReducedMotion] }
  );

  useFrame(() => {
    const vals = telemetryRef.current.streamValues;
    for (let i = 0; i < barRefs.current.length; i += 1) {
      const mesh = barRefs.current[i];
      if (!mesh) continue;
      const targetScaleY = forceReducedMotion ? 0.5 : Math.max(0.15, vals[i] ?? 0.2);
      mesh.scale.y = forceReducedMotion
        ? targetScaleY
        : THREE.MathUtils.lerp(mesh.scale.y, targetScaleY, 0.14);
    }
  });

  return (
    <group ref={worldRef} name="ravion-world">
      <SceneRig />

      <CompanionStage
        mode={mode}
        activeCompanion={activeCompanion}
        projecting={projecting}
        forceReducedMotion={forceReducedMotion}
        telemetryRef={telemetryRef}
        onSelectCompanion={onSelectCompanion}
      />

      <group ref={commandRef} name="ravion-command-surface" position={[0, -1.25, DEPTH_ZONES.midground]}>
        <ExtrudedPanel
          position={[-0.95, 0, 0]}
          size={[1.45, 0.42, 0.08]}
          uiState={activeCompanion === 'vion' ? 'active' : uiState}
          label="VION"
          forceReducedMotion={forceReducedMotion}
          onActivate={() => onSelectCompanion('vion')}
        />
        <ExtrudedPanel
          position={[0.95, 0, 0]}
          size={[1.45, 0.42, 0.08]}
          uiState={activeCompanion === 'riva' ? 'active' : uiState}
          label="RIVA"
          forceReducedMotion={forceReducedMotion}
          onActivate={() => onSelectCompanion('riva')}
        />
        <ExtrudedPanel
          position={[0, 0, 0.04]}
          size={[0.42, 0.42, 0.08]}
          uiState={projecting ? 'active' : 'idle'}
          label="BRIEF"
          forceReducedMotion={forceReducedMotion}
          onActivate={onToggleProjection}
        />
      </group>

      <group
        ref={inspectorRef}
        name="ravion-inspector-panel"
        position={[1.88, 0.3, DEPTH_ZONES.midground - 0.4]}
      >
        <ExtrudedPanel
          position={[0, 0, 0]}
          size={[1.7, 1.15, 0.04]}
          transmission={0.82}
          uiState={projecting ? 'active' : 'idle'}
          forceReducedMotion={forceReducedMotion}
          label={activeCompanion === 'vion' ? 'VION BRIEF' : 'RIVA BRIEF'}
        />
      </group>

      <group name="ravion-telemetry-stream" position={[-2.65, 0.2, DEPTH_ZONES.midground - 1.2]}>
        {[0, 1, 2, 3].map((idx) => (
          <mesh
            key={idx}
            ref={(el) => {
              barRefs.current[idx] = el;
            }}
            position={[idx * 0.2, 0, 0]}
          >
            <boxGeometry args={[0.09, 0.9, 0.04]} />
            <meshPhysicalMaterial
              color="#38bdf8"
              emissive="#0ea5e9"
              emissiveIntensity={0.45}
              roughness={0.3}
              metalness={0.7}
              clearcoat={0.5}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
};
