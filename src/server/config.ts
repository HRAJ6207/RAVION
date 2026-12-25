/**
 * Centralized RAVION Server Configuration
 *
 * Non-secret operational defaults live here as typed constants with optional
 * runtime overrides (for settings, database config, or deterministic tests)
 * instead of scattering top-level `process.env.*` reads across modules.
 *
 * Only real secret credentials (`GEMINI_API_KEY`) are read from `process.env`.
 */

export interface RavionServerConfig {
  /** Fast Gemini chat/text model default */
  geminiModel: string;
  /** Secondary fast Gemini fallback model */
  geminiFastFallbackModel: string;
  /** Gemini Pro/planning model default */
  geminiProModel: string;
  /** Gemini Live bidirectional voice primary model */
  geminiLiveModel: string;
  /** Gemini Live bidirectional voice fallback model */
  geminiLiveFallbackModel: string;
  /** Multimodal Studio fast text/grounding model */
  geminiMultimodalFastModel: string;
  /** Ordered image generation/editing model chain */
  geminiImageModels: readonly string[];
  /** Ordered video generation/animation model chain */
  geminiVideoModels: readonly string[];
  /** Ordered music generation model chain */
  geminiMusicModels: readonly string[];
  /** Speech synthesis model default */
  geminiTtsModel: string;
  /** Ordered audio transcription model chain */
  geminiTranscribeModels: readonly string[];
  /** Ordered web search grounding model chain */
  geminiSearchModels: readonly string[];
  /** Hard-disable remote cloud providers (enforces local/mock-only operation) */
  disableCloudProviders: boolean;
  /** Local SQLite database file path */
  sqlitePath: string;
  /** Default local Ollama runtime endpoint URL */
  ollamaHost: string;
  /** Default local Ollama model name */
  ollamaModel: string;
  /** Server-side allowlist of RAVION Pro license keys (fail-closed / waitlist-gated when empty) */
  proLicenseKeys: readonly string[];
  /** Optional developer RBAC allowlists */
  developerEmails: readonly string[];
  developerUids: readonly string[];
}

export const DEFAULT_SERVER_CONFIG: Readonly<RavionServerConfig> = Object.freeze({
  geminiModel: 'gemini-3.5-flash-lite',
  geminiFastFallbackModel: 'gemini-3.8-flash',
  geminiProModel: 'gemini-4-neon',
  geminiLiveModel: 'gemini-4-live',
  geminiLiveFallbackModel: 'gemini-3.8-live',
  geminiMultimodalFastModel: 'gemini-4-hydrogen',
  geminiImageModels: Object.freeze([
    'gemini-nano-banana-2.1',
    'gemini-3.1-flash-lite-image',
    'gemini-nano-banana-3',
    'gemini-3-pro-image',
  ]),
  geminiVideoModels: Object.freeze(['gemini-omni-1.1-flash', 'gemini-omni-1.2-flash']),
  geminiMusicModels: Object.freeze([
    'lyria-3.5',
    'lyria-3-clip-preview',
    'lyria-3-pro-preview',
  ]),
  geminiTtsModel: 'gemini-3.1-flash-tts-preview',
  geminiTranscribeModels: Object.freeze(['gemini-3.5-transcribe', 'gemini-4-hydrogen']),
  geminiSearchModels: Object.freeze(['gemini-3.8-flash', 'gemini-4-hydrogen']),
  disableCloudProviders: false,
  sqlitePath: 'data/ravion-local.sqlite',
  ollamaHost: 'http://127.0.0.1:11434',
  ollamaModel: 'llama3.2:3b',
  proLicenseKeys: Object.freeze([]),
  developerEmails: Object.freeze([]),
  developerUids: Object.freeze([]),
});

let runtimeOverrides: Partial<RavionServerConfig> = {};

/**
 * Returns the active server configuration (typed defaults merged with any runtime overrides).
 */
export function getServerConfig(): RavionServerConfig {
  return {
    ...DEFAULT_SERVER_CONFIG,
    ...runtimeOverrides,
  };
}

/**
 * Returns only the explicit runtime overrides currently applied (useful for distinguishing
 * default paths/models from explicitly overridden ones).
 */
export function getServerConfigOverrides(): Readonly<Partial<RavionServerConfig>> {
  return { ...runtimeOverrides };
}

/**
 * Applies partial runtime configuration overrides (e.g., from database settings or tests).
 * Pass `undefined` for a key to clear that specific override back to its default.
 */
