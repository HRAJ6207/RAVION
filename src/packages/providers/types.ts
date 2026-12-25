/**
 * REVION Provider Abstraction Layer — Types & Contracts (Phase 10)
 *
 * STRICT INVARIANT:
 * Zero third-party vendor SDK types (@google/genai, @anthropic-ai/sdk, openai)
 * are permitted to leak into this contract, the Intelligence Layer, Memory, or UI.
 * All providers implement IModelProvider using normalized REVION payloads.
 */

export type ProviderId =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'deepseek'
  | 'ollama'
  | 'mock_simulated';

export type ExecutionMode = 'LOCAL_MODEL' | 'REMOTE_CLOUD' | 'SIMULATED_MOCK';

export type ProviderStatus =
  | 'CONNECTED'
  | 'CONFIGURED'
  | 'NOT_CONFIGURED'
  | 'UNAVAILABLE'
  | 'ERROR';

export type ProviderErrorCode =
  | 'MISSING_API_KEY'
  | 'AUTHENTICATION_FAILED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'NETWORK_ERROR'
  | 'INVALID_REQUEST'
  | 'MODEL_UNAVAILABLE'
  | 'STREAMING_INTERRUPTED'
  | 'PROVIDER_ERROR';

export interface ProviderError {
  code: ProviderErrorCode;
  message: string;
  providerId: ProviderId;
  statusCode?: number;
  retryable: boolean;
  details?: string;
}

export interface ProviderCapabilities {
  supportsStreaming: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsSystemInstruction: boolean;
  contextWindowTokens: number;
  maxOutputTokens: number;
}

export interface ProviderProfile {
  id: ProviderId;
  name: string;
  type: 'CLOUD_FRONTIER' | 'LOCAL_EDGE' | 'SIMULATED_TEST';
  executionMode?: ExecutionMode;
  defaultModel: string;
  supportedModels: string[];
  capabilities: ProviderCapabilities;
  status: ProviderStatus;
  isSimulated: boolean;
}

export interface ModelMessagePart {
  text?: string;
  mediaMimeType?: string;
  mediaData?: string; // base64
}

export interface ModelMessage {
  role: 'user' | 'assistant' | 'system';
  parts: ModelMessagePart[];
}

export interface ModelRequest {
  requestId: string;
  model: string;
  /** Optional explicit ordered fallback model chain (overrides default adapter chain when supplied) */
  fallbackModels?: string[];
  /** Optional per-request retry backoff delays in ms before rotating to the next fallback model */
  retryDelaysMs?: readonly number[];
  messages: ModelMessage[];
  temperature?: number;
  maxTokens?: number;
  stopSequences?: string[];
  systemInstruction?: string;
  timeoutMs?: number; // Configurable timeout deadline in ms
  /** Optional per-model timeout waiting for stream open + first non-empty chunk */
  firstByteTimeoutMs?: number;
  abortSignal?: AbortSignal; // Request cancellation signal
  // Scoping & Boundaries
  tenantId?: string;
  userId?: string;
  workspaceId?: string;
  sessionId?: string;
}

export interface ModelUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ModelResponse {
  requestId: string;
  providerId: ProviderId;
  model: string;
  text: string;
  finishReason: 'STOP' | 'MAX_TOKENS' | 'ERROR' | 'CANCELLED';
  usage: ModelUsage;
  durationMs: number;
  isSimulated?: boolean;
  executionMode?: ExecutionMode;
}

export interface StreamChunk {
  requestId: string;
  providerId: ProviderId;
  model?: string;
  deltaText: string;
  isFinal: boolean;
  finishReason?: 'STOP' | 'MAX_TOKENS' | 'ERROR' | 'CANCELLED';
  usage?: ModelUsage;
  isSimulated?: boolean;
  executionMode?: ExecutionMode;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface IModelProvider {
  readonly profile: ProviderProfile;
  isConfigured(): boolean;
  generateText(request: ModelRequest): Promise<ModelResponse>;
  generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse>;
}

export type IRavionModelProvider = IModelProvider;
