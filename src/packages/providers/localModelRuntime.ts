/**
 * REVION Real Local AI Engine & Provider-Independent Runtime (Phase 6)
 * 
 * Strict Invariants:
 * 1. Provider-independent architecture:
 *    - Real local inference server (e.g., Ollama) via replaceable ILocalInferenceEngine adapter.
 *    - Zero hardcoded vendor dependencies in REVION core.
 * 2. Mobile / Phone-Friendly Development Workflow:
 *    - App platform is ONLINE and manageable from phone even when laptop is sleeping.
 *    - Laptop is an optional compute host, not a blocker for developing the project.
 *    - When laptop is unavailable, clearly report host status. Zero silent cloud fallback.
 * 3. Honest Runtime States:
 *    - LOCAL_HOST_AVAILABLE: Laptop daemon is reachable over network/mesh/loopback.
 *    - LOCAL_MODEL_AVAILABLE: Laptop daemon reachable AND requested model verified.
 *    - LOCAL_MODEL_MISSING: Laptop daemon reachable, but target model is not downloaded.
 *    - LOCAL_HOST_UNREACHABLE: Laptop daemon unreachable (offline/sleeping).
 *    - INFERENCE_FAILED: Execution / tensor memory error during generation.
 * 4. Production Resilience:
 *    - Full timeout deadlines (request.timeoutMs || 60000ms).
 *    - Real AbortSignal cancellation propagation.
 *    - Safe remote authentication (Bearer auth tokens for private tunnels).
 *    - Streaming ndjson chunk consumption with graceful abort.
 */

import { getServerConfig, getServerConfigOverrides } from '../../server/config.ts';
import {
  IModelProvider,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ProviderError,
  ProviderProfile,
  StreamChunk,
} from './types.ts';

export type LocalRuntimeStatus =
  | 'LOCAL_HOST_AVAILABLE'
  | 'LOCAL_MODEL_AVAILABLE'
  | 'LOCAL_MODEL_MISSING'
  | 'LOCAL_HOST_UNREACHABLE'
  | 'INFERENCE_FAILED'
  // Backwards-compatibility aliases
  | 'LOCAL_RUNTIME_UNAVAILABLE'
  | 'LOCAL_INFERENCE_FAILED';

export type ConnectionMode = 'LOCAL_LOOPBACK' | 'PRIVATE_MESH_VPN' | 'SECURE_REMOTE_TUNNEL';

export interface LocalModelSpecification {
  id: string;
  name: string;
  parameters: string;
  quantization: string;
  recommendedRamGb: number;
  recommendedVramGb: number;
  diskSizeGb: number;
  license: string;
  description: string;
}

/**
 * Standard Hardware & Model Catalog with RAM/VRAM Needs & Licenses
 * Documented explicitly so users know hardware needs before pulling models.
 */
export const LOCAL_MODEL_CATALOG: LocalModelSpecification[] = [
  {
    id: 'llama3.2:1b',
    name: 'Llama 3.2 1B',
    parameters: '1.24B',
    quantization: 'Q4_K_M',
    recommendedRamGb: 2,
    recommendedVramGb: 1.5,
    diskSizeGb: 1.3,
    license: 'Meta Llama 3.2 Community License',
    description: 'Ultra-lightweight edge model. Runs on low-spec laptops and mobile devices.',
  },
  {
    id: 'llama3.2:3b',
    name: 'Llama 3.2 3B',
    parameters: '3.21B',
    quantization: 'Q4_K_M',
    recommendedRamGb: 4,
    recommendedVramGb: 3.5,
    diskSizeGb: 2.0,
    license: 'Meta Llama 3.2 Community License',
    description: 'Balanced speed and capability. Excellent for general local instruction following.',
  },
  {
    id: 'qwen2.5:7b',
    name: 'Qwen 2.5 7B',
    parameters: '7.61B',
    quantization: 'Q4_K_M',
    recommendedRamGb: 8,
    recommendedVramGb: 6.0,
    diskSizeGb: 4.7,
    license: 'Apache 2.0',
    description: 'Strong coding, reasoning, and multi-turn instruction fidelity.',
  },
  {
    id: 'mistral:7b',
    name: 'Mistral 7B Instruct',
    parameters: '7.24B',
    quantization: 'Q4_0',
    recommendedRamGb: 8,
    recommendedVramGb: 6.0,
    diskSizeGb: 4.1,
    license: 'Apache 2.0',
    description: 'Solid reasoning performance with permissive open license.',
  },
  {
    id: 'deepseek-r1:8b',
    name: 'DeepSeek-R1 Distill Llama 8B',
    parameters: '8.03B',
    quantization: 'Q4_K_M',
    recommendedRamGb: 10,
    recommendedVramGb: 8.0,
    diskSizeGb: 4.9,
    license: 'MIT License',
    description: 'Specialized local chain-of-thought mathematical and algorithmic reasoner.',
  },
  {
    id: 'phi3.5:3.8b',
    name: 'Phi 3.5 Mini',
    parameters: '3.82B',
    quantization: 'Q4_K_M',
    recommendedRamGb: 5,
    recommendedVramGb: 4.0,
    diskSizeGb: 2.2,
    license: 'MIT License',
    description: 'Compact high-density reasoning model optimized for low memory footprints.',
  },
];

