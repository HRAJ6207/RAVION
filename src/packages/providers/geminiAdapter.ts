/**
 * REVION Provider Abstraction — Google Gemini Production Adapter (Phase 10)
 *
 * STRICT INVARIANTS:
 * 1. The Google GenAI SDK (@google/genai) exists ONLY inside this server-side module.
 * 2. Credentials are read exclusively from server-side environment variables (process.env.GEMINI_API_KEY).
 * 3. Zero secrets or SDK objects are ever exposed to client bundles.
 * 4. System messages are extracted cleanly into config.systemInstruction.
 * 5. Enforces timeout deadlines (request.timeoutMs || 30000ms) and AbortSignal cancellation.
 * 6. Automatically retries transient 503/429 spikes with exponential backoff + jitter and falls back
 *    across the ordered Gemini model chain, never retrying 400/401/403 client errors.
 * 7. Never silently falls back to simulated responses on error.
 */
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_SERVER_CONFIG,
  getGeminiApiKey,
  getServerConfig,
  getServerConfigOverrides,
} from '../../server/config.ts';
import {
  IModelProvider,
  ModelRequest,
  ModelResponse,
  ProviderError,
  ProviderProfile,
  StreamChunk,
} from './types.ts';

export type GeminiVerificationState =
  | 'NOT_CONFIGURED'
  | 'KEY_PRESENT_UNVERIFIED'
  | 'VERIFIED'
  | 'AUTH_FAILED';

export interface GeminiClientLike {
  models: {
    generateContent: (params: Record<string, unknown>) => Promise<{
      text?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
    generateContentStream: (params: Record<string, unknown>) => Promise<
      AsyncIterable<{
        text?: string;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      }>
    >;
  };
}

export interface GeminiRetryConfig {
  baseDelaysMs: readonly number[];
  maxJitterMs: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  randomFn?: () => number;
}

export interface ParsedGeminiErrorDetails {
  statusCode?: number;
  statusText?: string;
  cleanMessage: string;
  rawMessage: string;
}

export const GEMINI_FAST_DEFAULT_MODEL = DEFAULT_SERVER_CONFIG.geminiModel;
export const GEMINI_FAST_FALLBACK_MODEL = DEFAULT_SERVER_CONFIG.geminiFastFallbackModel;
export const GEMINI_PLANNING_DEFAULT_MODEL = DEFAULT_SERVER_CONFIG.geminiProModel;

export const GEMINI_RETRY_BASE_DELAYS_MS: readonly number[] = [800, 2000];
export const GEMINI_RETRY_MAX_JITTER_MS = 400;

export function resolveGeminiFastModel(): string {
  return getServerConfig().geminiModel.trim();
}

export function resolveGeminiPlanningModel(): string {
  return getServerConfig().geminiProModel.trim();
}

function isDisplayLabelInsteadOfModelId(candidate?: string): boolean {
  const trimmed = (candidate || '').trim();
  if (!trimmed) return false;
  return /\s/.test(trimmed) || /^ravion\b/i.test(trimmed);
}

/**
 * Builds the deduplicated ordered Gemini model fallback chain:
 *   1. Explicit requestedModel (if provided on the call, e.g. gemini-4-neon)
 *   2. Runtime configured geminiModel override (if set in src/server/config.ts)
 *   3. gemini-3.5-flash-lite
 *   4. gemini-3.8-flash
 */
export function buildGeminiFallbackChain(requestedModel?: string): string[] {
  const ordered: string[] = [];
  const pushUnique = (candidate?: string) => {
    const trimmed = (candidate || '').trim();
    if (trimmed && !isDisplayLabelInsteadOfModelId(trimmed) && !ordered.includes(trimmed)) {
      ordered.push(trimmed);
    }
  };

  const config = getServerConfig();
  pushUnique(requestedModel);
  pushUnique(getServerConfigOverrides().geminiModel);
  pushUnique(config.geminiModel);
  pushUnique(DEFAULT_SERVER_CONFIG.geminiModel);
  pushUnique(config.geminiFastFallbackModel);

  return ordered;
}

export function isGemini4Model(model: string): boolean {
  return /^gemini-4-/i.test((model || '').trim());
}

function toValidHttpStatus(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 100 && val <= 599) {
    return val;
  }
  if (typeof val === 'string' && /^\d{3}$/.test(val.trim())) {
    const num = Number(val.trim());
    if (num >= 100 && num <= 599) return num;
  }
  return undefined;
}

function tryParseEmbeddedJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const attemptParse = (input: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      if (typeof parsed === 'string') {
        const inner = JSON.parse(parsed);
        if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
          return inner as Record<string, unknown>;
        }
      }
    } catch {
      // ignore parse failure and try fallback strategies
    }
    return null;
  };

  // 1. Direct JSON or double-encoded JSON string
  const direct = attemptParse(trimmed);
  if (direct) return direct;

  // 2. Unescape escaped quotes if payload is embedded escaped JSON like {\"error\":...}
  const unescaped = trimmed.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const fromUnescaped = attemptParse(unescaped);
  if (fromUnescaped) return fromUnescaped;

  // 3. Extract first {...} JSON object from a prefixed error message (e.g. "ApiError: {...}")
  for (const source of [trimmed, unescaped]) {
    const firstBrace = source.indexOf('{');
    const lastBrace = source.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = source.slice(firstBrace, lastBrace + 1);
      const parsedSlice = attemptParse(slice);
      if (parsedSlice) return parsedSlice;
    }
  }

  return null;
}

