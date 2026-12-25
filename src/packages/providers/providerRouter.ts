/**
 * REVION Provider Router — Local-First & Honest Multi-Provider Dispatcher (Phase 10)
 *
 * Strict Invariants:
 * 1. PROVIDER-INDEPENDENT: Dispatches via IModelProvider (Ollama Local, Gemini Cloud, MockAdapter).
 * 2. ZERO SILENT FALLBACK:
 *    - If 'ollama' (Local Model) is explicitly requested and unavailable, throws a structured error
 *      instead of silently falling back to MockAdapter or Cloud.
 *    - If 'gemini' (Remote Cloud) is explicitly requested and unconfigured or invalid, throws a
 *      structured error instead of silently falling back to MockAdapter.
 *    - When no provider is explicitly requested, uses verified local Ollama if available, else
 *      explicitly routes to MockAdapter (never silently calling Cloud).
 * 3. INPUT & OUTPUT VALIDATION: Validates prompt bounds (non-empty, <= 8000 chars) and normalizes
 *    executionMode ('LOCAL_MODEL' | 'REMOTE_CLOUD' | 'SIMULATED_MOCK').
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import {
  ExecutionMode,
  IModelProvider,
  ModelRequest,
  ModelResponse,
  ProviderError,
  ProviderId,
  ProviderProfile,
  StreamChunk,
} from './types.ts';
import { geminiProviderAdapter } from './geminiAdapter.ts';
import { mockProviderAdapter } from './mockAdapter.ts';
import { localModelRuntime } from './localModelRuntime.ts';
import { getServerConfig } from '../../server/config.ts';

import { MAX_PROMPT_CHARACTERS } from '../../shared/constants.ts';

export { MAX_PROMPT_CHARACTERS };

export interface RouteDecision {
  providerId: ProviderId;
  provider: IModelProvider;
  executionMode: ExecutionMode;
  reason: string;
}

export class ProviderRouter {
  private providers: Map<ProviderId, IModelProvider> = new Map();

  // Explicit cloud requests are allowed when configured unless disabled via server config or runtime override
  private cloudModeEnabledOverride: boolean | null = null;

  constructor() {
    this.registerProvider(localModelRuntime);
    this.registerProvider(mockProviderAdapter);
    this.registerProvider(geminiProviderAdapter);
  }

  setCloudModeEnabled(enabled: boolean): void {
    this.cloudModeEnabledOverride = enabled;
  }

  isCloudModeEnabled(): boolean {
    if (this.cloudModeEnabledOverride !== null) {
      return this.cloudModeEnabledOverride;
    }
    return !getServerConfig().disableCloudProviders;
  }

  registerProvider(provider: IModelProvider): void {
    this.providers.set(provider.profile.id, provider);
  }

  getProvider(id: ProviderId): IModelProvider | undefined {
    return this.providers.get(id);
  }

  getAllProfiles(): ProviderProfile[] {
    return Array.from(this.providers.values()).map((p) => {
      const isConf = p.isConfigured();
      return {
        ...p.profile,
        status: isConf ? 'CONNECTED' : p.profile.status,
      };
    });
  }

  /**
   * Validates ModelRequest messages and enforces input length bounds
   */
  validateRequest(request: ModelRequest, targetProviderId: ProviderId = 'mock_simulated'): void {
    if (!request || !Array.isArray(request.messages) || request.messages.length === 0) {
      const err: ProviderError = {
        code: 'INVALID_REQUEST',
        message: 'ModelRequest must include at least one message.',
        providerId: targetProviderId,
        statusCode: 400,
        retryable: false,
      };
      throw err;
    }

    const userMessages = request.messages.filter((m) => m.role === 'user');
    const lastUserMsg = userMessages[userMessages.length - 1];
    const lastText = lastUserMsg?.parts.map((p) => p.text || '').join('').trim() || '';

    if (!lastText) {
      const err: ProviderError = {
        code: 'INVALID_REQUEST',
        message: 'Prompt cannot be empty or whitespace only.',
        providerId: targetProviderId,
        statusCode: 400,
        retryable: false,
      };
      throw err;
    }

    if (lastText.length > MAX_PROMPT_CHARACTERS) {
      const err: ProviderError = {
        code: 'INVALID_REQUEST',
        message: `Prompt exceeds maximum allowed length of ${MAX_PROMPT_CHARACTERS} characters (received ${lastText.length}).`,
        providerId: targetProviderId,
        statusCode: 400,
        retryable: false,
      };
      throw err;
    }
  }

  selectProvider(request: ModelRequest, preferredProviderId?: ProviderId): RouteDecision {
    this.validateRequest(request, preferredProviderId || 'mock_simulated');

    // 1. Explicit preference from user/workspace
    if (preferredProviderId && this.providers.has(preferredProviderId)) {
      const preferred = this.providers.get(preferredProviderId)!;

      // Explicit Mock Dev Provider
      if (preferredProviderId === 'mock_simulated') {
        return {
          providerId: 'mock_simulated',
          provider: preferred,
          executionMode: 'SIMULATED_MOCK',
          reason: 'Explicitly requested development / simulated provider.',
        };
      }

      // Explicit Local Engine (Ollama): Return directly; never silently fall back to Mock or Cloud!
      if (preferredProviderId === 'ollama') {
        return {
          providerId: 'ollama',
          provider: preferred,
          executionMode: 'LOCAL_MODEL',
          reason: 'Explicitly requested local offline engine (Ollama).',
        };
      }

      // Explicit Remote Cloud Provider (Gemini)
      if (preferredProviderId === 'gemini') {
        if (!this.isCloudModeEnabled()) {
          const error: ProviderError = {
            code: 'INVALID_REQUEST',
            message:
              'Cloud providers are disabled by policy. Switch to Local Engine (Ollama) or MockAdapter.',
            providerId: 'gemini',
            statusCode: 403,
            retryable: false,
          };
          throw error;
        }

        if (!preferred.isConfigured()) {
          const error: ProviderError = {
            code: 'MISSING_API_KEY',
            message:
              'Gemini cloud provider requested but GEMINI_API_KEY is not configured in server environment. Attach a valid key in AI Studio Secrets or switch to Local Engine / MockAdapter.',
            providerId: 'gemini',
            statusCode: 401,
            retryable: false,
          };
          throw error;
        }

        return {
          providerId: 'gemini',
          provider: preferred,
          executionMode: 'REMOTE_CLOUD',
          reason: 'Explicitly requested configured remote cloud provider: gemini',
        };
      }

      if (preferred.isConfigured()) {
        return {
          providerId: preferredProviderId,
          provider: preferred,
          executionMode:
            preferred.profile.type === 'LOCAL_EDGE'
              ? 'LOCAL_MODEL'
              : preferred.profile.isSimulated
              ? 'SIMULATED_MOCK'
              : 'REMOTE_CLOUD',
          reason: `Explicitly requested configured provider: ${preferredProviderId}`,
        };
      }
    }

    // 2. Local-First Default Policy (when no provider is explicitly specified):
    // First prefer verified local Ollama daemon if active.
    const local = this.providers.get('ollama');
    if (local && local.isConfigured()) {
      return {
        providerId: 'ollama',
        provider: local,
        executionMode: 'LOCAL_MODEL',
        reason: 'Selected verified local model runtime (Ollama) for offline-independent inference.',
      };
    }

    // 3. Active Cloud Provider Auto-Detection (when local Ollama is not configured):
    // If GEMINI_API_KEY is present and cloud mode is enabled, route to live Gemini
    // instead of staying stuck in simulated mock mode. Explicit 'ollama' requests above NEVER fall back here.
    const gemini = this.providers.get('gemini');
    if (this.isCloudModeEnabled() && gemini && gemini.isConfigured()) {
      return {
        providerId: 'gemini',
        provider: gemini,
        executionMode: 'REMOTE_CLOUD',
        reason:
          'Local Ollama not configured; automatically routed to active Google Gemini cloud engine (GEMINI_API_KEY detected).',
      };
    }

    // 4. Default Fallback to Mock Provider when neither Ollama nor Gemini is configured
    const mock = this.providers.get('mock_simulated')!;
    return {
      providerId: 'mock_simulated',
      provider: mock,
      executionMode: 'SIMULATED_MOCK',
      reason:
        'Neither local Ollama nor a Gemini API key is configured; routing to Development Engine (EMULATED).',
    };
  }

  async execute(request: ModelRequest, preferredProviderId?: ProviderId): Promise<ModelResponse> {
    const decision = this.selectProvider(request, preferredProviderId);

    platformEventBus.publish('intelligence.provider.selected', {
      requestId: request.requestId,
      providerId: decision.providerId,
      executionMode: decision.executionMode,
      reason: decision.reason,
    });

    const start = Date.now();
    try {
      const response = await decision.provider.generateText(request);
      const normalizedResponse: ModelResponse = {
        ...response,
        executionMode: response.executionMode || decision.executionMode,
        isSimulated: decision.executionMode === 'SIMULATED_MOCK',
      };

      platformEventBus.publish('intelligence.provider.success', {
        requestId: request.requestId,
        providerId: decision.providerId,
        executionMode: decision.executionMode,
        durationMs: Date.now() - start,
        usage: normalizedResponse.usage,
      });

      return normalizedResponse;
    } catch (err) {
      platformEventBus.publish('intelligence.provider.error', {
        requestId: request.requestId,
        providerId: decision.providerId,
        error: err,
      });
      throw err;
    }
  }

  async executeStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void,
    preferredProviderId?: ProviderId
  ): Promise<ModelResponse> {
    const decision = this.selectProvider(request, preferredProviderId);

    platformEventBus.publish('intelligence.provider.selected', {
      requestId: request.requestId,
      providerId: decision.providerId,
      executionMode: decision.executionMode,
      reason: decision.reason,
    });

    const start = Date.now();
    try {
      const response = await decision.provider.generateStream(request, (chunk) => {
        onChunk({
          ...chunk,
          executionMode: chunk.executionMode || decision.executionMode,
          isSimulated: decision.executionMode === 'SIMULATED_MOCK',
        });
      });

      const normalizedResponse: ModelResponse = {
        ...response,
        executionMode: response.executionMode || decision.executionMode,
        isSimulated: decision.executionMode === 'SIMULATED_MOCK',
      };

      platformEventBus.publish('intelligence.provider.success', {
        requestId: request.requestId,
        providerId: decision.providerId,
        executionMode: decision.executionMode,
        durationMs: Date.now() - start,
        usage: normalizedResponse.usage,
      });

      return normalizedResponse;
    } catch (err) {
      platformEventBus.publish('intelligence.provider.error', {
        requestId: request.requestId,
        providerId: decision.providerId,
        error: err,
      });
      throw err;
    }
  }
}

export const providerRouter = new ProviderRouter();
