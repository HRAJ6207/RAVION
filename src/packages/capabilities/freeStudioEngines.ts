/**
 * RAVION Free Studio Media Synthesis Engines (Server-Side)
 *
 * Powers real, playable Free-tier multimodal outputs (2/day each for non-Pro users,
 * unlimited for Pro/master) when paid Gemini Omni Flash / Lyria quotas are 0:
 *
 * 1. Free Studio · Cinematic Motion (Capability 3 — Video Generation):
 *    Takes multi-keyframe FLUX.1 Schnell scenes (or atmospheric procedural fallback frames
 *    when Cloudflare is offline) and renders a smooth 6-second Ken Burns pan/zoom/fade +
 *    atmospheric particle shimmer + crisp title overlay `video/webm` via ffmpeg (`libvpx`).
 *
 * 2. Free Studio · Motion Synth (Capability 4 — Image Animation):
 *    Animates an uploaded or Media Vault source image with smooth camera drift, zoom,
 *    and subtle breathing lighting motion into a playable `video/webm` clip.
 *
 * 3. Free Studio · Harmonic Synth (Capability 5 — Music Generation):
 *    Pure TypeScript stereo PCM DSP synthesizer producing a multi-layered `.wav` track
 *    (detuned harmonic pads, chord-synced arpeggio melody, warm bass, and subtle percussion)
 *    matched to the prompt's mood, genre, and BPM.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ffmpegStaticPath from 'ffmpeg-static';
import type { ClientVideoRenderRecipe } from './types.ts';

const execFileAsync = promisify(execFile);

const DEFAULT_FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

const NO_TEXT_PROMPT_PATTERN =
  /\b(no\s+text|without\s+text|no\s+captions?|without\s+captions?|no\s+words?|no\s+letters?|no\s+titles?|no\s+watermark|textless|text-free)\b/i;

/**
 * Optional test/runtime override for the resolved ffmpeg binary path.
 * - `undefined`: use normal resolution (ffmpeg-static -> system `ffmpeg`)
 * - `null`: simulate completely unavailable ffmpeg binary (`FFMPEG_UNAVAILABLE`)
 * - `string`: force a specific executable path
 */
let customFfmpegPathOverride: string | null | undefined = undefined;

export function setCustomFfmpegPathForTest(override: string | null | undefined): void {
  customFfmpegPathOverride = override;
}

export class FfmpegUnavailableError extends Error {
  readonly code = 'FFMPEG_UNAVAILABLE';
  readonly errnoCode = 'ENOENT';

  constructor(message = 'FFMPEG_UNAVAILABLE: No ffmpeg binary found on server.') {
    super(message);
    this.name = 'FfmpegUnavailableError';
  }
}

export function isFfmpegUnavailableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof FfmpegUnavailableError) return true;
  const anyErr = err as { code?: string; errno?: string | number; message?: string };
  if (anyErr.code === 'FFMPEG_UNAVAILABLE' || anyErr.code === 'ENOENT') return true;
  const msg = String(anyErr.message || '');
  return /\bFFMPEG_UNAVAILABLE\b/i.test(msg) || /\bspawn\b.+\bENOENT\b/i.test(msg);
}

/**
 * Resolves the preferred ffmpeg executable path:
 * 1. Explicit test override (when set)
 * 2. Bundled `ffmpeg-static` binary (if present on disk)
 * 3. System `'ffmpeg'` on `PATH`
 */
export function resolveFfmpegBinaryPath(): string | null {
  if (customFfmpegPathOverride !== undefined) {
    return customFfmpegPathOverride;
  }

  if (typeof ffmpegStaticPath === 'string' && ffmpegStaticPath.trim().length > 0) {
    if (fs.existsSync(ffmpegStaticPath)) {
      return ffmpegStaticPath;
    }
  }

  return 'ffmpeg';
}

async function runFfmpegWithFallback(args: string[]): Promise<void> {
  const primaryBin = resolveFfmpegBinaryPath();
  if (!primaryBin) {
    throw new FfmpegUnavailableError(
      'FFMPEG_UNAVAILABLE: Neither ffmpeg-static nor system ffmpeg is available.'
    );
  }

  try {
    await execFileAsync(primaryBin, args, { timeout: 45000, maxBuffer: 1024 * 1024 * 4 });
  } catch (primaryErr) {
    const isMissingBinary = isFfmpegUnavailableError(primaryErr);
    if (isMissingBinary && primaryBin !== 'ffmpeg' && customFfmpegPathOverride === undefined) {
      // Fall back to system `ffmpeg` on PATH only if bundled binary could not spawn
      try {
        await execFileAsync('ffmpeg', args, { timeout: 45000, maxBuffer: 1024 * 1024 * 4 });
        return;
      } catch (fallbackErr) {
        if (isFfmpegUnavailableError(fallbackErr)) {
          throw new FfmpegUnavailableError(
            `FFMPEG_UNAVAILABLE: Bundled ffmpeg-static and system ffmpeg both failed with ENOENT (${(fallbackErr as Error).message}).`
          );
        }
        throw fallbackErr;
      }
    }
    if (isMissingBinary) {
      throw new FfmpegUnavailableError(
        `FFMPEG_UNAVAILABLE: Could not spawn '${primaryBin}' (${(primaryErr as Error).message}).`
      );
    }
    throw primaryErr;
  }
}

export function resolveVideoDimensions(aspectRatio: '16:9' | '9:16' | '1:1'): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '9:16':
      return { width: 360, height: 640 };
    case '1:1':
      return { width: 512, height: 512 };
    case '16:9':
    default:
      return { width: 640, height: 360 };
  }
}

