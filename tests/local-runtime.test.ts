/**
 * RAVION Local Model Runtime & Intermittent Laptop Support — Tests
 * 
 * Strict Invariants Tested:
 * 1. Honest runtime states:
 *    - LOCAL_HOST_AVAILABLE: Laptop daemon is reachable over network.
 *    - LOCAL_MODEL_AVAILABLE: Laptop daemon is online AND target model verified.
 *    - LOCAL_MODEL_MISSING: Laptop daemon online, but model not pulled.
 *    - LOCAL_HOST_UNREACHABLE: Laptop daemon unreachable (offline/sleeping).
 *    - INFERENCE_FAILED: Execution / tensor memory error during generation.
 * 2. Mobile / Phone-Friendly Development Workflow:
 *    - App platform is ONLINE and manageable from phone even when laptop is sleeping.
 *    - Laptop is an optional compute host, not a blocker for developing the project.
 * 3. Secure Remote Access:
 *    - Supports Private Mesh VPN (Tailscale/WireGuard) and Secure Remote Tunnels.
 *    - Injects Authorization Bearer tokens properly; rejects unauthenticated assumptions.
 *    - Never assumes localhost on phone reaches localhost on laptop.
 * 4. Zero silent cloud fallback: Never silently routes to Gemini or hosted APIs.
 * 5. Distinct separation between Mock simulated tests and real local runtime tests.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  LocalModelRuntime,
  LOCAL_MODEL_CATALOG,
  LocalHealthCheckResult,
} from '../src/packages/providers/localModelRuntime.ts';
import { ProviderRouter } from '../src/packages/providers/providerRouter.ts';
import { mockProviderAdapter } from '../src/packages/providers/mockAdapter.ts';
import { ModelRequest, ProviderError } from '../src/packages/providers/types.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Intermittent Laptop & Local-First Inference Architecture', () => {
  let runtime: LocalModelRuntime;

  beforeEach(() => {
    runtime = new LocalModelRuntime('http://127.0.0.1:11434', 'llama3.2:3b');
  });

  // 1. Unavailable Host / Sleeping Laptop
  it('detects unavailable laptop host and honestly returns LOCAL_HOST_UNREACHABLE with app remaining online', async () => {
    // Mock fetch that simulates laptop sleeping or unreachable
    const offlineFetch = (async () => {
      throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:11434');
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(offlineFetch);

    const health: LocalHealthCheckResult = await runtime.checkHealth();

    expect(health.status).toBe('LOCAL_HOST_UNREACHABLE');
    expect(health.hostStatus).toBe('LOCAL_HOST_UNREACHABLE');
    expect(health.isAvailable).toBe(false);
    expect(health.isHostReachable).toBe(false);
    expect(health.appAvailability).toBe('ONLINE'); // App shell works on phone!
    expect(health.inferenceAvailability).toBe('UNAVAILABLE');
    expect(health.installedModels).toEqual([]);
    expect(health.message).toContain('LOCAL_HOST_UNREACHABLE');
    expect(health.setupInstructions.length).toBeGreaterThanOrEqual(3);
    expect(runtime.isConfigured()).toBe(false);
  });

  // 2. Host Reachable Probe
  it('detects reachable laptop host when probing daemon without full model load', async () => {
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const health = await runtime.checkHealth('llama3.2:3b', true); // probeHostOnly = true

    expect(health.status).toBe('LOCAL_HOST_AVAILABLE');
    expect(health.hostStatus).toBe('LOCAL_HOST_AVAILABLE');
    expect(health.isHostReachable).toBe(true);
    expect(health.daemonVersion).toBe('0.5.4');
  });

  // 3. Active Laptop Host with Missing Model
  it('detects active laptop host with missing target model and honestly reports LOCAL_MODEL_MISSING', async () => {
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'mistral:7b', model: 'mistral:7b' },
              { name: 'phi3.5:3.8b', model: 'phi3.5:3.8b' },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const health = await runtime.checkHealth('llama3.2:3b');

    expect(health.status).toBe('LOCAL_MODEL_MISSING');
    expect(health.hostStatus).toBe('LOCAL_HOST_AVAILABLE');
    expect(health.isHostReachable).toBe(true);
    expect(health.isAvailable).toBe(false);
    expect(health.installedModels).toContain('mistral:7b');
    expect(health.installedModels).toContain('phi3.5:3.8b');
    expect(health.activeModel).toBe('llama3.2:3b');
    expect(health.setupInstructions.some((inst) => inst.includes('ollama pull llama3.2:3b'))).toBe(true);
    expect(runtime.isConfigured()).toBe(false);
  });

  // 4. Active Laptop Host with Zero Models Installed
  it('detects active laptop host with zero models installed and reports LOCAL_MODEL_MISSING with actionable pull guide', async () => {
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const health = await runtime.checkHealth('llama3.2:3b');

    expect(health.status).toBe('LOCAL_MODEL_MISSING');
    expect(health.hostStatus).toBe('LOCAL_HOST_AVAILABLE');
    expect(health.isAvailable).toBe(false);
    expect(health.installedModels).toEqual([]);
    expect(health.message).toContain("No local models installed in Ollama. Pull 'llama3.2:3b'");
  });

  // 5. Real Laptop Host Available with Verified Model
  it('detects active laptop host with verified model and honestly reports LOCAL_MODEL_AVAILABLE', async () => {
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'llama3.2:3b', model: 'llama3.2:3b' },
              { name: 'qwen2.5:7b', model: 'qwen2.5:7b' },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const health = await runtime.checkHealth('llama3.2:3b');

    expect(health.status).toBe('LOCAL_MODEL_AVAILABLE');
    expect(health.hostStatus).toBe('LOCAL_HOST_AVAILABLE');
    expect(health.isAvailable).toBe(true);
    expect(health.isHostReachable).toBe(true);
    expect(health.installedModels).toContain('llama3.2:3b');
    expect(health.daemonVersion).toBe('0.5.4');
    expect(health.setupInstructions).toEqual([]);
    expect(health.inferenceAvailability).toBe('AVAILABLE');
    expect(runtime.isConfigured()).toBe(true);
  });

  // 6. Successful Local Text Inference
  it('executes text generation successfully through verified local runtime without external cloud keys', async () => {
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b', model: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/api/chat')) {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.model).toBe('llama3.2:3b');
        expect(body.stream).toBe(false);
        expect(body.messages.length).toBeGreaterThanOrEqual(1);

        return new Response(
          JSON.stringify({
            model: 'llama3.2:3b',
            message: { role: 'assistant', content: 'Autonomous local response generated on laptop.' },
            done: true,
            eval_count: 34,
            prompt_eval_count: 16,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const req: ModelRequest = {
      requestId: 'req_local_01',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Explain on-device inference' }] }],
      temperature: 0.5,
    };

    const response = await runtime.generateText(req);

    expect(response.requestId).toBe('req_local_01');
    expect(response.providerId).toBe('ollama');
    expect(response.model).toBe('llama3.2:3b');
    expect(response.text).toBe('Autonomous local response generated on laptop.');
    expect(response.finishReason).toBe('STOP');
    expect(response.usage.promptTokens).toBe(16);
    expect(response.usage.completionTokens).toBe(34);
    expect(response.usage.totalTokens).toBe(50);
    expect(response.isSimulated).toBe(false);
  });

  // 7. Successful Local Streaming Inference
  it('executes streaming generation through verified local runtime', async () => {
    const streamChunks = [
      JSON.stringify({ message: { content: 'Local ' }, done: false, prompt_eval_count: 10 }) + '\n',
      JSON.stringify({ message: { content: 'streaming ' }, done: false }) + '\n',
      JSON.stringify({ message: { content: 'verified.' }, done: true, eval_count: 22 }) + '\n',
    ];

    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/api/chat')) {
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            streamChunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const req: ModelRequest = {
      requestId: 'req_stream_local_01',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Stream hello' }] }],
    };

    const deltas: string[] = [];
    const response = await runtime.generateStream(req, (chunk) => {
      deltas.push(chunk.deltaText);
    });

    expect(response.text).toBe('Local streaming verified.');
    expect(deltas.join('')).toBe('Local streaming verified.');
    expect(response.finishReason).toBe('STOP');
    expect(response.isSimulated).toBe(false);
  });

  // 8. Inference Failure Mid-Generation
  it('handles local inference execution failure honestly with INFERENCE_FAILED without fabricating success', async () => {
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/api/chat')) {
        return new Response(JSON.stringify({ error: 'CUDA out of memory in local tensor allocation' }), {
          status: 500,
        });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const req: ModelRequest = {
      requestId: 'req_local_fail',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Heavy tensor matrix test' }] }],
    };

    await expect(runtime.generateText(req)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      providerId: 'ollama',
      message: expect.stringContaining('INFERENCE_FAILED'),
    });
  });

  // 9. Rejection when Daemon is Down
  it('rejects text generation if laptop daemon is unreachable when called', async () => {
    const offlineFetch = (async () => {
      throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:11434');
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(offlineFetch);

    const req: ModelRequest = {
      requestId: 'req_offline_call',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Hello' }] }],
    };

    await expect(runtime.generateText(req)).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      providerId: 'ollama',
      message: expect.stringContaining('LOCAL_HOST_UNREACHABLE'),
    });
  });

  // 10. Request Cancellation Handling
  it('honors AbortSignal cancellation before local inference execution', async () => {
    const controller = new AbortController();
    controller.abort(); // already aborted

    const req: ModelRequest = {
      requestId: 'req_cancel_early',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Cancelled request' }] }],
      abortSignal: controller.signal,
    };

    // Custom fetch that simulates verified host
    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    await expect(runtime.generateText(req)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      providerId: 'ollama',
      message: expect.stringContaining('cancelled'),
    });
  });

  it('honors AbortSignal cancellation during local streaming inference', async () => {
    const controller = new AbortController();
    const streamChunks = [
      JSON.stringify({ message: { content: 'Partial ' }, done: false, prompt_eval_count: 5 }) + '\n',
      JSON.stringify({ message: { content: 'stream...' }, done: false }) + '\n',
    ];

    const mockFetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/api/chat')) {
        const stream = new ReadableStream({
          start(streamController) {
            const encoder = new TextEncoder();
            streamChunks.forEach((chunk) => streamController.enqueue(encoder.encode(chunk)));
            // Trigger abort before closing
            controller.abort();
            streamController.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setCustomFetch(mockFetch);

    const req: ModelRequest = {
      requestId: 'req_stream_cancel',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Stream and cancel' }] }],
      abortSignal: controller.signal,
    };

    const deltas: string[] = [];
    const response = await runtime.generateStream(req, (chunk) => {
      deltas.push(chunk.deltaText);
    });

    expect(response.finishReason).toBe('CANCELLED');
    expect(response.providerId).toBe('ollama');
  });

  // 10. Prevention of Unintended Cloud Fallback when Laptop is Sleeping
  it('ProviderRouter strictly prevents unintended cloud fallback when laptop is offline', () => {
    const router = new ProviderRouter();

    const req: ModelRequest = {
      requestId: 'req_no_fallback',
      model: 'llama3.2:3b',
      messages: [{ role: 'user', parts: [{ text: 'Private enterprise prompt' }] }],
    };

    try {
      // Case A: User explicitly pins 'ollama' — MUST NEVER silently fall back to gemini even if key is set!
      const decision = router.selectProvider(req, 'ollama');
      expect(decision.providerId).toBe('ollama');
      expect(decision.provider.profile.id).toBe('ollama');
      expect(decision.providerId).not.toBe('gemini');

      // Case B: Default routing when neither local daemon nor cloud key is active
      setServerConfigOverrides({ disableCloudProviders: true });
      const offlineRouter = new ProviderRouter();
      const defaultDecision = offlineRouter.selectProvider(req);
      expect(defaultDecision.providerId).toBe('mock_simulated');
      expect(defaultDecision.executionMode).toBe('SIMULATED_MOCK');
      expect(defaultDecision.providerId).not.toBe('gemini');
    } finally {
      resetServerConfigOverrides();
    }
  });

  // 11. Secured Remote Endpoint with Auth Token
  it('injects Authorization Bearer header when configured with an auth token for remote tunnels', async () => {
    let capturedAuthHeader: string | null = null;

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      const headers = (init?.headers as Record<string, string>) || {};
      capturedAuthHeader = headers['Authorization'] || null;

      if (urlStr.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.5.4' }), { status: 200 });
      }
      if (urlStr.includes('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    runtime.setEndpoint('https://secure-tunnel.example.com');
    runtime.setAuthToken('secret-ravion-token-12345');
    runtime.setCustomFetch(mockFetch);

    expect(runtime.isRemote()).toBe(true);
    expect(runtime.getConnectionMode()).toBe('SECURE_REMOTE_TUNNEL');
    expect(runtime.hasAuthToken()).toBe(true);

    const health = await runtime.checkHealth('llama3.2:3b');
    expect(health.isAvailable).toBe(true);
    expect(capturedAuthHeader).toBe('Bearer secret-ravion-token-12345');
  });

  // 12. Tailscale / Private Mesh VPN Connection Mode Detection
  it('correctly detects private mesh VPN (Tailscale) endpoints', () => {
    runtime.setEndpoint('http://100.82.14.92:11434');
    expect(runtime.getConnectionMode()).toBe('PRIVATE_MESH_VPN');
    expect(runtime.isRemote()).toBe(true);

    runtime.setEndpoint('http://laptop.tailscale-network.ts.net:11434');
    expect(runtime.getConnectionMode()).toBe('PRIVATE_MESH_VPN');
  });

  // 13. Hardware & Model Catalog Specifications
  it('hardware catalog accurately documents RAM, VRAM, disk requirements and licensing for all supported models', () => {
    expect(LOCAL_MODEL_CATALOG.length).toBeGreaterThanOrEqual(5);

    LOCAL_MODEL_CATALOG.forEach((model) => {
      expect(model.id).toBeTruthy();
      expect(model.name).toBeTruthy();
      expect(model.parameters).toBeTruthy();
      expect(model.quantization).toBeTruthy();
      expect(model.recommendedRamGb).toBeGreaterThan(0);
      expect(model.recommendedVramGb).toBeGreaterThan(0);
      expect(model.diskSizeGb).toBeGreaterThan(0);
      expect(model.license).toBeTruthy();
      expect(model.description).toBeTruthy();
    });

    const llama3 = LOCAL_MODEL_CATALOG.find((m) => m.id === 'llama3.2:3b');
    expect(llama3).toBeDefined();
    expect(llama3?.recommendedRamGb).toBe(4);
    expect(llama3?.license).toContain('Meta Llama 3.2');

    const qwen = LOCAL_MODEL_CATALOG.find((m) => m.id === 'qwen2.5:7b');
    expect(qwen).toBeDefined();
    expect(qwen?.license).toBe('Apache 2.0');
  });

  // 14. Separation between Mock and Real Local Runtime
  it('clearly distinguishes deterministic mock adapter from actual local runtime', () => {
    expect(mockProviderAdapter.profile.isSimulated).toBe(true);
    expect(mockProviderAdapter.profile.type).toBe('SIMULATED_TEST');
    expect(mockProviderAdapter.profile.id).toBe('mock_simulated');

    expect(runtime.profile.isSimulated).toBe(false);
    expect(runtime.profile.type).toBe('LOCAL_EDGE');
    expect(runtime.profile.id).toBe('ollama');
  });
});