export interface LocalHealthCheckResult {
  status: LocalRuntimeStatus;
  hostStatus: 'LOCAL_HOST_AVAILABLE' | 'LOCAL_HOST_UNREACHABLE';
  modelStatus: 'LOCAL_MODEL_AVAILABLE' | 'LOCAL_MODEL_MISSING' | 'NOT_CHECKED';
  endpoint: string;
  daemonVersion?: string;
  installedModels: string[];
  activeModel: string;
  isAvailable: boolean;
  isHostReachable: boolean;
  connectionMode: ConnectionMode;
  isRemote: boolean;
  hasAuthToken: boolean;
  appAvailability: 'ONLINE';
  inferenceAvailability: 'AVAILABLE' | 'UNAVAILABLE';
  setupInstructions: string[];
  message: string;
  durationMs?: number;
}

export interface LocalRuntimeConfig {
  endpoint: string;
  defaultModel: string;
  authToken?: string;
  connectionMode: ConnectionMode;
}

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  '169.254.169.254',
  'fd00:ec2::254',
]);

function isBlockedPrivateOrMetadataHost(rawHostname: string): { blocked: boolean; reason?: string } {
  const hostname = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

  // Explicit allowlist for local Ollama daemon
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return { blocked: false };
  }

  // Explicit allowlist for Tailscale MagicDNS hostnames
  if (hostname.endsWith('.ts.net')) {
    return { blocked: false };
  }

  // Block known cloud metadata hostnames and internal suffixes
  if (
    BLOCKED_METADATA_HOSTS.has(hostname) ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    return {
      blocked: true,
      reason: `Endpoint host '${hostname}' is blocked (cloud metadata or internal-only host).`,
    };
  }

  // IPv4 address checks (Node URL canonicalizes hex/octal/integer IPv4 forms to dotted quad)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((part) => Number(part));
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return { blocked: true, reason: `Invalid IPv4 host '${hostname}'.` };
    }
    const [a, b] = octets;

    // Allow Tailscale CGNAT mesh range (100.64.0.0/10)
    if (a === 100 && b >= 64 && b <= 127) {
      return { blocked: false };
    }

    // Block unspecified (0.0.0.0/8), non-127.0.0.1 loopback (127.0.0.0/8),
    // cloud metadata / link-local (169.254.0.0/16), RFC1918 private ranges,
    // and multicast/reserved ranges (224.0.0.0+)
    if (
      a === 0 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return {
        blocked: true,
        reason: `Endpoint IP '${hostname}' is blocked (private, link-local, loopback, or metadata range). Use http://127.0.0.1:11434, Tailscale (100.64.0.0/10), or an HTTPS tunnel.`,
      };
    }

    return { blocked: false };
  }

  // IPv6 literal checks: block loopback, unspecified, link-local, unique-local, multicast, and IPv4-mapped ranges
  if (hostname.includes(':')) {
    const lower = hostname.toLowerCase();
    if (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('::ffff:') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('ff')
    ) {
      return {
        blocked: true,
        reason: `Endpoint IPv6 host '${hostname}' is blocked (private, loopback, link-local, or metadata range).`,
      };
    }
  }

  return { blocked: false };
}

export function validateEndpointUrl(url: string): {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  if (typeof url !== 'string' || !url.trim()) {
    return { valid: false, error: 'Endpoint URL must be a non-empty string.' };
  }
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        error: `Unsupported endpoint protocol '${parsed.protocol}'. Use http:// or https://.`,
      };
    }
    if (parsed.username || parsed.password) {
      return {
        valid: false,
        error: 'Endpoint URL must not embed credentials; configure an auth token separately.',
      };
    }
    const hostCheck = isBlockedPrivateOrMetadataHost(parsed.hostname);
    if (hostCheck.blocked) {
      return {
        valid: false,
        error: hostCheck.reason || `Blocked endpoint host '${parsed.hostname}'.`,
      };
    }
    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    const normalizedUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;
    return { valid: true, normalizedUrl };
  } catch {
    return {
      valid: false,
      error: `Invalid endpoint URL '${trimmed}'. Expected format: http://127.0.0.1:11434 or http://100.x.y.z:11434.`,
    };
  }
}

export function validateModelName(model: string): {
  valid: boolean;
  normalizedModel?: string;
  error?: string;
} {
  if (typeof model !== 'string' || !model.trim()) {
    return { valid: false, error: 'Model name must be a non-empty string.' };
  }
  const trimmed = model.trim();
  if (trimmed.length > 128 || !/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    return {
      valid: false,
      error: `Invalid model identifier '${trimmed}'.`,
    };
  }
  return { valid: true, normalizedModel: trimmed };
}

/**
 * Replaceable Local Inference Engine Interface
 * Decouples the underlying local inference server (Ollama, vLLM, LM Studio, etc.) from REVION's core.
 */