export function isValidRasterImageBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 12) return false;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d) return true;
  return false;
}

function extensionForImageMime(mimeType: string, buf: Buffer): string {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  return 'png';
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Generates a rich 24-bit uncompressed BMP keyframe with atmospheric gradients,
 * horizon glow, and luminous drifting star/particle bokeh matched to the prompt.
 * Used as a fast zero-dependency visual fallback if FLUX keyframes aren't available.
 */
export function generateProceduralAtmosphericBmp(
  prompt: string,
  width: number,
  height: number,
  variantIndex = 0
): Buffer {
  const lower = prompt.toLowerCase();
  const seed = hashSeed(`${prompt}:${variantIndex}`);

  // Pick palette from prompt atmosphere
  let topColor: [number, number, number] = [8, 16, 42];
  let midColor: [number, number, number] = [18, 64, 118];
  let glowColor: [number, number, number] = [0, 224, 255];
  let accentColor: [number, number, number] = [148, 82, 255];

  if (/(sunset|sunrise|golden|desert|amber|fire|volcano|lava|dusk)/.test(lower)) {
    topColor = [26, 12, 34];
    midColor = [142, 48, 64];
    glowColor = [255, 168, 64];
    accentColor = [255, 96, 124];
  } else if (/(forest|jungle|nature|botanical|emerald|meadow|waterfall|green)/.test(lower)) {
    topColor = [6, 24, 28];
    midColor = [18, 84, 72];
    glowColor = [82, 232, 180];
    accentColor = [190, 248, 146];
  } else if (/(snow|glacier|ice|arctic|winter|aurora|frost)/.test(lower)) {
    topColor = [8, 18, 38];
    midColor = [34, 92, 138];
    glowColor = [120, 248, 228];
    accentColor = [160, 198, 255];
  } else if (/(space|orbit|nebula|galaxy|cosmos|planet|star)/.test(lower)) {
    topColor = [5, 7, 20];
    midColor = [36, 20, 74];
    glowColor = [96, 180, 255];
    accentColor = [224, 92, 255];
  }

  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelDataSize = rowStride * height;
  const fileSize = 54 + pixelDataSize;
  const buf = Buffer.alloc(fileSize);

  // BMP File Header (14 bytes)
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);

  // DIB Header BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);
  buf.writeUInt32LE(pixelDataSize, 34);
  buf.writeInt32LE(2835, 38);
  buf.writeInt32LE(2835, 42);

  // Deterministic luminous particles
  const particles: Array<{ x: number; y: number; r: number; intensity: number; useAccent: boolean }> = [];
  let rng = (seed % 99991) + 17;
  const nextRand = () => {
    rng = (rng * 48271) % 2147483647;
    return rng / 2147483647;
  };
  for (let i = 0; i < 42; i++) {
    particles.push({
      x: nextRand() * width,
      y: nextRand() * height,
      r: 2 + nextRand() * 14,
      intensity: 0.25 + nextRand() * 0.65,
      useAccent: i % 3 === 0,
    });
  }

  const orbX = width * (variantIndex % 2 === 0 ? 0.38 : 0.62);
  const orbY = height * (variantIndex % 2 === 0 ? 0.44 : 0.52);
  const orbRadius = Math.max(width, height) * 0.48;

  for (let y = 0; y < height; y++) {
    const ny = y / Math.max(1, height - 1);
    const bmpRow = height - 1 - y;
    const rowOffset = 54 + bmpRow * rowStride;

    for (let x = 0; x < width; x++) {
      const nx = x / Math.max(1, width - 1);

      // Vertical sky-to-horizon cinematic gradient
      const horizonWave = Math.sin(nx * Math.PI * 2 + variantIndex * 1.4) * 0.06;
      const t = Math.min(1, Math.max(0, ny + horizonWave));
      let r = topColor[0] * (1 - t) + midColor[0] * t;
      let g = topColor[1] * (1 - t) + midColor[1] * t;
      let b = topColor[2] * (1 - t) + midColor[2] * t;

      // Volumetric light orb
      const dx = x - orbX;
      const dy = y - orbY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const glow = Math.max(0, 1 - dist / orbRadius);
      const glowSq = glow * glow;
      r += glowColor[0] * glowSq * 0.62;
      g += glowColor[1] * glowSq * 0.62;
      b += glowColor[2] * glowSq * 0.62;

      // Secondary accent diagonal mist
      const mist = Math.max(0, Math.sin((nx * 3.1 + ny * 2.2 + variantIndex) * Math.PI) * 0.5 + 0.5);
      r += accentColor[0] * mist * 0.16;
      g += accentColor[1] * mist * 0.16;
      b += accentColor[2] * mist * 0.16;

      // Luminous bokeh particles
      for (let p = 0; p < particles.length; p++) {
        const pt = particles[p];
        const pdx = x - pt.x;
        const pdy = y - pt.y;
        const d2 = pdx * pdx + pdy * pdy;
        const r2 = pt.r * pt.r;
        if (d2 < r2) {
          const falloff = 1 - Math.sqrt(d2) / pt.r;
          const strength = falloff * falloff * pt.intensity;
          const col = pt.useAccent ? accentColor : glowColor;
          r += (255 * 0.45 + col[0] * 0.55) * strength;
          g += (255 * 0.45 + col[1] * 0.55) * strength;
          b += (255 * 0.45 + col[2] * 0.55) * strength;
        }
      }

      const px = rowOffset + x * 3;
      buf[px] = Math.min(255, Math.max(0, Math.round(b)));
      buf[px + 1] = Math.min(255, Math.max(0, Math.round(g)));
      buf[px + 2] = Math.min(255, Math.max(0, Math.round(r)));
    }
  }

  return buf;
}

