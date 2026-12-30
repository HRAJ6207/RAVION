import React, { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { DEPTH_ZONES } from './types';
import { resourcePool } from './resourcePool';

let rectAreaInitialized = false;
let rectAreaSupported = false;

function ensureRectAreaUniforms(): boolean {
  if (rectAreaInitialized) return rectAreaSupported;
  rectAreaInitialized = true;
  try {
    RectAreaLightUniformsLib.init();
    rectAreaSupported = true;
  } catch {
    rectAreaSupported = false;
  }
  return rectAreaSupported;
}

export const SceneRig: React.FC = () => {
  const { camera, size } = useThree();
  const gridRef = useRef<THREE.LineSegments>(null);
  const useRectArea = useMemo(() => ensureRectAreaUniforms(), []);

  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;

    if (size.width >= 1200) {
      camera.fov = 34;
      camera.position.set(0, 0.25, 7.2);
    } else if (size.width >= 768) {
      camera.fov = 38;
      camera.position.set(0, 0.2, 8.1);
    } else {
      camera.fov = 42;
      camera.position.set(0, 0.12, 9.4);
    }
    camera.lookAt(0, 0.1, 0);
    camera.updateProjectionMatrix();
  }, [camera, size.width]);

  const gridGeometry = useMemo(() => {
    return resourcePool.acquireGeometry('ravion-bg-grid', () => {
      const vertices: number[] = [];
      const halfW = 8;
      const halfH = 4.5;
      const step = 0.8;
      for (let x = -halfW; x <= halfW; x += step) {
        vertices.push(x, -halfH, 0, x, halfH, 0);
      }
      for (let y = -halfH; y <= halfH; y += step) {
        vertices.push(-halfW, y, 0, halfW, y, 0);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      return geo;
    });
  }, []);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.raycast = () => {};
    }
    return () => {
      resourcePool.releaseGeometry('ravion-bg-grid');
    };
  }, []);

  return (
    <group name="ravion-scene-rig">
      <ambientLight intensity={0.32} />
      <directionalLight position={[4.2, 5.6, 4.8]} intensity={2.0} color="#e2f1ff" />
      <directionalLight position={[-3.8, 3.2, -3.5]} intensity={1.25} color="#7dd3fc" />
      {useRectArea ? (
        <rectAreaLight
          position={[0, 4.4, 2.4]}
          width={6}
          height={0.8}
          intensity={0.9}
          color="#bae6fd"
        />
      ) : (
        <directionalLight position={[0, 4.4, 2.4]} intensity={0.5} color="#bae6fd" />
      )}

      <lineSegments
        ref={gridRef}
        geometry={gridGeometry}
        position={[0, 0, DEPTH_ZONES.backgroundGrid]}
      >
        <lineBasicMaterial color="#38bdf8" transparent opacity={0.14} depthWrite={false} />
      </lineSegments>
    </group>
  );
};
