/**
 * RAVION Multimodal Adapter — Google Services Adapter (Server-Side Only)
 *
 * STRICT INVARIANTS:
 * 1. Zero vendor SDK types (@google/genai) leak into RAVION core contracts or UI.
 * 2. All SDK calls reside exclusively on the server side behind normalized capability interfaces.
 * 3. Current frontier model routing with graceful automatic fallbacks (never retired Imagen 4 / Veo IDs):
 *    - Image Gen / Edit: gemini-nano-banana-2.1 -> gemini-3.1-flash-lite-image -> gemini-nano-banana-3 -> gemini-3-pro-image
 *    - Video Gen / Image Animation: gemini-omni-1.1-flash -> gemini-omni-1.2-flash (via Interactions API)
 *    - Music Gen: lyria-3.5 -> lyria-3-clip-preview -> lyria-3-pro-preview (via streaming generateContentStream)
 *    - Audio Transcription: gemini-3.5-transcribe -> gemini-4-hydrogen
 *    - Web Search Grounding: gemini-4-hydrogen -> fast text fallback (with googleSearch tool)
 * 4. Clear, actionable errors surfaced whenever quota, permission, missing key, or model availability blocks output.
 */
import { GoogleGenAI, GenerateVideosOperation } from '@google/genai';
import {
  CLOUDFLARE_FLUX_EDIT_MODEL,
  CLOUDFLARE_FLUX_MODEL,
  CLOUDFLARE_WORKERS_AI_PROVIDER,
  getCloudflareWorkersAiCredentials,
  getGeminiApiKey,
  getServerConfig,
} from '../../../server/config.ts';
import { buildRavionVoiceTurnSystemInstruction } from '../../../shared/ravionPersonaPrompt.ts';
import {
  AudioTranscriptionRequest,
  CapabilityStatus,
  IImageAnimationCapability,
  IImageEditingCapability,
  IImageGenerationCapability,
  IMusicGenerationCapability,
  IAudioTranscriptionCapability,
  IVideoGenerationCapability,
  IVoiceConversationCapability,
  IWebSearchCapability,
  ImageAnimationRequest,
  ImageEditingRequest,
  ImageGenerationRequest,
  MediaAsset,
  MusicGenerationRequest,
  NormalizedTranscript,
  NormalizedWebSearchResults,
  VideoGenerationRequest,
  VoiceTurnRequest,
  VoiceTurnResponse,
  WebSearchRequest,
  AsyncJob,
} from '../types.ts';
import { mediaAssetStore } from '../mediaStore.ts';
import { asyncJobManager } from '../asyncJobManager.ts';
import { freeMediaQuotaStore, FREE_DAILY_MEDIA_LIMIT } from '../freeMediaQuotaStore.ts';
import {
  buildClientAnimationRenderRecipe,
  buildClientVideoRenderRecipe,
  isFfmpegUnavailableError,
  renderAnimatedImageWebm,
  renderCinematicVideoWebm,
  synthesizeHarmonicMusicWav,
} from '../freeStudioEngines.ts';

const RETIRED_IMAGE_PATTERN = /^imagen-4/i;
const RETIRED_VIDEO_PATTERN = /^veo-/i;

export const FREE_GROUNDED_SEARCH_MODEL = 'gemini-2.5-flash';

function dedupeModels(models: Array<string | undefined | null>, excludePattern?: RegExp): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of models) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) continue;
    if (excludePattern && excludePattern.test(trimmed)) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function stripDataUrl(input?: string, fallbackMime = 'image/png'): { data: string; mimeType: string } | null {
  if (!input || !input.trim()) return null;
  const trimmed = input.trim();
  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1] || fallbackMime, data: match[2].trim() };
  }
  return { mimeType: fallbackMime, data: trimmed };
}

function extractRawErrorInfo(err: unknown): { status?: number; code?: string; message: string } {
  if (!err) return { message: 'Unknown error' };
  const anyErr = err as Record<string, unknown>;
  let status =
    typeof anyErr.status === 'number'
      ? anyErr.status
      : typeof anyErr.statusCode === 'number'
      ? anyErr.statusCode
      : undefined;
  let code = typeof anyErr.code === 'string' ? anyErr.code : undefined;
  let message =
    err instanceof Error
      ? err.message
      : typeof anyErr.message === 'string'
      ? anyErr.message
      : String(err);

  // Unwrap structured JSON error bodies from @google/genai ApiError when present
  const trimmed = message.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: unknown; status?: unknown; message?: unknown };
      };
      if (parsed?.error && typeof parsed.error === 'object') {
        if (typeof parsed.error.code === 'number' && status === undefined) {
          status = parsed.error.code;
        }
        if (typeof parsed.error.status === 'string' && !code) {
          code = parsed.error.status;
        }
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          message = parsed.error.message.trim();
        }
      }
    } catch {
      // Keep original message if not valid JSON
    }
  }

  return { status, code, message };
}

function detectImageMimeFromBytes(bytes: Uint8Array, fallback = 'image/jpeg'): string {
  if (bytes.length >= 4) {
    // PNG: 89 50 4E 47
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF: 47 49 46 38
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return 'image/gif';
    }
    // WEBP: RIFF....WEBP
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  return fallback;
}

function detectImageMimeFromBase64(base64Data: string, fallback = 'image/jpeg'): string {
  try {
    const sample = Buffer.from(base64Data.slice(0, 32), 'base64');
    return detectImageMimeFromBytes(sample, fallback);
  } catch {
    return fallback;
  }
}

export function isGeminiQuotaExhaustedError(err: unknown): boolean {
  if (err instanceof MultimodalCapabilityError) {
    if (err.code === 'QUOTA_EXCEEDED' || err.statusCode === 429) {
      return true;
    }
  }
  const { status, code, message } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${message}`.toLowerCase();
  return (
    status === 429 ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota') ||
    combined.includes('rate limit') ||
    combined.includes('free_tier') ||
    combined.includes('free-tier') ||
    combined.includes('free tier') ||
    /\blimit[:\s]+0\b/.test(combined) ||
    /\b0\s+free[\s-]*tier\b/.test(combined)
  );
}

function isCloudflareNeuronLimitError(status: number, bodyText: string): boolean {
  const lower = bodyText.toLowerCase();
  return (
    status === 429 ||
    lower.includes('neuron') ||
    lower.includes('daily free allocation') ||
    lower.includes('daily limit') ||
    lower.includes('10,000') ||
    lower.includes('10000') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('free tier') ||
    lower.includes('exceeded')
  );
}

export function isTierUpgradeRequiredError(err: unknown): boolean {
  if (isGeminiQuotaExhaustedError(err)) return true;

  // Inspect the underlying API error message when wrapped in MultimodalCapabilityError
  // so generic 403/400/500 errors are never misclassified due to wrapper phrasing.
  if (err instanceof MultimodalCapabilityError) {
    const rawLower = (err.rawMessage || '').toLowerCase();
    if (!rawLower) return false;
    return (
      rawLower.includes('resource_exhausted') ||
      rawLower.includes('quota') ||
      rawLower.includes('free_tier') ||
      rawLower.includes('free-tier') ||
      rawLower.includes('free tier') ||
      /\blimit[:\s]+0\b/.test(rawLower) ||
      /\b0\s+free[\s-]*tier\b/.test(rawLower) ||
      rawLower.includes('paid tier') ||
      rawLower.includes('pay-as-you-go') ||
      rawLower.includes('not available on the free tier') ||
      rawLower.includes('requires a paid') ||
      rawLower.includes('requires billing') ||
      rawLower.includes('enable billing') ||
      rawLower.includes('billing account') ||
      rawLower.includes('billing must be enabled')
    );
  }

  const { status, code, message } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${message}`.toLowerCase();
  return (
    combined.includes('paid tier') ||
    combined.includes('pay-as-you-go') ||
    combined.includes('not available on the free tier') ||
    combined.includes('requires a paid') ||
    combined.includes('requires billing') ||
    combined.includes('enable billing') ||
    combined.includes('billing account') ||
    combined.includes('billing must be enabled')
  );
}

export function isSearchGroundingTierRejectionError(err: unknown): boolean {
  if (isTierUpgradeRequiredError(err)) return true;
  if (err instanceof MultimodalCapabilityError && err.statusCode === 403) {
    return true;
  }
  const { status, code, message } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${message}`.toLowerCase();
  return (
    status === 400 ||
    status === 403 ||
    combined.includes('googlesearch') ||
    combined.includes('google_search') ||
    combined.includes('grounding') ||
    combined.includes('search tool') ||
    combined.includes('tool is not supported') ||
    combined.includes('tools are not supported') ||
    combined.includes('unsupported tool') ||
    combined.includes('failed_precondition')
  );
}

export function isOmniVideoTierGatedError(err: unknown): boolean {
  const rawMessage =
    err instanceof MultimodalCapabilityError
      ? err.rawMessage || err.message || ''
      : extractRawErrorInfo(err).message;
  const rawLower = rawMessage.toLowerCase();

  // Never mask explicit API key / IP allowlist / referrer misconfiguration as a free-tier quota limit
  if (
    rawLower.includes('api_key_invalid') ||
    rawLower.includes('api key not valid') ||
    rawLower.includes('restricted by ip') ||
    rawLower.includes('ip allowlist') ||
    rawLower.includes('referer') ||
    rawLower.includes('referrer')
  ) {
    return false;
  }

  if (isTierUpgradeRequiredError(err)) return true;

  if (err instanceof MultimodalCapabilityError) {
    if (
      err.statusCode === 404 ||
      err.statusCode === 403 ||
      err.statusCode === 429 ||
      err.code === 'MODEL_UNAVAILABLE' ||
      err.code === 'PERMISSION_DENIED' ||
      err.code === 'QUOTA_EXCEEDED'
    ) {
      return true;
    }
  }

  const { status, code } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${rawLower}`;
  return (
    status === 404 ||
    status === 403 ||
    status === 429 ||
    combined.includes('not_found') ||
    combined.includes('not found') ||
    combined.includes('model unavailable') ||
    combined.includes('not supported') ||
    combined.includes('permission_denied')
  );
}

function buildTierUpgradeMessage(
  capabilityLabel: string,
  models: string[],
  freeDailyLimitExhausted = false
): string {
  const modelList = models.length > 0 ? models.join(' / ') : 'requested model';
  if (freeDailyLimitExhausted) {
    return `${capabilityLabel} (${modelList}) has 0 free-tier Gemini quota, and you have used all ${FREE_DAILY_MEDIA_LIMIT}/${FREE_DAILY_MEDIA_LIMIT} Free Studio daily credits (resets at 00:00 UTC). Click View Tier Limits to upgrade for unlimited Pro generations.`;
  }
  const isVideoCapability =
    capabilityLabel.toLowerCase().includes('video') ||
    capabilityLabel.toLowerCase().includes('animation');
  if (isVideoCapability) {
    return `${capabilityLabel} (${modelList}) requires a paid Gemini tier — Free tier has 0 free-tier quota for video models. Enable pay-as-you-go billing on your Gemini API project (or click View Tier Limits) to unlock Video Generation and Image Animation.`;
  }
  return `${capabilityLabel} (${modelList}) has 0 free-tier quota on your current Gemini API key. Enable pay-as-you-go billing on your Gemini API project (or upgrade to RAVION Pro) to unlock async Video, Animation, and Music synthesis.`;
}