export interface ILocalInferenceEngine {
  readonly engineType: string;
  checkHealth(targetModel: string, probeHostOnly?: boolean): Promise<LocalHealthCheckResult>;
  discoverModels(): Promise<string[]>;
  generateText(request: ModelRequest): Promise<ModelResponse>;
  generateStream(request: ModelRequest, onChunk: (chunk: StreamChunk) => void): Promise<ModelResponse>;
  setEndpoint(url: string): void;
  getEndpoint(): string;
  setAuthToken(token?: string): void;
  getAuthToken(): string | undefined;
  setCustomFetch(fetcher?: typeof fetch): void;
}

/**
 * Genuine Ollama Local Inference Adapter
 * Communicates with the Ollama REST API over loopback, private mesh VPN, or secure tunnel.
 */
export class OllamaInferenceEngine implements ILocalInferenceEngine {
  readonly engineType = 'ollama';
  private endpointUrl: string;
  private authToken?: string;
  private authHeaderName: string = 'Authorization';
  private customFetch?: typeof fetch;

  constructor(
    endpointUrl: string = 'http://127.0.0.1:11434',
    authToken?: string,
    customFetch?: typeof fetch
  ) {
    this.endpointUrl = endpointUrl.trim().replace(/\/+$/, '');
    this.authToken = authToken;
    this.customFetch = customFetch;
  }

  setEndpoint(url: string): void {
    const check = validateEndpointUrl(url);
    if (!check.valid || !check.normalizedUrl) {
      throw new Error(check.error || 'Invalid Ollama endpoint URL.');
    }
    this.endpointUrl = check.normalizedUrl;
  }

  getEndpoint(): string {
    return this.endpointUrl;
  }

  setAuthToken(token?: string): void {
    this.authToken = token ? token.trim() : undefined;
  }

  getAuthToken(): string | undefined {
    return this.authToken;
  }

  setAuthHeaderName(header: string): void {
    this.authHeaderName = header.trim() || 'Authorization';
  }

  setCustomFetch(fetcher?: typeof fetch): void {
    this.customFetch = fetcher;
  }