function sanitizeDrawtextLabel(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-zA-Z0-9 ,.&!?-]/g, '')
    .trim()
    .slice(0, 44);
}

/**
 * Caption overlay guard:
 * - Never draws raw prompt text onto video frames unless `explicitCaption` is provided.
 * - Never draws ANY caption when the prompt asks for "no text" / "without text" / "textless".
 */
export function resolveAllowedCaptionOverlay(
  prompt: string,
  explicitCaption?: string
): string | null {
  if (!explicitCaption || !explicitCaption.trim()) {
    return null;
  }
  if (NO_TEXT_PROMPT_PATTERN.test(prompt || '')) {
    return null;
  }
  const sanitized = sanitizeDrawtextLabel(explicitCaption);
  return sanitized.length > 0 ? sanitized : null;
}

export function resolveAnimationMotionProfile(animationInstruction: string): {
  zoomExpr: string;
  xExpr: string;
  yExpr: string;
  motionStyle: string;
  clientMotion: ClientVideoRenderRecipe['motion'];
} {
  const lower = (animationInstruction || '').toLowerCase();

  if (/(zoom out|pull back|reveal|wide)/.test(lower)) {
    return {
      zoomExpr: "if(lte(on,1),1.16,max(1.0,zoom-0.0013))",
      xExpr: "iw/2-(iw/zoom/2)-on*0.25",
      yExpr: "ih/2-(ih/zoom/2)",
      motionStyle: 'pull_back_reveal',
      clientMotion: {
        zoom: { from: 1.16, to: 1.0 },
        pan: { startX: 0.03, endX: -0.03, startY: 0, endY: 0 },
        crossfade: false,
        crossfadeMs: 0,
        motionStyle: 'pull_back_reveal',
        lightingPulse: true,
      },
    };
  }
  if (/(pan left|orbit left|sweep left)/.test(lower)) {
    return {
      zoomExpr: '1.12',
      xExpr: 'max(0,iw/2-(iw/zoom/2)-on*0.65)',
      yExpr: 'ih/2-(ih/zoom/2)',
      motionStyle: 'pan_left',
      clientMotion: {
        zoom: { from: 1.12, to: 1.12 },
        pan: { startX: 0.05, endX: -0.05, startY: 0, endY: 0 },
        crossfade: false,
        crossfadeMs: 0,
        motionStyle: 'pan_left',
        lightingPulse: true,
      },
    };
  }
  if (/(pan right|orbit|sweep|pan)/.test(lower)) {
    return {
      zoomExpr: '1.12',
      xExpr: 'min(iw-iw/zoom,iw/2-(iw/zoom/2)+on*0.65)',
      yExpr: 'ih/2-(ih/zoom/2)',
      motionStyle: 'pan_right',
      clientMotion: {
        zoom: { from: 1.12, to: 1.12 },
        pan: { startX: -0.05, endX: 0.05, startY: 0, endY: 0 },
        crossfade: false,
        crossfadeMs: 0,
        motionStyle: 'pan_right',
        lightingPulse: true,
      },
    };
  }
  if (/(rise|tilt up|float|drift|ascend|sky)/.test(lower)) {
    return {
      zoomExpr: 'min(zoom+0.0011,1.12)',
      xExpr: 'iw/2-(iw/zoom/2)',
      yExpr: 'max(0,ih/2-(ih/zoom/2)-on*0.55)',
      motionStyle: 'vertical_float',
      clientMotion: {
        zoom: { from: 1.0, to: 1.12 },
        pan: { startX: 0, endX: 0, startY: 0.04, endY: -0.04 },
        crossfade: false,
        crossfadeMs: 0,
        motionStyle: 'vertical_float',
        lightingPulse: true,
      },
    };
  }

  return {
    zoomExpr: 'min(zoom+0.0014,1.15)',
    xExpr: 'iw/2-(iw/zoom/2)+on*0.32',
    yExpr: 'ih/2-(ih/zoom/2)+sin(on/18)*4',
    motionStyle: 'push_in_drift',
    clientMotion: {
      zoom: { from: 1.0, to: 1.15 },
      pan: { startX: -0.025, endX: 0.025, startY: 0.01, endY: -0.01 },
      crossfade: false,
      crossfadeMs: 0,
      motionStyle: 'push_in_drift',
      lightingPulse: true,
    },
  };
}

function bufferToDataUrl(buf: Buffer, fallbackMime: string): { dataUrl: string; mimeType: string } {
  let mimeType = fallbackMime || 'image/png';
  if (buf[0] === 0x89 && buf[1] === 0x50) mimeType = 'image/png';
  else if (buf[0] === 0xff && buf[1] === 0xd8) mimeType = 'image/jpeg';
  else if (buf[0] === 0x42 && buf[1] === 0x4d) mimeType = 'image/bmp';
  return {
    dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
    mimeType,
  };
}

/**
 * Builds a client-side Canvas + MediaRecorder fallback recipe for Capability 3 (Video Generation)
 * whenever server-side `ffmpeg` is unavailable.
 */