/**
 * Parses raw or escaped JSON error payloads from @google/genai into concise,
 * human-readable HTTP status + message details without raw escaped JSON.
 */
export function parseGeminiErrorPayload(err: unknown): ParsedGeminiErrorDetails {
  const errObj = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;
  const rawMessage =
    typeof err === 'string'
      ? err
      : typeof errObj.message === 'string'
      ? errObj.message
      : String(err ?? 'Unknown Gemini API error');

  const causeObj = (
    errObj.cause && typeof errObj.cause === 'object' ? errObj.cause : {}
  ) as Record<string, unknown>;
  let statusCode: number | undefined =
    toValidHttpStatus(errObj.status) ??
    toValidHttpStatus(errObj.statusCode) ??
    toValidHttpStatus(errObj.code) ??
    toValidHttpStatus(causeObj.status) ??
    toValidHttpStatus(causeObj.statusCode);
  let statusText: string | undefined =
    typeof errObj.status === 'string' && !/^\d+$/.test(errObj.status)
      ? errObj.status
      : typeof causeObj.status === 'string' && !/^\d+$/.test(causeObj.status)
      ? causeObj.status
      : undefined;
  let cleanMessage = rawMessage;

  // Unwrap nested or embedded JSON payloads (up to 3 levels deep)
  let candidate = rawMessage.trim();
  for (let depth = 0; depth < 3; depth++) {
    const parsed = tryParseEmbeddedJson(candidate);
    if (!parsed) break;

    const root = (
      parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
        ? parsed.error
        : parsed
    ) as Record<string, unknown>;

    const parsedCode =
      toValidHttpStatus(root.code) ??
      toValidHttpStatus(root.statusCode) ??
      toValidHttpStatus(root.status);
    if (parsedCode !== undefined) {
      statusCode = parsedCode;
    }

    if (typeof root.status === 'string' && !/^\d+$/.test(root.status)) {
      statusText = root.status;
    }

    if (typeof root.message === 'string' && root.message.trim()) {
      cleanMessage = root.message.trim();
      candidate = cleanMessage;
      continue;
    }
    break;
  }

  if (statusCode === undefined) {
    const codeMatch = /\b(400|401|403|404|429|499|500|502|503|504)\b/.exec(
      `${cleanMessage} ${rawMessage}`
    );
    if (codeMatch) {
      statusCode = Number(codeMatch[1]);
    }
  }

  const combined = `${statusText || ''} ${cleanMessage} ${rawMessage}`;
  if (statusCode === undefined) {
    if (/UNAVAILABLE|overloaded|high demand/i.test(combined)) statusCode = 503;
    else if (/RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(combined)) statusCode = 429;
    else if (/NOT_FOUND|model.*not found/i.test(combined)) statusCode = 404;
    else if (/PERMISSION_DENIED/i.test(combined)) statusCode = 403;
    else if (/UNAUTHENTICATED|API_KEY_INVALID|API key not valid/i.test(combined)) statusCode = 401;
    else if (/INVALID_ARGUMENT|Bad Request/i.test(combined)) statusCode = 400;
    else if (/DEADLINE_EXCEEDED|timed out|timeout/i.test(combined)) statusCode = 504;
  }

  // Strip leftover escaped characters and collapse whitespace
  cleanMessage = cleanMessage
    .replace(/\\"/g, '"')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Never leak raw JSON braces to the user if parsing found an object without a message field
  if (cleanMessage.startsWith('{') && cleanMessage.endsWith('}')) {
    if (statusCode === 503) {
      cleanMessage = 'The Gemini service is temporarily overloaded or unavailable.';
    } else if (statusCode === 429) {
      cleanMessage = 'Rate limit or quota exceeded.';
    } else if (statusCode === 404) {
      cleanMessage = 'Requested Gemini model was not found.';
    } else if (statusCode === 401 || statusCode === 403) {
      cleanMessage = 'API key was rejected or lacks permission.';
    } else if (statusCode === 400) {
      cleanMessage = 'The request payload was rejected as invalid.';
    } else {
      cleanMessage = 'Upstream Gemini API returned an error response.';
    }
  }

  return {
    statusCode,
    statusText,
    cleanMessage,
    rawMessage,
  };
}

type FailureAction = 'RETRY_SAME_MODEL' | 'FALLBACK_NEXT_MODEL' | 'THROW';

export class GeminiProviderAdapter implements IModelProvider {
  private client: GeminiClientLike | null = null;
  private customClient: GeminiClientLike | null = null;
  private customApiKeyOverride?: string;
  private lastInitializedKey?: string;
  private verificationState: GeminiVerificationState = 'NOT_CONFIGURED';
  private lastErrorMessage?: string;
  private retryConfig: GeminiRetryConfig = {
    baseDelaysMs: GEMINI_RETRY_BASE_DELAYS_MS,
    maxJitterMs: GEMINI_RETRY_MAX_JITTER_MS,
  };

  readonly profile: ProviderProfile = {
    id: 'gemini',
    name: 'Google Gemini (Remote Cloud)',
    type: 'CLOUD_FRONTIER',
    executionMode: 'REMOTE_CLOUD',
    defaultModel: resolveGeminiFastModel(),
    supportedModels: Array.from(
      new Set([
        resolveGeminiFastModel(),
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
        resolveGeminiPlanningModel(),
        'gemini-4-neon',
        'gemini-4-hydrogen',
      ])
    ),
    capabilities: {
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 1048576,
      maxOutputTokens: 8192,
    },
    status: 'NOT_CONFIGURED',
    isSimulated: false,
  };

  constructor() {
    this.initClient();
  }

  getFastModel(): string {
    const resolved = resolveGeminiFastModel();
    this.profile.defaultModel = resolved;
    return resolved;
  }

  getFallbackModel(): string {
    const chain = buildGeminiFallbackChain();
    return chain[1] || GEMINI_FAST_FALLBACK_MODEL;
  }

  getFallbackChain(requestedModel?: string): string[] {
    return buildGeminiFallbackChain(requestedModel);
  }

  getPlanningModel(): string {
    return resolveGeminiPlanningModel();
  }

  /**
   * Configures retry delays/jitter or custom sleep/random hooks (primarily for deterministic unit testing).
   */
  setRetryConfig(config: Partial<GeminiRetryConfig>): void {
    this.retryConfig = {
      ...this.retryConfig,
      ...config,
    };
  }

  resetRetryConfig(): void {
    this.retryConfig = {
      baseDelaysMs: GEMINI_RETRY_BASE_DELAYS_MS,
      maxJitterMs: GEMINI_RETRY_MAX_JITTER_MS,
    };
  }

  private getEffectiveApiKey(): string | undefined {
    if (this.customApiKeyOverride !== undefined) {
      const override = this.customApiKeyOverride.trim();
      return override.length > 0 && override !== 'MY_GEMINI_API_KEY' ? override : undefined;
    }

    return getGeminiApiKey();
  }

  private syncClientWithEnv(): void {
    if (this.customClient) return;
    const currentKey = this.getEffectiveApiKey();
    if (currentKey !== this.lastInitializedKey) {
      // Key was added, changed, or cleared — reinitialize cleanly
      this.verificationState = 'NOT_CONFIGURED';
      this.lastErrorMessage = undefined;
      this.initClient();
    }
  }

  private initClient(): void {
    this.profile.defaultModel = resolveGeminiFastModel();

    if (this.customClient) {
      this.profile.status = this.verificationState === 'VERIFIED' ? 'CONNECTED' : 'CONFIGURED';
      if (this.verificationState === 'NOT_CONFIGURED') {
        this.verificationState = 'KEY_PRESENT_UNVERIFIED';
      }
      return;
    }

    const apiKey = this.getEffectiveApiKey();
    this.lastInitializedKey = apiKey;

    if (apiKey && apiKey.trim().length > 0 && apiKey !== 'MY_GEMINI_API_KEY') {
      this.client = new GoogleGenAI({
        apiKey: apiKey.trim(),
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }) as unknown as GeminiClientLike;
      this.profile.status =
        this.verificationState === 'AUTH_FAILED'
          ? 'ERROR'
          : this.verificationState === 'VERIFIED'
          ? 'CONNECTED'
          : 'CONFIGURED';
      if (this.verificationState === 'NOT_CONFIGURED') {
        this.verificationState = 'KEY_PRESENT_UNVERIFIED';
      }
    } else {
      this.client = null;
      this.profile.status = 'NOT_CONFIGURED';
      this.verificationState = 'NOT_CONFIGURED';
    }
  }

  /**
   * Test hook for injecting a mock/stub Gemini SDK client in unit tests without live network calls
   */
  setCustomClient(client: GeminiClientLike | null, apiKeyOverride?: string): void {
    this.customClient = client;
    this.customApiKeyOverride = apiKeyOverride;
    this.lastErrorMessage = undefined;
    if (client) {
      this.verificationState = 'KEY_PRESENT_UNVERIFIED';
      this.profile.status = 'CONFIGURED';
    } else {
      this.resetRetryConfig();
      this.verificationState = 'NOT_CONFIGURED';
      this.initClient();
    }
  }

  isConfigured(): boolean {
    this.syncClientWithEnv();
    if (this.verificationState === 'AUTH_FAILED') return false;
    if (this.customClient) return true;
    const apiKey = this.getEffectiveApiKey();
    return Boolean(apiKey && apiKey.trim().length > 0 && apiKey !== 'MY_GEMINI_API_KEY');
  }

  getVerificationState(): GeminiVerificationState {
    this.syncClientWithEnv();
    if (!this.customClient && !this.getEffectiveApiKey()) return 'NOT_CONFIGURED';
    return this.verificationState;
  }

  getLastErrorMessage(): string | undefined {
    return this.lastErrorMessage;
  }

  private ensureClient(): GeminiClientLike {
    this.syncClientWithEnv();

    if (this.customClient) {
      return this.customClient;
    }

    if (!this.client) {
      this.initClient();
    }

    if (!this.client || !this.isConfigured()) {
      const error: ProviderError = {
        code: 'MISSING_API_KEY',
        message:
          'No Gemini API key is configured on the server. Add GEMINI_API_KEY (or GOOGLE_API_KEY) to your server environment secrets, or switch to Local Ollama / Mock Dev engine.',
        providerId: 'gemini',
        statusCode: 401,
        retryable: false,
      };
      throw error;
    }

    return this.client;
  }

  private buildGenerateConfig(
    model: string,
    systemInstruction: string | undefined,
    request: ModelRequest,
    abortSignal?: AbortSignal
  ): Record<string, unknown> {
    const config: Record<string, unknown> = {};
    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }
    // Gemini 4 models deprecate legacy sampling controls (temperature, topP, topK, candidateCount)
    if (!isGemini4Model(model) && request.temperature !== undefined) {
      config.temperature = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      config.maxOutputTokens = request.maxTokens;
    }
    if (abortSignal) {
      config.abortSignal = abortSignal;
    }
    return config;
  }

  private isAuthError(details: ParsedGeminiErrorDetails): boolean {
    const combined = `${details.statusText || ''} ${details.cleanMessage} ${details.rawMessage}`;
    return (
      details.statusCode === 401 ||
      details.statusCode === 403 ||
      /API_KEY|API key|PERMISSION_DENIED|UNAUTHENTICATED/i.test(combined)
    );
  }

  private isNonRetryableClientError(details: ParsedGeminiErrorDetails): boolean {
    if (this.isAuthError(details)) return true;
    const combined = `${details.statusText || ''} ${details.cleanMessage} ${details.rawMessage}`;
    return (
      details.statusCode === 400 ||
      /INVALID_ARGUMENT/i.test(combined)
    );
  }

  private isModelUnavailableError(details: ParsedGeminiErrorDetails): boolean {
    const combined = `${details.statusText || ''} ${details.cleanMessage} ${details.rawMessage}`;
    return (
      details.statusCode === 404 ||
      /\bNOT_FOUND\b/.test(combined) ||
      /model.*not found/i.test(combined) ||
      /no longer available|deprecated/i.test(combined) ||
      /is not supported for generateContent/i.test(combined)
    );
  }

  private isTransientCapacityError(details: ParsedGeminiErrorDetails): boolean {
    if (this.isNonRetryableClientError(details)) return false;
    const combined = `${details.statusText || ''} ${details.cleanMessage} ${details.rawMessage}`;
    return (
      details.statusCode === 503 ||
      details.statusCode === 429 ||
      /\bUNAVAILABLE\b|\bRESOURCE_EXHAUSTED\b/i.test(combined) ||
      /overloaded|high demand|quota|rate.?limit/i.test(combined)
    );
  }

  private isProviderAbortOrTimeout(err: unknown): boolean {
    if (err && typeof err === 'object' && 'code' in err && 'providerId' in err) {
      const code = (err as ProviderError).code;
      return code === 'CANCELLED' || code === 'TIMEOUT';
    }
    const raw = String((err as Record<string, unknown>)?.message || err || '');
    return /AbortError|cancelled|DEADLINE_EXCEEDED|timed out/i.test(raw);
  }

  private classifyFailureAction(
    err: unknown,
    attemptIndex: number,
    maxAttemptsForModel: number,
    hasNextModel: boolean
  ): FailureAction {
    if (this.isProviderAbortOrTimeout(err)) {
      return 'THROW';
    }

    const details = parseGeminiErrorPayload(err);

    // Strictly NEVER retry or fall back on 400 / 401 / 403 client errors
    if (this.isNonRetryableClientError(details)) {
      return 'THROW';
    }

    // Model not found (404): immediately advance to next model in fallback chain
    if (this.isModelUnavailableError(details)) {
      return hasNextModel ? 'FALLBACK_NEXT_MODEL' : 'THROW';
    }

    // Transient 503 UNAVAILABLE or 429 RESOURCE_EXHAUSTED: retry up to 2x with backoff, then fall back
    if (this.isTransientCapacityError(details)) {
      if (attemptIndex < maxAttemptsForModel - 1) {
        return 'RETRY_SAME_MODEL';
      }
      return hasNextModel ? 'FALLBACK_NEXT_MODEL' : 'THROW';
    }

    return 'THROW';
  }

  private computeRetryDelayMs(
    retryIndex: number,
    overrideDelaysMs?: readonly number[]
  ): number {
    const delays =
      overrideDelaysMs && overrideDelaysMs.length > 0
        ? overrideDelaysMs
        : this.retryConfig.baseDelaysMs;
    const baseDelay = delays[retryIndex] ?? delays[delays.length - 1] ?? 2000;
    const maxJitter = Math.max(0, this.retryConfig.maxJitterMs);
    if (maxJitter === 0) return baseDelay;
    const randomVal = this.retryConfig.randomFn ? this.retryConfig.randomFn() : Math.random();
    const clampedRandom = Math.min(Math.max(randomVal, 0), 1);
    const jitter = Math.min(Math.floor(clampedRandom * (maxJitter + 1)), maxJitter);
    return baseDelay + jitter;
  }

  private async sleepWithAbort(
    ms: number,
    signal?: AbortSignal,
    requestId?: string
  ): Promise<void> {
    this.checkAborted(signal, requestId);

    if (this.retryConfig.sleepFn) {
      await this.retryConfig.sleepFn(ms, signal);
      this.checkAborted(signal, requestId);
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);

      const onAbort = () => {
        clearTimeout(timer);
        const err: ProviderError = {
          code: 'CANCELLED',
          message: `Gemini request (${requestId || 'unknown'}) was cancelled by the caller.`,
          providerId: 'gemini',
          statusCode: 499,
          retryable: false,
        };
        reject(err);
      };

      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private checkAborted(signal?: AbortSignal, requestId?: string): void {
    if (signal?.aborted) {
      const error: ProviderError = {
        code: 'CANCELLED',
        message: `Gemini request (${requestId || 'unknown'}) was cancelled by the caller.`,
        providerId: 'gemini',
        statusCode: 499,
        retryable: false,
      };
      throw error;
    }
  }

  private async withTimeoutAndAbort<T>(
    promiseFactory: () => Promise<T>,
    timeoutMs: number = 30000,
    abortSignal?: AbortSignal,
    requestId?: string
  ): Promise<T> {
    this.checkAborted(abortSignal, requestId);

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        const err: ProviderError = {
          code: 'TIMEOUT',
          message: `Gemini request timed out after ${timeoutMs}ms. Please retry or shorten the prompt.`,
          providerId: 'gemini',
          statusCode: 504,
          retryable: true,
        };
        reject(err);
      }, timeoutMs);

      const onAbort = () => {
        cleanup();
        const err: ProviderError = {
          code: 'CANCELLED',
          message: `Gemini request (${requestId || 'unknown'}) was cancelled by the caller.`,
          providerId: 'gemini',
          statusCode: 499,
          retryable: false,
        };
        reject(err);
      };

      const cleanup = () => {
        clearTimeout(timer);
        abortSignal?.removeEventListener('abort', onAbort);
      };

      abortSignal?.addEventListener('abort', onAbort, { once: true });

      promiseFactory().then(
        (val) => {
          cleanup();
          resolve(val);
        },
        (err) => {
          cleanup();
          reject(err);
        }
      );
    });
  }

  private resolveEffectiveFallbackChain(request: ModelRequest): string[] {
    if (request.fallbackModels && request.fallbackModels.length > 0) {
      const cleaned = Array.from(
        new Set(
          request.fallbackModels
            .map((m) => m.trim())
            .filter((m) => Boolean(m) && !isDisplayLabelInsteadOfModelId(m))
        )
      );
      if (cleaned.length > 0) return cleaned;
    }
    return buildGeminiFallbackChain(request.model);
  }

  async generateText(request: ModelRequest): Promise<ModelResponse> {
    const ai = this.ensureClient();
    const start = Date.now();
    const fallbackChain = this.resolveEffectiveFallbackChain(request);
    const activeRetryDelays = request.retryDelaysMs ?? this.retryConfig.baseDelaysMs;
    const timeoutMs = request.timeoutMs || 30000;
    const deadlineAt = start + timeoutMs;
    const { contents, systemInstruction } = this.formatRequestPayload(request);

    const invokeWithModel = async (targetModel: string) => {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        const err: ProviderError = {
          code: 'TIMEOUT',
          message: `Gemini request timed out after ${timeoutMs}ms. Please retry or shorten the prompt.`,
          providerId: 'gemini',
          statusCode: 504,
          retryable: true,
        };
        throw err;
      }
      return this.withTimeoutAndAbort(
        () =>
          ai.models.generateContent({
            model: targetModel,
            contents,
            config: this.buildGenerateConfig(targetModel, systemInstruction, request),
          }),
        remainingMs,
        request.abortSignal,
        request.requestId
      );
    };

    const attemptedModels: string[] = [];
    let lastErr: unknown;
    let lastModelTried = fallbackChain[0];

    for (let mIdx = 0; mIdx < fallbackChain.length; mIdx++) {
      const targetModel = fallbackChain[mIdx];
      lastModelTried = targetModel;
      attemptedModels.push(targetModel);

      const maxAttemptsForModel = 1 + activeRetryDelays.length;
      for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
        try {
          const response = await invokeWithModel(targetModel);
          const responseText = (response.text || '').trim();
          if (!responseText) {
            throw {
              code: 'PROVIDER_ERROR',
              message: `Gemini (${targetModel}) returned an empty response payload. Please retry with a clearer prompt.`,
              providerId: 'gemini',
              statusCode: 502,
              retryable: true,
            } as ProviderError;
          }

          this.verificationState = 'VERIFIED';
          this.profile.status = 'CONNECTED';
          this.lastErrorMessage = undefined;

          return {
            requestId: request.requestId,
            providerId: 'gemini',
            model: targetModel,
            text: responseText,
            finishReason: 'STOP',
            usage: {
              promptTokens: response.usageMetadata?.promptTokenCount || 0,
              completionTokens: response.usageMetadata?.candidatesTokenCount || 0,
              totalTokens: response.usageMetadata?.totalTokenCount || 0,
            },
            durationMs: Date.now() - start,
            isSimulated: false,
            executionMode: 'REMOTE_CLOUD',
          };
        } catch (err) {
          lastErr = err;
          const action = this.classifyFailureAction(
            err,
            attempt,
            maxAttemptsForModel,
            mIdx < fallbackChain.length - 1
          );
          if (action === 'RETRY_SAME_MODEL') {
            const delayMs = this.computeRetryDelayMs(attempt, activeRetryDelays);
            if (!this.retryConfig.sleepFn && Date.now() + delayMs >= deadlineAt) {
              throw this.normalizeError(err, targetModel, attemptedModels);
            }
            await this.sleepWithAbort(delayMs, request.abortSignal, request.requestId);
            continue;
          }
          if (action === 'FALLBACK_NEXT_MODEL') {
            break;
          }
          throw this.normalizeError(err, targetModel, attemptedModels);
        }
      }
    }

    throw this.normalizeError(lastErr, lastModelTried, attemptedModels);
  }

  async generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse> {
    const ai = this.ensureClient();
    const start = Date.now();
    const fallbackChain = this.resolveEffectiveFallbackChain(request);
    const activeRetryDelays = request.retryDelaysMs ?? this.retryConfig.baseDelaysMs;
    const timeoutMs = request.timeoutMs || 30000;
    const deadlineAt = start + timeoutMs;
    const effectiveFirstByteTimeoutMs =
      request.firstByteTimeoutMs && request.firstByteTimeoutMs > 0
        ? request.firstByteTimeoutMs
        : fallbackChain.length > 1 && timeoutMs >= 10000
        ? 8000
        : undefined;
    const { contents, systemInstruction } = this.formatRequestPayload(request);

    const attemptedModels: string[] = [];
    let lastErr: unknown;
    let lastModelTried = fallbackChain[0];

    for (let mIdx = 0; mIdx < fallbackChain.length; mIdx++) {
      const targetModel = fallbackChain[mIdx];
      lastModelTried = targetModel;
      attemptedModels.push(targetModel);

      const maxAttemptsForModel = 1 + activeRetryDelays.length;
      for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
        let accumulatedText = '';
        let promptTokens = 0;
        let completionTokens = 0;

        this.checkAborted(request.abortSignal, request.requestId);

        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          const timeoutErr: ProviderError = {
            code: 'TIMEOUT',
            message: `Gemini request timed out after ${timeoutMs}ms. Please retry or shorten the prompt.`,
            providerId: 'gemini',
            statusCode: 504,
            retryable: true,
          };
          throw this.normalizeError(lastErr || timeoutErr, targetModel, attemptedModels);
        }

        const attemptBudgetMs = effectiveFirstByteTimeoutMs
          ? Math.min(effectiveFirstByteTimeoutMs, remainingMs)
          : remainingMs;

        const attemptAbortController = new AbortController();
        let attemptTimedOut = false;
        let firstByteReceived = false;
        let firstByteTimer: ReturnType<typeof setTimeout> | null = null;
        let rejectAttemptGuard: ((reason: ProviderError) => void) | null = null;

        const attemptGuardPromise = new Promise<never>((_resolve, reject) => {
          rejectAttemptGuard = reject;
        });
        // Prevent unhandled rejection noise if the attempt fails/completes cleanly via another path
        attemptGuardPromise.catch(() => {});

        const onCallerAbort = () => {
          if (firstByteTimer) {
            clearTimeout(firstByteTimer);
            firstByteTimer = null;
          }
          attemptAbortController.abort(request.abortSignal?.reason);
          rejectAttemptGuard?.({
            code: 'CANCELLED',
            message: `Gemini request (${request.requestId || 'unknown'}) was cancelled by the caller.`,
            providerId: 'gemini',
            statusCode: 499,
            retryable: false,
          });
        };

        if (request.abortSignal) {
          request.abortSignal.addEventListener('abort', onCallerAbort, { once: true });
        }

        firstByteTimer = setTimeout(() => {
          if (!firstByteReceived) {
            attemptTimedOut = true;
            const timeoutErr: ProviderError = {
              code: 'TIMEOUT',
              message: `Gemini request (${targetModel}) timed out after ${attemptBudgetMs}ms before first response.`,
              providerId: 'gemini',
              statusCode: 504,
              retryable: true,
            };
            attemptAbortController.abort(new Error(timeoutErr.message));
            rejectAttemptGuard?.(timeoutErr);
          }
        }, attemptBudgetMs);

        const clearFirstByteTimer = () => {
          if (firstByteTimer) {
            clearTimeout(firstByteTimer);
            firstByteTimer = null;
          }
        };

        let iterator: AsyncIterator<{
          text?: string;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        }> | null = null;

        try {
          const responseStream = await Promise.race([
            ai.models.generateContentStream({
              model: targetModel,
              contents,
              config: this.buildGenerateConfig(
                targetModel,
                systemInstruction,
                request,
                attemptAbortController.signal
              ),
            }),
            attemptGuardPromise,
          ]);

          let streamCancelled = false;
          iterator = responseStream[Symbol.asyncIterator]();

          while (true) {
            const nextResult = await (firstByteReceived
              ? iterator.next()
              : Promise.race([iterator.next(), attemptGuardPromise]));

            if (nextResult.done) break;
            const chunk = nextResult.value;

            if (request.abortSignal?.aborted) {
              clearFirstByteTimer();
              onChunk({
                requestId: request.requestId,
                providerId: 'gemini',
                model: targetModel,
                deltaText: '',
                isFinal: true,
                finishReason: 'CANCELLED',
                isSimulated: false,
                executionMode: 'REMOTE_CLOUD',
              });
              streamCancelled = true;
              break;
            }

            const textDelta = chunk.text;
            if (textDelta) {
              if (!firstByteReceived) {
                firstByteReceived = true;
                clearFirstByteTimer();
              }
              accumulatedText += textDelta;
              onChunk({
                requestId: request.requestId,
                providerId: 'gemini',
                model: targetModel,
                deltaText: textDelta,
                isFinal: false,
                isSimulated: false,
                executionMode: 'REMOTE_CLOUD',
              });
            }

            if (chunk.usageMetadata) {
              promptTokens = chunk.usageMetadata.promptTokenCount || promptTokens;
              completionTokens = chunk.usageMetadata.candidatesTokenCount || completionTokens;
            }
          }

          clearFirstByteTimer();

          if (streamCancelled) {
            void iterator?.return?.().catch(() => {});
            return {
              requestId: request.requestId,
              providerId: 'gemini',
              model: targetModel,
              text: accumulatedText,
              finishReason: 'CANCELLED',
              usage: {
                promptTokens,
                completionTokens,
                totalTokens: promptTokens + completionTokens,
              },
              durationMs: Date.now() - start,
              isSimulated: false,
              executionMode: 'REMOTE_CLOUD',
            };
          }

          if (!accumulatedText.trim()) {
            throw {
              code: 'PROVIDER_ERROR',
              message: `Gemini (${targetModel}) completed with an empty reply. Please retry or adjust your prompt.`,
              providerId: 'gemini',
              statusCode: 502,
              retryable: true,
            } as ProviderError;
          }

          this.verificationState = 'VERIFIED';
          this.profile.status = 'CONNECTED';
          this.lastErrorMessage = undefined;

          // Signal final chunk with the exact model that answered
          onChunk({
            requestId: request.requestId,
            providerId: 'gemini',
            model: targetModel,
            deltaText: '',
            isFinal: true,
            finishReason: 'STOP',
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            },
            isSimulated: false,
            executionMode: 'REMOTE_CLOUD',
          });

          return {
            requestId: request.requestId,
            providerId: 'gemini',
            model: targetModel,
            text: accumulatedText,
            finishReason: 'STOP',
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            },
            durationMs: Date.now() - start,
            isSimulated: false,
            executionMode: 'REMOTE_CLOUD',
          };
        } catch (err) {
          clearFirstByteTimer();
          void iterator?.return?.().catch(() => {});

          lastErr = err;

          // Never retry or switch models after partial content has already been streamed
          if (accumulatedText.length > 0) {
            throw this.normalizeError(err, targetModel, attemptedModels);
          }

          // If this model timed out waiting for its first chunk (and the caller didn't cancel),
          // immediately rotate to the next model in the fallback chain if any remain in budget.
          const hasNextModel = mIdx < fallbackChain.length - 1;
          if (
            attemptTimedOut &&
            !request.abortSignal?.aborted &&
            hasNextModel &&
            Date.now() < deadlineAt
          ) {
            break;
          }

          const action = this.classifyFailureAction(
            err,
            attempt,
            maxAttemptsForModel,
            hasNextModel
          );
          if (action === 'RETRY_SAME_MODEL') {
            const delayMs = this.computeRetryDelayMs(attempt, activeRetryDelays);
            if (!this.retryConfig.sleepFn && Date.now() + delayMs >= deadlineAt) {
              throw this.normalizeError(err, targetModel, attemptedModels);
            }
            await this.sleepWithAbort(delayMs, request.abortSignal, request.requestId);
            continue;
          }
          if (action === 'FALLBACK_NEXT_MODEL') {
            break;
          }
          throw this.normalizeError(err, targetModel, attemptedModels);
        } finally {
          clearFirstByteTimer();
          if (request.abortSignal) {
            request.abortSignal.removeEventListener('abort', onCallerAbort);
          }
        }
      }
    }

    throw this.normalizeError(lastErr, lastModelTried, attemptedModels);
  }

  /**
   * Separates system instructions from conversational user/model turns
   * and merges consecutive turns of the same role for strict Gemini API compliance.
   */
  formatRequestPayload(request: ModelRequest): {
    systemInstruction?: string;
    contents: Array<{
      role: 'user' | 'model';
      parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
    }>;
  } {
    const systemParts: string[] = [];
    if (request.systemInstruction && request.systemInstruction.trim()) {
      systemParts.push(request.systemInstruction.trim());
    }

    const contents: Array<{
      role: 'user' | 'model';
      parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
    }> = [];

    for (const m of request.messages) {
      if (m.role === 'system') {
        const sysText = m.parts
          .map((p) => p.text || '')
          .join('\n')
          .trim();
        if (sysText) {
          systemParts.push(sysText);
        }
        continue;
      }

      const formattedParts: Array<{
        text?: string;
        inlineData?: { mimeType: string; data: string };
      }> = [];

      for (const part of m.parts) {
        if (part.mediaData && part.mediaMimeType) {
          formattedParts.push({
            inlineData: {
              mimeType: part.mediaMimeType,
              data: part.mediaData,
            },
          });
        }
        if (part.text && part.text.trim()) {
          formattedParts.push({ text: part.text.trim() });
        }
      }

      if (formattedParts.length === 0) continue;

      const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
      const prev = contents[contents.length - 1];
      if (prev && prev.role === role) {
        prev.parts.push(...formattedParts);
      } else {
        contents.push({
          role,
          parts: formattedParts,
        });
      }
    }

    if (contents.length === 0) {
      const error: ProviderError = {
        code: 'INVALID_REQUEST',
        message: 'ModelRequest must contain at least one non-empty user message.',
        providerId: 'gemini',
        statusCode: 400,
        retryable: false,
      };
      throw error;
    }

    return {
      systemInstruction: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
      contents,
    };
  }

  private formatModelContext(activeModel?: string, attemptedModels?: string[]): string {
    const uniqueAttempted = Array.from(new Set((attemptedModels || []).filter(Boolean)));
    if (uniqueAttempted.length > 1) {
      return `models tried: ${uniqueAttempted.join(' -> ')}`;
    }
    const modelName = activeModel || uniqueAttempted[0];
    return modelName ? `model: ${modelName}` : 'model: gemini';
  }

  private normalizeError(
    err: unknown,
    activeModel?: string,
    attemptedModels?: string[]
  ): ProviderError {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      'providerId' in err &&
      (err as ProviderError).providerId === 'gemini'
    ) {
      return err as ProviderError;
    }

    const details = parseGeminiErrorPayload(err);
    const modelContext = this.formatModelContext(activeModel, attemptedModels);
    const conciseReason = details.cleanMessage.slice(0, 220);

    if (this.isAuthError(details)) {
      const httpCode = details.statusCode === 403 ? 403 : 401;
      this.verificationState = 'AUTH_FAILED';
      this.profile.status = 'ERROR';
      this.lastErrorMessage = `Gemini API error (HTTP ${httpCode} · ${modelContext}): ${
        conciseReason || 'API key was rejected or lacks permission.'
      } Check GEMINI_API_KEY in server Secrets or switch to Local Ollama.`;
      return {
        code: 'AUTHENTICATION_FAILED',
        message: this.lastErrorMessage,
        providerId: 'gemini',
        statusCode: httpCode,
        retryable: false,
        details: details.rawMessage,
      };
    }

    if (details.statusCode === 400 || /INVALID_ARGUMENT/i.test(details.statusText || '')) {
      return {
        code: 'INVALID_REQUEST',
        message: `Gemini API error (HTTP 400 · ${modelContext}): ${conciseReason}`,
        providerId: 'gemini',
        statusCode: 400,
        retryable: false,
        details: details.rawMessage,
      };
    }

    if (
      details.statusCode === 503 ||
      /\bUNAVAILABLE\b/i.test(details.statusText || '') ||
      /overloaded|high demand/i.test(details.cleanMessage)
    ) {
      return {
        code: 'PROVIDER_ERROR',
        message: `Gemini API error (HTTP 503 · ${modelContext}): ${conciseReason}`,
        providerId: 'gemini',
        statusCode: 503,
        retryable: true,
        details: details.rawMessage,
      };
    }

    if (
      details.statusCode === 429 ||
      /\bRESOURCE_EXHAUSTED\b/i.test(details.statusText || '') ||
      /quota|rate.?limit/i.test(details.cleanMessage)
    ) {
      return {
        code: 'RATE_LIMITED',
        message: `Gemini API error (HTTP 429 · ${modelContext}): ${conciseReason}`,
        providerId: 'gemini',
        statusCode: 429,
        retryable: true,
        details: details.rawMessage,
      };
    }

    if (this.isModelUnavailableError(details)) {
      return {
        code: 'PROVIDER_ERROR',
        message: `Gemini API error (HTTP 404 · ${modelContext}): ${conciseReason}`,
        providerId: 'gemini',
        statusCode: 404,
        retryable: false,
        details: details.rawMessage,
      };
    }

    if (
      details.statusCode === 504 ||
      /DEADLINE_EXCEEDED|timed out|timeout/i.test(details.rawMessage)
    ) {
      return {
        code: 'TIMEOUT',
        message: `Gemini API error (HTTP 504 · ${modelContext}): Request timed out before receiving a response. Please retry.`,
        providerId: 'gemini',
        statusCode: 504,
        retryable: true,
        details: details.rawMessage,
      };
    }

    if (/AbortError|cancelled/i.test(details.rawMessage)) {
      return {
        code: 'CANCELLED',
        message: `Gemini request (${modelContext}) was cancelled.`,
        providerId: 'gemini',
        statusCode: 499,
        retryable: false,
        details: details.rawMessage,
      };
    }

    const effectiveStatus = details.statusCode || 500;
    return {
      code: 'PROVIDER_ERROR',
      message: `Gemini API error (HTTP ${effectiveStatus} · ${modelContext}): ${conciseReason}`,
      providerId: 'gemini',
      statusCode: effectiveStatus,
      retryable: effectiveStatus >= 500,
      details: details.rawMessage,
    };
  }
}

export const geminiProviderAdapter = new GeminiProviderAdapter();