  private getRequestHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.authToken && this.authToken.trim()) {
      const cleanToken = this.authToken.trim();
      if (this.authHeaderName.toLowerCase() === 'authorization') {
        headers['Authorization'] = cleanToken.startsWith('Bearer ') ? cleanToken : `Bearer ${cleanToken}`;
      } else {
        headers[this.authHeaderName] = cleanToken;
      }
    }
    return headers;
  }

  private getConnectionMode(): ConnectionMode {
    const ep = this.endpointUrl.toLowerCase();
    if (ep.includes('127.0.0.1') || ep.includes('localhost')) {
      return 'LOCAL_LOOPBACK';
    }
    if (ep.startsWith('https://') || ep.includes('trycloudflare.com') || ep.includes('ngrok')) {
      return 'SECURE_REMOTE_TUNNEL';
    }
    if (ep.includes('100.') || ep.includes('192.168.') || ep.includes('10.') || ep.includes('.ts.net')) {
      return 'PRIVATE_MESH_VPN';
    }
    return 'SECURE_REMOTE_TUNNEL';
  }

  private isRemote(): boolean {
    const ep = this.endpointUrl.toLowerCase();
    return !ep.includes('127.0.0.1') && !ep.includes('localhost');
  }

  async checkHealth(targetModel: string, probeHostOnly?: boolean): Promise<LocalHealthCheckResult> {
    const fetchFn = this.customFetch || globalThis.fetch;
    const mode = this.getConnectionMode();
    const remote = this.isRemote();
    const hasAuth = Boolean(this.authToken && this.authToken.length > 0);
    const startTime = Date.now();

    try {
      // 1. Probe version endpoint with 3.0s timeout
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);

      const versionRes = await fetchFn(`${this.endpointUrl}/api/version`, {
        method: 'GET',
        headers: this.getRequestHeaders(),
        signal: controller.signal,
      }).catch((err) => {
        clearTimeout(timeout);
        throw err;
      });

      clearTimeout(timeout);

      if (!versionRes.ok) {
        const durationMs = Date.now() - startTime;
        return {
          status: 'LOCAL_HOST_UNREACHABLE',
          hostStatus: 'LOCAL_HOST_UNREACHABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: false,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: this.getSetupInstructions(),
          message: `Local inference host responded with HTTP ${versionRes.status} at ${this.endpointUrl}.`,
          durationMs,
        };
      }

      const versionData = await versionRes.json().catch(() => null);
      if (
        !versionData ||
        typeof versionData !== 'object' ||
        typeof versionData.version !== 'string' ||
        !versionData.version.trim()
      ) {
        const durationMs = Date.now() - startTime;
        return {
          status: 'LOCAL_HOST_UNREACHABLE',
          hostStatus: 'LOCAL_HOST_UNREACHABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: false,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: this.getSetupInstructions(),
          message: `Invalid Ollama version response at ${this.endpointUrl}/api/version (expected JSON with version string).`,
          durationMs,
        };
      }

      const daemonVersion = versionData.version.trim();

      if (probeHostOnly) {
        const durationMs = Date.now() - startTime;
        return {
          status: 'LOCAL_HOST_AVAILABLE',
          hostStatus: 'LOCAL_HOST_AVAILABLE',
          modelStatus: 'NOT_CHECKED',
          endpoint: this.endpointUrl,
          daemonVersion,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: true,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: [],
          message: `Inference host reachable: Ollama v${daemonVersion} active at ${this.endpointUrl}.`,
          durationMs,
        };
      }

      // 2. Discover installed models via /api/tags
      const tagsController = new AbortController();
      const tagsTimeout = setTimeout(() => tagsController.abort(), 3000);

      const tagsRes = await fetchFn(`${this.endpointUrl}/api/tags`, {
        method: 'GET',
        headers: this.getRequestHeaders(),
        signal: tagsController.signal,
      }).catch((err) => {
        clearTimeout(tagsTimeout);
        throw err;
      });

      clearTimeout(tagsTimeout);

      if (!tagsRes.ok) {
        const durationMs = Date.now() - startTime;
        return {
          status: 'LOCAL_HOST_AVAILABLE',
          hostStatus: 'LOCAL_HOST_AVAILABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          daemonVersion,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: true,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: this.getSetupInstructions(),
          message: `Inference host active (v${daemonVersion}), but unable to list models at ${this.endpointUrl}.`,
          durationMs,
        };
      }

      const tagsData = await tagsRes.json().catch(() => null);
      if (!tagsData || typeof tagsData !== 'object' || !Array.isArray(tagsData.models)) {
        const durationMs = Date.now() - startTime;
        return {
          status: 'LOCAL_MODEL_MISSING',
          hostStatus: 'LOCAL_HOST_AVAILABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          daemonVersion,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: true,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: this.getSetupInstructions(),
          message: `Invalid model catalog response from Ollama at ${this.endpointUrl}/api/tags.`,
          durationMs,
        };
      }

      const installedModels: string[] = tagsData.models
        .map((m: { name?: string; model?: string }) =>
          typeof m?.name === 'string' ? m.name : typeof m?.model === 'string' ? m.model : ''
        )
        .filter((name: string) => name.length > 0);

      const exactMatch = installedModels.some(
        (m) => m === targetModel || m === `${targetModel}:latest` || m.startsWith(`${targetModel}:`)
      );

      const durationMs = Date.now() - startTime;

      if (!exactMatch && installedModels.length === 0) {
        return {
          status: 'LOCAL_MODEL_MISSING',
          hostStatus: 'LOCAL_HOST_AVAILABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          daemonVersion,
          installedModels: [],
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: true,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: [
            `Laptop Ollama runtime is reachable (v${daemonVersion}), but zero models are installed.`,
            `Run on your laptop: ollama pull ${targetModel}`,
            `Alternatively, select a lightweight model: ollama pull llama3.2:1b`,
          ],
          message: `No local models installed in Ollama. Pull '${targetModel}' on your laptop to start offline inference.`,
          durationMs,
        };
      }

      if (!exactMatch) {
        return {
          status: 'LOCAL_MODEL_MISSING',
          hostStatus: 'LOCAL_HOST_AVAILABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: this.endpointUrl,
          daemonVersion,
          installedModels,
          activeModel: targetModel,
          isAvailable: false,
          isHostReachable: true,
          connectionMode: mode,
          isRemote: remote,
          hasAuthToken: hasAuth,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          setupInstructions: [
            `Model '${targetModel}' is not downloaded on your laptop yet.`,
            `Run on laptop terminal: ollama pull ${targetModel}`,
            `Or switch active model to one of: ${installedModels.join(', ')}`,
          ],
          message: `Model '${targetModel}' not found on laptop. Installed: ${installedModels.join(', ') || 'none'}.`,
          durationMs,
        };
      }

      // Both host and model verified!
      return {
        status: 'LOCAL_MODEL_AVAILABLE',
        hostStatus: 'LOCAL_HOST_AVAILABLE',
        modelStatus: 'LOCAL_MODEL_AVAILABLE',
        endpoint: this.endpointUrl,
        daemonVersion,
        installedModels,
        activeModel: targetModel,
        isAvailable: true,
        isHostReachable: true,
        connectionMode: mode,
        isRemote: remote,
        hasAuthToken: hasAuth,
        appAvailability: 'ONLINE',
        inferenceAvailability: 'AVAILABLE',
        setupInstructions: [],
        message: `Local inference host verified: Ollama v${daemonVersion} with active model '${targetModel}'.`,
        durationMs,
      };
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const durationMs = Date.now() - startTime;

      return {
        status: 'LOCAL_HOST_UNREACHABLE',
        hostStatus: 'LOCAL_HOST_UNREACHABLE',
        modelStatus: 'LOCAL_MODEL_MISSING',
        endpoint: this.endpointUrl,
        installedModels: [],
        activeModel: targetModel,
        isAvailable: false,
        isHostReachable: false,
        connectionMode: mode,
        isRemote: remote,
        hasAuthToken: hasAuth,
        appAvailability: 'ONLINE',
        inferenceAvailability: 'UNAVAILABLE',
        setupInstructions: this.getSetupInstructions(),
        message: `Local runtime daemon unreachable [LOCAL_HOST_UNREACHABLE] [LOCAL_RUNTIME_UNAVAILABLE] at ${this.endpointUrl} (${errMsg}).`,
        durationMs,
      };
    }
  }

  async discoverModels(): Promise<string[]> {
    const fetchFn = this.customFetch || globalThis.fetch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    try {
      const res = await fetchFn(`${this.endpointUrl}/api/tags`, {
        method: 'GET',
        headers: this.getRequestHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return [];
      const data = await res.json().catch(() => ({ models: [] }));
      if (Array.isArray(data.models)) {
        return data.models.map((m: { name?: string; model?: string }) => m.name || m.model || '');
      }
      return [];
    } catch {
      clearTimeout(timeout);
      return [];
    }
  }

  async generateText(request: ModelRequest): Promise<ModelResponse> {
    const fetchFn = this.customFetch || globalThis.fetch;
    const modelToUse = request.model || 'llama3.2:3b';
    const startTime = Date.now();

    // Verify local daemon status first
    const health = await this.checkHealth(modelToUse);
    if (!health.isAvailable) {
      const isMissing = health.status === 'LOCAL_MODEL_MISSING';
      const err: ProviderError = {
        code: isMissing ? 'MODEL_UNAVAILABLE' : 'NETWORK_ERROR',
        message: `Local inference unavailable: [${health.status}] ${health.message}`,
        providerId: 'ollama',
        retryable: health.status === 'LOCAL_HOST_UNREACHABLE' || health.status === 'LOCAL_RUNTIME_UNAVAILABLE',
        details: health.setupInstructions.join('\n'),
      };
      throw err;
    }

    // Cancellation check before starting
    if (request.abortSignal?.aborted) {
      const cancelErr: ProviderError = {
        code: 'PROVIDER_ERROR',
        message: 'Local inference was cancelled by client before execution.',
        providerId: 'ollama',
        retryable: false,
      };
      throw cancelErr;
    }

    // Configure timeout and cancellation controller
    const timeoutMs = request.timeoutMs || 60000;
    const controller = new AbortController();
    let wasCancelled = false;
    let wasTimedOut = false;

    const timeoutHandle = setTimeout(() => {
      wasTimedOut = true;
      controller.abort();
    }, timeoutMs);

    const onAbort = () => {
      wasCancelled = true;
      controller.abort();
    };

    if (request.abortSignal) {
      request.abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const chatMessages = this.formatMessagesForOllama(request.messages, request.systemInstruction);

      const response = await fetchFn(`${this.endpointUrl}/api/chat`, {
        method: 'POST',
        headers: this.getRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          model: modelToUse,
          messages: chatMessages,
          stream: false,
          options: {
            temperature: request.temperature ?? 0.7,
            num_predict: request.maxTokens ?? 2048,
            stop: request.stopSequences,
          },
        }),
      });

      clearTimeout(timeoutHandle);
      if (request.abortSignal) {
        request.abortSignal.removeEventListener('abort', onAbort);
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(`Local engine responded with HTTP ${response.status}: ${errorText}`);
      }

      let data: Record<string, any>;
      try {
        data = await response.json();
      } catch {
        throw new Error('Invalid JSON response received from Ollama /api/chat endpoint.');
      }

      if (!data || typeof data !== 'object') {
        throw new Error('Empty or non-object JSON payload received from Ollama /api/chat.');
      }

      if (typeof data.error === 'string' && data.error.trim()) {
        throw new Error(`Ollama error: ${data.error.trim()}`);
      }

      const outputText = data.message?.content;
      if (typeof outputText !== 'string' || !outputText.trim()) {
        throw new Error(
          'Invalid Ollama response schema: missing or empty assistant message.content.'
        );
      }

      const completionTokens = data.eval_count || Math.ceil(outputText.length / 4);
      const promptTokens = data.prompt_eval_count || 50;

      return {
        requestId: request.requestId,
        providerId: 'ollama',
        model: modelToUse,
        text: outputText,
        finishReason: data.done ? 'STOP' : 'MAX_TOKENS',
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
        durationMs: Date.now() - startTime,
        isSimulated: false,
        executionMode: 'LOCAL_MODEL',
      };
    } catch (err: unknown) {
      clearTimeout(timeoutHandle);
      if (request.abortSignal) {
        request.abortSignal.removeEventListener('abort', onAbort);
      }

      if (wasCancelled || request.abortSignal?.aborted) {
        const provErr: ProviderError = {
          code: 'PROVIDER_ERROR',
          message: 'Local inference execution was cancelled by client.',
          providerId: 'ollama',
          retryable: false,
        };
        throw provErr;
      }

      if (wasTimedOut) {
        const provErr: ProviderError = {
          code: 'TIMEOUT',
          message: `Local inference execution timed out after ${timeoutMs}ms.`,
          providerId: 'ollama',
          retryable: true,
        };
        throw provErr;
      }

      const msg = err instanceof Error ? err.message : String(err);
      const provErr: ProviderError = {
        code: 'PROVIDER_ERROR',
        message: `Local inference execution failed [INFERENCE_FAILED] [LOCAL_INFERENCE_FAILED]: ${msg}`,
        providerId: 'ollama',
        retryable: true,
      };
      throw provErr;
    }
  }

  async generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse> {
    const fetchFn = this.customFetch || globalThis.fetch;
    const modelToUse = request.model || 'llama3.2:3b';
    const startTime = Date.now();

    // Verify local daemon status first
    const health = await this.checkHealth(modelToUse);
    if (!health.isAvailable) {
      const isMissing = health.status === 'LOCAL_MODEL_MISSING';
      const err: ProviderError = {
        code: isMissing ? 'MODEL_UNAVAILABLE' : 'NETWORK_ERROR',
        message: `Local streaming unavailable: [${health.status}] ${health.message}`,
        providerId: 'ollama',
        retryable: health.status === 'LOCAL_HOST_UNREACHABLE' || health.status === 'LOCAL_RUNTIME_UNAVAILABLE',
        details: health.setupInstructions.join('\n'),
      };
      throw err;
    }

    if (request.abortSignal?.aborted) {
      const cancelErr: ProviderError = {
        code: 'PROVIDER_ERROR',
        message: 'Local stream execution was cancelled before start.',
        providerId: 'ollama',
        retryable: false,
      };
      throw cancelErr;
    }

    const timeoutMs = request.timeoutMs || 60000;
    const controller = new AbortController();
    let wasCancelled = false;
    let wasTimedOut = false;

    const timeoutHandle = setTimeout(() => {
      wasTimedOut = true;
      controller.abort();
    }, timeoutMs);

    const onAbort = () => {
      wasCancelled = true;
      controller.abort();
    };

    if (request.abortSignal) {
      request.abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const chatMessages = this.formatMessagesForOllama(request.messages, request.systemInstruction);

      const response = await fetchFn(`${this.endpointUrl}/api/chat`, {
        method: 'POST',
        headers: this.getRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          model: modelToUse,
          messages: chatMessages,
          stream: true,
          options: {
            temperature: request.temperature ?? 0.7,
            num_predict: request.maxTokens ?? 2048,
            stop: request.stopSequences,
          },
        }),
      });

      if (!response.ok || !response.body) {
        clearTimeout(timeoutHandle);
        const errorText = await response.text().catch(() => '');
        throw new Error(`Local engine streaming responded with HTTP ${response.status}: ${errorText}`);
      }

      let accumulatedText = '';
      let promptTokens = 50;
      let completionTokens = 0;
      let validChunkCount = 0;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processNdjsonLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;

        let chunkData: Record<string, any>;
        try {
          chunkData = JSON.parse(trimmed);
        } catch {
          throw new Error(`Invalid NDJSON stream chunk received from Ollama: '${trimmed.slice(0, 80)}'`);
        }

        if (!chunkData || typeof chunkData !== 'object') {
          throw new Error('Invalid non-object stream chunk received from Ollama.');
        }

        if (typeof chunkData.error === 'string' && chunkData.error.trim()) {
          throw new Error(`Ollama stream error: ${chunkData.error.trim()}`);
        }

        const hasMessageContent = typeof chunkData.message?.content === 'string';
        const hasDoneFlag = typeof chunkData.done === 'boolean';
        if (!hasMessageContent && !hasDoneFlag) {
          throw new Error('Invalid Ollama stream chunk schema: missing message.content and done fields.');
        }

        validChunkCount += 1;
        const delta = hasMessageContent ? chunkData.message.content : '';
        accumulatedText += delta;

        if (chunkData.prompt_eval_count) {
          promptTokens = chunkData.prompt_eval_count;
        }
        if (chunkData.eval_count) {
          completionTokens = chunkData.eval_count;
        }

        onChunk({
          requestId: request.requestId,
          providerId: 'ollama',
          deltaText: delta,
          isFinal: Boolean(chunkData.done),
          finishReason: chunkData.done ? 'STOP' : undefined,
          isSimulated: false,
          executionMode: 'LOCAL_MODEL',
        });
      };

      while (true) {
        if (request.abortSignal?.aborted || wasCancelled) {
          await reader.cancel().catch(() => {});
          break;
        }

        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (request.abortSignal?.aborted || wasCancelled) {
            break;
          }
          processNdjsonLine(line);
        }
      }

      if (!wasCancelled && !request.abortSignal?.aborted && buffer.trim()) {
        processNdjsonLine(buffer);
      }

      clearTimeout(timeoutHandle);
      if (request.abortSignal) {
        request.abortSignal.removeEventListener('abort', onAbort);
      }

      if (wasCancelled || request.abortSignal?.aborted) {
        return {
          requestId: request.requestId,
          providerId: 'ollama',
          model: modelToUse,
          text: accumulatedText,
          finishReason: 'CANCELLED',
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
          },
          durationMs: Date.now() - startTime,
          isSimulated: false,
          executionMode: 'LOCAL_MODEL',
        };
      }

      if (validChunkCount === 0 || !accumulatedText.trim()) {
        throw new Error('Ollama stream completed without producing any valid assistant response text.');
      }

      return {
        requestId: request.requestId,
        providerId: 'ollama',
        model: modelToUse,
        text: accumulatedText,
        finishReason: 'STOP',
        usage: {
          promptTokens,
          completionTokens: completionTokens || Math.ceil(accumulatedText.length / 4),
          totalTokens: promptTokens + (completionTokens || Math.ceil(accumulatedText.length / 4)),
        },
        durationMs: Date.now() - startTime,
        isSimulated: false,
        executionMode: 'LOCAL_MODEL',
      };
    } catch (err: unknown) {
      clearTimeout(timeoutHandle);
      if (request.abortSignal) {
        request.abortSignal.removeEventListener('abort', onAbort);
      }

      if (wasCancelled || request.abortSignal?.aborted) {
        const provErr: ProviderError = {
          code: 'PROVIDER_ERROR',
          message: 'Local streaming was cancelled by client.',
          providerId: 'ollama',
          retryable: false,
        };
        throw provErr;
      }

      if (wasTimedOut) {
        const provErr: ProviderError = {
          code: 'TIMEOUT',
          message: `Local stream execution timed out after ${timeoutMs}ms.`,
          providerId: 'ollama',
          retryable: true,
        };
        throw provErr;
      }

      const msg = err instanceof Error ? err.message : String(err);
      const provErr: ProviderError = {
        code: 'PROVIDER_ERROR',
        message: `Local stream execution failed [INFERENCE_FAILED] [LOCAL_INFERENCE_FAILED]: ${msg}`,
        providerId: 'ollama',
        retryable: true,
      };
      throw provErr;
    }
  }

  private formatMessagesForOllama(
    messages: ModelMessage[],
    systemInstruction?: string
  ): Array<{ role: string; content: string }> {
    const formatted: Array<{ role: string; content: string }> = [];

    if (systemInstruction) {
      formatted.push({ role: 'system', content: systemInstruction });
    }

    messages.forEach((msg) => {
      const text = msg.parts.map((p) => p.text || '').join('\n');
      formatted.push({
        role: msg.role === 'assistant' ? 'assistant' : msg.role === 'system' ? 'system' : 'user',
        content: text,
      });
    });

    return formatted;
  }

  private getSetupInstructions(): string[] {
    const ep = this.endpointUrl;
    return [
      '--- PHONE & LAPTOP WORKFLOW GUIDE ---',
      '1. APP ON PHONE, INFERENCE ON LAPTOP:',
      '   - You can manage, edit, and develop RAVION on your phone in Google AI Studio anytime.',
      '   - Your laptop is an intermittent inference compute host that can be powered on when needed.',
      '   - While the laptop is off, RAVION is fully functional in development mode with the Mock Emulator.',
      '2. CONNECTION MODES:',
      '   A. Private Mesh VPN (Tailscale) [RECOMMENDED]:',
      '      Install Tailscale on your laptop and phone. Use your laptop\'s Tailscale IP: http://100.x.y.z:11434.',
      '      This is encrypted end-to-end and requires zero public internet port forwarding.',
      '   B. SSH Reverse Tunnel:',
      '      Forward laptop port 11434 to your cloud dev session: ssh -R 11434:localhost:11434 ...',
      '   C. Secured HTTPS Tunnel with Auth Token:',
      '      Expose Ollama behind an authenticated HTTPS proxy (Cloudflare Tunnel/Caddy) with Bearer token.',
      '   D. Single-Machine Loopback:',
      '      When developing directly on your laptop, use http://127.0.0.1:11434.',
      '3. SECURITY WARNING:',
      '   - Never expose port 11434 directly to the raw public internet without transport encryption and authentication!',
      '   - Localhost on your phone DOES NOT reach localhost on your laptop.',
      `4. CURRENT TARGET ENDPOINT: ${ep}`,
    ];
  }
}

