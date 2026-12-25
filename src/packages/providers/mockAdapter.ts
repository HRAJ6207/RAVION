/**
 * REVION Provider Abstraction — Mock / Simulated Development Adapter (Phase 10)
 *
 * NOTE: Explicitly marked as SIMULATED / DEVELOPMENT PROVIDER.
 * Used for deterministic testing, offline development, and zero-key verification.
 * Supports AbortSignal cancellation and timeout enforcement.
 */
import {
  IModelProvider,
  ModelRequest,
  ModelResponse,
  ProviderError,
  ProviderProfile,
  StreamChunk,
} from './types.ts';

export class MockProviderAdapter implements IModelProvider {
  readonly profile: ProviderProfile = {
    id: 'mock_simulated',
    name: 'RAVION Development Engine (Simulated)',
    type: 'SIMULATED_TEST',
    executionMode: 'SIMULATED_MOCK',
    defaultModel: 'ravion-simulated-v1',
    supportedModels: ['ravion-simulated-v1', 'ravion-fast-sim'],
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
  };

  isConfigured(): boolean {
    return true; // Always configured for offline development and automated tests
  }

  private checkSignalAndTimeout(request: ModelRequest, startMs: number): void {
    if (request.abortSignal?.aborted) {
      const err: ProviderError = {
        code: 'CANCELLED',
        message: 'MockAdapter request cancelled via AbortSignal.',
        providerId: 'mock_simulated',
        retryable: false,
      };
      throw err;
    }
    if (request.timeoutMs && Date.now() - startMs > request.timeoutMs) {
      const err: ProviderError = {
        code: 'TIMEOUT',
        message: `MockAdapter request timed out after ${request.timeoutMs}ms.`,
        providerId: 'mock_simulated',
        retryable: true,
      };
      throw err;
    }
  }

  async generateText(request: ModelRequest): Promise<ModelResponse> {
    const start = Date.now();
    this.checkSignalAndTimeout(request, start);

    await new Promise((r) => setTimeout(r, 120));
    this.checkSignalAndTimeout(request, start);

    const lastMsg = request.messages[request.messages.length - 1];
    const textPart = lastMsg?.parts.find((p) => p.text)?.text || '';
    const systemText = request.messages
      .filter((m) => m.role === 'system')
      .flatMap((m) => m.parts.map((p) => p.text || ''))
      .join('\n');

    const text = this.generateSimulatedReply(textPart, systemText);

    return {
      requestId: request.requestId,
      providerId: 'mock_simulated',
      model: request.model || this.profile.defaultModel,
      text,
      finishReason: 'STOP',
      usage: {
        promptTokens: textPart.length > 0 ? Math.ceil(textPart.length / 4) : 10,
        completionTokens: Math.ceil(text.length / 4),
        totalTokens: Math.ceil((textPart.length + text.length) / 4),
      },
      durationMs: Date.now() - start,
      isSimulated: true,
      executionMode: 'SIMULATED_MOCK',
    };
  }