export function buildClientVideoRenderRecipe(params: {
  keyframes: Array<{ buffer: Buffer; mimeType: string }>;
  prompt: string;
  title: string;
  assetPrefix: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
  titleOverlay?: string;
  metadata?: Record<string, unknown>;
}): ClientVideoRenderRecipe {
  const aspectRatio = params.aspectRatio || '16:9';
  const { width, height } = resolveVideoDimensions(aspectRatio);
  const durationSeconds = Math.max(4, Math.min(8, Math.round(params.durationSeconds || 6)));
  const validFrames = params.keyframes.filter((kf) => isValidRasterImageBuffer(kf.buffer));
  const preparedFrames =
    validFrames.length > 0
      ? validFrames.slice(0, 2)
      : [
          {
            buffer: generateProceduralAtmosphericBmp(params.prompt, width, height, 0),
            mimeType: 'image/bmp',
          },
          {
            buffer: generateProceduralAtmosphericBmp(params.prompt, width, height, 1),
            mimeType: 'image/bmp',
          },
        ];

  const captionOverlay = resolveAllowedCaptionOverlay(params.prompt, params.titleOverlay) || undefined;

  return {
    engine: 'cinematic_motion',
    fallbackLabel: 'Free Studio · Cinematic Motion',
    modelOrService: 'free-studio-cinematic-motion',
    title: params.title,
    assetPrefix: params.assetPrefix,
    aspectRatio,
    width,
    height,
    fps: 24,
    durationMs: durationSeconds * 1000,
    keyframes: preparedFrames.map((f) => bufferToDataUrl(f.buffer, f.mimeType)),
    motion: {
      zoom: { from: 1.0, to: 1.16 },
      pan: { startX: -0.035, endX: 0.035, startY: 0, endY: 0 },
      crossfade: preparedFrames.length >= 2,
      crossfadeMs: preparedFrames.length >= 2 ? 750 : 0,
      motionStyle: 'cinematic_ken_burns',
      lightingPulse: true,
    },
    captionOverlay,
    metadata: params.metadata || {},
  };
}

/**
 * Builds a client-side Canvas + MediaRecorder fallback recipe for Capability 4 (Image Animation)
 * whenever server-side `ffmpeg` is unavailable.
 */
export function buildClientAnimationRenderRecipe(params: {
  sourceBuffer: Buffer;
  sourceMimeType: string;
  animationInstruction: string;
  title: string;
  assetPrefix: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
  metadata?: Record<string, unknown>;
}): ClientVideoRenderRecipe {
  const aspectRatio = params.aspectRatio || '16:9';
  const { width, height } = resolveVideoDimensions(aspectRatio);
  const durationSeconds = Math.max(4, Math.min(7, Math.round(params.durationSeconds || 6)));
  const profile = resolveAnimationMotionProfile(params.animationInstruction);
  const usableBuffer = isValidRasterImageBuffer(params.sourceBuffer)
    ? params.sourceBuffer
    : generateProceduralAtmosphericBmp(
        params.animationInstruction || 'cinematic motion',
        width,
        height,
        0
      );

  return {
    engine: 'motion_synth',
    fallbackLabel: 'Free Studio · Motion Synth',
    modelOrService: 'free-studio-motion-synth',
    title: params.title,
    assetPrefix: params.assetPrefix,
    aspectRatio,
    width,
    height,
    fps: 24,
    durationMs: durationSeconds * 1000,
    keyframes: [bufferToDataUrl(usableBuffer, params.sourceMimeType || 'image/png')],
    motion: profile.clientMotion,
    metadata: {
      ...(params.metadata || {}),
      motionStyle: profile.motionStyle,
    },
  };
}

export function buildCinematicVideoFfmpegArgs(params: {
  inputPaths: string[];
  outPath: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  durationSeconds: number;
  prompt: string;
  titleOverlay?: string;
  hasFont?: boolean;
}): string[] {
  const { width, height } = resolveVideoDimensions(params.aspectRatio);
  const durationSeconds = Math.max(4, Math.min(8, Math.round(params.durationSeconds || 6)));
  const fps = 24;
  const hasFont = params.hasFont ?? fs.existsSync(DEFAULT_FONT_PATH);
  const titleLabel = resolveAllowedCaptionOverlay(params.prompt, params.titleOverlay);
  const titleFilter =
    hasFont && titleLabel
      ? `,drawbox=x=0:y=ih-48:w=iw:h=48:color=black@0.38:t=fill,drawtext=fontfile=${DEFAULT_FONT_PATH}:text='${titleLabel}':fontcolor=white@0.92:fontsize=15:x=(w-text_w)/2:y=h-31`
      : '';

  const fadeOutStart = Math.max(1, durationSeconds - 0.65).toFixed(2);
  const args: string[] = [
    '-y',
    '-loglevel',
    'error',
    '-threads',
    '1',
    '-filter_threads',
    '1',
    '-filter_complex_threads',
    '1',
  ];

  if (params.inputPaths.length >= 2) {
    const seg1Duration = Number((durationSeconds * 0.56).toFixed(2));
    const xfadeDuration = 0.65;
    const seg2Duration = Number((durationSeconds - seg1Duration + xfadeDuration).toFixed(2));
    const frames1 = Math.max(24, Math.round(seg1Duration * fps));
    const frames2 = Math.max(24, Math.round(seg2Duration * fps));
    const offset = Math.max(0.5, Number((seg1Duration - xfadeDuration).toFixed(2)));

    args.push('-i', params.inputPaths[0]);
    args.push('-i', params.inputPaths[1]);

    // Scale keyframes down to target dimensions BEFORE zoompan to fit safely inside 512MB Cloud Run RAM
    const filterComplex = [
      `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,zoompan=z='min(zoom+0.0014,1.14)':x='iw/2-(iw/zoom/2)+on*0.25':y='ih/2-(ih/zoom/2)':d=${frames1}:s=${width}x${height}:fps=${fps},format=yuv420p[v0]`,
      `[1:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,zoompan=z='if(lte(on,1),1.14,max(1.0,zoom-0.0013))':x='iw/2-(iw/zoom/2)-on*0.25':y='ih/2-(ih/zoom/2)':d=${frames2}:s=${width}x${height}:fps=${fps},format=yuv420p[v1]`,
      `[v0][v1]xfade=transition=fade:duration=${xfadeDuration}:offset=${offset},fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOutStart}:d=0.55${titleFilter}[vout]`,
    ].join(';');

    args.push('-filter_complex', filterComplex, '-map', '[vout]');
  } else {
    const totalFrames = durationSeconds * fps;
    args.push('-i', params.inputPaths[0]);
    const vf =
      `scale=${width}:${height}:force_original_aspect_ratio=increase,` +
      `crop=${width}:${height},setsar=1,` +
      `zoompan=z='min(zoom+0.0014,1.15)':x='iw/2-(iw/zoom/2)+on*0.22':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${fps},` +
      `fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOutStart}:d=0.55${titleFilter}`;
    args.push('-vf', vf);
  }

  args.push(
    '-t',
    String(durationSeconds),
    '-c:v',
    'libvpx',
    '-threads',
    '1',
    '-b:v',
    '480k',
    '-deadline',
    'realtime',
    '-cpu-used',
    '8',
    '-auto-alt-ref',
    '0',
    '-pix_fmt',
    'yuv420p',
    '-an',
    params.outPath
  );

  return args;
}