/**
 * RAVION Local Model Runtime
 * Implements IModelProvider and delegates to a pluggable ILocalInferenceEngine.
 */
export class LocalModelRuntime implements IModelProvider {
  private engine: ILocalInferenceEngine;
  private defaultModel: string;
  private customConnectionMode?: ConnectionMode;
  private cachedStatus: LocalRuntimeStatus = 'LOCAL_HOST_UNREACHABLE';
  private cachedInstalledModels: string[] = [];

  readonly profile: ProviderProfile = {
    id: 'ollama',
    name: 'Local Model Engine (Laptop / Ollama)',
    type: 'LOCAL_EDGE',
    executionMode: 'LOCAL_MODEL',
    defaultModel: 'llama3.2:3b',
    supportedModels: LOCAL_MODEL_CATALOG.map((m) => m.id),
    capabilities: {
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 131072,
      maxOutputTokens: 4096,
    },
    status: 'NOT_CONFIGURED',
    isSimulated: false,
  };

  constructor(
    endpointUrl: string = getServerConfig().ollamaHost,
    defaultModel: string = getServerConfig().ollamaModel,
    customFetch?: typeof fetch,
    customEngine?: ILocalInferenceEngine
  ) {
    const overrides = getServerConfigOverrides();
    const initialEndpoint = overrides.ollamaHost || endpointUrl;
    const initialModel = overrides.ollamaModel || defaultModel;
    this.defaultModel = initialModel;
    this.profile.defaultModel = initialModel;
    this.engine = customEngine || new OllamaInferenceEngine(initialEndpoint, undefined, customFetch);
  }