  async generateStream(
    request: ModelRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<ModelResponse> {
    const start = Date.now();
    this.checkSignalAndTimeout(request, start);

    const lastMsg = request.messages[request.messages.length - 1];
    const textPart = lastMsg?.parts.find((p) => p.text)?.text || '';
    const systemText = request.messages
      .filter((m) => m.role === 'system')
      .flatMap((m) => m.parts.map((p) => p.text || ''))
      .join('\n');

    const fullText = this.generateSimulatedReply(textPart, systemText);
    const words = fullText.split(' ');
    let accumulated = '';

    for (let i = 0; i < words.length; i++) {
      if (request.abortSignal?.aborted) {
        onChunk({
          requestId: request.requestId,
          providerId: 'mock_simulated',
          deltaText: '',
          isFinal: true,
          finishReason: 'CANCELLED',
          isSimulated: true,
          executionMode: 'SIMULATED_MOCK',
        });
        return {
          requestId: request.requestId,
          providerId: 'mock_simulated',
          model: request.model || this.profile.defaultModel,
          text: accumulated,
          finishReason: 'CANCELLED',
          usage: {
            promptTokens: Math.ceil(textPart.length / 4),
            completionTokens: Math.ceil(accumulated.length / 4),
            totalTokens: Math.ceil((textPart.length + accumulated.length) / 4),
          },
          durationMs: Date.now() - start,
          isSimulated: true,
          executionMode: 'SIMULATED_MOCK',
        };
      }

      if (request.timeoutMs && Date.now() - start > request.timeoutMs) {
        const err: ProviderError = {
          code: 'TIMEOUT',
          message: `MockAdapter stream timed out after ${request.timeoutMs}ms.`,
          providerId: 'mock_simulated',
          retryable: true,
        };
        throw err;
      }

      await new Promise((r) => setTimeout(r, 30));
      const delta = (i === 0 ? '' : ' ') + words[i];
      accumulated += delta;
      const isFinal = i === words.length - 1;

      onChunk({
        requestId: request.requestId,
        providerId: 'mock_simulated',
        deltaText: delta,
        isFinal,
        finishReason: isFinal ? 'STOP' : undefined,
        isSimulated: true,
        executionMode: 'SIMULATED_MOCK',
      });
    }

    return {
      requestId: request.requestId,
      providerId: 'mock_simulated',
      model: request.model || this.profile.defaultModel,
      text: fullText,
      finishReason: 'STOP',
      usage: {
        promptTokens: Math.ceil(textPart.length / 4),
        completionTokens: Math.ceil(fullText.length / 4),
        totalTokens: Math.ceil((textPart.length + fullText.length) / 4),
      },
      durationMs: Date.now() - start,
      isSimulated: true,
      executionMode: 'SIMULATED_MOCK',
    };
  }

  private generateSimulatedReply(input: string, systemText: string = ''): string {
    const lower = input.toLowerCase();

    if (lower.includes('quantum') || lower.includes('qubit')) {
      return `[SIMULATED DEVELOPMENT PROVIDER] Quantum computing utilizes qubits that exist in continuous superposed quantum states. Unlike classical binary computers where a bit must be either 0 or 1, qubits represent complex multidimensional probabilities, allowing exponential processing concurrency for optimization and material simulation problems.`;
    }

    if (
      lower.includes('who am i') ||
      lower.includes('what is my name') ||
      lower.includes("what's my name") ||
      lower.includes('main kaun hoon') ||
      lower.includes('main kon hoon') ||
      lower.includes('mera naam kya hai')
    ) {
      const userMatch = systemText.match(/Current signed-in user:\s*([^\n.]+)/i);
      const userName = userMatch?.[1]?.trim();
      if (userName) {
        return `You are **${userName}**, signed in to the RAVION workspace!`;
      }
      return `You are signed in to the RAVION workspace!`;
    }

    if (
      lower.includes('founder') ||
      lower.includes('who made you') ||
      lower.includes('who built you') ||
      lower.includes('who builds you') ||
      lower.includes('who created') ||
      lower.includes('kisne banaya') ||
      lower.includes('founder kaun') ||
      lower.includes('himanshu')
    ) {
      return `I'm RIVO / RIVA on RAVION (ravion.ai.studio), created and founded by **HR.Himanshu**.\n\n- **Creator & Founder:** HR.Himanshu built RAVION and the RAVION Engine.\n- **Companions:** RIVO and RIVA help with chat, research, media generation, and automations inside your workspace.`;
    }

    if (lower.includes('vion') || lower.includes('rivo') || lower.includes('riva') || lower.includes('who are you')) {
      return `[SIMULATED DEVELOPMENT PROVIDER] I am your RIVO / RIVA companion persona on the RAVION platform (ravion.ai.studio), founded by HR.Himanshu. While the RAVION Engine powers the core intelligence, memory fabric, and provider router, RIVO and RIVA help you with chat, research, media generation, and automations.`;
    }

    if (lower.includes('memory') || lower.includes('tiers')) {
      return `[SIMULATED DEVELOPMENT PROVIDER] RAVION memory operates across 8 distinct horizons: Working, Conversation, Episodic, Semantic, Project, User, Knowledge Graph, and Long-Term Archive. In this runtime, Working and Conversation memory are active in-memory session stores, while higher-order tiers are simulated.`;
    }

    return `[SIMULATED DEVELOPMENT PROVIDER] RAVION development engine processed your request: "${input}". Provider contracts, streaming normalization, and in-memory session history verified.`;
  }
}

export const mockProviderAdapter = new MockProviderAdapter();
