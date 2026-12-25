/**
 * RAVION Client-Side Canvas + MediaRecorder WebM Renderer
 *
 * Used automatically whenever the server does not have an `ffmpeg` binary available
 * (`FFMPEG_UNAVAILABLE` / `CLIENT_RENDER_REQUIRED`). Renders the server-provided
 * keyframe image(s) + motion recipe (`zoom`, `pan`, `crossfade`, `durationMs`)
 * onto an offscreen `<canvas>` and records a playable `video/webm` Blob via `MediaRecorder`.
 */
import type { ClientVideoRenderRecipe } from '../packages/capabilities/types.ts';

export interface ClientWebmRenderResult {
  blob: Blob;
  dataUrl: string;
  mimeType: 'video/webm';
  fileSizeBytes: number;
  durationSeconds: number;
}

export function pickSupportedWebmMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return null;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode keyframe image for browser WebM render.'));
    img.src = dataUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not encode rendered WebM blob as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read rendered WebM blob.'));
    reader.readAsDataURL(blob);
  });
}

function drawCoverKeyframe(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  canvasW: number,
  canvasH: number,
  zoom: number,
  panXFrac: number,
  panYFrac: number
): void {
  const imgW = img.naturalWidth || img.width || canvasW;
  const imgH = img.naturalHeight || img.height || canvasH;
  const coverScale = Math.max(canvasW / imgW, canvasH / imgH) * Math.max(1, zoom);
  const drawW = imgW * coverScale;
  const drawH = imgH * coverScale;

  const maxOffsetX = Math.max(0, (drawW - canvasW) / 2);
  const maxOffsetY = Math.max(0, (drawH - canvasH) / 2);
  const offsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, panXFrac * canvasW));
  const offsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, panYFrac * canvasH));

  const dx = (canvasW - drawW) / 2 + offsetX;
  const dy = (canvasH - drawH) / 2 + offsetY;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

/**
 * Renders a `ClientVideoRenderRecipe` into a playable WebM video directly in the browser
 * using an offscreen `<canvas>` and `MediaRecorder`.
 */
