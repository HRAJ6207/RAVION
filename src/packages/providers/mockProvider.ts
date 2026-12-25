/**
 * REVION Provider Abstraction — Mock / Simulated Development Provider
 * 
 * NOTE: Explicitly marked as SIMULATED / DEVELOPMENT PROVIDER.
 * Satisfies the Phase 1 & Phase 2 contract tests with deterministic emulation.
 */
import {
  IRavionModelProvider,
  ModelRequest,
  ModelResponse,
  ProviderProfile,
  StreamChunk,
} from './types.ts';

export const SUPPORTED_PROVIDER_PROFILES: ProviderProfile[] = [
  {
    id: 'mock_simulated',
    name: 'RAVION Core Emulator (Deterministic)',
    type: 'SIMULATED_TEST',
    defaultModel: 'ravion-core-v1-sim',
    supportedModels: ['ravion-core-v1-sim'],
    capabilities: {
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 32768,
      maxOutputTokens: 4096,
    },
    status: 'CONNECTED',
    isSimulated: true,
  },
  {
    id: 'gemini',
    name: 'Google Gemini (Frontier Cloud)',
    type: 'CLOUD_FRONTIER',
    defaultModel: 'gemini-2.5-flash',
    supportedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.1-flash-lite'],
    capabilities: {
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 1048576,
      maxOutputTokens: 8192,
    },
    status: 'CONFIGURED',
    isSimulated: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    type: 'CLOUD_FRONTIER',
    defaultModel: 'claude-3-7-sonnet',
    supportedModels: ['claude-3-7-sonnet'],
    capabilities: {
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 200000,
      maxOutputTokens: 8192,
    },
    status: 'NOT_CONFIGURED',
    isSimulated: true,
  },
  {
    id: 'openai',
    name: 'OpenAI GPT-4o',
    type: 'CLOUD_FRONTIER',
    defaultModel: 'gpt-4o',
    supportedModels: ['gpt-4o'],
    capabilities: {
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 128000,
      maxOutputTokens: 4096,
    },
    status: 'NOT_CONFIGURED',
    isSimulated: true,
  },
  {
    id: 'ollama',
    name: 'Ollama Local Edge Runtime',
    type: 'LOCAL_EDGE',
    defaultModel: 'llama3.3:8b-instruct',
    supportedModels: ['llama3.3:8b-instruct'],
    capabilities: {
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsSystemInstruction: true,
      contextWindowTokens: 131072,
      maxOutputTokens: 4096,
    },
    status: 'NOT_CONFIGURED',
    isSimulated: true,
  },
];

export class MockSimulatedProvider implements IRavionModelProvider {
  readonly profile: ProviderProfile = SUPPORTED_PROVIDER_PROFILES[0];

  isConfigured(): boolean {
    return true;
  }

  async generateText(request: ModelRequest): Promise<ModelResponse> {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, 400));
    const lastMsg = request.messages[request.messages.length - 1];
    const textPart = lastMsg?.parts.find((p) => p.text)?.text || 'Empty prompt';

    return {
      requestId: request.requestId,
      providerId: 'mock_simulated',
      model: request.model,
      text: `[SIMULATED RESPONSE] RAVION intelligence runtime processed: "${textPart}"`,
      finishReason: 'STOP',
      usage: {
        promptTokens: 42,
        completionTokens: 28,
        totalTokens: 70,
      },
      durationMs: Date.now() - start,
      isSimulated: true,
    };
  }

  async generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse> {
    const start = Date.now();
    const words = `[SIMULATED STREAM] RAVION cognitive pipeline response for ${request.model}`.split(' ');

    for (let i = 0; i < words.length; i++) {
      await new Promise((r) => setTimeout(r, 80));
      onChunk({
        requestId: request.requestId,
        providerId: 'mock_simulated',
        deltaText: words[i] + ' ',
        isFinal: i === words.length - 1,
      });
    }

    return {
      requestId: request.requestId,
      providerId: 'mock_simulated',
      model: request.model,
      text: words.join(' '),
      finishReason: 'STOP',
      usage: { promptTokens: 30, completionTokens: words.length, totalTokens: 30 + words.length },
      durationMs: Date.now() - start,
      isSimulated: true,
    };
  }
}

export const mockProvider = new MockSimulatedProvider();