export function resolveCloudflareFluxDimensions(aspectRatio?: string): {
  width: number;
  height: number;
} {
  switch ((aspectRatio || '1:1').trim()) {
    case '16:9':
      return { width: 1024, height: 576 };
    case '9:16':
      return { width: 576, height: 1024 };
    case '1:1':
    default:
      return { width: 1024, height: 1024 };
  }
}

/**
 * Safely preserves 16:9 / 9:16 framing intent in the prompt for Cloudflare
 * `@cf/black-forest-labs/flux-1-schnell`, whose schema rejects root `width`/`height` keys.
 */
export function applyCloudflareFluxFramingHint(prompt: string, aspectRatio?: string): string {
  const trimmed = (prompt || '').trim();
  if (!trimmed) return '';
  const ratio = (aspectRatio || '1:1').trim();
  if (ratio === '16:9') {
    return `${trimmed}, wide 16:9 landscape framing`;
  }
  if (ratio === '9:16') {
    return `${trimmed}, vertical 9:16 portrait framing`;
  }
  return trimmed;
}

function isFallbackEligibleError(err: unknown): boolean {
  const { status, code, message } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${message}`.toLowerCase();
  return (
    status === 404 ||
    status === 429 ||
    status === 503 ||
    combined.includes('not_found') ||
    combined.includes('not found') ||
    combined.includes('does not exist') ||
    combined.includes('not supported') ||
    combined.includes('deprecated') ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota') ||
    combined.includes('rate limit') ||
    combined.includes('free_tier') ||
    combined.includes('free-tier') ||
    /\blimit[:\s]+0\b/.test(combined) ||
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('capacity')
  );
}

export class MultimodalCapabilityError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly rawMessage?: string;

  constructor(
    message: string,
    code: string,
    statusCode: number,
    retryable = false,
    rawMessage?: string
  ) {
    super(message);
    this.name = 'MultimodalCapabilityError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.rawMessage = rawMessage;
  }
}

export function formatMultimodalError(
  err: unknown,
  capabilityLabel: string,
  attemptedModels: string[]
): MultimodalCapabilityError {
  if (err instanceof MultimodalCapabilityError) return err;

  const { status, code, message } = extractRawErrorInfo(err);
  const combined = `${status || ''} ${code || ''} ${message}`.toLowerCase();
  const modelsText = attemptedModels.length > 0 ? attemptedModels.join(' → ') : 'configured model';

  if (
    combined.includes('gemini_api_key') &&
    (combined.includes('not configured') || combined.includes('missing'))
  ) {
    return new MultimodalCapabilityError(
      `GEMINI_API_KEY is not configured on the server for ${capabilityLabel}. Add a valid key in the server environment to run live models.`,
      'MISSING_API_KEY',
      503,
      false,
      message
    );
  }

  if (
    status === 429 ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota') ||
    combined.includes('rate limit')
  ) {
    return new MultimodalCapabilityError(
      `Quota or rate limit reached for ${capabilityLabel} (tried: ${modelsText}). Wait briefly and retry, or check your Gemini API billing and quota tier.`,
      'QUOTA_EXCEEDED',
      429,
      true,
      message
    );
  }

  if (
    status === 403 ||
    combined.includes('permission_denied') ||
    combined.includes('api_key_invalid') ||
    combined.includes('api key not valid') ||
    combined.includes('unauthenticated') ||
    combined.includes('billing')
  ) {
    const exactDetail = message && message.trim() ? `: ${message.trim()}` : '';
    return new MultimodalCapabilityError(
      `Permission or billing tier blocked ${capabilityLabel} (tried: ${modelsText})${exactDetail}. Verify server GEMINI_API_KEY permissions and enabled billing tier.`,
      'PERMISSION_DENIED',
      403,
      false,
      message
    );
  }

  if (
    status === 404 ||
    combined.includes('not_found') ||
    combined.includes('not found') ||
    combined.includes('not supported') ||
    combined.includes('deprecated')
  ) {
    return new MultimodalCapabilityError(
      `Model unavailable for ${capabilityLabel} (tried: ${modelsText}). None of the configured or fallback models are currently enabled for this key or region.`,
      'MODEL_UNAVAILABLE',
      503,
      true,
      message
    );
  }

  if (status === 400 || combined.includes('invalid_argument')) {
    return new MultimodalCapabilityError(
      `Invalid input for ${capabilityLabel}: ${message}`,
      'INVALID_INPUT',
      400,
      false,
      message
    );
  }

  if (status === 503 || combined.includes('unavailable') || combined.includes('overloaded')) {
    return new MultimodalCapabilityError(
      `${capabilityLabel} is temporarily overloaded (${modelsText}). Please retry in a few seconds.`,
      'SERVICE_UNAVAILABLE',
      503,
      true,
      message
    );
  }

  if (typeof status === 'number' && status >= 500) {
    return new MultimodalCapabilityError(
      `${capabilityLabel} failed (${modelsText}): ${message}`,
      'UPSTREAM_SERVER_ERROR',
      status,
      true,
      message
    );
  }

  return new MultimodalCapabilityError(
    `${capabilityLabel} failed (${modelsText}): ${message}`,
    'MULTIMODAL_ERROR',
    502,
    true,
    message
  );
}

/**
 * Builds the Interactions API request body for Omni Flash video & animation jobs.
 * Explicitly omits `response_format` so the endpoint never triggers
 * `400 Invalid input at 'response_format'`.
 */
export function buildOmniVideoInteractionRequest(params: {
  model: string;
  input: unknown;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
  resolution?: '720p' | '1080p';
}): {
  model: string;
  input: unknown;
  background: false;
  store: false;
  stream: false;
} {
  const clampedDuration = Math.max(4, Math.min(10, Math.round(params.durationSeconds || 6)));
  const aspectRatio = params.aspectRatio || '16:9';
  const resolution = params.resolution === '1080p' ? '1080p' : '720p';
  const framingNote = `${aspectRatio} aspect ratio, ${clampedDuration}s, ${resolution}`;

  let normalizedInput: unknown = params.input;
  if (typeof params.input === 'string') {
    const trimmed = params.input.trim();
    normalizedInput = trimmed.includes(aspectRatio) ? trimmed : `${trimmed} (${framingNote})`;
  } else if (Array.isArray(params.input)) {
    normalizedInput = params.input.map((part) => {
      if (part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text') {
        const textPart = part as { type: 'text'; text?: string };
        const base = (textPart.text || '').trim();
        return {
          ...textPart,
          text: base.includes(aspectRatio) ? base : `${base} (${framingNote})`,
        };
      }
      return part;
    });
  }

  return {
    model: params.model,
    input: normalizedInput,
    background: false,
    store: false,
    stream: false,
  };
}

function parseTimestampedTranscript(rawText: string): {
  cleanText: string;
  segments: Array<{ startMs: number; endMs: number; text: string }>;
  estimatedDurationSeconds: number;
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: Array<{ startMs: number; text: string }> = [];
  const lineRegex = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*[-–—:]?\s*(.+)$/;

  for (const line of lines) {
    const match = line.match(lineRegex);
    if (match) {
      let totalSeconds = 0;
      if (match[3] !== undefined) {
        totalSeconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      } else {
        totalSeconds = Number(match[1]) * 60 + Number(match[2]);
      }
      const spoken = match[4].trim();
      if (spoken) {
        parsed.push({ startMs: totalSeconds * 1000, text: spoken });
      }
    }
  }

  if (parsed.length === 0) {
    const cleaned = rawText.trim();
    if (!cleaned) {
      return { cleanText: '', segments: [], estimatedDurationSeconds: 0 };
    }
    return {
      cleanText: cleaned,
      segments: [{ startMs: 0, endMs: 5000, text: cleaned }],
      estimatedDurationSeconds: 5,
    };
  }

  const segments = parsed.map((seg, idx) => {
    const nextStart = parsed[idx + 1]?.startMs;
    const endMs =
      typeof nextStart === 'number' && nextStart > seg.startMs
        ? nextStart
        : seg.startMs + Math.max(2500, Math.min(12000, seg.text.length * 65));
    return {
      startMs: seg.startMs,
      endMs,
      text: seg.text,
    };
  });

  const cleanText = segments.map((s) => s.text).join(' ').trim();
  const lastEnd = segments[segments.length - 1]?.endMs || 5000;
  return {
    cleanText,
    segments,
    estimatedDurationSeconds: Math.max(1, Math.round((lastEnd / 1000) * 10) / 10),
  };
}

function safeHostname(uri: string): string {
  try {
    return new URL(uri).hostname;
  } catch {
    return 'search-grounding.google';
  }
}

export class GoogleMultimodalAdapter
  implements
    IImageGenerationCapability,
    IImageEditingCapability,
    IVideoGenerationCapability,
    IImageAnimationCapability,
    IMusicGenerationCapability,
    IVoiceConversationCapability,
    IAudioTranscriptionCapability,
    IWebSearchCapability
{
  readonly id = 'google.multimodal.provider';
  readonly name = 'Google Multimodal Frontier Adapter';
  readonly description =
    'Server-side adapter for Google multimodal models (Nano Banana 2.1, Omni Flash Video, Lyria 3.5, Transcribe, Search Grounding).';
  readonly permissionScope = 'media.generate.image';
  readonly approvalPolicy = 'AUTOMATIC';
  readonly supportedInputs = ['text/prompt', 'image/*', 'audio/*'];
  readonly supportedOutputs = ['image/png', 'video/mp4', 'audio/mpeg', 'json/grounding'];
  readonly timeoutMs = 300000;
  readonly limits = { maxPromptLength: 2000, maxDurationSeconds: 60 };

  private client: GoogleGenAI | null = null;
  private customClient: GoogleGenAI | null = null;
  private customFetch: typeof fetch | null = null;
  private pollIntervalMs = 8000;
  private maxPolls = 60;

  constructor() {
    this.initClient();
  }

  private getFastTextModel(): string {
    return getServerConfig().geminiMultimodalFastModel.trim();
  }

  private getImageModelChain(): string[] {
    return dedupeModels([...getServerConfig().geminiImageModels], RETIRED_IMAGE_PATTERN);
  }

  private getVideoModelChain(): string[] {
    return dedupeModels([...getServerConfig().geminiVideoModels], RETIRED_VIDEO_PATTERN);
  }

  private getMusicModelChain(): string[] {
    return dedupeModels([...getServerConfig().geminiMusicModels]);
  }

  private getTtsModel(): string {
    return getServerConfig().geminiTtsModel.trim();
  }

  private getTranscribeModelChain(): string[] {
    return dedupeModels([...getServerConfig().geminiTranscribeModels, this.getFastTextModel()]);
  }

  private getSearchModelChain(): string[] {
    return dedupeModels([...getServerConfig().geminiSearchModels, this.getFastTextModel()]);
  }

  /**
   * Optional test/runtime hooks for injecting a stub client, stub fetch, or overriding poll timings.
   */
  setCustomClient(client: GoogleGenAI | Record<string, any> | null): void {
    this.customClient = client as GoogleGenAI | null;
  }

  setCustomFetch(fetchFn: typeof fetch | null): void {
    this.customFetch = fetchFn;
  }

  setPollConfig(config: { pollIntervalMs?: number; maxPolls?: number }): void {
    if (typeof config.pollIntervalMs === 'number' && config.pollIntervalMs >= 1) {
      this.pollIntervalMs = config.pollIntervalMs;
    }
    if (typeof config.maxPolls === 'number' && config.maxPolls >= 1) {
      this.maxPolls = config.maxPolls;
    }
  }

  private getEffectiveApiKey(): string | undefined {
    return getGeminiApiKey();
  }

  private initClient(): void {
    const apiKey = this.getEffectiveApiKey();
    if (apiKey) {
      this.client = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    } else {
      this.client = null;
    }
  }

  isAvailable(): boolean {
    return Boolean(this.customClient || this.getEffectiveApiKey());
  }

  getStatus(): CapabilityStatus {
    return this.isAvailable() ? 'READY' : 'UNAVAILABLE';
  }

  private ensureClient(): GoogleGenAI {
    if (this.customClient) return this.customClient;
    if (!this.client) this.initClient();
    if (!this.client || !this.isAvailable()) {
      throw new MultimodalCapabilityError(
        'Google Multimodal Provider is unavailable: GEMINI_API_KEY is not configured in server environment.',
        'MISSING_API_KEY',
        503,
        false
      );
    }
    return this.client;
  }

  private async runWithModelFallback<T>(
    capabilityLabel: string,
    models: string[],
    executor: (model: string) => Promise<T>
  ): Promise<{ value: T; modelUsed: string }> {
    const attempted: string[] = [];
    let lastError: unknown = null;

    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      attempted.push(model);
      try {
        const value = await executor(model);
        return { value, modelUsed: model };
      } catch (err) {
        lastError = err;
        const hasMore = i < models.length - 1;
        if (hasMore && isFallbackEligibleError(err)) {
          continue;
        }
        throw formatMultimodalError(err, capabilityLabel, attempted);
      }
    }

    throw formatMultimodalError(lastError, capabilityLabel, attempted);
  }

  // ---------------------------------------------------------------------------
  // 1. IMAGE GENERATION (Gemini primary + Cloudflare Workers AI FLUX.1 Schnell fallback)
  // ---------------------------------------------------------------------------
  private async generateImageWithCloudflareFallback(
    prompt: string,
    aspectRatio: string = '1:1'
  ): Promise<{
    base64Data: string;
    mimeType: string;
    provider: string;
    model: string;
    width: number;
    height: number;
  }> {
    const creds = getCloudflareWorkersAiCredentials();
    if (!creds) {
      throw new MultimodalCapabilityError(
        'Cloudflare Workers AI fallback credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN) are not configured on the server.',
        'CLOUDFLARE_NOT_CONFIGURED',
        503,
        false
      );
    }

    const framedPrompt = applyCloudflareFluxFramingHint(prompt, aspectRatio);
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      creds.accountId
    )}/ai/run/${CLOUDFLARE_FLUX_MODEL}`;
    const fetchImpl = this.customFetch || fetch;

    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: framedPrompt, steps: 4 }),
      });
    } catch (networkErr) {
      throw new MultimodalCapabilityError(
        `Cloudflare Workers AI fallback network error: ${(networkErr as Error).message}`,
        'CLOUDFLARE_NETWORK_ERROR',
        502,
        true
      );
    }

    const rawContentType = (response.headers.get('content-type') || '').toLowerCase();

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      if (isCloudflareNeuronLimitError(response.status, errorBody)) {
        throw new MultimodalCapabilityError(
          'Cloudflare Workers AI daily Neuron limit reached (10,000 Neurons/day on Workers Free). Daily quota resets at 00:00 UTC — please try again after 00:00 UTC or check your Gemini/Cloudflare quota.',
          'CLOUDFLARE_NEURON_LIMIT',
          429,
          true
        );
      }

      let cfDetail = errorBody.trim().slice(0, 260);
      try {
        const parsedErr = JSON.parse(errorBody) as {
          errors?: Array<{ message?: string; code?: number }>;
          messages?: Array<{ message?: string }>;
        };
        const firstMsg = parsedErr.errors?.[0]?.message || parsedErr.messages?.[0]?.message;
        if (firstMsg) cfDetail = firstMsg;
      } catch {
        // Keep raw body snippet
      }

      throw new MultimodalCapabilityError(
        `Cloudflare Workers AI fallback (${CLOUDFLARE_FLUX_MODEL}) failed (HTTP ${response.status})${cfDetail ? `: ${cfDetail}` : ''}.`,
        'CLOUDFLARE_FALLBACK_ERROR',
        response.status >= 400 && response.status < 600 ? response.status : 502,
        response.status >= 500
      );
    }

    let base64Data = '';
    let mimeType = 'image/jpeg';

    if (rawContentType.includes('application/json') || rawContentType.includes('+json')) {
      const json = (await response.json()) as {
        success?: boolean;
        errors?: Array<{ message?: string; code?: number }>;
        result?: { image?: string; mime_type?: string; mimeType?: string };
      };

      if (json.success === false) {
        const errText = JSON.stringify(json.errors || json);
        if (isCloudflareNeuronLimitError(response.status, errText)) {
          throw new MultimodalCapabilityError(
            'Cloudflare Workers AI daily Neuron limit reached (10,000 Neurons/day on Workers Free). Daily quota resets at 00:00 UTC — please try again after 00:00 UTC or check your Gemini/Cloudflare quota.',
            'CLOUDFLARE_NEURON_LIMIT',
            429,
            true
          );
        }
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI fallback failed: ${json.errors?.[0]?.message || 'Unsuccessful response.'}`,
          'CLOUDFLARE_FALLBACK_ERROR',
          502,
          true
        );
      }

      const rawImage = typeof json.result?.image === 'string' ? json.result.image.trim() : '';
      if (!rawImage) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_MODEL}) returned an empty image payload.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      const stripped = stripDataUrl(rawImage, json.result?.mimeType || json.result?.mime_type || 'image/jpeg');
      if (!stripped || !stripped.data) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_MODEL}) returned an invalid base64 image payload.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      base64Data = stripped.data;
      mimeType = rawImage.startsWith('data:')
        ? stripped.mimeType
        : detectImageMimeFromBase64(base64Data, json.result?.mimeType || json.result?.mime_type || 'image/jpeg');
    } else {
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_MODEL}) returned an empty binary image response.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      const explicitMime = rawContentType.split(';')[0].trim();
      mimeType = explicitMime.startsWith('image/')
        ? explicitMime
        : detectImageMimeFromBytes(buffer, 'image/jpeg');
      base64Data = buffer.toString('base64');
    }

    return {
      base64Data,
      mimeType,
      provider: CLOUDFLARE_WORKERS_AI_PROVIDER,
      model: CLOUDFLARE_FLUX_MODEL,
      width: 1024,
      height: 1024,
    };
  }

  async generateImage(request: ImageGenerationRequest): Promise<MediaAsset> {
    const ai = this.ensureClient();
    const prompt = (request.prompt || '').trim();
    if (!prompt) {
      throw new MultimodalCapabilityError(
        'A prompt is required for Image Generation.',
        'INVALID_INPUT',
        400,
        false
      );
    }

    const styleHint = request.styleHint?.trim();
    const combinedPrompt = styleHint ? `${prompt}\n\nVisual style direction: ${styleHint}` : prompt;
    const aspectRatio = request.aspectRatio || '1:1';
    const models = this.getImageModelChain();

    let imageResult: { base64Data: string; mimeType: string };
    let providerUsed: string = 'gemini';
    let modelUsed: string;
    let usedCloudflareFallback = false;

    let resolvedDimensions: { width: number; height: number } = {
      width: aspectRatio === '16:9' ? 1280 : aspectRatio === '9:16' ? 720 : 1024,
      height: aspectRatio === '16:9' ? 720 : aspectRatio === '9:16' ? 1280 : 1024,
    };

    try {
      const geminiOutcome = await this.runWithModelFallback(
        'Image Generation',
        models,
        async (model) => {
          const response = await ai.models.generateContent({
            model,
            contents: {
              parts: [{ text: combinedPrompt }],
            },
            config: {
              imageConfig: {
                aspectRatio,
              },
            },
          });

          let base64Data = '';
          let mimeType = 'image/png';
          const parts = response.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if ((part as Record<string, unknown>).thought) continue;
            if (part.inlineData?.data) {
              base64Data = part.inlineData.data;
              mimeType = part.inlineData.mimeType || 'image/png';
              break;
            }
          }

          if (!base64Data) {
            throw new MultimodalCapabilityError(
              `Image model '${model}' completed without returning image data. Try clarifying or simplifying your prompt.`,
              'EMPTY_IMAGE_OUTPUT',
              502,
              true
            );
          }

          return { base64Data, mimeType };
        }
      );

      imageResult = geminiOutcome.value;
      modelUsed = geminiOutcome.modelUsed;
    } catch (geminiErr) {
      if (isGeminiQuotaExhaustedError(geminiErr) && getCloudflareWorkersAiCredentials()) {
        const cfOutcome = await this.generateImageWithCloudflareFallback(
          combinedPrompt,
          aspectRatio
        );
        imageResult = { base64Data: cfOutcome.base64Data, mimeType: cfOutcome.mimeType };
        providerUsed = cfOutcome.provider;
        modelUsed = cfOutcome.model;
        resolvedDimensions = { width: cfOutcome.width, height: cfOutcome.height };
        usedCloudflareFallback = true;
      } else {
        throw geminiErr;
      }
    }

    const assetId = `ast_img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const asset: MediaAsset = {
      assetId,
      ownerId: request.userId,
      workspaceId: request.workspaceId,
      tenantId: request.tenantId,
      type: 'IMAGE',
      title: `Generated: ${prompt.substring(0, 36)}${prompt.length > 36 ? '...' : ''}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: providerUsed,
      provider: providerUsed,
      modelOrService: modelUsed,
      model: modelUsed,
      status: 'READY',
      storageLocation: `data:${imageResult.mimeType};base64,${imageResult.base64Data}`,
      mimeType: imageResult.mimeType,
      dimensions: {
        width: resolvedDimensions.width,
        height: resolvedDimensions.height,
        aspectRatio,
      },
      permissions: 'READ_WRITE',
      metadata: {
        prompt,
        styleHint: styleHint || undefined,
        aspectRatio,
        provider: providerUsed,
        model: modelUsed,
        ...(usedCloudflareFallback
          ? {
              fallback: true,
              fallbackReason: 'gemini_quota_exhausted',
              fallbackLabel: 'Fallback · FLUX.1 Schnell',
            }
          : {}),
      },
      isSimulated: false,
    };

    return mediaAssetStore.saveAsset(asset, request.userId);
  }

  // ---------------------------------------------------------------------------
  // 2. IMAGE EDITING (Gemini primary + Cloudflare Workers AI FLUX.2 Klein 4B fallback)
  // ---------------------------------------------------------------------------
  private async editImageWithCloudflareFallback(params: {
    prompt: string;
    sourceBase64: string;
    sourceMimeType: string;
    referenceBase64?: string;
    referenceMimeType?: string;
    aspectRatio?: string;
  }): Promise<{
    base64Data: string;
    mimeType: string;
    provider: string;
    model: string;
    width: number;
    height: number;
  }> {
    const creds = getCloudflareWorkersAiCredentials();
    if (!creds) {
      throw new MultimodalCapabilityError(
        'Cloudflare Workers AI fallback credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN) are not configured on the server.',
        'CLOUDFLARE_NOT_CONFIGURED',
        503,
        false
      );
    }

    const { width, height } = resolveCloudflareFluxDimensions(params.aspectRatio || '1:1');
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      creds.accountId
    )}/ai/run/${CLOUDFLARE_FLUX_EDIT_MODEL}`;
    const fetchImpl = this.customFetch || fetch;

    const formData = new FormData();
    formData.append('prompt', params.prompt);
    formData.append('width', String(width));
    formData.append('height', String(height));

    const sourceBytes = Buffer.from(params.sourceBase64, 'base64');
    const sourceExt = params.sourceMimeType.includes('jpeg')
      ? 'jpg'
      : params.sourceMimeType.includes('webp')
      ? 'webp'
      : 'png';
    formData.append(
      'input_image_0',
      new Blob([sourceBytes], { type: params.sourceMimeType || 'image/png' }),
      `source.${sourceExt}`
    );

    if (params.referenceBase64) {
      const refBytes = Buffer.from(params.referenceBase64, 'base64');
      const refMime = params.referenceMimeType || 'image/png';
      const refExt = refMime.includes('jpeg') ? 'jpg' : refMime.includes('webp') ? 'webp' : 'png';
      formData.append(
        'input_image_1',
        new Blob([refBytes], { type: refMime }),
        `reference.${refExt}`
      );
    }

    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
        },
        body: formData,
      });
    } catch (networkErr) {
      throw new MultimodalCapabilityError(
        `Cloudflare Workers AI image edit fallback network error: ${(networkErr as Error).message}`,
        'CLOUDFLARE_NETWORK_ERROR',
        502,
        true
      );
    }

    const rawContentType = (response.headers.get('content-type') || '').toLowerCase();

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      if (isCloudflareNeuronLimitError(response.status, errorBody)) {
        throw new MultimodalCapabilityError(
          'Cloudflare Workers AI daily Neuron limit reached (10,000 Neurons/day on Workers Free). Daily quota resets at 00:00 UTC — please try again after 00:00 UTC or check your Gemini/Cloudflare quota.',
          'CLOUDFLARE_NEURON_LIMIT',
          429,
          true
        );
      }

      let cfDetail = errorBody.trim().slice(0, 260);
      try {
        const parsedErr = JSON.parse(errorBody) as {
          errors?: Array<{ message?: string; code?: number }>;
          messages?: Array<{ message?: string }>;
        };
        const firstMsg = parsedErr.errors?.[0]?.message || parsedErr.messages?.[0]?.message;
        if (firstMsg) cfDetail = firstMsg;
      } catch {
        // Keep raw body snippet
      }

      throw new MultimodalCapabilityError(
        `Cloudflare Workers AI image edit fallback (${CLOUDFLARE_FLUX_EDIT_MODEL}) failed (HTTP ${response.status})${cfDetail ? `: ${cfDetail}` : ''}.`,
        'CLOUDFLARE_FALLBACK_ERROR',
        response.status >= 400 && response.status < 600 ? response.status : 502,
        response.status >= 500
      );
    }

    let base64Data = '';
    let mimeType = 'image/jpeg';

    if (rawContentType.includes('application/json') || rawContentType.includes('+json')) {
      const json = (await response.json()) as {
        success?: boolean;
        errors?: Array<{ message?: string; code?: number }>;
        result?: { image?: string; mime_type?: string; mimeType?: string };
      };

      if (json.success === false) {
        const errText = JSON.stringify(json.errors || json);
        if (isCloudflareNeuronLimitError(response.status, errText)) {
          throw new MultimodalCapabilityError(
            'Cloudflare Workers AI daily Neuron limit reached (10,000 Neurons/day on Workers Free). Daily quota resets at 00:00 UTC — please try again after 00:00 UTC or check your Gemini/Cloudflare quota.',
            'CLOUDFLARE_NEURON_LIMIT',
            429,
            true
          );
        }
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI image edit fallback failed: ${json.errors?.[0]?.message || 'Unsuccessful response.'}`,
          'CLOUDFLARE_FALLBACK_ERROR',
          502,
          true
        );
      }

      const rawImage = typeof json.result?.image === 'string' ? json.result.image.trim() : '';
      if (!rawImage) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_EDIT_MODEL}) returned an empty image payload.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      const stripped = stripDataUrl(
        rawImage,
        json.result?.mimeType || json.result?.mime_type || 'image/jpeg'
      );
      if (!stripped || !stripped.data) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_EDIT_MODEL}) returned an invalid base64 image payload.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      base64Data = stripped.data;
      mimeType = rawImage.startsWith('data:')
        ? stripped.mimeType
        : detectImageMimeFromBase64(
            base64Data,
            json.result?.mimeType || json.result?.mime_type || 'image/jpeg'
          );
    } else {
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) {
        throw new MultimodalCapabilityError(
          `Cloudflare Workers AI (${CLOUDFLARE_FLUX_EDIT_MODEL}) returned an empty binary image response.`,
          'EMPTY_IMAGE_OUTPUT',
          502,
          true
        );
      }

      const explicitMime = rawContentType.split(';')[0].trim();
      mimeType = explicitMime.startsWith('image/')
        ? explicitMime
        : detectImageMimeFromBytes(buffer, 'image/jpeg');
      base64Data = buffer.toString('base64');
    }

    return {
      base64Data,
      mimeType,
      provider: CLOUDFLARE_WORKERS_AI_PROVIDER,
      model: CLOUDFLARE_FLUX_EDIT_MODEL,
      width,
      height,
    };
  }

  async editImage(request: ImageEditingRequest): Promise<MediaAsset> {
    const ai = this.ensureClient();
    const instructions = (request.instructions || '').trim();
    if (!instructions) {
      throw new MultimodalCapabilityError(
        'Edit instructions are required for Image Editing.',
        'INVALID_INPUT',
        400,
        false
      );
    }

    const parsedSource = stripDataUrl(
      request.sourceImageBase64,
      request.sourceImageMimeType || 'image/png'
    );
    let base64Source = parsedSource?.data;
    let sourceMime = request.sourceImageMimeType || parsedSource?.mimeType || 'image/png';

    if (!base64Source && request.sourceAssetId) {
      const src = mediaAssetStore.getAsset(
        request.sourceAssetId,
        request.tenantId,
        request.workspaceId,
        request.userId
      );
      if (src && src.storageLocation.startsWith('data:')) {
        const extracted = stripDataUrl(src.storageLocation, src.mimeType || 'image/png');
        if (extracted) {
          base64Source = extracted.data;
          sourceMime = src.mimeType || extracted.mimeType;
        }
      }
    }

    if (!base64Source) {
      throw new MultimodalCapabilityError(
        'A source image (uploaded from device or picked from Media Vault) is required for Image Editing.',
        'MISSING_SOURCE_IMAGE',
        400,
        false
      );
    }

    const parsedRef = stripDataUrl(
      request.referenceImageBase64,
      request.referenceImageMimeType || 'image/png'
    );

    const requestParts: Array<Record<string, unknown>> = [
      {
        inlineData: {
          data: base64Source,
          mimeType: sourceMime,
        },
      },
    ];

    if (parsedRef?.data) {
      requestParts.push({
        inlineData: {
          data: parsedRef.data,
          mimeType: request.referenceImageMimeType || parsedRef.mimeType,
        },
      });
    }

    requestParts.push({
      text: parsedRef?.data
        ? `${instructions}\n\nUse the second attached image as a visual reference while editing the first source image.`
        : instructions,
    });

    const aspectRatio = request.aspectRatio || '1:1';
    const models = this.getImageModelChain();
    let editResult: { base64Output: string; outMime: string };
    let providerUsed: string = 'gemini';
    let modelUsed: string;
    let usedCloudflareFallback = false;
    let resolvedDimensions: { width: number; height: number } = resolveCloudflareFluxDimensions(aspectRatio);

    try {
      const geminiOutcome = await this.runWithModelFallback(
        'Image Editing',
        models,
        async (model) => {
          const response = await ai.models.generateContent({
            model,
            contents: {
              parts: requestParts as any,
            },
            config: request.aspectRatio
              ? {
                  imageConfig: {
                    aspectRatio: request.aspectRatio,
                  },
                }
              : undefined,
          });

          let base64Output = '';
          let outMime = 'image/png';
          const parts = response.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if ((part as Record<string, unknown>).thought) continue;
            if (part.inlineData?.data) {
              base64Output = part.inlineData.data;
              outMime = part.inlineData.mimeType || 'image/png';
              break;
            }
          }

          if (!base64Output) {
            throw new MultimodalCapabilityError(
              `Image editing model '${model}' completed without returning transformed image data.`,
              'EMPTY_IMAGE_OUTPUT',
              502,
              true
            );
          }

          return { base64Output, outMime };
        }
      );

      editResult = geminiOutcome.value;
      modelUsed = geminiOutcome.modelUsed;
    } catch (geminiErr) {
      if (isGeminiQuotaExhaustedError(geminiErr) && getCloudflareWorkersAiCredentials()) {
        const cfOutcome = await this.editImageWithCloudflareFallback({
          prompt: instructions,
          sourceBase64: base64Source,
          sourceMimeType: sourceMime,
          referenceBase64: parsedRef?.data,
          referenceMimeType: request.referenceImageMimeType || parsedRef?.mimeType,
          aspectRatio,
        });
        editResult = { base64Output: cfOutcome.base64Data, outMime: cfOutcome.mimeType };
        providerUsed = cfOutcome.provider;
        modelUsed = cfOutcome.model;
        resolvedDimensions = { width: cfOutcome.width, height: cfOutcome.height };
        usedCloudflareFallback = true;
      } else {
        throw geminiErr;
      }
    }

    const assetId = `ast_edit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const asset: MediaAsset = {
      assetId,
      ownerId: request.userId,
      workspaceId: request.workspaceId,
      tenantId: request.tenantId,
      type: 'IMAGE',
      title: `Edited: ${instructions.substring(0, 32)}${instructions.length > 32 ? '...' : ''}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: providerUsed,
      provider: providerUsed,
      modelOrService: modelUsed,
      model: modelUsed,
      status: 'READY',
      storageLocation: `data:${editResult.outMime};base64,${editResult.base64Output}`,
      mimeType: editResult.outMime,
      dimensions: {
        width: resolvedDimensions.width,
        height: resolvedDimensions.height,
        aspectRatio,
      },
      permissions: 'READ_WRITE',
      metadata: {
        sourceAssetId: request.sourceAssetId,
        instructions,
        preservedOriginal: request.preserveOriginal !== false,
        hasReferenceImage: Boolean(parsedRef?.data),
        provider: providerUsed,
        model: modelUsed,
        ...(usedCloudflareFallback
          ? {
              fallback: true,
              fallbackReason: 'gemini_quota_exhausted',
              fallbackLabel: 'Fallback · FLUX.2 Klein 4B',
            }
          : {}),
      },
      isSimulated: false,
    };

    return mediaAssetStore.saveAsset(asset, request.userId);
  }

  /**
   * Legacy polling helper preserved strictly for injected custom test stub clients
   * that expose `ai.models.generateVideos` + `ai.operations.getVideosOperation` without Interactions API.
   */
  private pollVideoOperation(params: {
    ai: GoogleGenAI;
    operationName: string;
    jobId: string;
    model: string;
    userId: string;
    workspaceId: string;
    tenantId: string;
    title: string;
    durationSeconds: number;
    metadata: Record<string, unknown>;
    stageLabel: string;
    startProgress: number;
    assetPrefix: string;
  }): void {
    const {
      ai,
      operationName,
      jobId,
      model,
      userId,
      workspaceId,
      tenantId,
      title,
      durationSeconds,
      metadata,
      stageLabel,
      startProgress,
      assetPrefix,
    } = params;

    const op = new GenerateVideosOperation();
    op.name = operationName;

    let pollCount = 0;
    let inFlight = false;
    const maxPolls = this.maxPolls;

    const interval = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      pollCount++;

      try {
        if (asyncJobManager.isCancelled(jobId)) {
          clearInterval(interval);
          return;
        }

        if (pollCount > maxPolls) {
          clearInterval(interval);
          asyncJobManager.failJob(jobId, {
            code: 'VEO_POLL_TIMEOUT',
            message: `Video operation '${operationName}' exceeded maximum polling limit (${maxPolls} checks).`,
            retryable: true,
          });
          return;
        }

        const updated = await ai.operations.getVideosOperation({ operation: op });

        if (asyncJobManager.isCancelled(jobId)) {
          clearInterval(interval);
          return;
        }

        if (updated.error) {
          clearInterval(interval);
          const errMessage =
            typeof (updated.error as Record<string, unknown>).message === 'string'
              ? String((updated.error as Record<string, unknown>).message)
              : JSON.stringify(updated.error);
          if (isTierUpgradeRequiredError(updated.error)) {
            asyncJobManager.markTierUpgradeRequired(jobId, {
              code: 'TIER_UPGRADE_REQUIRED',
              message: buildTierUpgradeMessage('Video Generation', [model]),
              retryable: false,
            });
            return;
          }
          asyncJobManager.failJob(jobId, {
            code: 'VEO_OPERATION_FAILED',
            message: errMessage,
            retryable: true,
          });
          return;
        }

        if (updated.done) {
          clearInterval(interval);
          const downloadUri = updated.response?.generatedVideos?.[0]?.video?.uri;
          if (!downloadUri) {
            asyncJobManager.failJob(jobId, {
              code: 'VEO_EMPTY_OUTPUT',
              message: `Video operation '${operationName}' completed without returning a video URI.`,
              retryable: true,
            });
            return;
          }

          const assetId = `${assetPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const asset: MediaAsset = {
            assetId,
            ownerId: userId,
            workspaceId,
            tenantId,
            type: 'VIDEO',
            title,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            providerId: 'google_omni',
            modelOrService: model,
            status: 'READY',
            storageLocation: downloadUri,
            mimeType: 'video/mp4',
            durationSeconds,
            permissions: 'READ_WRITE',
            metadata: {
              ...metadata,
              operationName,
            },
            isSimulated: false,
          };
          mediaAssetStore.saveAsset(asset, userId);
          asyncJobManager.completeJob(jobId, asset);
        } else {
          const prog = Math.min(92, startProgress + pollCount * 3);
          asyncJobManager.updateProgress(jobId, prog, stageLabel, 'PROCESSING');
        }
      } catch (pollErr) {
        clearInterval(interval);
        if (isTierUpgradeRequiredError(pollErr)) {
          asyncJobManager.markTierUpgradeRequired(jobId, {
            code: 'TIER_UPGRADE_REQUIRED',
            message: buildTierUpgradeMessage('Video Generation', [model]),
            retryable: false,
          });
        } else {
          asyncJobManager.failJob(jobId, {
            code: 'VEO_POLL_ERROR',
            message: extractRawErrorInfo(pollErr).message,
            retryable: true,
          });
        }
      } finally {
        inFlight = false;
      }
    }, this.pollIntervalMs);
  }

  /**
   * Executes Omni Flash video synthesis via the Gemini Interactions API (`ai.interactions.create`)
   * with automatic fallback across `gemini-omni-1.1-flash` -> `gemini-omni-1.2-flash`.
   *
   * When Gemini Omni models are tier-gated (0 free-tier quota / 404 / 403 / 429):
   * - Checks the user's daily Free Studio quota (2/day for non-Pro users, unlimited for Pro/master).
   * - If quota remains:
   *   * Capability 3 (Video Generation): generates multi-keyframe cinematic scenes via FLUX.1 Schnell
   *     (with procedural atmospheric fallback) and renders a smooth 6s Ken Burns WebM video
   *     (`Free Studio · Cinematic Motion`).
   *   * Capability 4 (Image Animation): animates the uploaded/selected source image with smooth
   *     camera drift, zoom, and subtle lighting motion into a playable WebM clip
   *     (`Free Studio · Motion Synth`).
   * - Only transitions to `TIER_UPGRADE_REQUIRED` once a non-Pro user exhausts their 2/day limit.
   */
  private async executeOmniVideoInteraction(params: {
    ai: GoogleGenAI;
    jobId: string;
    capabilityLabel: string;
    quotaKind: 'video' | 'animation';
    isProOrMaster?: boolean;
    input: unknown;
    fallbackPrompt: string;
    titleOverlay?: string;
    sourceImageBase64?: string;
    sourceImageMimeType?: string;
    aspectRatio: '16:9' | '9:16' | '1:1';
    durationSeconds: number;
    resolution: '720p' | '1080p';
    userId: string;
    workspaceId: string;
    tenantId: string;
    title: string;
    assetPrefix: string;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    const {
      ai,
      jobId,
      capabilityLabel,
      quotaKind,
      isProOrMaster,
      input,
      fallbackPrompt,
      titleOverlay,
      sourceImageBase64,
      sourceImageMimeType,
      aspectRatio,
      durationSeconds,
      resolution,
      userId,
      workspaceId,
      tenantId,
      title,
      assetPrefix,
      metadata,
    } = params;

    const models = this.getVideoModelChain();
    const clampedDuration = Math.max(4, Math.min(10, Math.round(durationSeconds || 6)));

    try {
      asyncJobManager.updateProgress(
        jobId,
        20,
        `Submitting request to ${models[0]} via Interactions API`,
        'PROCESSING'
      );

      const { value: videoPayload, modelUsed } = await this.runWithModelFallback(
        capabilityLabel,
        models,
        async (model) => {
          asyncJobManager.updateProgress(
            jobId,
            45,
            `Synthesizing video frames with ${model}`,
            'PROCESSING'
          );

          const requestBody = buildOmniVideoInteractionRequest({
            model,
            input,
            aspectRatio,
            durationSeconds: clampedDuration,
            resolution,
          });

          const interaction: any = await (ai as any).interactions.create(requestBody, {
            timeout: 300000,
          });

          if (asyncJobManager.isCancelled(jobId)) {
            return null;
          }

          const directVideo = interaction?.output_video;
          const outputEntry = Array.isArray(interaction?.outputs)
            ? interaction.outputs.find(
                (item: any) =>
                  item?.type === 'video' ||
                  (typeof item?.mime_type === 'string' && item.mime_type.startsWith('video/')) ||
                  Boolean(item?.video)
              )
            : undefined;
          const resolvedVideo = directVideo || outputEntry?.video || outputEntry;

          const videoBase64: string | undefined = resolvedVideo?.data;
          const videoUri: string | undefined = resolvedVideo?.uri;
          const videoMime: string = resolvedVideo?.mime_type || resolvedVideo?.mimeType || 'video/mp4';

          if (!videoBase64 && !videoUri) {
            throw new MultimodalCapabilityError(
              `Omni video model '${model}' completed without returning video bytes or URI.`,
              'OMNI_EMPTY_VIDEO',
              502,
              true
            );
          }

          return {
            storageLocation: videoBase64 ? `data:${videoMime};base64,${videoBase64}` : videoUri!,
            mimeType: videoMime,
            interactionId: interaction?.id,
          };
        }
      );

      if (!videoPayload || asyncJobManager.isCancelled(jobId)) {
        return;
      }

      asyncJobManager.updateProgress(jobId, 88, 'Vaulting synthesized video asset', 'PROCESSING');

      const assetId = `${assetPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const asset: MediaAsset = {
        assetId,
        ownerId: userId,
        workspaceId,
        tenantId,
        type: 'VIDEO',
        title,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        providerId: 'google_omni',
        modelOrService: modelUsed,
        status: 'READY',
        storageLocation: videoPayload.storageLocation,
        mimeType: videoPayload.mimeType,
        durationSeconds: clampedDuration,
        dimensions: {
          width: aspectRatio === '9:16' ? 720 : aspectRatio === '1:1' ? 720 : 1280,
          height: aspectRatio === '9:16' ? 1280 : aspectRatio === '1:1' ? 720 : 720,
          aspectRatio,
        },
        permissions: 'READ_WRITE',
        metadata: {
          ...metadata,
          interactionId: videoPayload.interactionId,
          modelUsed,
        },
        isSimulated: false,
      };

      mediaAssetStore.saveAsset(asset, userId);
      asyncJobManager.completeJob(jobId, asset);
    } catch (err) {
      if (asyncJobManager.isCancelled(jobId)) return;

      if (isOmniVideoTierGatedError(err)) {
        const credit = freeMediaQuotaStore.consumeDailyCredit(
          userId,
          quotaKind,
          Boolean(isProOrMaster)
        );

        if (!credit.allowed) {
          asyncJobManager.markTierUpgradeRequired(jobId, {
            code: 'TIER_UPGRADE_REQUIRED',
            message: buildTierUpgradeMessage(capabilityLabel, models, true),
            retryable: false,
          });
          return;
        }

        let preparedKeyframes: Array<{ buffer: Buffer; mimeType: string }> = [];
        let keyframeSource = 'procedural_cinematic';

        try {
          if (quotaKind === 'animation' && sourceImageBase64) {
            asyncJobManager.updateProgress(
              jobId,
              62,
              'Free Studio · Motion Synth — rendering smooth camera drift & lighting motion (WebM)',
              'PROCESSING'
            );

            const sourceBuffer = Buffer.from(sourceImageBase64, 'base64');
            const sourceMime = sourceImageMimeType || 'image/png';
            const animDuration = Math.min(6, clampedDuration);

            try {
              const animated = await renderAnimatedImageWebm({
                sourceBuffer,
                sourceMimeType: sourceMime,
                animationInstruction: fallbackPrompt,
                aspectRatio,
                durationSeconds: animDuration,
              });

              if (asyncJobManager.isCancelled(jobId)) return;

              asyncJobManager.updateProgress(jobId, 92, 'Vaulting animated WebM clip', 'PROCESSING');

              const assetId = `${assetPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
              const asset: MediaAsset = {
                assetId,
                ownerId: userId,
                workspaceId,
                tenantId,
                type: 'VIDEO',
                title,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                providerId: 'ravion_free_studio',
                provider: 'ravion_free_studio',
                modelOrService: 'free-studio-motion-synth',
                model: 'free-studio-motion-synth',
                status: 'READY',
                storageLocation: `data:${animated.mimeType};base64,${animated.base64Data}`,
                mimeType: animated.mimeType,
                fileSizeBytes: animated.fileSizeBytes,
                durationSeconds: animated.durationSeconds,
                dimensions: {
                  width: animated.width,
                  height: animated.height,
                  aspectRatio,
                },
                permissions: 'READ_WRITE',
                metadata: {
                  ...metadata,
                  fallbackUsed: true,
                  fallbackLabel: 'Free Studio · Motion Synth',
                  freeStudioEngine: 'motion_synth',
                  motionStyle: animated.motionStyle,
                  freeQuotaRemaining: credit.remaining,
                  freeQuotaLimit: credit.limit,
                  primaryProvider: 'google_omni',
                },
                isSimulated: false,
              };

              mediaAssetStore.saveAsset(asset, userId);
              asyncJobManager.completeJob(jobId, asset);
              return;
            } catch (animRenderErr) {
              if (asyncJobManager.isCancelled(jobId)) return;
              const isUnavailable = isFfmpegUnavailableError(animRenderErr);
              const errDetail = (animRenderErr as Error)?.message || String(animRenderErr);
              const recipe = buildClientAnimationRenderRecipe({
                sourceBuffer,
                sourceMimeType: sourceMime,
                animationInstruction: fallbackPrompt,
                title,
                assetPrefix,
                aspectRatio,
                durationSeconds: 6,
                metadata: {
                  ...metadata,
                  fallbackUsed: true,
                  fallbackLabel: 'Free Studio · Motion Synth',
                  freeStudioEngine: 'motion_synth',
                  freeQuotaRemaining: credit.remaining,
                  freeQuotaLimit: credit.limit,
                  primaryProvider: 'google_omni',
                  serverRenderFallbackReason: errDetail.slice(0, 240),
                },
              });
              asyncJobManager.markClientRenderRequired(
                jobId,
                recipe,
                isUnavailable
                  ? 'Server ffmpeg unavailable; rendering 6s WebM directly in browser via Canvas + MediaRecorder.'
                  : 'Server FFmpeg render failed; switching automatically to browser Canvas + MediaRecorder WebM render.',
                isUnavailable ? 'FFMPEG_UNAVAILABLE' : 'SERVER_FFMPEG_FAILED'
              );
              return;
            }
          }

          // Capability 3: Free Studio · Cinematic Motion (FLUX.1 Schnell keyframes + Ken Burns WebM)
          if (getCloudflareWorkersAiCredentials()) {
            asyncJobManager.updateProgress(
              jobId,
              54,
              'Free Studio · Cinematic Motion — generating FLUX.1 Schnell scene keyframes',
              'PROCESSING'
            );

            const keyframePrompts = [
              `${fallbackPrompt}, cinematic establishing shot, atmospheric lighting, film still`,
              `${fallbackPrompt}, cinematic continuation angle, volumetric light rays, dramatic depth`,
            ];

            for (const kfPrompt of keyframePrompts) {
              if (asyncJobManager.isCancelled(jobId)) return;
              try {
                const kf = await this.generateImageWithCloudflareFallback(kfPrompt, aspectRatio);
                preparedKeyframes.push({
                  buffer: Buffer.from(kf.base64Data, 'base64'),
                  mimeType: kf.mimeType,
                });
                keyframeSource = CLOUDFLARE_FLUX_MODEL;
              } catch {
                // If second keyframe fails or Neuron limit is hit, proceed smoothly with what we have
                break;
              }
            }
          }

          if (asyncJobManager.isCancelled(jobId)) return;

          asyncJobManager.updateProgress(
            jobId,
            76,
            'Free Studio · Cinematic Motion — encoding 6s Ken Burns pan/zoom WebM video',
            'PROCESSING'
          );

          try {
            const rendered = await renderCinematicVideoWebm({
              keyframes: preparedKeyframes,
              prompt: fallbackPrompt,
              aspectRatio,
              durationSeconds: 6,
              titleOverlay,
            });

            if (asyncJobManager.isCancelled(jobId)) return;

            asyncJobManager.updateProgress(jobId, 92, 'Vaulting cinematic WebM video', 'PROCESSING');

            const assetId = `${assetPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
            const asset: MediaAsset = {
              assetId,
              ownerId: userId,
              workspaceId,
              tenantId,
              type: 'VIDEO',
              title,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              providerId: 'ravion_free_studio',
              provider: 'ravion_free_studio',
              modelOrService: 'free-studio-cinematic-motion',
              model: 'free-studio-cinematic-motion',
              status: 'READY',
              storageLocation: `data:${rendered.mimeType};base64,${rendered.base64Data}`,
              mimeType: rendered.mimeType,
              fileSizeBytes: rendered.fileSizeBytes,
              durationSeconds: rendered.durationSeconds,
              dimensions: {
                width: rendered.width,
                height: rendered.height,
                aspectRatio,
              },
              permissions: 'READ_WRITE',
              metadata: {
                ...metadata,
                fallbackUsed: true,
                fallbackLabel: 'Free Studio · Cinematic Motion',
                freeStudioEngine: 'cinematic_motion',
                keyframeSource,
                keyframeCount: Math.max(1, preparedKeyframes.length),
                freeQuotaRemaining: credit.remaining,
                freeQuotaLimit: credit.limit,
                primaryProvider: 'google_omni',
              },
              isSimulated: false,
            };

            mediaAssetStore.saveAsset(asset, userId);
            asyncJobManager.completeJob(jobId, asset);
            return;
          } catch (videoRenderErr) {
            if (asyncJobManager.isCancelled(jobId)) return;
            const isUnavailable = isFfmpegUnavailableError(videoRenderErr);
            const errDetail = (videoRenderErr as Error)?.message || String(videoRenderErr);
            const recipe = buildClientVideoRenderRecipe({
              keyframes: preparedKeyframes,
              prompt: fallbackPrompt,
              title,
              assetPrefix,
              aspectRatio,
              durationSeconds: 6,
              titleOverlay,
              metadata: {
                ...metadata,
                fallbackUsed: true,
                fallbackLabel: 'Free Studio · Cinematic Motion',
                freeStudioEngine: 'cinematic_motion',
                keyframeSource,
                keyframeCount: Math.max(1, preparedKeyframes.length),
                freeQuotaRemaining: credit.remaining,
                freeQuotaLimit: credit.limit,
                primaryProvider: 'google_omni',
                serverRenderFallbackReason: errDetail.slice(0, 240),
              },
            });
            asyncJobManager.markClientRenderRequired(
              jobId,
              recipe,
              isUnavailable
                ? 'Server ffmpeg unavailable; rendering 6s WebM directly in browser via Canvas + MediaRecorder.'
                : 'Server FFmpeg render failed; switching automatically to browser Canvas + MediaRecorder WebM render.',
              isUnavailable ? 'FFMPEG_UNAVAILABLE' : 'SERVER_FFMPEG_FAILED'
            );
            return;
          }
        } catch (freeErr) {
          if (asyncJobManager.isCancelled(jobId)) return;
          asyncJobManager.failJob(jobId, {
            code: isFfmpegUnavailableError(freeErr)
              ? 'FFMPEG_UNAVAILABLE'
              : 'FREE_STUDIO_RENDER_ERROR',
            message: `Free Studio video render failed: ${(freeErr as Error).message}`,
            retryable: true,
          });
          return;
        }
      }

      const formatted = formatMultimodalError(err, capabilityLabel, models);
      asyncJobManager.failJob(jobId, {
        code: formatted.code,
        message: formatted.message,
        retryable: formatted.retryable,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. VIDEO GENERATION (gemini-omni-1.1-flash -> gemini-omni-1.2-flash via Interactions API)
  // ---------------------------------------------------------------------------
  async createVideoJob(request: VideoGenerationRequest): Promise<AsyncJob<MediaAsset>> {
    const ai = this.ensureClient();
    const prompt = (request.prompt || '').trim();
    if (!prompt) {
      throw new MultimodalCapabilityError(
        'A descriptive prompt is required for Video Generation.',
        'INVALID_INPUT',
        400,
        false
      );
    }

    const models = this.getVideoModelChain();
    const primaryModel = models[0] || 'gemini-omni-1.1-flash';
    const aspectRatio = request.aspectRatio || '16:9';

    const job = asyncJobManager.createJob({
      capabilityId: 'media.video.generate',
      tenantId: request.tenantId,
      userId: request.userId,
      workspaceId: request.workspaceId,
      providerId: 'google_omni',
      modelOrService: primaryModel,
      inputPayload: { prompt, aspectRatio },
      isSimulated: false,
    });

    const hasInteractionsApi = Boolean(
      (ai as any).interactions && typeof (ai as any).interactions.create === 'function'
    );

    if (hasInteractionsApi) {
      void this.executeOmniVideoInteraction({
        ai,
        jobId: job.jobId,
        capabilityLabel: 'Video Generation',
        quotaKind: 'video',
        isProOrMaster: request.isProOrMaster,
        input: prompt,
        fallbackPrompt: prompt,
        titleOverlay: request.titleOverlay,
        aspectRatio,
        durationSeconds: request.durationSeconds || 6,
        resolution: request.resolution === '1080p' ? '1080p' : '720p',
        userId: request.userId,
        workspaceId: request.workspaceId,
        tenantId: request.tenantId,
        title: `Video: ${prompt.substring(0, 32)}${prompt.length > 32 ? '...' : ''}`,
        assetPrefix: 'ast_vid',
        metadata: { prompt, aspectRatio },
      });
      return job;
    }

    // Legacy fallback strictly for injected test stubs without Interactions API
    (async () => {
      try {
        asyncJobManager.updateProgress(job.jobId, 10, 'Submitting video request', 'PROCESSING');
        const operation = await ai.models.generateVideos({
          model: primaryModel,
          prompt,
          config: {
            numberOfVideos: 1,
            resolution: request.resolution === '1080p' ? '1080p' : '720p',
            aspectRatio: aspectRatio === '1:1' ? '16:9' : aspectRatio,
          },
        });

        const opName = operation.name || `video_op_${job.jobId}`;
        asyncJobManager.updateProgress(job.jobId, 40, `Operation initiated: ${opName}`, 'PROCESSING');

        this.pollVideoOperation({
          ai,
          operationName: opName,
          jobId: job.jobId,
          model: primaryModel,
          userId: request.userId,
          workspaceId: request.workspaceId,
          tenantId: request.tenantId,
          title: `Video: ${prompt.substring(0, 32)}${prompt.length > 32 ? '...' : ''}`,
          durationSeconds: request.durationSeconds || 6,
          metadata: { prompt },
          stageLabel: 'Rendering temporal video frames',
          startProgress: 40,
          assetPrefix: 'ast_vid',
        });
      } catch (err) {
        if (isOmniVideoTierGatedError(err)) {
          asyncJobManager.markTierUpgradeRequired(job.jobId, {
            code: 'TIER_UPGRADE_REQUIRED',
            message: buildTierUpgradeMessage('Video Generation', models),
            retryable: false,
          });
          return;
        }
        const formatted = formatMultimodalError(err, 'Video Generation', models);
        asyncJobManager.failJob(job.jobId, {
          code: formatted.code,
          message: formatted.message,
          retryable: formatted.retryable,
        });
      }
    })();

    return job;
  }

  // ---------------------------------------------------------------------------
  // 4. IMAGE ANIMATION (gemini-omni-1.1-flash -> gemini-omni-1.2-flash via Interactions API)
  // ---------------------------------------------------------------------------
  async createAnimationJob(request: ImageAnimationRequest): Promise<AsyncJob<MediaAsset>> {
    const ai = this.ensureClient();
    const instruction = (request.animationInstruction || '').trim();
    const models = this.getVideoModelChain();
    const primaryModel = models[0] || 'gemini-omni-1.1-flash';
    const aspectRatio = request.aspectRatio || '16:9';

    const parsedSource = stripDataUrl(
      request.sourceImageBase64,
      request.sourceImageMimeType || 'image/png'
    );
    let base64Image = parsedSource?.data;
    let mime = request.sourceImageMimeType || parsedSource?.mimeType || 'image/png';

    if (!base64Image && request.sourceAssetId) {
      const src = mediaAssetStore.getAsset(
        request.sourceAssetId,
        request.tenantId,
        request.workspaceId,
        request.userId
      );
      if (src && src.storageLocation.startsWith('data:')) {
        const extracted = stripDataUrl(src.storageLocation, src.mimeType || 'image/png');
        if (extracted) {
          base64Image = extracted.data;
          mime = src.mimeType || extracted.mimeType;
        }
      }
    }

    const job = asyncJobManager.createJob({
      capabilityId: 'media.image.animate',
      tenantId: request.tenantId,
      userId: request.userId,
      workspaceId: request.workspaceId,
      providerId: 'google_omni',
      modelOrService: primaryModel,
      inputPayload: { instruction, aspectRatio, sourceAssetId: request.sourceAssetId },
      isSimulated: false,
    });

    if (!base64Image) {
      asyncJobManager.failJob(job.jobId, {
        code: 'MISSING_SOURCE_IMAGE',
        message: 'A valid starting image (uploaded or selected from Media Vault) is required for Image Animation.',
        retryable: false,
      });
      return job;
    }

    const hasInteractionsApi = Boolean(
      (ai as any).interactions && typeof (ai as any).interactions.create === 'function'
    );

    if (hasInteractionsApi) {
      const animationPrompt =
        instruction || 'Animate this image with smooth, natural cinematic camera motion.';
      void this.executeOmniVideoInteraction({
        ai,
        jobId: job.jobId,
        capabilityLabel: 'Image Animation',
        quotaKind: 'animation',
        isProOrMaster: request.isProOrMaster,
        input: [
          {
            type: 'image',
            data: base64Image,
            mime_type: mime,
          },
          {
            type: 'text',
            text: animationPrompt,
          },
        ],
        fallbackPrompt: animationPrompt,
        sourceImageBase64: base64Image,
        sourceImageMimeType: mime,
        aspectRatio,
        durationSeconds: request.durationSeconds || 5,
        resolution: '720p',
        userId: request.userId,
        workspaceId: request.workspaceId,
        tenantId: request.tenantId,
        title: `Animated: ${(instruction || 'Motion clip').substring(0, 32)}`,
        assetPrefix: 'ast_anim',
        metadata: {
          sourceAssetId: request.sourceAssetId,
          animationInstruction: instruction,
          aspectRatio,
        },
      });
      return job;
    }

    // Legacy fallback strictly for injected test stubs without Interactions API
    (async () => {
      try {
        asyncJobManager.updateProgress(
          job.jobId,
          15,
          'Binding starting frame to optical flow pipeline',
          'PROCESSING'
        );
        const operation = await ai.models.generateVideos({
          model: primaryModel,
          prompt: instruction,
          image: {
            imageBytes: base64Image!,
            mimeType: mime,
          },
          config: {
            numberOfVideos: 1,
            resolution: '720p',
            aspectRatio: aspectRatio === '1:1' ? '16:9' : aspectRatio,
          },
        });

        const opName = operation.name || `anim_op_${job.jobId}`;
        asyncJobManager.updateProgress(job.jobId, 45, `Animation in progress: ${opName}`, 'PROCESSING');

        this.pollVideoOperation({
          ai,
          operationName: opName,
          jobId: job.jobId,
          model: primaryModel,
          userId: request.userId,
          workspaceId: request.workspaceId,
          tenantId: request.tenantId,
          title: `Animated Frame: ${instruction.substring(0, 32)}...`,
          durationSeconds: 5,
          metadata: {
            sourceAssetId: request.sourceAssetId,
            animationInstruction: instruction,
          },
          stageLabel: 'Synthesizing animated motion frames',
          startProgress: 45,
          assetPrefix: 'ast_anim',
        });
      } catch (err) {
        if (isOmniVideoTierGatedError(err)) {
          asyncJobManager.markTierUpgradeRequired(job.jobId, {
            code: 'TIER_UPGRADE_REQUIRED',
            message: buildTierUpgradeMessage('Image Animation', models),
            retryable: false,
          });
          return;
        }
        const formatted = formatMultimodalError(err, 'Image Animation', models);
        asyncJobManager.failJob(job.jobId, {
          code: formatted.code,
          message: formatted.message,
          retryable: formatted.retryable,
        });
      }
    })();

    return job;
  }

  // ---------------------------------------------------------------------------
  // 5. MUSIC GENERATION (lyria-3.5 -> lyria-3-clip-preview -> lyria-3-pro-preview)
  // ---------------------------------------------------------------------------
  async createMusicJob(request: MusicGenerationRequest): Promise<AsyncJob<MediaAsset>> {
    const ai = this.ensureClient();
    const description = (request.description || '').trim();
    if (!description) {
      throw new MultimodalCapabilityError(
        'A music prompt or description is required for Music Generation.',
        'INVALID_INPUT',
        400,
        false
      );
    }

    const models = this.getMusicModelChain();
    const primaryModel = models[0] || 'lyria-3.5';
    const tags = Array.isArray(request.tags) ? request.tags.filter(Boolean) : [];
    const moodParts = [request.genreOrMood?.trim(), ...tags].filter(Boolean);
    const fullPrompt =
      moodParts.length > 0
        ? `${description}\n\nMood, genre, and instrumentation: ${moodParts.join(', ')}`
        : description;

    const job = asyncJobManager.createJob({
      capabilityId: 'media.music.generate',
      tenantId: request.tenantId,
      userId: request.userId,
      workspaceId: request.workspaceId,
      providerId: 'google_lyria',
      modelOrService: primaryModel,
      inputPayload: { description, genre: request.genreOrMood, tags },
      isSimulated: false,
    });

    (async () => {
      try {
        asyncJobManager.updateProgress(
          job.jobId,
          20,
          `Composing harmonic stems with ${primaryModel}`,
          'PROCESSING'
        );

        const { value: musicOutput, modelUsed } = await this.runWithModelFallback(
          'Music Generation',
          models,
          async (model) => {
            asyncJobManager.updateProgress(
              job.jobId,
              40,
              `Streaming audio synthesis from ${model}`,
              'PROCESSING'
            );

            const responseStream = await ai.models.generateContentStream({
              model,
              contents: fullPrompt,
            });

            const audioBuffers: Buffer[] = [];
            let mimeType = 'audio/mpeg';
            let sawMime = false;
            const textChunks: string[] = [];

            for await (const chunk of responseStream) {
              if (asyncJobManager.isCancelled(job.jobId)) {
                return null;
              }
              const parts = chunk.candidates?.[0]?.content?.parts;
              if (!parts) continue;
              for (const part of parts) {
                if (part.inlineData?.data) {
                  if (!sawMime && part.inlineData.mimeType) {
                    mimeType = part.inlineData.mimeType;
                    sawMime = true;
                  }
                  audioBuffers.push(Buffer.from(part.inlineData.data, 'base64'));
                } else if (typeof part.text === 'string' && part.text.trim()) {
                  textChunks.push(part.text);
                }
              }
            }

            if (audioBuffers.length === 0) {
              throw new MultimodalCapabilityError(
                `Music model '${model}' completed without returning audio bytes.`,
                'LYRIA_EMPTY_OUTPUT',
                502,
                true
              );
            }

            const combinedBase64 = Buffer.concat(audioBuffers).toString('base64');
            return {
              audioBase64: combinedBase64,
              mimeType,
              lyrics: textChunks.join('').trim() || undefined,
            };
          }
        );

        if (!musicOutput || asyncJobManager.isCancelled(job.jobId)) {
          return;
        }

        asyncJobManager.updateProgress(job.jobId, 90, 'Finalizing audio track', 'PROCESSING');

        const assetId = `ast_mus_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const asset: MediaAsset = {
          assetId,
          ownerId: request.userId,
          workspaceId: request.workspaceId,
          tenantId: request.tenantId,
          type: 'MUSIC',
          title: `Music: ${description.substring(0, 32)}${description.length > 32 ? '...' : ''}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          providerId: 'google_lyria',
          modelOrService: modelUsed,
          status: 'READY',
          storageLocation: `data:${musicOutput.mimeType};base64,${musicOutput.audioBase64}`,
          mimeType: musicOutput.mimeType,
          durationSeconds: request.durationSeconds || 30,
          permissions: 'READ_WRITE',
          metadata: {
            description,
            genre: request.genreOrMood,
            tags,
            lyrics: musicOutput.lyrics,
            modelUsed,
          },
          isSimulated: false,
        };

        mediaAssetStore.saveAsset(asset, request.userId);
        asyncJobManager.completeJob(job.jobId, asset);
      } catch (err) {
        if (asyncJobManager.isCancelled(job.jobId)) return;
        if (isOmniVideoTierGatedError(err) || isTierUpgradeRequiredError(err)) {
          const credit = freeMediaQuotaStore.consumeDailyCredit(
            request.userId,
            'music',
            Boolean(request.isProOrMaster)
          );

          if (!credit.allowed) {
            asyncJobManager.markTierUpgradeRequired(job.jobId, {
              code: 'TIER_UPGRADE_REQUIRED',
              message: buildTierUpgradeMessage('Music Generation', models, true),
              retryable: false,
            });
            return;
          }

          try {
            asyncJobManager.updateProgress(
              job.jobId,
              68,
              'Free Studio · Harmonic Synth — synthesizing stereo harmonic WAV layers',
              'PROCESSING'
            );

            const wav = synthesizeHarmonicMusicWav({
              description,
              genreOrMood: request.genreOrMood,
              tags,
              durationSeconds: request.durationSeconds || 14,
            });

            if (asyncJobManager.isCancelled(job.jobId)) return;

            asyncJobManager.updateProgress(job.jobId, 92, 'Vaulting stereo WAV audio track', 'PROCESSING');

            const assetId = `ast_mus_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
            const asset: MediaAsset = {
              assetId,
              ownerId: request.userId,
              workspaceId: request.workspaceId,
              tenantId: request.tenantId,
              type: 'MUSIC',
              title: `Music: ${description.substring(0, 32)}${description.length > 32 ? '...' : ''}`,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              providerId: 'ravion_free_studio',
              provider: 'ravion_free_studio',
              modelOrService: 'free-studio-harmonic-synth',
              model: 'free-studio-harmonic-synth',
              status: 'READY',
              storageLocation: `data:${wav.mimeType};base64,${wav.base64Data}`,
              mimeType: wav.mimeType,
              fileSizeBytes: wav.fileSizeBytes,
              durationSeconds: wav.durationSeconds,
              permissions: 'READ_WRITE',
              metadata: {
                description,
                genre: request.genreOrMood,
                tags,
                bpm: wav.bpm,
                keyLabel: wav.keyLabel,
                styleProfile: wav.styleProfile,
                fallbackUsed: true,
                fallbackLabel: 'Free Studio · Harmonic Synth',
                freeStudioEngine: 'harmonic_synth',
                freeQuotaRemaining: credit.remaining,
                freeQuotaLimit: credit.limit,
                primaryProvider: 'google_lyria',
              },
              isSimulated: false,
            };

            mediaAssetStore.saveAsset(asset, request.userId);
            asyncJobManager.completeJob(job.jobId, asset);
            return;
          } catch (synthErr) {
            if (asyncJobManager.isCancelled(job.jobId)) return;
            asyncJobManager.failJob(job.jobId, {
              code: 'FREE_STUDIO_AUDIO_ERROR',
              message: `Free Studio music synthesis failed: ${(synthErr as Error).message}`,
              retryable: true,
            });
            return;
          }
        }
        const formatted = formatMultimodalError(err, 'Music Generation', models);
        asyncJobManager.failJob(job.jobId, {
          code: formatted.code,
          message: formatted.message,
          retryable: formatted.retryable,
        });
      }
    })();

    return job;
  }

  // ---------------------------------------------------------------------------
  // 6. VOICE CONVERSATIONS (configurable fast text + TTS)
  // ---------------------------------------------------------------------------
  async processVoiceTurn(request: VoiceTurnRequest): Promise<VoiceTurnResponse> {
    const ai = this.ensureClient();
    const start = Date.now();
    const textModel = this.getFastTextModel();
    const ttsModel = this.getTtsModel();

    const promptText = request.textInput || 'Hello RIVO';

    const textResponse = await ai.models.generateContent({
      model: textModel,
      contents: promptText,
      config: {
        systemInstruction: buildRavionVoiceTurnSystemInstruction({
          companionName: 'RIVO / RIVA',
        }),
      },
    });

    const responseText = textResponse.text || 'Command acknowledged.';

    let audioBase64 = '';
    try {
      const speechRes = await ai.models.generateContent({
        model: ttsModel,
        contents: [
          {
            role: 'user',
            parts: [{ text: responseText }],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: request.voiceName || 'Kore' },
            },
          },
        },
      });

      audioBase64 = speechRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || '';
    } catch (ttsErr) {
      console.warn('[Google TTS Fallback]', ttsErr);
    }

    return {
      transcribedText: promptText,
      responseText,
      audioResponseBase64: audioBase64,
      audioMimeType: 'audio/wav',
      vionStateReaction: 'SPEAKING',
      durationMs: Date.now() - start,
      providerId: 'gemini',
      modelUsed: ttsModel,
      isSimulated: false,
    };
  }

  // ---------------------------------------------------------------------------
  // 7. AUDIO TRANSCRIPTION (gemini-3.5-transcribe -> gemini-4-hydrogen)
  // ---------------------------------------------------------------------------
  async transcribeAudio(request: AudioTranscriptionRequest): Promise<NormalizedTranscript> {
    const ai = this.ensureClient();
    const parsedAudio = stripDataUrl(request.audioBase64, request.audioMimeType || 'audio/wav');
    if (!parsedAudio?.data) {
      throw new MultimodalCapabilityError(
        'An uploaded audio file (.mp3, .wav, .m4a, or .webm) is required for Audio Transcription.',
        'MISSING_AUDIO_PAYLOAD',
        400,
        false
      );
    }

    const audioMimeType = request.audioMimeType || parsedAudio.mimeType || 'audio/wav';
    const models = this.getTranscribeModelChain();
    const languageDirective = request.languageHint
      ? ` Language hint: ${request.languageHint}.`
      : '';

    const { value: rawText, modelUsed } = await this.runWithModelFallback(
      'Audio Transcription',
      models,
      async (model) => {
        const response = await ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  data: parsedAudio.data,
                  mimeType: audioMimeType,
                },
              },
              {
                text: `Transcribe this audio accurately with timestamps at the start of each utterance or sentence in the exact format [MM:SS] <spoken text>, one segment per line. Do not add commentary or markdown wrappers.${languageDirective}`,
              },
            ],
          },
        });
        return (response.text || '').trim();
      }
    );

    const parsed = parseTimestampedTranscript(rawText);

    return {
      transcriptId: `trsc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      text: parsed.cleanText || rawText,
      detectedLanguage: request.languageHint || 'en-US',
      durationSeconds: parsed.estimatedDurationSeconds,
      segments: parsed.segments,
      providerId: 'gemini',
      modelUsed,
      isSimulated: false,
    };
  }

  // ---------------------------------------------------------------------------
  // 8. WEB SEARCH GROUNDING (gemini-2.5-flash + googleSearch tool FIRST for free
  //    live grounding, falling back to un-grounded gemini-3.8-flash / gemini-4-hydrogen)
  // ---------------------------------------------------------------------------
  async searchWeb(request: WebSearchRequest): Promise<NormalizedWebSearchResults> {
    const ai = this.ensureClient();
    const query = (request.query || '').trim();
    if (!query) {
      throw new MultimodalCapabilityError(
        'A search query is required for Web Search Grounding.',
        'INVALID_INPUT',
        400,
        false
      );
    }

    const fallbackModels = this.getSearchModelChain();

    const isModelNotFoundErr = (err: unknown): boolean => {
      const info = extractRawErrorInfo(err);
      const combined = `${info.status || ''} ${info.code || ''} ${info.message}`.toLowerCase();
      return (
        info.status === 404 ||
        combined.includes('not_found') ||
        combined.includes('not found') ||
        combined.includes('no longer available') ||
        combined.includes('does not exist')
      );
    };

    try {
      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let groundedModelUsed = FREE_GROUNDED_SEARCH_MODEL;
      let lastGroundedErr: unknown = null;

      try {
        response = await ai.models.generateContent({
          model: FREE_GROUNDED_SEARCH_MODEL,
          contents: `Search the web for current, verified information about: "${query}". Provide a concise, well-structured factual summary grounded in the search results.`,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });
      } catch (primaryErr) {
        lastGroundedErr = primaryErr;
        if (isModelNotFoundErr(primaryErr)) {
          for (const candidateModel of fallbackModels) {
            if (candidateModel === FREE_GROUNDED_SEARCH_MODEL) continue;
            try {
              response = await ai.models.generateContent({
                model: candidateModel,
                contents: `Search the web for current, verified information about: "${query}". Provide a concise, well-structured factual summary grounded in the search results.`,
                config: {
                  tools: [{ googleSearch: {} }],
                },
              });
              groundedModelUsed = candidateModel;
              break;
            } catch (candidateErr) {
              lastGroundedErr = candidateErr;
              if (!isModelNotFoundErr(candidateErr)) {
                throw candidateErr;
              }
            }
          }
        }
        if (!response) {
          throw lastGroundedErr;
        }
      }

      const summary = (response.text || '').trim();
      const grounding = response.candidates?.[0]?.groundingMetadata;
      const rawChunks = (grounding?.groundingChunks || []) as Array<{
        web?: { uri?: string; title?: string };
      }>;

      const seenUrls = new Set<string>();
      const results: NormalizedWebSearchResults['results'] = [];

      for (let idx = 0; idx < rawChunks.length; idx++) {
        const web = rawChunks[idx]?.web;
        const uri = web?.uri?.trim();
        if (!uri || seenUrls.has(uri)) continue;
        seenUrls.add(uri);
        results.push({
          title: web?.title?.trim() || `Source #${results.length + 1}`,
          url: uri,
          snippet: summary ? summary.substring(0, 180) : `Verified source for "${query}"`,
          sourceDomain: safeHostname(uri),
        });
      }

      const groundingSources =
        results.length > 0
          ? results.map((r) => ({
              webSearchQuery: (grounding?.webSearchQueries?.[0] as string) || query,
              sourceTitle: r.title,
              sourceUri: r.url,
            }))
          : (grounding?.webSearchQueries || [query]).map((q: string) => ({
              webSearchQuery: q,
              sourceTitle: `Google Search: ${q}`,
              sourceUri: 'https://www.google.com/search?q=' + encodeURIComponent(q),
            }));

      const finalResults =
        results.length > 0
          ? results
          : [
              {
                title: `Grounded summary for: ${query}`,
                url: 'https://www.google.com/search?q=' + encodeURIComponent(query),
                snippet: summary || 'No external sources returned.',
                sourceDomain: 'google.com',
              },
            ];

      return {
        searchId: `srch_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        query,
        summary: summary || finalResults[0]?.snippet || '',
        totalFound: finalResults.length,
        results: finalResults,
        groundingSources,
        providerId: 'gemini',
        modelUsed: groundedModelUsed,
        groundingMode: 'grounded',
        isSimulated: false,
        sanitizationStatus: 'SANITIZED_EXTERNAL_UNTRUSTED',
      };
    } catch (groundedErr) {
      if (!isSearchGroundingTierRejectionError(groundedErr) && !isFallbackEligibleError(groundedErr)) {
        throw formatMultimodalError(groundedErr, 'Web Search Grounding', [
          FREE_GROUNDED_SEARCH_MODEL,
          ...fallbackModels,
        ]);
      }

      // Free-tier API returned 429 or rejected googleSearch on gemini-2.5-flash -> fall back to un-grounded gemini-3.8-flash / gemini-4-hydrogen
      const { value: ungroundedSummary, modelUsed } = await this.runWithModelFallback(
        'Web Search (Un-grounded Fallback)',
        fallbackModels,
        async (model) => {
          const response = await ai.models.generateContent({
            model,
            contents: `Provide a concise, well-structured factual answer about: "${query}". Note briefly if any facts may be time-sensitive because live web search grounding is unavailable on this tier.`,
          });
          return (response.text || '').trim();
        }
      );

      return {
        searchId: `srch_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        query,
        summary:
          ungroundedSummary ||
          'Answered using model knowledge (live Google Search grounding is unavailable on the Free tier).',
        totalFound: 0,
        results: [],
        groundingSources: [],
        providerId: 'gemini',
        modelUsed,
        groundingMode: 'ungrounded_free_tier',
        badgeLabel: 'Un-grounded · Free Tier',
        isSimulated: false,
        sanitizationStatus: 'SANITIZED_EXTERNAL_UNTRUSTED',
      };
    }
  }

  async checkJobStatus(jobId: string): Promise<AsyncJob<MediaAsset>> {
    const job = asyncJobManager.getJob(jobId);
    if (!job) throw new Error(`Job ${jobId} not found.`);
    return job;
  }

  async cancelJob(jobId: string): Promise<boolean> {
    return asyncJobManager.cancelJob(jobId);
  }
}

export const googleMultimodalAdapter = new GoogleMultimodalAdapter();
