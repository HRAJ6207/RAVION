import React, { useEffect, useRef } from 'react';
import {
  COMPANION_STAGE_STATE_META,
  CompanionStageState,
  getStageMoodColors,
} from '../../shared/companionStagePreferences.ts';
import { EditorialMoodPaletteId } from '../../shared/editorialMoodPalettes.ts';

export interface WebGLAuraCanvasProps {
  mood: EditorialMoodPaletteId;
  stageState: CompanionStageState;
  audioLevelRef: React.RefObject<number>;
  pointerRef: React.RefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  onWebGLUnavailable?: () => void;
  className?: string;
}

const VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute float aSeed;
  attribute float aLayer;
  uniform float uTime;
  uniform float uAudio;
  uniform float uSpeed;
  uniform float uAspect;
  uniform vec2 uPointer;
  varying float vSeed;
  varying float vLayer;
  varying float vDepth;

  void main() {
    float angle = uTime * (0.28 + aLayer * 0.22) * uSpeed + aSeed * 6.28318;
    float radius = length(aPosition.xz);
    float tilt = aLayer < 0.5 ? 0.34 : -0.46;

    float rx = cos(angle) * radius;
    float rz = sin(angle) * radius;
    float ry = aPosition.y + sin(uTime * 1.4 + aSeed * 12.0) * 0.08 * (1.0 + uAudio * 1.4);

    // Subtle 3D tilt around X axis
    float yTilt = ry * cos(tilt) - rz * sin(tilt);
    float zTilt = ry * sin(tilt) + rz * cos(tilt);

    // Audio-reactive radial bloom
    float pulse = 1.0 + uAudio * (0.18 + aLayer * 0.14);
    rx *= pulse;
    yTilt *= pulse;

    // Subtle pointer parallax
    rx += uPointer.x * (0.12 + aLayer * 0.08);
    yTilt -= uPointer.y * (0.1 + aLayer * 0.06);

    float z = zTilt + 2.6;
    float invZ = 1.0 / max(0.8, z);

    gl_Position = vec4((rx * invZ * 1.45) / max(0.65, uAspect), yTilt * invZ * 1.45, 0.0, 1.0);
    gl_PointSize = clamp((3.2 + aSeed * 4.2 + uAudio * 5.0) * invZ * 1.65, 1.5, 12.0);

    vSeed = aSeed;
    vLayer = aLayer;
    vDepth = clamp((3.8 - z) / 2.6, 0.15, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uIntensity;
  varying float vSeed;
  varying float vLayer;
  varying float vDepth;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv);
    if (dist > 0.5) discard;
    float glow = smoothstep(0.5, 0.04, dist);
    vec3 color = mix(uColorA, uColorB, clamp(vLayer * 0.65 + vSeed * 0.35, 0.0, 1.0));
    float alpha = glow * glow * vDepth * uIntensity * 0.85;
    gl_FragColor = vec4(color * alpha, alpha);
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * WebGLAuraCanvas — Zero-dependency WebGL 3D orbital particle field behind RIVO & RIVA.
 *
 * Gracefully falls back (calls `onWebGLUnavailable`) if WebGL cannot initialize
 * or loses context, and renders a single calm frame when `reducedMotion` is enabled.
 */
export const WebGLAuraCanvas: React.FC<WebGLAuraCanvasProps> = ({
  mood,
  stageState,
  audioLevelRef,
  pointerRef,
  reducedMotion,
  onWebGLUnavailable,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const moodRef = useRef(mood);
  const stateRef = useRef(stageState);
  const reducedRef = useRef(reducedMotion);

  moodRef.current = mood;
  stateRef.current = stageState;
  reducedRef.current = reducedMotion;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = (canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        depth: false,
        powerPreference: 'low-power',
      }) || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    } catch {
      gl = null;
    }

    if (!gl) {
      onWebGLUnavailable?.();
      return;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      onWebGLUnavailable?.();
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      onWebGLUnavailable?.();
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      onWebGLUnavailable?.();
      return;
    }

    // Build 116 deterministic 3D particles across 2 orbital rings + rising ambient motes
    const PARTICLE_COUNT = 116;
    const data = new Float32Array(PARTICLE_COUNT * 5);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const t = i / PARTICLE_COUNT;
      const isOuter = i % 3 === 0;
      const isAmbient = i % 5 === 0;
      const angle = t * Math.PI * 2 * 3.0;
      const radius = isAmbient
        ? 0.55 + ((i * 37) % 100) / 145
        : isOuter
        ? 1.05 + ((i * 19) % 100) / 360
        : 0.76 + ((i * 23) % 100) / 420;
      const y = isAmbient
        ? (((i * 53) % 100) / 50 - 1.0) * 0.88
        : Math.sin(angle * 2.0) * 0.08;
      const seed = ((i * 73) % 100) / 100;
      const layer = isOuter ? 1.0 : isAmbient ? 0.6 : 0.0;

      const offset = i * 5;
      data[offset] = Math.cos(angle) * radius;
      data[offset + 1] = y;
      data[offset + 2] = Math.sin(angle) * radius;
      data[offset + 3] = seed;
      data[offset + 4] = layer;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

    const aPosition = gl.getAttribLocation(program, 'aPosition');
    const aSeed = gl.getAttribLocation(program, 'aSeed');
    const aLayer = gl.getAttribLocation(program, 'aLayer');

    const stride = 5 * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(aPosition);
    gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(aSeed);
    gl.vertexAttribPointer(aSeed, 1, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT);
    gl.enableVertexAttribArray(aLayer);
    gl.vertexAttribPointer(aLayer, 1, gl.FLOAT, false, stride, 4 * Float32Array.BYTES_PER_ELEMENT);

    const uTime = gl.getUniformLocation(program, 'uTime');
    const uAudio = gl.getUniformLocation(program, 'uAudio');
    const uSpeed = gl.getUniformLocation(program, 'uSpeed');
    const uAspect = gl.getUniformLocation(program, 'uAspect');
    const uPointer = gl.getUniformLocation(program, 'uPointer');
    const uColorA = gl.getUniformLocation(program, 'uColorA');
    const uColorB = gl.getUniformLocation(program, 'uColorB');
    const uIntensity = gl.getUniformLocation(program, 'uIntensity');

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let rafId = 0;
    let simTime = 0;
    let lastTs = 0;
    let smoothAudio = 0;
    let smoothSpeed = 1.0;
    let smoothIntensity = 0.5;
    let contextLost = false;

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      cancelAnimationFrame(rafId);
      onWebGLUnavailable?.();
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);

    const resize = () => {
      if (!gl || !canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    resize();

    const draw = (ts: number) => {
      if (!gl || contextLost) return;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;

      const meta = COMPANION_STAGE_STATE_META[stateRef.current] || COMPANION_STAGE_STATE_META.STANDBY;
      const palette = getStageMoodColors(moodRef.current);
      const targetAudio = reducedRef.current ? 0 : audioLevelRef.current ?? 0;

      smoothAudio += (targetAudio - smoothAudio) * Math.min(1, dt * 8);
      smoothSpeed += (meta.ringSpeedMultiplier - smoothSpeed) * Math.min(1, dt * 3);
      smoothIntensity += (meta.auraIntensity - smoothIntensity) * Math.min(1, dt * 3.5);

      if (!reducedRef.current) {
        simTime += dt;
      }

      const aspect = canvas.height > 0 ? canvas.width / canvas.height : 1;
      const ptr = pointerRef.current || { x: 0, y: 0 };

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform1f(uTime, simTime);
      gl.uniform1f(uAudio, smoothAudio);
      gl.uniform1f(uSpeed, smoothSpeed);
      gl.uniform1f(uAspect, aspect);
      gl.uniform2f(uPointer, ptr.x, ptr.y);
      gl.uniform3f(uColorA, palette.primaryRgb[0], palette.primaryRgb[1], palette.primaryRgb[2]);
      gl.uniform3f(uColorB, palette.secondaryRgb[0], palette.secondaryRgb[1], palette.secondaryRgb[2]);
      gl.uniform1f(uIntensity, smoothIntensity);

      gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);

      if (!reducedRef.current) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      if (gl && !contextLost) {
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      }
    };
  }, [audioLevelRef, onWebGLUnavailable, pointerRef, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`.trim()}
    />
  );
};
