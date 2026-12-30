import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import * as THREE from 'three';
import {
  COMPANION_ASSETS,
  CompanionId,
  CompanionMode,
  DEPTH_ZONES,
  LiveTelemetryRef,
  RAVION_TOKENS,
  damp,
} from './types';
import { createCompanionMaterial } from './companionShader';
import { resourcePool } from './resourcePool';

gsap.registerPlugin(useGSAP);

interface CompanionStageProps {
  mode: CompanionMode;
  activeCompanion: CompanionId;
  projecting: boolean;
  forceReducedMotion?: boolean;
  telemetryRef: React.MutableRefObject<LiveTelemetryRef>;
  onSelectCompanion?: (id: CompanionId) => void;
}

// True proportions derived from actual cutouts: Vion (1114x1728), Riva (1200x1728)
const VION_PLANE_KEY = 'ravion-companion-plane-vion';
const RIVA_PLANE_KEY = 'ravion-companion-plane-riva';

function configureCutoutTexture(texture: THREE.Texture, maxAnisotropy: number): void {
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
}

export const CompanionStage: React.FC<CompanionStageProps> = ({
  mode,
  activeCompanion,
  projecting,
  forceReducedMotion = false,
  telemetryRef,
  onSelectCompanion,
}) => {
  const { gl, pointer } = useThree();
  const stageRef = useRef<THREE.Group>(null);
  const vionGroupRef = useRef<THREE.Group>(null);
  const rivaGroupRef = useRef<THREE.Group>(null);
  const vionMeshRef = useRef<THREE.Mesh>(null);
  const rivaMeshRef = useRef<THREE.Mesh>(null);

  const hoverRef = useRef<{ vion: boolean; riva: boolean }>({ vion: false, riva: false });
  const reduceMotionRef = useRef<boolean>(forceReducedMotion);

  const [vionTex, rivaTex] = useTexture([COMPANION_ASSETS.vion, COMPANION_ASSETS.riva]);

  const vionGeometry = useMemo(
    () => resourcePool.acquireGeometry(VION_PLANE_KEY, () => new THREE.PlaneGeometry(1.85, 2.87, 1, 1)),
    []
  );
  const rivaGeometry = useMemo(
    () => resourcePool.acquireGeometry(RIVA_PLANE_KEY, () => new THREE.PlaneGeometry(1.99, 2.87, 1, 1)),
    []
  );

  const vionMaterial = useMemo(() => {
    configureCutoutTexture(vionTex, gl.capabilities.getMaxAnisotropy());
    return createCompanionMaterial(vionTex);
  }, [gl, vionTex]);

  const rivaMaterial = useMemo(() => {
    configureCutoutTexture(rivaTex, gl.capabilities.getMaxAnisotropy());
    return createCompanionMaterial(rivaTex);
  }, [gl, rivaTex]);

  useEffect(() => {
    return () => {
      vionMaterial.dispose();
      rivaMaterial.dispose();
      resourcePool.releaseGeometry(VION_PLANE_KEY);
      resourcePool.releaseGeometry(RIVA_PLANE_KEY);
    };
  }, [vionMaterial, rivaMaterial]);

  // Reset cursor if component unmounts while hovering either entity
  useEffect(() => {
    const hoverState = hoverRef.current;
    return () => {
      hoverState.vion = false;
      hoverState.riva = false;
      document.body.style.cursor = 'auto';
    };
  }, []);

  // Keep raycasting disabled on non-visible entities
  useEffect(() => {
    const noopRaycast: THREE.Object3D['raycast'] = () => {};
    if (vionMeshRef.current) {
      const visible =
        mode === 'single-vion' ||
        mode === 'dual-split' ||
        (mode === 'docked' && activeCompanion === 'vion');
      vionMeshRef.current.raycast = visible ? THREE.Mesh.prototype.raycast : noopRaycast;
    }
    if (rivaMeshRef.current) {
      const visible =
        mode === 'single-riva' ||
        mode === 'dual-split' ||
        (mode === 'docked' && activeCompanion === 'riva');
      rivaMeshRef.current.raycast = visible ? THREE.Mesh.prototype.raycast : noopRaycast;
    }
  }, [mode, activeCompanion]);

  useEffect(() => {
    reduceMotionRef.current = forceReducedMotion;
  }, [forceReducedMotion]);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      const applyLayout = (instant: boolean) => {
        const dur = instant || forceReducedMotion ? 0 : RAVION_TOKENS.switchDuration;
        const vion = vionGroupRef.current;
        const riva = rivaGroupRef.current;
        if (!vion || !riva) return;

        const projectionShift = projecting ? -0.62 : 0;

        const targets: Record<
          CompanionId,
          { x: number; y: number; z: number; scale: number; yaw: number; opacity: number; feather: number }
        > = {
          vion: { x: 0.45, y: 0, z: DEPTH_ZONES.foreground - 0.65, scale: 0.96, yaw: -0.1, opacity: 0, feather: 0.28 },
          riva: { x: -0.45, y: 0, z: DEPTH_ZONES.foreground - 0.65, scale: 0.96, yaw: 0.1, opacity: 0, feather: 0.28 },
        };

        if (mode === 'single-vion') {
          targets.vion = { x: projectionShift, y: -0.1, z: DEPTH_ZONES.foreground, scale: 1, yaw: 0, opacity: 1, feather: 0.08 };
        } else if (mode === 'single-riva') {
          targets.riva = { x: projectionShift, y: -0.1, z: DEPTH_ZONES.foreground, scale: 1, yaw: 0, opacity: 1, feather: 0.08 };
        } else if (mode === 'dual-split') {
          targets.vion = { x: -1.32, y: -0.12, z: DEPTH_ZONES.foreground - 0.1, scale: 0.9, yaw: 0.12, opacity: 1, feather: 0.08 };
          targets.riva = { x: 1.32, y: -0.12, z: DEPTH_ZONES.foreground - 0.1, scale: 0.9, yaw: -0.12, opacity: 1, feather: 0.08 };
        } else if (mode === 'docked') {
          const anchor = activeCompanion;
          targets[anchor] = {
            x: -2.15,
            y: -0.86,
            z: DEPTH_ZONES.foreground - 0.18,
            scale: 0.48,
            yaw: 0.1,
            opacity: 1,
            feather: 0.08,
          };
        }

        const animateEntity = (
          group: THREE.Group,
          mat: THREE.ShaderMaterial,
          cfg: typeof targets.vion
        ) => {
          gsap.to(group.position, {
            x: cfg.x,
            y: cfg.y,
            z: cfg.z,
            duration: dur,
            ease: RAVION_TOKENS.easeSettle,
            overwrite: 'auto',
          });
          gsap.to(group.scale, {
            x: cfg.scale,
            y: cfg.scale,
            z: 1,
            duration: dur,
            ease: RAVION_TOKENS.easeSettle,
            overwrite: 'auto',
          });
          gsap.to(group.rotation, {
            y: cfg.yaw,
            duration: dur,
            ease: RAVION_TOKENS.easeSettle,
            overwrite: 'auto',
          });
          gsap.to(mat.uniforms.uOpacity, {
            value: cfg.opacity,
            duration: dur * 0.85,
            ease: cfg.opacity > 0 ? RAVION_TOKENS.easeSettle : RAVION_TOKENS.easeExit,
            overwrite: 'auto',
          });
          gsap.to(mat.uniforms.uEdgeLow, {
            value: cfg.feather,
            duration: dur,
            ease: RAVION_TOKENS.easeSettle,
            overwrite: 'auto',
          });
        };

        animateEntity(vion, vionMaterial, targets.vion);
        animateEntity(riva, rivaMaterial, targets.riva);
      };

      mm.add('(prefers-reduced-motion: no-preference)', () => {
        reduceMotionRef.current = forceReducedMotion;
        applyLayout(forceReducedMotion);
      });

      mm.add('(prefers-reduced-motion: reduce)', () => {
        reduceMotionRef.current = true;
        applyLayout(true);
      });

      return () => {
        mm.revert();
      };
    },
    { scope: stageRef, dependencies: [mode, activeCompanion, projecting, forceReducedMotion] }
  );

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const reduced = reduceMotionRef.current || forceReducedMotion;
    const px = reduced ? 0 : pointer.x;
    const py = reduced ? 0 : pointer.y;

    const amp = reduced ? 0 : telemetryRef.current.speakingAmplitude;
    const alertVal = telemetryRef.current.alertIntensity;
    const breathAmp = mode === 'docked' ? 0.011 : 0.028;

    const updateEntity = (
      mesh: THREE.Mesh | null,
      mat: THREE.ShaderMaterial,
      id: CompanionId
    ) => {
      if (!mesh) return;
      const isHovered = hoverRef.current[id];
      const targetYaw = px * RAVION_TOKENS.maxYawRad * (isHovered ? 1.2 : 1.0);
      const targetPitch = -py * RAVION_TOKENS.maxPitchRad;
      const targetRoll = -px * 0.02;
      const targetBreath = reduced ? 0 : Math.sin(t * 1.35 + (id === 'riva' ? 1.1 : 0)) * breathAmp;
      const targetZOffset = !reduced && isHovered ? 0.12 : 0;

      if (reduced) {
        mesh.position.set(0, 0, 0);
        mesh.rotation.set(0, 0, 0);
      } else {
        mesh.position.x = damp(mesh.position.x, px * RAVION_TOKENS.maxOffsetX * 0.45, RAVION_TOKENS.parallaxLambda, delta);
        mesh.position.y = damp(mesh.position.y, targetBreath + py * RAVION_TOKENS.maxOffsetY * 0.4, RAVION_TOKENS.parallaxLambda, delta);
        mesh.position.z = damp(mesh.position.z, targetZOffset, RAVION_TOKENS.rotationLambda, delta);
        mesh.rotation.y = damp(mesh.rotation.y, targetYaw, RAVION_TOKENS.rotationLambda, delta);
        mesh.rotation.x = damp(mesh.rotation.x, targetPitch, RAVION_TOKENS.rotationLambda, delta);
        mesh.rotation.z = damp(mesh.rotation.z, targetRoll, RAVION_TOKENS.rotationLambda, delta);
      }

      const pulseTarget = activeCompanion === id ? amp : amp * 0.25;
      const pulseLambda = pulseTarget > (mat.uniforms.uPulse.value as number) ? 18 : 7;

      mat.uniforms.uTime.value = reduced ? 0 : t;
      mat.uniforms.uPulse.value = reduced
        ? 0
        : damp(mat.uniforms.uPulse.value as number, pulseTarget, pulseLambda, delta);
      mat.uniforms.uAlert.value = damp(mat.uniforms.uAlert.value as number, alertVal, 8, delta);
      mat.uniforms.uBrightness.value = damp(
        mat.uniforms.uBrightness.value as number,
        isHovered ? 1.08 : activeCompanion === id ? 1.0 : 0.82,
        7,
        delta
      );
    };

    updateEntity(vionMeshRef.current, vionMaterial, 'vion');
    updateEntity(rivaMeshRef.current, rivaMaterial, 'riva');
  });

  return (
    <group ref={stageRef} name="ravion-companion-stage">
      <group ref={vionGroupRef} position={[0, -0.1, DEPTH_ZONES.foreground - 0.65]}>
        <mesh
          ref={vionMeshRef}
          name="companion-vion"
          geometry={vionGeometry}
          material={vionMaterial}
          onPointerOver={() => {
            hoverRef.current.vion = true;
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            hoverRef.current.vion = false;
            document.body.style.cursor = 'auto';
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelectCompanion?.('vion');
          }}
        />
      </group>

      <group ref={rivaGroupRef} position={[0.45, -0.1, DEPTH_ZONES.foreground - 0.65]}>
        <mesh
          ref={rivaMeshRef}
          name="companion-riva"
          geometry={rivaGeometry}
          material={rivaMaterial}
          onPointerOver={() => {
            hoverRef.current.riva = true;
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            hoverRef.current.riva = false;
            document.body.style.cursor = 'auto';
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelectCompanion?.('riva');
          }}
        />
      </group>
    </group>
  );
};