export function buildAnimatedImageFfmpegArgs(params: {
  inPath: string;
  outPath: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  durationSeconds: number;
  animationInstruction: string;
}): { args: string[]; motionStyle: string } {
  const { width, height } = resolveVideoDimensions(params.aspectRatio);
  const durationSeconds = Math.max(4, Math.min(7, Math.round(params.durationSeconds || 6)));
  const fps = 24;
  const totalFrames = durationSeconds * fps;
  const { zoomExpr, xExpr, yExpr, motionStyle } = resolveAnimationMotionProfile(
    params.animationInstruction
  );

  const fadeOutStart = Math.max(1, durationSeconds - 0.55).toFixed(2);
  // Pre-scale source image to target dimensions BEFORE zoompan and omit heavy vignette/eq passes
  const vf =
    `scale=${width}:${height}:force_original_aspect_ratio=increase,` +
    `crop=${width}:${height},setsar=1,` +
    `zoompan=z='${zoomExpr}':x='${xExpr}':y='${yExpr}':d=${totalFrames}:s=${width}x${height}:fps=${fps},` +
    `fade=t=in:st=0:d=0.35,fade=t=out:st=${fadeOutStart}:d=0.5`;

  const args = [
    '-y',
    '-loglevel',
    'error',
    '-threads',
    '1',
    '-filter_threads',
    '1',
    '-i',
    params.inPath,
    '-vf',
    vf,
    '-t',
    String(durationSeconds),
    '-c:v',
    'libvpx',
    '-threads',
    '1',
    '-b:v',
    '480k',
    '-deadline',
    'realtime',
    '-cpu-used',
    '8',
    '-auto-alt-ref',
    '0',
    '-pix_fmt',
    'yuv420p',
    '-an',
    params.outPath,
  ];

  return { args, motionStyle };
}

/**
 * Capability 3 Free Studio Engine — `Free Studio · Cinematic Motion`
 * Renders a smooth 6-second Ken Burns pan/zoom/fade into a playable `video/webm` asset
 * using memory-light server-side `ffmpeg` (`libvpx`, `-threads 1`).
 */
