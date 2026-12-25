import { describe, it, expect, beforeEach } from 'vitest';
import {
  GeminiProviderAdapter,
  GeminiClientLike,
} from '../src/packages/providers/geminiAdapter.ts';
import { MockProviderAdapter } from '../src/packages/providers/mockAdapter.ts';
import {
  ProviderRouter,
  MAX_PROMPT_CHARACTERS,
} from '../src/packages/providers/providerRouter.ts';
import { LocalModelRuntime } from '../src/packages/providers/localModelRuntime.ts';
import { RealIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';
import { scopedMemoryStore } from '../src/packages/memory/conversationStore.ts';
import { ModelRequest, ProviderError, StreamChunk } from '../src/packages/providers/types.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Phase 10 — Real Intelligence Integration, Provider Architecture & Security', () => {
  let router: ProviderRouter;
  let geminiAdapter: GeminiProviderAdapter;
  let mockAdapter: MockProviderAdapter;
  let localRuntime: LocalModelRuntime;
  let pipeline: RealIntelligencePipeline;

  beforeEach(() => {
    geminiAdapter = new GeminiProviderAdapter();
    mockAdapter = new MockProviderAdapter();
    localRuntime = new LocalModelRuntime('http://127.0.0.1:11434', 'llama3.2:3b', async () => {
      throw new Error('ECONNREFUSED');
    });
    router = new ProviderRouter();
    router.registerProvider(localRuntime);
    router.registerProvider(mockAdapter);
    router.registerProvider(geminiAdapter);
    pipeline = new RealIntelligencePipeline();
  });

  describe('1. Input & Output Validation and Request Limits', () => {
    it('rejects empty or whitespace-only prompts with INVALID_REQUEST', () => {
      const emptyReq: ModelRequest = {
        requestId: 'req_empty',
        model: 'ravion-simulated-v1',
        messages: [{ role: 'user', parts: [{ text: '   ' }] }],
      };

      expect(() => router.selectProvider(emptyReq, 'mock_simulated')).toThrowError(
        /Prompt cannot be empty/
      );
    });

    it('enforces MAX_PROMPT_CHARACTERS request limit (8000 chars)', () => {
      const oversizedText = 'A'.repeat(MAX_PROMPT_CHARACTERS + 1);
      const oversizedReq: ModelRequest = {
        requestId: 'req_oversized',
        model: 'ravion-simulated-v1',
        messages: [{ role: 'user', parts: [{ text: oversizedText }] }],
      };

      try {
        router.selectProvider(oversizedReq, 'mock_simulated');
        expect.fail('Expected oversized prompt to be rejected');
      } catch (err) {
        const provErr = err as ProviderError;
        expect(provErr.code).toBe('INVALID_REQUEST');
        expect(provErr.statusCode).toBe(400);
        expect(provErr.message).toContain(String(MAX_PROMPT_CHARACTERS));
      }
    });

    it('extracts system messages into systemInstruction and merges consecutive same-role turns in GeminiAdapter', () => {
      const req: ModelRequest = {
        requestId: 'req_format',
        model: 'gemini-3.8-flash',
        systemInstruction: 'Top-level system instruction.',
        messages: [
          { role: 'system', parts: [{ text: 'You are VION.' }] },
          { role: 'user', parts: [{ text: 'First user line.' }] },
          { role: 'user', parts: [{ text: 'Second user line.' }] },
          { role: 'assistant', parts: [{ text: 'Assistant response.' }] },
          { role: 'user', parts: [{ text: 'Follow-up question?' }] },
        ],
      };

      const formatted = geminiAdapter.formatRequestPayload(req);
      expect(formatted.systemInstruction).toContain('Top-level system instruction.');
      expect(formatted.systemInstruction).toContain('You are VION.');
      // System message must not appear in contents
      expect(formatted.contents.every((c) => c.role === 'user' || c.role === 'model')).toBe(true);
      // Consecutive user messages merged into single user turn with 2 parts
      expect(formatted.contents.length).toBe(3);
      expect(formatted.contents[0].role).toBe('user');
      expect(formatted.contents[0].parts.length).toBe(2);
      expect(formatted.contents[1].role).toBe('model');
      expect(formatted.contents[2].role).toBe('user');
    });
  });

  describe('2. Successful Requests & Streaming Execution Modes', () => {
    it('executes remote-model inference via GeminiProviderAdapter with REMOTE_CLOUD executionMode', async () => {
      const stubClient: GeminiClientLike = {
        models: {
          generateContent: async () => ({
            text: 'Verified remote response from Gemini adapter.',
            usageMetadata: {
              promptTokenCount: 18,
              candidatesTokenCount: 9,
              totalTokenCount: 27,
            },
          }),
          generateContentStream: async () => {
            async function* streamGen() {
              yield {
                text: 'Verified remote ',
                usageMetadata: { promptTokenCount: 18, candidatesTokenCount: 3, totalTokenCount: 21 },
              };
              yield {
                text: 'streaming response.',
                usageMetadata: { promptTokenCount: 18, candidatesTokenCount: 6, totalTokenCount: 24 },
              };
            }
            return streamGen();
          },
        },
      };

      geminiAdapter.setCustomClient(stubClient);
      expect(geminiAdapter.isConfigured()).toBe(true);

      const chunks: StreamChunk[] = [];
      const req: ModelRequest = {
        requestId: 'req_gemini_stream',
        model: 'gemini-3.8-flash',
        messages: [
          { role: 'system', parts: [{ text: 'System persona.' }] },
          { role: 'user', parts: [{ text: 'Hello Gemini.' }] },
        ],
      };

      const res = await router.executeStream(
        req,
        (chunk) => {
          chunks.push(chunk);
        },
        'gemini'
      );

      expect(res.providerId).toBe('gemini');
      expect(res.isSimulated).toBe(false);
      expect(res.executionMode).toBe('REMOTE_CLOUD');
      expect(res.text).toBe('Verified remote streaming response.');
      expect(geminiAdapter.getVerificationState()).toBe('VERIFIED');
      expect(chunks.some((c) => c.executionMode === 'REMOTE_CLOUD')).toBe(true);
    });

    it('executes simulated development requests via MockProviderAdapter with SIMULATED_MOCK executionMode', async () => {
      const req: ModelRequest = {
        requestId: 'req_mock_01',
        model: 'ravion-simulated-v1',
        messages: [{ role: 'user', parts: [{ text: 'Explain quantum computing' }] }],
      };

      const res = await router.execute(req, 'mock_simulated');
      expect(res.providerId).toBe('mock_simulated');
      expect(res.isSimulated).toBe(true);
      expect(res.executionMode).toBe('SIMULATED_MOCK');
      expect(res.text).toContain('[SIMULATED DEVELOPMENT PROVIDER]');
    });
  });

  describe('3. Missing Configuration, Provider Errors & Zero Silent Fallback', () => {
    it('throws MISSING_API_KEY when Gemini is requested without a configured key (never silently falling back to MockAdapter)', async () => {
      geminiAdapter.setCustomClient(null, '');
      expect(geminiAdapter.isConfigured()).toBe(false);

      const req: ModelRequest = {
        requestId: 'req_no_key',
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', parts: [{ text: 'Test missing key' }] }],
      };

      await expect(router.execute(req, 'gemini')).rejects.toMatchObject({
        code: 'MISSING_API_KEY',
        providerId: 'gemini',
        statusCode: 401,
      });
    });

    it('normalizes invalid API key errors into AUTHENTICATION_FAILED and marks verificationState as AUTH_FAILED', async () => {
      const rejectedClient: GeminiClientLike = {
        models: {
          generateContent: async () => {
            throw new Error('400 Bad Request: API key not valid. Please pass a valid API key. [API_KEY_INVALID]');
          },
          generateContentStream: async () => {
            throw new Error('400 Bad Request: API key not valid. Please pass a valid API key. [API_KEY_INVALID]');
          },
        },
      };

      geminiAdapter.setCustomClient(rejectedClient);

      const req: ModelRequest = {
        requestId: 'req_bad_key',
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', parts: [{ text: 'Test invalid key' }] }],
      };

      await expect(router.execute(req, 'gemini')).rejects.toMatchObject({
        code: 'AUTHENTICATION_FAILED',
        providerId: 'gemini',
        statusCode: 401,
        retryable: false,
      });

      expect(geminiAdapter.getVerificationState()).toBe('AUTH_FAILED');
    });

    it('normalizes rate-limit errors (429 / RESOURCE_EXHAUSTED) into RATE_LIMITED with retryable: true', async () => {
      const rateLimitedClient: GeminiClientLike = {
        models: {
          generateContent: async () => {
            throw { status: 429, message: 'RESOURCE_EXHAUSTED: Quota exceeded' };
          },
          generateContentStream: async () => {
            throw { status: 429, message: 'RESOURCE_EXHAUSTED: Quota exceeded' };
          },
        },
      };

      geminiAdapter.setCustomClient(rateLimitedClient);
      geminiAdapter.setRetryConfig({ sleepFn: async () => {} });

      const req: ModelRequest = {
        requestId: 'req_rate_limit',
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', parts: [{ text: 'Test rate limit' }] }],
      };

      await expect(router.execute(req, 'gemini')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        providerId: 'gemini',
        statusCode: 429,
        retryable: true,
      });
    });

    it('throws structured error when Ollama local engine is explicitly requested while offline (never silently falling back to MockAdapter)', async () => {
      const req: ModelRequest = {
        requestId: 'req_ollama_offline',
        model: 'llama3.2:3b',
        messages: [{ role: 'user', parts: [{ text: 'Run on laptop' }] }],
      };

      const decision = router.selectProvider(req, 'ollama');
      expect(decision.providerId).toBe('ollama');
      expect(decision.executionMode).toBe('LOCAL_MODEL');

      await expect(router.execute(req, 'ollama')).rejects.toMatchObject({
        providerId: 'ollama',
      });
    });
  });

  describe('4. Cancellation, Timeout & Offline Mode', () => {
    it('supports AbortSignal cancellation during streaming and prevents committing cancelled turns to memory', async () => {
      const abortController = new AbortController();
      const identity = {
        tenantId: 'test_tenant',
        userId: 'user_cancel_test',
        workspaceId: 'ws_cancel',
        sessionId: `sess_cancel_${Date.now()}`,
      };

      // Abort after first delta chunk
      let deltaCount = 0;
      const res = await pipeline.executeStream(
        {
          prompt: 'Explain the architecture of VION and RAVION in detail',
          identity,
          preferredProviderId: 'mock_simulated',
          abortSignal: abortController.signal,
        },
        {
          onChunk: (chunk) => {
            if (chunk.deltaText) {
              deltaCount++;
              if (deltaCount === 1) {
                abortController.abort();
              }
            }
          },
        }
      );

      expect(res.finishReason).toBe('CANCELLED');
      // Cancelled turn must not be committed to session history
      const turns = scopedMemoryStore.getRecentTurns(identity, 10);
      expect(turns.length).toBe(0);
    });

    it('enforces request timeoutMs deadline and throws TIMEOUT error', async () => {
      const slowClient: GeminiClientLike = {
        models: {
          generateContent: () =>
            new Promise((resolve) => {
              setTimeout(() => resolve({ text: 'Too late' }), 300);
            }),
          generateContentStream: () =>
            new Promise((resolve) => {
              setTimeout(
                () =>
                  resolve(
                    (async function* () {
                      yield { text: 'Too late' };
                    })()
                  ),
                300
              );
            }),
        },
      };

      geminiAdapter.setCustomClient(slowClient);

      const req: ModelRequest = {
        requestId: 'req_timeout',
        model: 'gemini-3.8-flash',
        timeoutMs: 40,
        messages: [{ role: 'user', parts: [{ text: 'Test timeout' }] }],
      };

      await expect(router.execute(req, 'gemini')).rejects.toMatchObject({
        code: 'TIMEOUT',
        providerId: 'gemini',
        statusCode: 504,
        retryable: true,
      });
    });

    it('defaults to MockAdapter in offline mode when no provider is specified and preserves scoped session history', async () => {
      setServerConfigOverrides({ disableCloudProviders: true });
      try {
        const identity = {
          tenantId: 'test_tenant',
          userId: 'user_offline_test',
          workspaceId: 'ws_offline',
          sessionId: `sess_offline_${Date.now()}`,
        };

        const res = await pipeline.executeStream({
          prompt: 'Who are you VION?',
          identity,
        });

        expect(res.providerId).toBe('mock_simulated');
        expect(res.isSimulated).toBe(true);
        expect(res.executionMode).toBe('SIMULATED_MOCK');

        const turns = scopedMemoryStore.getRecentTurns(identity, 10);
        expect(turns.length).toBe(2);
        expect(turns[0].role).toBe('user');
        expect(turns[1].role).toBe('assistant');
        expect(turns[1].providerId).toBe('mock_simulated');
        expect(turns[1].isSimulated).toBe(true);
        expect(turns[1].executionMode).toBe('SIMULATED_MOCK');
      } finally {
        resetServerConfigOverrides();
      }
    });
  });
});
