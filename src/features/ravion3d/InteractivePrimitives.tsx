import React, { useEffect, useMemo, useRef } from 'react';
import { ThreeEvent } from '@react-three/fiber';
import { Text } from '@react-three/drei';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import * as THREE from 'three';
import { RAVION_TOKENS, UIMachineState } from './types';
import { resourcePool } from './resourcePool';

gsap.registerPlugin(useGSAP);

interface ExtrudedPanelProps {
  position: [number, number, number];
  size: [number, number, number];
  uiState?: UIMachineState;
  transmission?: number;
  label?: string;
  forceReducedMotion?: boolean;
  onActivate?: () => void;
  children?: React.ReactNode;
}

export const ExtrudedPanel: React.FC<ExtrudedPanelProps> = ({
  position,
  size,
  uiState = 'idle',
  transmission = 0,
  label,
  forceReducedMotion = false,
  onActivate,
  children,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const faceMatRef = useRef<THREE.MeshPhysicalMaterial>(null);

  const geoKey = `panel-${size[0].toFixed(2)}-${size[1].toFixed(2)}-${size[2].toFixed(2)}`;
  const geometry = useMemo(
    () => resourcePool.acquireGeometry(geoKey, () => new THREE.BoxGeometry(size[0], size[1], size[2])),
    [geoKey, size]
  );

  const roughnessMap = useMemo(
    () =>
      resourcePool.acquireProceduralLuminanceMap('brushed-roughness', 256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#555555';
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 2) {
          const alpha = 0.08 + Math.random() * 0.14;
          ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
          ctx.fillRect(0, y, w, 1);
        }
      }),
    []
  );

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
      resourcePool.releaseGeometry(geoKey);
      resourcePool.releaseTexture('brushed-roughness');
    };
  }, [geoKey]);

  const { contextSafe } = useGSAP({ scope: groupRef });

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      const applyState = (instant: boolean) => {
        const g = groupRef.current;
        const m = faceMatRef.current;
        if (!g || !m) return;

        const targetZ =
          uiState === 'active' ? 0.14 : uiState === 'hover' ? 0.08 : uiState === 'pressed' ? -0.04 : 0;
        const targetRoughness = uiState === 'active' ? 0.22 : uiState === 'alert' ? 0.14 : 0.38;
        const targetClearcoat = uiState === 'hover' || uiState === 'active' ? 0.85 : 0.45;
        const dur = instant || forceReducedMotion ? 0 : 0.24;

        gsap.to(g.position, {
          z: position[2] + targetZ,
          duration: dur,
          ease: RAVION_TOKENS.easeTap,
          overwrite: 'auto',
        });
        gsap.to(m, {
          roughness: targetRoughness,
          clearcoat: targetClearcoat,
          duration: dur,
          ease: RAVION_TOKENS.easeTap,
          overwrite: 'auto',
        });
      };

      mm.add('(prefers-reduced-motion: no-preference)', () => applyState(forceReducedMotion));
      mm.add('(prefers-reduced-motion: reduce)', () => applyState(true));
      return () => mm.revert();
    },
    { scope: groupRef, dependencies: [uiState, position, forceReducedMotion] }
  );

  const handlePointerOver = contextSafe(() => {
    if (!groupRef.current) return;
    document.body.style.cursor = onActivate ? 'pointer' : 'auto';
    gsap.to(groupRef.current.scale, {
      x: 1.015,
      y: 1.015,
      z: 1.0,
      duration: forceReducedMotion ? 0 : 0.18,
      ease: RAVION_TOKENS.easeTap,
      overwrite: 'auto',
    });
  });

  const handlePointerOut = contextSafe(() => {
    if (!groupRef.current) return;
    document.body.style.cursor = 'auto';
    gsap.to(groupRef.current.scale, {
      x: 1.0,
      y: 1.0,
      z: 1.0,
      duration: forceReducedMotion ? 0 : 0.22,
      ease: RAVION_TOKENS.easeSettle,
      overwrite: 'auto',
    });
  });

  const handleClick = contextSafe((e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onActivate?.();
  });

  return (
    <group ref={groupRef} position={position}>
      <mesh
        geometry={geometry}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        <meshPhysicalMaterial
          ref={faceMatRef}
          color={transmission > 0 ? '#0c192c' : '#0b1220'}
          roughness={0.38}
          roughnessMap={roughnessMap}
          metalness={transmission > 0 ? 0.12 : 0.62}
          transmission={transmission}
          ior={1.48}
          thickness={transmission > 0 ? 0.14 : 0}
          clearcoat={0.45}
          clearcoatRoughness={0.22}
          transparent={transmission > 0}
          opacity={transmission > 0 ? 0.88 : 1.0}
        />
      </mesh>
      {label ? (
        <Text
          position={[0, 0, size[2] * 0.5 + 0.015]}
          fontSize={0.11}
          anchorX="center"
          anchorY="middle"
          letterSpacing={0.08}
          color="#e2f1ff"
        >
          {label}
        </Text>
      ) : null}
      {children}
    </group>
  );
};