export function setServerConfigOverrides(
  overrides: Partial<RavionServerConfig>
): RavionServerConfig {
  const next: Partial<RavionServerConfig> = { ...runtimeOverrides };
  for (const [key, value] of Object.entries(overrides) as Array<
    [keyof RavionServerConfig, RavionServerConfig[keyof RavionServerConfig] | undefined]
  >) {
    if (value === undefined) {
      delete next[key];
    } else {
      (next as Record<string, unknown>)[key] = value;
    }
  }
  runtimeOverrides = next;
  return getServerConfig();
}

/**
 * Resets all runtime configuration overrides back to typed defaults.
 */
export function resetServerConfigOverrides(): void {
  runtimeOverrides = {};
}

const PLACEHOLDER_API_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'your_gemini_api_key_here',
  'your_cloudflare_account_id',
  'your_cloudflare_api_token',
]);

export const CLOUDFLARE_WORKERS_AI_PROVIDER = 'cloudflare-workers-ai' as const;
export const CLOUDFLARE_FLUX_MODEL = '@cf/black-forest-labs/flux-1-schnell' as const;
export const CLOUDFLARE_FLUX_EDIT_MODEL = '@cf/black-forest-labs/flux-2-klein-4b' as const;

export interface CloudflareWorkersAiCredentials {
  accountId: string;
  apiToken: string;
}

/**
 * Single authoritative reader for the server-side `GEMINI_API_KEY` secret.
 * Returns `undefined` when cloud providers are disabled via config or the key is unset/placeholder.
 */
export function getGeminiApiKey(): string | undefined {
  if (getServerConfig().disableCloudProviders) {
    return undefined;
  }
  const raw = process.env.GEMINI_API_KEY;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_API_KEYS.has(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Server-only reader for optional Cloudflare Workers AI fallback credentials
 * (`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`). Never exposed to the browser.
 */
export function getCloudflareWorkersAiCredentials(): CloudflareWorkersAiCredentials | null {
  if (getServerConfig().disableCloudProviders) {
    return null;
  }
  const rawAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const rawApiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (typeof rawAccountId !== 'string' || typeof rawApiToken !== 'string') {
    return null;
  }
  const accountId = rawAccountId.trim();
  const apiToken = rawApiToken.trim();
  if (
    !accountId ||
    !apiToken ||
    PLACEHOLDER_API_KEYS.has(accountId) ||
    PLACEHOLDER_API_KEYS.has(apiToken)
  ) {
    return null;
  }
  return { accountId, apiToken };
}

const PLACEHOLDER_BILLING_SECRETS = new Set([
  'your_razorpay_key_id',
  'your_razorpay_key_secret',
  'your_razorpay_webhook_secret',
  'your_stripe_secret_key',
  'your_stripe_webhook_secret',
]);

function readCleanSecret(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_BILLING_SECRETS.has(trimmed)) return undefined;
  return trimmed;
}

export interface RazorpayBillingConfig {
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
  checkoutConfigured: boolean;
  webhookConfigured: boolean;
  configured: boolean;
}

export interface StripeBillingConfig {
  secretKey?: string;
  webhookSecret?: string;
  checkoutConfigured: boolean;
  webhookConfigured: boolean;
  configured: boolean;
}

/**
 * Server-only reader for Razorpay INR billing credentials.
 * Never exposed to the browser client.
 */
export function getRazorpayConfig(): RazorpayBillingConfig {
  const keyId = readCleanSecret(process.env.RAZORPAY_KEY_ID);
  const keySecret = readCleanSecret(process.env.RAZORPAY_KEY_SECRET);
  const webhookSecret = readCleanSecret(process.env.RAZORPAY_WEBHOOK_SECRET);
  const checkoutConfigured = Boolean(keyId && keySecret);
  const webhookConfigured = Boolean(webhookSecret);
  return {
    keyId,
    keySecret,
    webhookSecret,
    checkoutConfigured,
    webhookConfigured,
    configured: checkoutConfigured && webhookConfigured,
  };
}

/**
 * Server-only reader for Stripe USD billing credentials.
 * Never exposed to the browser client.
 */
export function getStripeConfig(): StripeBillingConfig {
  const secretKey = readCleanSecret(process.env.STRIPE_SECRET_KEY);
  const webhookSecret = readCleanSecret(process.env.STRIPE_WEBHOOK_SECRET);
  const checkoutConfigured = Boolean(secretKey);
  const webhookConfigured = Boolean(webhookSecret);
  return {
    secretKey,
    webhookSecret,
    checkoutConfigured,
    webhookConfigured,
    configured: checkoutConfigured && webhookConfigured,
  };
}