export async function renderRecipeToWebmInBrowser(
  recipe: ClientVideoRenderRecipe,
  onProgress?: (percent: number) => void
): Promise<ClientWebmRenderResult> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Browser Canvas/MediaRecorder video rendering is unavailable in this environment.');
  }
  if (!recipe.keyframes || recipe.keyframes.length === 0) {
    throw new Error('No keyframe images were provided for browser WebM rendering.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = recipe.width || 640;
  canvas.height = recipe.height || 360;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas 2D captureStream is not supported by this browser.');
  }

  const supportedMime = pickSupportedWebmMimeType();
  const images = await Promise.all(recipe.keyframes.map((kf) => loadImage(kf.dataUrl)));

  const fps = Math.max(15, Math.min(30, recipe.fps || 24));
  const durationMs = Math.max(3000, Math.min(10000, recipe.durationMs || 6000));
  const stream = canvas.captureStream(fps);
  const recorder = supportedMime
    ? new MediaRecorder(stream, { mimeType: supportedMime, videoBitsPerSecond: 1_200_000 })
    : new MediaRecorder(stream);

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const webmBlob = new Blob(chunks, { type: 'video/webm' });
      if (webmBlob.size === 0) {
        reject(new Error('Browser MediaRecorder produced an empty WebM video.'));
        return;
      }
      resolve(webmBlob);
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('Browser MediaRecorder encountered an error while encoding WebM.'));
    };
  });

  const { zoom, pan, crossfade, crossfadeMs, lightingPulse } = recipe.motion;
  const hasTwoFrames = images.length >= 2 && crossfade;
  const switchStart = hasTwoFrames ? Math.max(0.25, 0.56 - crossfadeMs / durationMs) : 1;
  const switchEnd = hasTwoFrames ? Math.min(0.95, 0.56) : 1;

  // Precompute subtle cinematic vignette gradient
  const vignette = ctx.createRadialGradient(
    canvas.width / 2,
    canvas.height / 2,
    Math.min(canvas.width, canvas.height) * 0.35,
    canvas.width / 2,
    canvas.height / 2,
    Math.max(canvas.width, canvas.height) * 0.72
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.42)');

  const drawFrameAt = (elapsedMs: number) => {
    const p = Math.max(0, Math.min(1, elapsedMs / durationMs));
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#040812';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const curZoom = zoom.from + (zoom.to - zoom.from) * p;
    const curPanX = pan.startX + (pan.endX - pan.startX) * p;
    const curPanY = pan.startY + (pan.endY - pan.startY) * p;

    if (!hasTwoFrames) {
      drawCoverKeyframe(ctx, images[0], canvas.width, canvas.height, curZoom, curPanX, curPanY);
    } else if (p < switchStart) {
      drawCoverKeyframe(ctx, images[0], canvas.width, canvas.height, curZoom, curPanX, curPanY);
    } else if (p < switchEnd) {
      const blend = (p - switchStart) / Math.max(0.01, switchEnd - switchStart);
      drawCoverKeyframe(ctx, images[0], canvas.width, canvas.height, curZoom, curPanX, curPanY);
      ctx.globalAlpha = blend;
      const revZoom = zoom.to - (zoom.to - zoom.from) * ((p - switchStart) / Math.max(0.05, 1 - switchStart));
      drawCoverKeyframe(ctx, images[1], canvas.width, canvas.height, revZoom, -curPanX, -curPanY);
      ctx.globalAlpha = 1;
    } else {
      const p2 = (p - switchStart) / Math.max(0.05, 1 - switchStart);
      const revZoom = zoom.to - (zoom.to - zoom.from) * p2;
      drawCoverKeyframe(ctx, images[1], canvas.width, canvas.height, revZoom, -curPanX, -curPanY);
    }

    // Subtle breathing lighting pulse
    if (lightingPulse) {
      const pulse = 0.045 * Math.sin((elapsedMs / 1000) * ((2 * Math.PI) / 3.0));
      if (pulse > 0) {
        ctx.fillStyle = `rgba(180, 240, 255, ${pulse.toFixed(3)})`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    }

    // Cinematic vignette
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Explicit caption overlay ONLY when explicitly provided and permitted by caption guard
    if (recipe.captionOverlay && recipe.captionOverlay.trim()) {
      const barH = 44;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(0, canvas.height - barH, canvas.width, barH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.font = '600 15px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(recipe.captionOverlay.trim(), canvas.width / 2, canvas.height - barH / 2);
    }

    // Smooth fade-in and fade-out
    const fadeInMs = 380;
    const fadeOutMs = 520;
    if (elapsedMs < fadeInMs) {
      ctx.fillStyle = `rgba(0, 0, 0, ${(1 - elapsedMs / fadeInMs).toFixed(3)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (elapsedMs > durationMs - fadeOutMs) {
      const fadeOutAlpha = (elapsedMs - (durationMs - fadeOutMs)) / fadeOutMs;
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, fadeOutAlpha).toFixed(3)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.restore();
  };

  drawFrameAt(0);
  recorder.start(250);
  const startTime = performance.now();

  await new Promise<void>((resolve) => {
    const step = (now: number) => {
      const elapsed = now - startTime;
      drawFrameAt(elapsed);
      if (onProgress) {
        onProgress(Math.min(98, Math.round((elapsed / durationMs) * 100)));
      }
      if (elapsed >= durationMs) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }

  const blob = await stopPromise;
  const dataUrl = await blobToDataUrl(blob);
  onProgress?.(100);

  return {
    blob,
    dataUrl,
    mimeType: 'video/webm',
    fileSizeBytes: blob.size,
    durationSeconds: Math.max(1, Math.round(durationMs / 1000)),
  };
}