  getConfig(): LocalRuntimeConfig {
    return {
      endpoint: this.getEndpoint(),
      defaultModel: this.getDefaultModel(),
      authToken: this.getAuthToken(),
      connectionMode: this.getConnectionMode(),
    };
  }

  setEngine(engine: ILocalInferenceEngine): void {
    this.engine = engine;
  }

  getEngine(): ILocalInferenceEngine {
    return this.engine;
  }

  setEndpoint(url: string): void {
    const check = validateEndpointUrl(url);
    if (!check.valid || !check.normalizedUrl) {
      throw new Error(check.error || 'Invalid Ollama endpoint URL.');
    }
    this.engine.setEndpoint(check.normalizedUrl);
  }

  getEndpoint(): string {
    return this.engine.getEndpoint();
  }

  setDefaultModel(model: string): void {
    const check = validateModelName(model);
    if (!check.valid || !check.normalizedModel) {
      throw new Error(check.error || 'Invalid model name.');
    }
    this.defaultModel = check.normalizedModel;
    this.profile.defaultModel = check.normalizedModel;
  }

  getDefaultModel(): string {
    return this.defaultModel;
  }

  setAuthToken(token?: string): void {
    this.engine.setAuthToken(token);
  }

  getAuthToken(): string | undefined {
    return this.engine.getAuthToken();
  }