export async function renderCinematicVideoWebm(params: {
  keyframes: Array<{ buffer: Buffer; mimeType: string }>;
  prompt: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
  titleOverlay?: string;
}): Promise<{
  base64Data: string;
  mimeType: 'video/webm';
  durationSeconds: number;
  width: number;
  height: number;
  fileSizeBytes: number;
}> {
  const aspectRatio = params.aspectRatio || '16:9';
  const { width, height } = resolveVideoDimensions(aspectRatio);
  const durationSeconds = Math.max(4, Math.min(8, Math.round(params.durationSeconds || 6)));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ravion-free-vid-'));
  try {
    const validFrames = params.keyframes.filter((kf) => isValidRasterImageBuffer(kf.buffer));
    const preparedFrames: Array<{ buffer: Buffer; mimeType: string }> =
      validFrames.length > 0
        ? validFrames.slice(0, 2)
        : [
            {
              buffer: generateProceduralAtmosphericBmp(params.prompt, width, height, 0),
              mimeType: 'image/bmp',
            },
            {
              buffer: generateProceduralAtmosphericBmp(params.prompt, width, height, 1),
              mimeType: 'image/bmp',
            },
          ];

    const inputPaths: string[] = [];
    for (let i = 0; i < preparedFrames.length; i++) {
      const ext = extensionForImageMime(preparedFrames[i].mimeType, preparedFrames[i].buffer);
      const framePath = path.join(tmpDir, `frame_${i}.${ext}`);
      fs.writeFileSync(framePath, preparedFrames[i].buffer);
      inputPaths.push(framePath);
    }

    const outPath = path.join(tmpDir, `output_${crypto.randomUUID().slice(0, 8)}.webm`);
    const args = buildCinematicVideoFfmpegArgs({
      inputPaths,
      outPath,
      aspectRatio,
      durationSeconds,
      prompt: params.prompt,
      titleOverlay: params.titleOverlay,
    });

    await runFfmpegWithFallback(args);
    const outBuffer = fs.readFileSync(outPath);
    if (!outBuffer || outBuffer.length === 0) {
      throw new Error('Free Studio video encoder produced an empty WebM output.');
    }

    return {
      base64Data: outBuffer.toString('base64'),
      mimeType: 'video/webm',
      durationSeconds,
      width,
      height,
      fileSizeBytes: outBuffer.length,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Capability 4 Free Studio Engine — `Free Studio · Motion Synth`
 * Animates an uploaded or Media Vault source image with smooth camera drift and zoom
 * into a playable `video/webm` clip using memory-light server-side `ffmpeg` (`-threads 1`).
 */
export async function renderAnimatedImageWebm(params: {
  sourceBuffer: Buffer;
  sourceMimeType: string;
  animationInstruction: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
}): Promise<{
  base64Data: string;
  mimeType: 'video/webm';
  durationSeconds: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  motionStyle: string;
}> {
  const aspectRatio = params.aspectRatio || '16:9';
  const { width, height } = resolveVideoDimensions(aspectRatio);
  const durationSeconds = Math.max(4, Math.min(7, Math.round(params.durationSeconds || 6)));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ravion-free-anim-'));
  try {
    const usableBuffer = isValidRasterImageBuffer(params.sourceBuffer)
      ? params.sourceBuffer
      : generateProceduralAtmosphericBmp(params.animationInstruction || 'cinematic motion', width, height, 0);
    const ext = extensionForImageMime(params.sourceMimeType || 'image/png', usableBuffer);
    const inPath = path.join(tmpDir, `source.${ext}`);
    const outPath = path.join(tmpDir, `animated_${crypto.randomUUID().slice(0, 8)}.webm`);
    fs.writeFileSync(inPath, usableBuffer);

    const { args, motionStyle } = buildAnimatedImageFfmpegArgs({
      inPath,
      outPath,
      aspectRatio,
      durationSeconds,
      animationInstruction: params.animationInstruction,
    });

    await runFfmpegWithFallback(args);
    const outBuffer = fs.readFileSync(outPath);
    if (!outBuffer || outBuffer.length === 0) {
      throw new Error('Free Studio motion encoder produced an empty WebM output.');
    }

    return {
      base64Data: outBuffer.toString('base64'),
      mimeType: 'video/webm',
      durationSeconds,
      width,
      height,
      fileSizeBytes: outBuffer.length,
      motionStyle,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Capability 5 Free Studio Engine — `Free Studio · Harmonic Synth` (.wav DSP)
// ---------------------------------------------------------------------------

interface SynthProfile {
  name: string;
  bpm: number;
  keyLabel: string;
  chords: number[][]; // MIDI notes per chord (4 chords)
  arpPattern: number[];
  percussionIntensity: number;
  padWarmth: number;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function resolveMusicSynthProfile(promptText: string): SynthProfile {
  const lower = promptText.toLowerCase();
  const explicitBpmMatch = lower.match(/\b(\d{2,3})\s*bpm\b/);
  const explicitBpm = explicitBpmMatch
    ? Math.max(60, Math.min(156, Number(explicitBpmMatch[1])))
    : undefined;

  if (/(synthwave|cyber|neon|retro|80s|outrun|vaporwave)/.test(lower)) {
    return {
      name: 'Synthwave Pulse',
      bpm: explicitBpm || 110,
      keyLabel: 'A minor',
      chords: [
        [57, 60, 64, 69], // Am
        [53, 57, 60, 64], // Fmaj7
        [48, 55, 60, 64], // C
        [55, 59, 62, 67], // G
      ],
      arpPattern: [0, 1, 2, 3, 2, 1, 3, 2],
      percussionIntensity: 0.72,
      padWarmth: 0.85,
    };
  }

  if (/(lofi|lo-fi|chill|study|coffee|rain|jazz|acoustic|relax)/.test(lower)) {
    return {
      name: 'Lo-Fi Warm Keys',
      bpm: explicitBpm || 82,
      keyLabel: 'C major 7',
      chords: [
        [53, 57, 60, 64], // Fmaj7
        [52, 55, 59, 62], // Em7
        [50, 53, 57, 60], // Dm7
        [48, 52, 55, 59], // Cmaj7
      ],
      arpPattern: [0, 2, 1, 3, 2, 0, 3, 1],
      percussionIntensity: 0.45,
      padWarmth: 0.95,
    };
  }

  if (/(upbeat|edm|dance|energetic|electronic|house|pop|workout|fast)/.test(lower)) {
    return {
      name: 'Electro Uplift',
      bpm: explicitBpm || 122,
      keyLabel: 'G major',
      chords: [
        [55, 59, 62, 67], // G
        [50, 54, 57, 62], // D
        [52, 55, 59, 64], // Em
        [48, 52, 55, 60], // C
      ],
      arpPattern: [0, 1, 2, 3, 1, 2, 3, 2],
      percussionIntensity: 0.85,
      padWarmth: 0.7,
    };
  }

  if (/(cinematic|epic|orchestral|film|dramatic|space|sci-fi|heroic)/.test(lower)) {
    return {
      name: 'Cinematic Horizon',
      bpm: explicitBpm || 90,
      keyLabel: 'C minor',
      chords: [
        [48, 55, 60, 63], // Cm
        [56, 60, 63, 68], // Ab
        [51, 58, 63, 67], // Eb
        [55, 58, 62, 67], // Gm
      ],
      arpPattern: [0, 2, 3, 1, 2, 3, 2, 0],
      percussionIntensity: 0.4,
      padWarmth: 0.92,
    };
  }

  if (/(ambient|meditation|sleep|calm|ethereal|focus|zen|dream)/.test(lower)) {
    return {
      name: 'Ambient Drift',
      bpm: explicitBpm || 72,
      keyLabel: 'D dorian',
      chords: [
        [50, 57, 60, 64], // Dm9
        [53, 57, 60, 64], // Fmaj7
        [55, 60, 62, 67], // Gsus4
        [57, 60, 64, 67], // Am7
      ],
      arpPattern: [0, 1, 3, 2, 1, 0, 2, 3],
      percussionIntensity: 0.22,
      padWarmth: 1.0,
    };
  }

  return {
    name: 'Harmonic Studio Mix',
    bpm: explicitBpm || 96,
    keyLabel: 'E minor',
    chords: [
      [52, 55, 59, 64], // Em
      [48, 55, 60, 64], // Cmaj7
      [55, 59, 62, 67], // G
      [50, 57, 62, 66], // D
    ],
    arpPattern: [0, 1, 2, 3, 2, 1, 3, 2],
    percussionIntensity: 0.52,
    padWarmth: 0.88,
  };
}

/**
 * Synthesizes a genuine multi-layered stereo 16-bit PCM `.wav` track
 * (harmonic stereo pads, chord-synced arpeggio melody, warm bass, and subtle percussion).
 */
export function synthesizeHarmonicMusicWav(params: {
  description: string;
  genreOrMood?: string;
  tags?: string[];
  durationSeconds?: number;
}): {
  base64Data: string;
  mimeType: 'audio/wav';
  durationSeconds: number;
  fileSizeBytes: number;
  bpm: number;
  keyLabel: string;
  styleProfile: string;
} {
  const combinedPrompt = [params.description, params.genreOrMood || '', ...(params.tags || [])]
    .filter(Boolean)
    .join(' ');
  const profile = resolveMusicSynthProfile(combinedPrompt);
  const sampleRate = 22050;
  const numChannels = 2;
  const bitsPerSample = 16;
  // Cap Free Studio synth duration cleanly between 10s and 16s for crisp playback & fast SQLite vaulting
  const durationSeconds = Math.max(10, Math.min(16, Math.round(params.durationSeconds ? Math.min(params.durationSeconds, 14) : 14)));
  const totalSamples = sampleRate * durationSeconds;

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const beatSec = 60 / profile.bpm;
  const stepSec = beatSec / 2; // 8th-note grid
  const chordDurationSec = durationSeconds / profile.chords.length;

  // Deterministic pseudo-random noise generator for hi-hat & soft snare shimmer
  let noiseState = (hashSeed(combinedPrompt || 'ravion-music') % 65521) + 1;
  const nextNoise = () => {
    noiseState = (noiseState * 16807) % 2147483647;
    return (noiseState / 2147483647) * 2 - 1;
  };

  // Precompute chord frequencies
  const chordFreqs = profile.chords.map((chord) => chord.map(midiToHz));
  const bassFreqs = profile.chords.map((chord) => midiToHz(chord[0] - 12));

  // Stereo delay buffer for dreamy arpeggio echo (3/8 beat delay)
  const delaySamples = Math.max(1, Math.min(sampleRate, Math.round(beatSec * 0.75 * sampleRate)));
  const delayL = new Float32Array(delaySamples);
  const delayR = new Float32Array(delaySamples);
  let delayIdx = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.min(profile.chords.length - 1, Math.floor(t / chordDurationSec));
    const chordTime = t - chordIdx * chordDurationSec;
    const freqs = chordFreqs[chordIdx];

    // Smooth chord envelope to avoid clicks at chord changes
    const chordEnv =
      Math.min(1, chordTime / 0.14) *
      Math.min(1, Math.max(0, (chordDurationSec - chordTime) / 0.18));

    // 1. Lush Stereo Harmonic Pad (detuned sine + warm 2nd harmonic)
    const breathe = 0.78 + 0.22 * Math.sin(2 * Math.PI * 0.25 * t);
    let padL = 0;
    let padR = 0;
    for (let n = 0; n < freqs.length; n++) {
      const f = freqs[n];
      const fL = f * (1 - 0.0028 * (n % 2 === 0 ? 1 : -1));
      const fR = f * (1 + 0.0028 * (n % 2 === 0 ? 1 : -1));
      padL += Math.sin(2 * Math.PI * fL * t) * 0.72 + Math.sin(2 * Math.PI * fL * 2 * t) * 0.18 * profile.padWarmth;
      padR += Math.sin(2 * Math.PI * fR * t) * 0.72 + Math.sin(2 * Math.PI * fR * 2 * t) * 0.18 * profile.padWarmth;
    }
    const padGain = 0.115 * chordEnv * breathe;
    padL *= padGain;
    padR *= padGain;

    // 2. Warm Bass Line (root note + gentle octave pulse on beat)
    const bassF = bassFreqs[chordIdx];
    const beatPhase = (t % beatSec) / beatSec;
    const bassPulse = 0.65 + 0.35 * Math.exp(-beatPhase * 4.5);
    const bassSample =
      (Math.sin(2 * Math.PI * bassF * t) * 0.82 + Math.sin(2 * Math.PI * bassF * 2 * t) * 0.18) *
      0.21 *
      chordEnv *
      bassPulse;

    // 3. Chord-Synced Arpeggio Melody with Stereo Ping-Pong Delay
    const stepIndex = Math.floor(t / stepSec);
    const stepTime = t - stepIndex * stepSec;
    const patternNoteIdx = profile.arpPattern[stepIndex % profile.arpPattern.length] % freqs.length;
    const arpFreq = freqs[patternNoteIdx] * 2; // One octave above pad
    const arpEnv = Math.min(1, stepTime / 0.012) * Math.exp(-stepTime * 7.2);
    const arpRaw =
      (Math.sin(2 * Math.PI * arpFreq * t) * 0.72 +
        Math.sin(2 * Math.PI * arpFreq * 2 * t) * 0.2 +
        Math.sin(2 * Math.PI * arpFreq * 3 * t) * 0.08) *
      0.16 *
      arpEnv;

    const pan = stepIndex % 2 === 0 ? 0.35 : 0.65;
    const arpDryL = arpRaw * (1 - pan * 0.45);
    const arpDryR = arpRaw * (0.55 + pan * 0.45);

    const echoL = delayL[delayIdx] * 0.36;
    const echoR = delayR[delayIdx] * 0.36;
    delayL[delayIdx] = arpDryR + echoR * 0.45;
    delayR[delayIdx] = arpDryL + echoL * 0.45;
    delayIdx = (delayIdx + 1) % delaySamples;

    // 4. Subtle Mood-Matched Percussion (Kick, Snare/Rim, Hi-Hat)
    let percL = 0;
    let percR = 0;
    if (profile.percussionIntensity > 0) {
      const barBeat = Math.floor(t / beatSec) % 4;
      const beatTime = t - Math.floor(t / beatSec) * beatSec;

      // Kick on beats 0 and 2 (or four-on-the-floor when high intensity)
      if (barBeat === 0 || barBeat === 2 || (profile.percussionIntensity > 0.75 && (barBeat === 1 || barBeat === 3))) {
        if (beatTime < 0.16) {
          const kickEnv = Math.exp(-beatTime * 26);
          const kickFreq = 46 + 98 * Math.exp(-beatTime * 38);
          const kick = Math.sin(2 * Math.PI * kickFreq * beatTime) * kickEnv * 0.28 * profile.percussionIntensity;
          percL += kick;
          percR += kick;
        }
      }

      // Soft snare/brush on beats 1 and 3
      if ((barBeat === 1 || barBeat === 3) && beatTime < 0.11) {
        const snareEnv = Math.exp(-beatTime * 34);
        const snare = (nextNoise() * 0.75 + Math.sin(2 * Math.PI * 195 * beatTime) * 0.25) * snareEnv * 0.11 * profile.percussionIntensity;
        percL += snare * 0.95;
        percR += snare * 1.05;
      }

      // Crisp subtle 8th-note hi-hat shimmer
      if (stepTime < 0.045) {
        const hatEnv = Math.exp(-stepTime * 85);
        const hat = nextNoise() * hatEnv * 0.045 * profile.percussionIntensity;
        percL += hat * (stepIndex % 2 === 0 ? 1.1 : 0.8);
        percR += hat * (stepIndex % 2 === 0 ? 0.8 : 1.1);
      }
    }

    // Master fade-in (0.5s) and smooth fade-out (1.2s)
    const masterEnv =
      Math.min(1, t / 0.5) * Math.min(1, Math.max(0, (durationSeconds - t) / 1.2));

    // Soft tanh mastering limiter
    const mixL = (padL + bassSample + arpDryL + echoL + percL) * masterEnv;
    const mixR = (padR + bassSample + arpDryR + echoR + percR) * masterEnv;
    left[i] = Math.tanh(mixL * 1.15);
    right[i] = Math.tanh(mixR * 1.15);
  }

  const dataByteLength = totalSamples * numChannels * (bitsPerSample / 8);
  const wavBuffer = Buffer.alloc(44 + dataByteLength);

  // RIFF / WAVE PCM header
  wavBuffer.write('RIFF', 0, 'ascii');
  wavBuffer.writeUInt32LE(36 + dataByteLength, 4);
  wavBuffer.write('WAVE', 8, 'ascii');
  wavBuffer.write('fmt ', 12, 'ascii');
  wavBuffer.writeUInt32LE(16, 16); // PCM chunk size
  wavBuffer.writeUInt16LE(1, 20); // AudioFormat = PCM
  wavBuffer.writeUInt16LE(numChannels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28); // ByteRate
  wavBuffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32); // BlockAlign
  wavBuffer.writeUInt16LE(bitsPerSample, 34);
  wavBuffer.write('data', 36, 'ascii');
  wavBuffer.writeUInt32LE(dataByteLength, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const sL = Math.max(-1, Math.min(1, left[i]));
    const sR = Math.max(-1, Math.min(1, right[i]));
    wavBuffer.writeInt16LE(Math.round(sL * 32767), offset);
    wavBuffer.writeInt16LE(Math.round(sR * 32767), offset + 2);
    offset += 4;
  }

  return {
    base64Data: wavBuffer.toString('base64'),
    mimeType: 'audio/wav',
    durationSeconds,
    fileSizeBytes: wavBuffer.length,
    bpm: profile.bpm,
    keyLabel: profile.keyLabel,
    styleProfile: profile.name,
  };
}