  hasAuthToken(): boolean {
    const token = this.engine.getAuthToken();
    return Boolean(token && token.length > 0);
  }

  setConnectionMode(mode?: ConnectionMode): void {
    this.customConnectionMode = mode;
  }

  getConnectionMode(): ConnectionMode {
    if (this.customConnectionMode) {
      return this.customConnectionMode;
    }
    const ep = this.engine.getEndpoint().toLowerCase();
    if (ep.includes('127.0.0.1') || ep.includes('localhost')) {
      return 'LOCAL_LOOPBACK';
    }
    if (ep.startsWith('https://') || ep.includes('trycloudflare.com') || ep.includes('ngrok')) {
      return 'SECURE_REMOTE_TUNNEL';
    }
    if (ep.includes('100.') || ep.includes('192.168.') || ep.includes('10.') || ep.includes('.ts.net')) {
      return 'PRIVATE_MESH_VPN';
    }
    return 'SECURE_REMOTE_TUNNEL';
  }

  isRemote(): boolean {
    const ep = this.engine.getEndpoint().toLowerCase();
    return !ep.includes('127.0.0.1') && !ep.includes('localhost');
  }

  setCustomFetch(fetcher?: typeof fetch): void {
    this.engine.setCustomFetch(fetcher);
  }

  isConfigured(): boolean {
    return this.cachedStatus === 'LOCAL_MODEL_AVAILABLE';
  }

  async checkHealth(targetModel?: string, probeHostOnly?: boolean): Promise<LocalHealthCheckResult> {
    const modelToCheck = targetModel || this.defaultModel;
    const result = await this.engine.checkHealth(modelToCheck, probeHostOnly);
    this.cachedStatus = result.status;
    this.cachedInstalledModels = result.installedModels;
    this.profile.status = result.isAvailable ? 'CONNECTED' : 'NOT_CONFIGURED';
    return result;
  }

  async discoverModels(): Promise<string[]> {
    const models = await this.engine.discoverModels();
    this.cachedInstalledModels = models;
    return models;
  }

  getStatus(): LocalRuntimeStatus {
    return this.cachedStatus;
  }

  getInstalledModels(): string[] {
    return this.cachedInstalledModels;
  }

  getSetupInstructions(): string[] {
    return [
      '--- PHONE & LAPTOP WORKFLOW GUIDE ---',
      '1. APP ON PHONE, INFERENCE ON LAPTOP:',
      '   - You can manage, edit, and develop RAVION on your phone in Google AI Studio anytime.',
      '   - Your laptop is an intermittent inference compute host that can be powered on when needed.',
      '   - While the laptop is off, RAVION is fully functional in development mode with the Mock Emulator.',
      '2. CONNECTION MODES:',
      '   A. Private Mesh VPN (Tailscale) [RECOMMENDED]:',
      '      Install Tailscale on your laptop and phone. Use your laptop\'s Tailscale IP: http://100.x.y.z:11434.',
      '      This is encrypted end-to-end and requires zero public internet port forwarding.',
      '   B. SSH Reverse Tunnel:',
      '      Forward laptop port 11434 to your cloud dev session: ssh -R 11434:localhost:11434 ...',
      '   C. Secured HTTPS Tunnel with Auth Token:',
      '      Expose Ollama behind an authenticated HTTPS proxy (Cloudflare Tunnel/Caddy) with Bearer token.',
      '   D. Single-Machine Loopback:',
      '      When developing directly on your laptop, use http://127.0.0.1:11434.',
      '3. SECURITY WARNING:',
      '   - Never expose port 11434 directly to the raw public internet without transport encryption and authentication!',
      '   - Localhost on your phone DOES NOT reach localhost on your laptop.',
      `4. CURRENT TARGET ENDPOINT: ${this.engine.getEndpoint()}`,
    ];
  }

  async generateText(request: ModelRequest): Promise<ModelResponse> {
    const reqWithModel: ModelRequest = {
      ...request,
      model: request.model || this.defaultModel,
    };
    return this.engine.generateText(reqWithModel);
  }

  async generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse> {
    const reqWithModel: ModelRequest = {
      ...request,
      model: request.model || this.defaultModel,
    };
    return this.engine.generateStream(reqWithModel, onChunk);
  }
}

export const localModelRuntime = new LocalModelRuntime();

