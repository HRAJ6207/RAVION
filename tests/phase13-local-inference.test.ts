import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http, { Server, IncomingMessage, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import {
  LocalModelRuntime,
  localModelRuntime,
  validateEndpointUrl,
  validateModelName,
} from '../src/packages/providers/localModelRuntime.ts';
import { geminiProviderAdapter } from '../src/packages/providers/geminiAdapter.ts';
import { providerRouter } from '../src/packages/providers/providerRouter.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

type ControlledOllamaMode =
  | 'HEALTHY'
  | 'INVALID_VERSION_JSON'
  | 'INVALID_VERSION_SCHEMA'
  | 'INVALID_TAGS_SCHEMA'
  | 'CHAT_HTTP_500'
  | 'CHAT_MALFORMED_JSON'
  | 'CHAT_EMPTY_CONTENT'
  | 'CHAT_ERROR_OBJECT'
  | 'STREAM_MALFORMED_NDJSON'
  | 'STREAM_ERROR_CHUNK'
  | 'STREAM_EMPTY_CONTENT'
  | 'SLOW_TIMEOUT'
  | 'SLOW_STREAM';

describe('RAVION — Phase 13: Local AI Inference Verification (Controlled Ollama HTTP Server)', () => {
  let ollamaServer: Server;
  let ollamaBaseUrl: string;
  let ravionServer: Server;
  let ravionBaseUrl: string;

  // Programmable state for the controlled Ollama HTTP server
  let serverMode: ControlledOllamaMode = 'HEALTHY';
  let installedModels: string[] = ['llama3.2:3b', 'qwen2.5:7b'];
  let lastChatRequestBody: Record<string, any> | null = null;
  let lastAuthHeader: string | undefined;

  let adminToken = '';
  let researcherToken = '';

  const parseSseEvents = (rawSse: string): Array<{ event: string; data: any }> => {
    const events: Array<{ event: string; data: any }> = [];
    const blocks = rawSse.split('\n\n');
    for (const block of blocks) {
      const lines = block.trim().split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice('event:'.length).trim();
        } else if (line.startsWith('data:')) {
          dataStr = line.slice('data:'.length).trim();
        }
      }
      if (dataStr) {
        try {
          events.push({ event: eventName, data: JSON.parse(dataStr) });
        } catch {
          events.push({ event: eventName, data: dataStr });
        }
      }
    }
    return events;
  };

  beforeAll(async () => {
    // 1. Start controlled local Ollama HTTP test server
    ollamaServer = http.createServer((req: IncomingMessage, res: ServerResponse) => {
      lastAuthHeader = req.headers['authorization'];
      const url = req.url || '/';

      if (url.startsWith('/api/version')) {
        if (serverMode === 'INVALID_VERSION_JSON') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<html><body>Not an Ollama server</body></html>');
          return;
        }
        if (serverMode === 'INVALID_VERSION_SCHEMA') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' })); // missing version string
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ version: '0.5.7-controlled' }));
        return;
      }

      if (url.startsWith('/api/tags')) {
        if (serverMode === 'INVALID_TAGS_SCHEMA') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ models: 'not-an-array' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: installedModels.map((name) => ({ name, model: name })),
          })
        );
        return;
      }

      if (url.startsWith('/api/chat') && req.method === 'POST') {
        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += chunk.toString();
        });
        req.on('end', () => {
          try {
            lastChatRequestBody = JSON.parse(rawBody);
          } catch {
            lastChatRequestBody = null;
          }

          const isStream = Boolean(lastChatRequestBody?.stream);
          const requestedModel = lastChatRequestBody?.model || 'llama3.2:3b';

          if (serverMode === 'CHAT_HTTP_500') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'CUDA error: out of memory on local GPU' }));
            return;
          }

          if (serverMode === 'SLOW_TIMEOUT') {
            const timer = setTimeout(() => {
              if (!res.writableEnded) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    model: requestedModel,
                    message: { role: 'assistant', content: 'Too late response' },
                    done: true,
                  })
                );
              }
            }, 400);
            res.on('close', () => clearTimeout(timer));
            return;
          }

          if (!isStream) {
            if (serverMode === 'CHAT_MALFORMED_JSON') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end('{"model": "llama3.2:3b", "message": {MALFORMED');
              return;
            }
            if (serverMode === 'CHAT_EMPTY_CONTENT') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  model: requestedModel,
                  message: { role: 'assistant', content: '   ' },
                  done: true,
                })
              );
              return;
            }
            if (serverMode === 'CHAT_ERROR_OBJECT') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: 'model requires more system memory (6.2 GiB) than is available',
                })
              );
              return;
            }

            // Healthy non-streaming response
            const userMsg =
              lastChatRequestBody?.messages?.[lastChatRequestBody.messages.length - 1]?.content ||
              '';
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                model: requestedModel,
                message: {
                  role: 'assistant',
                  content: `[Verified Local Ollama ${requestedModel}] Processed: ${userMsg}`,
                },
                done: true,
                prompt_eval_count: 24,
                eval_count: 18,
              })
            );
            return;
          }

          // Streaming NDJSON responses
          if (serverMode === 'STREAM_MALFORMED_NDJSON') {
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
            res.write(
              JSON.stringify({
                model: requestedModel,
                message: { role: 'assistant', content: 'Valid first chunk ' },
                done: false,
              }) + '\n'
            );
            res.write('<<<CORRUPTED_NDJSON_LINE>>>\n');
            res.end();
            return;
          }

          if (serverMode === 'STREAM_ERROR_CHUNK') {
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
            res.write(
              JSON.stringify({
                model: requestedModel,
                message: { role: 'assistant', content: 'Starting...' },
                done: false,
              }) + '\n'
            );
            res.write(
              JSON.stringify({
                error: 'local runner process terminated unexpectedly',
              }) + '\n'
            );
            res.end();
            return;
          }

          if (serverMode === 'STREAM_EMPTY_CONTENT') {
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
            res.write(
              JSON.stringify({
                model: requestedModel,
                message: { role: 'assistant', content: '' },
                done: true,
              }) + '\n'
            );
            res.end();
            return;
          }

          if (serverMode === 'SLOW_STREAM') {
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
            res.write(
              JSON.stringify({
                model: requestedModel,
                message: { role: 'assistant', content: 'Chunk 1 ' },
                done: false,
                prompt_eval_count: 12,
              }) + '\n'
            );
            const timer = setTimeout(() => {
              if (!res.writableEnded) {
                res.write(
                  JSON.stringify({
                    model: requestedModel,
                    message: { role: 'assistant', content: 'Chunk 2 after delay.' },
                    done: true,
                    eval_count: 10,
                  }) + '\n'
                );
                res.end();
              }
            }, 300);
            res.on('close', () => clearTimeout(timer));
            return;
          }

          // Healthy streaming response
          const userMsg =
            lastChatRequestBody?.messages?.[lastChatRequestBody.messages.length - 1]?.content || '';
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          const chunks = [
            {
              model: requestedModel,
              message: { role: 'assistant', content: `Verified local stream from ${requestedModel}: ` },
              done: false,
              prompt_eval_count: 28,
            },
            {
              model: requestedModel,
              message: { role: 'assistant', content: `acknowledged "${userMsg}".` },
              done: true,
              eval_count: 16,
            },
          ];
          for (const c of chunks) {
            res.write(JSON.stringify(c) + '\n');
          }
          res.end();
        });
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      ollamaServer.listen(0, '127.0.0.1', () => {
        const addr = ollamaServer.address() as AddressInfo;
        ollamaBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // 2. Start RAVION Express Server
    const app = createRavionApp();
    await new Promise<void>((resolve) => {
      ravionServer = app.listen(0, '127.0.0.1', () => {
        const addr = ravionServer.address() as AddressInfo;
        ravionBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // 3. Provision Master Admin via first-run setup and register a researcher user for RBAC checks
    const adminSetupRes = await fetch(`${ravionBaseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'phase13_admin',
        email: 'phase13_admin@revion.local',
        password: 'AdminPassword#2026',
        displayName: 'Phase 13 Admin',
      }),
    });
    const adminSetupJson = await adminSetupRes.json();
    expect(adminSetupJson.success).toBe(true);
    adminToken = adminSetupJson.session.token;

    const regRes = await fetch(`${ravionBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'phase13_researcher',
        email: 'phase13_researcher@ravion.local',
        password: 'StrongPassword#2026',
        displayName: 'Phase 13 Researcher',
        role: 'researcher',
      }),
    });
    const regJson = await regRes.json();
    expect(regJson.success).toBe(true);
    researcherToken = regJson.session.token;
  });

  afterAll(async () => {
    // Restore default endpoint
    localModelRuntime.setEndpoint('http://127.0.0.1:11434');
    localModelRuntime.setDefaultModel('llama3.2:3b');
    localModelRuntime.setAuthToken(undefined);

    await new Promise<void>((resolve) => ollamaServer.close(() => resolve()));
    await new Promise<void>((resolve) => ravionServer.close(() => resolve()));
  });

  beforeEach(() => {
    serverMode = 'HEALTHY';
    installedModels = ['llama3.2:3b', 'qwen2.5:7b'];
    lastChatRequestBody = null;
    lastAuthHeader = undefined;
    localModelRuntime.setCustomFetch(undefined);
    localModelRuntime.setEndpoint(ollamaBaseUrl);
    localModelRuntime.setDefaultModel('llama3.2:3b');
    localModelRuntime.setAuthToken(undefined);
  });

  describe('1. Configuration Schema, Endpoint/Model Validation & Phase 12 RBAC Protection', () => {
    it('validates endpoint URLs and model names strictly', () => {
      expect(validateEndpointUrl('http://127.0.0.1:11434/').valid).toBe(true);
      expect(validateEndpointUrl('http://127.0.0.1:11434/').normalizedUrl).toBe(
        'http://127.0.0.1:11434'
      );
      expect(validateEndpointUrl('https://ollama.example.com/api/').normalizedUrl).toBe(
        'https://ollama.example.com/api'
      );
      expect(validateEndpointUrl('').valid).toBe(false);
      expect(validateEndpointUrl('not-a-url').valid).toBe(false);
      expect(validateEndpointUrl('ftp://127.0.0.1:11434').valid).toBe(false);

      expect(validateModelName('llama3.2:3b').valid).toBe(true);
      expect(validateModelName('qwen2.5:7b-instruct-q4_K_M').valid).toBe(true);
      expect(validateModelName('').valid).toBe(false);
      expect(validateModelName('invalid model with spaces; rm -rf').valid).toBe(false);
    });

    it('enforces authentication and RBAC on /api/local-runtime/configure and rejects invalid config with 400', async () => {
      // Unauthenticated -> 401
      const unauthRes = await fetch(`${ravionBaseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: ollamaBaseUrl }),
      });
      expect(unauthRes.status).toBe(401);

      // Researcher (lacks runtime:configure) -> 403
      const forbiddenRes = await fetch(`${ravionBaseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${researcherToken}`,
        },
        body: JSON.stringify({ endpoint: ollamaBaseUrl }),
      });
      expect(forbiddenRes.status).toBe(403);

      // Invalid endpoint URL -> 400 INVALID_CONFIG
      const badEndpointRes = await fetch(`${ravionBaseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ endpoint: 'ftp://invalid-scheme:11434' }),
      });
      expect(badEndpointRes.status).toBe(400);
      const badEndpointJson = await badEndpointRes.json();
      expect(badEndpointJson.code).toBe('INVALID_CONFIG');

      // Invalid model name -> 400 INVALID_CONFIG
      const badModelRes = await fetch(`${ravionBaseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ defaultModel: 'bad model name!' }),
      });
      expect(badModelRes.status).toBe(400);

      // Valid configuration update -> 200 with verified health against controlled Ollama server
      const validRes = await fetch(`${ravionBaseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          endpoint: ollamaBaseUrl,
          defaultModel: 'qwen2.5:7b',
          authToken: 'ollama-tunnel-secret',
        }),
      });
      expect(validRes.status).toBe(200);
      const validJson = await validRes.json();
      expect(validJson.success).toBe(true);
      expect(validJson.config.endpoint).toBe(ollamaBaseUrl);
      expect(validJson.config.defaultModel).toBe('qwen2.5:7b');
      expect(validJson.health.status).toBe('LOCAL_MODEL_AVAILABLE');
      expect(validJson.health.isAvailable).toBe(true);
      expect(lastAuthHeader).toBe('Bearer ollama-tunnel-secret');
    });
  });

  describe('2. Connection Failures & Unavailable Models (No Silent Fallback)', () => {
    it('reports LOCAL_HOST_UNREACHABLE and fails without switching to mock or cloud when Ollama is unreachable', async () => {
      setServerConfigOverrides({ disableCloudProviders: true });
      try {
      // Point to an unused closed local port
      localModelRuntime.setEndpoint('http://127.0.0.1:59999');

      const healthRes = await fetch(`${ravionBaseUrl}/api/health`);
      const healthJson = await healthRes.json();
      expect(healthJson.localRuntime.status).toBe('LOCAL_HOST_UNREACHABLE');
      expect(healthJson.localRuntime.isAvailable).toBe(false);
      expect(healthJson.localRuntime.inferenceAvailability).toBe('UNAVAILABLE');
      expect(healthJson.providers.gemini.status).toBe('NOT_CONFIGURED');

      // Attempt streaming chat explicitly requesting 'ollama'
      const streamRes = await fetch(`${ravionBaseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          prompt: 'Test local inference when Ollama is down',
          preferredProviderId: 'ollama',
        }),
      });
      expect(streamRes.status).toBe(200);
      const rawSse = await streamRes.text();
      const events = parseSseEvents(rawSse);

      const errorEvent = events.find((e) => e.event === 'error');
      const doneEvent = events.find((e) => e.event === 'done');
      expect(errorEvent).toBeDefined();
      expect(errorEvent?.data.code).toBe('NETWORK_ERROR');
      expect(errorEvent?.data.providerId).toBe('ollama');
      expect(errorEvent?.data.message).toContain('LOCAL_HOST_UNREACHABLE');
      // Must NOT emit a 'done' event or fall back to mock_simulated / gemini
      expect(doneEvent).toBeUndefined();
      } finally {
        resetServerConfigOverrides();
      }
    });

    it('reports LOCAL_MODEL_MISSING and fails with MODEL_UNAVAILABLE when requested model is not installed', async () => {
      installedModels = ['llama3.2:1b']; // llama3.2:3b is NOT installed

      const health = await localModelRuntime.checkHealth('llama3.2:3b');
      expect(health.status).toBe('LOCAL_MODEL_MISSING');
      expect(health.isHostReachable).toBe(true);
      expect(health.isAvailable).toBe(false);

      const streamRes = await fetch(`${ravionBaseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          prompt: 'Run with missing model',
          preferredProviderId: 'ollama',
          model: 'llama3.2:3b',
        }),
      });
      const events = parseSseEvents(await streamRes.text());
      const errorEvent = events.find((e) => e.event === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent?.data.code).toBe('MODEL_UNAVAILABLE');
      expect(errorEvent?.data.providerId).toBe('ollama');
      expect(errorEvent?.data.message).toContain('LOCAL_MODEL_MISSING');
      expect(events.find((e) => e.event === 'done')).toBeUndefined();
    });
  });

  describe('3. Invalid Responses from Local Model Server', () => {
    it('rejects non-Ollama /api/version and /api/tags responses during health check', async () => {
      serverMode = 'INVALID_VERSION_JSON';
      const h1 = await localModelRuntime.checkHealth();
      expect(h1.status).toBe('LOCAL_HOST_UNREACHABLE');
      expect(h1.isAvailable).toBe(false);

      serverMode = 'INVALID_VERSION_SCHEMA';
      const h2 = await localModelRuntime.checkHealth();
      expect(h2.status).toBe('LOCAL_HOST_UNREACHABLE');
      expect(h2.isAvailable).toBe(false);

      serverMode = 'INVALID_TAGS_SCHEMA';
      const h3 = await localModelRuntime.checkHealth();
      expect(h3.status).toBe('LOCAL_MODEL_MISSING');
      expect(h3.isAvailable).toBe(false);
    });

    it('rejects malformed JSON, error payloads, and empty assistant content in generateText', async () => {
      const baseReq = {
        requestId: 'req_invalid_text',
        model: 'llama3.2:3b',
        messages: [{ role: 'user' as const, parts: [{ text: 'Hello' }] }],
      };

      serverMode = 'CHAT_MALFORMED_JSON';
      await expect(localModelRuntime.generateText(baseReq)).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        providerId: 'ollama',
        message: expect.stringContaining('Invalid JSON response'),
      });

      serverMode = 'CHAT_ERROR_OBJECT';
      await expect(localModelRuntime.generateText(baseReq)).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        providerId: 'ollama',
        message: expect.stringContaining('model requires more system memory'),
      });

      serverMode = 'CHAT_EMPTY_CONTENT';
      await expect(localModelRuntime.generateText(baseReq)).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        providerId: 'ollama',
        message: expect.stringContaining('missing or empty assistant message.content'),
      });
    });

    it('rejects corrupted NDJSON, mid-stream error chunks, and empty streams in generateStream and SSE pipeline', async () => {
      const baseReq = {
        requestId: 'req_invalid_stream',
        model: 'llama3.2:3b',
        messages: [{ role: 'user' as const, parts: [{ text: 'Stream test' }] }],
      };

      serverMode = 'STREAM_MALFORMED_NDJSON';
      await expect(
        localModelRuntime.generateStream(baseReq, () => {})
      ).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        providerId: 'ollama',
        message: expect.stringContaining('Invalid NDJSON stream chunk'),
      });

      serverMode = 'STREAM_ERROR_CHUNK';
      await expect(
        localModelRuntime.generateStream(baseReq, () => {})
      ).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        providerId: 'ollama',
        message: expect.stringContaining('local runner process terminated unexpectedly'),
      });

      serverMode = 'STREAM_EMPTY_CONTENT';
      const streamRes = await fetch(`${ravionBaseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          prompt: 'Test empty stream response',
          preferredProviderId: 'ollama',
        }),
      });
      const events = parseSseEvents(await streamRes.text());
      const errEvt = events.find((e) => e.event === 'error');
      expect(errEvt).toBeDefined();
      expect(errEvt?.data.code).toBe('PROVIDER_ERROR');
      expect(events.find((e) => e.event === 'done')).toBeUndefined();
    });
  });

  describe('4. Timeouts and Cancellation', () => {
    it('enforces timeout deadlines on both generateText and end-to-end SSE streaming', async () => {
      serverMode = 'SLOW_TIMEOUT';

      await expect(
        localModelRuntime.generateText({
          requestId: 'req_timeout_text',
          model: 'llama3.2:3b',
          messages: [{ role: 'user', parts: [{ text: 'Slow prompt' }] }],
          timeoutMs: 60,
        })
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
        providerId: 'ollama',
      });

      const streamRes = await fetch(`${ravionBaseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          prompt: 'Slow streaming prompt',
          preferredProviderId: 'ollama',
          timeoutMs: 60,
        }),
      });
      const events = parseSseEvents(await streamRes.text());
      const errEvt = events.find((e) => e.event === 'error');
      expect(errEvt).toBeDefined();
      expect(errEvt?.data.code).toBe('TIMEOUT');
      expect(errEvt?.data.providerId).toBe('ollama');
    });

    it('supports mid-stream cancellation against the controlled server', async () => {
      serverMode = 'SLOW_STREAM';
      const abortController = new AbortController();
      const receivedDeltas: string[] = [];

      const response = await localModelRuntime.generateStream(
        {
          requestId: 'req_cancel_midstream',
          model: 'llama3.2:3b',
          messages: [{ role: 'user', parts: [{ text: 'Cancel after first chunk' }] }],
          abortSignal: abortController.signal,
        },
        (chunk) => {
          receivedDeltas.push(chunk.deltaText);
          // Abort immediately upon receiving the first chunk
          abortController.abort();
        }
      );

      expect(receivedDeltas).toEqual(['Chunk 1 ']);
      expect(response.finishReason).toBe('CANCELLED');
      expect(response.executionMode).toBe('LOCAL_MODEL');
      expect(response.isSimulated).toBe(false);
    });
  });

  describe('5. Successful End-to-End Local Inference & Mode Distinction', () => {
    it('executes genuine local model inference through the full chat SSE pipeline and persistsLOCAL_MODEL turns', async () => {
      serverMode = 'HEALTHY';
      const sessionId = `phase13_local_session_${Date.now()}`;

      const streamRes = await fetch(`${ravionBaseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          prompt: 'Verify local model execution on laptop host',
          preferredProviderId: 'ollama',
          model: 'qwen2.5:7b',
          identity: {
            tenantId: 'default_tenant',
            workspaceId: 'ravion_main',
            sessionId,
          },
        }),
      });

      expect(streamRes.status).toBe(200);
      const events = parseSseEvents(await streamRes.text());

      const deltaEvents = events.filter((e) => e.event === 'delta');
      const doneEvent = events.find((e) => e.event === 'done');
      const errorEvent = events.find((e) => e.event === 'error');

      expect(errorEvent).toBeUndefined();
      expect(deltaEvents.length).toBeGreaterThanOrEqual(2);
      deltaEvents.forEach((d) => {
        expect(d.data.providerId).toBe('ollama');
        expect(d.data.executionMode).toBe('LOCAL_MODEL');
        expect(d.data.isSimulated).toBe(false);
      });

      expect(doneEvent).toBeDefined();
      expect(doneEvent?.data.response.providerId).toBe('ollama');
      expect(doneEvent?.data.response.model).toBe('qwen2.5:7b');
      expect(doneEvent?.data.response.executionMode).toBe('LOCAL_MODEL');
      expect(doneEvent?.data.response.isSimulated).toBe(false);
      expect(doneEvent?.data.response.text).toBe(
        'Verified local stream from qwen2.5:7b: acknowledged "Verify local model execution on laptop host".'
      );

      // Verify the controlled server received the system prompt and user message
      expect(lastChatRequestBody?.model).toBe('qwen2.5:7b');
      expect(Array.isArray(lastChatRequestBody?.messages)).toBe(true);
      expect(lastChatRequestBody?.messages[0].role).toBe('system');

      // Verify session memory persisted the turn with executionMode: 'LOCAL_MODEL' and isSimulated: false
      const memRes = await fetch(
        `${ravionBaseUrl}/api/memory/session?sessionId=${encodeURIComponent(sessionId)}`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      expect(memRes.status).toBe(200);
      const memJson = await memRes.json();
      expect(memJson.turns.length).toBe(2);
      const assistantTurn = memJson.turns[1];
      expect(assistantTurn.role).toBe('assistant');
      expect(assistantTurn.providerId).toBe('ollama');
      expect(assistantTurn.model).toBe('qwen2.5:7b');
      expect(assistantTurn.executionMode).toBe('LOCAL_MODEL');
      expect(assistantTurn.isSimulated).toBe(false);
    });

    it('strictly distinguishes LOCAL_MODEL, SIMULATED_MOCK, and REMOTE_CLOUD while keeping Gemini NOT_CONFIGURED when cloud disabled', async () => {
      setServerConfigOverrides({ disableCloudProviders: true });
      try {
        expect(geminiProviderAdapter.isConfigured()).toBe(false);
        expect(geminiProviderAdapter.getVerificationState()).toBe('NOT_CONFIGURED');

        const profiles = providerRouter.getAllProfiles();
        const ollamaProfile = profiles.find((p) => p.id === 'ollama');
        const mockProfile = profiles.find((p) => p.id === 'mock_simulated');
        const geminiProfile = profiles.find((p) => p.id === 'gemini');

        expect(ollamaProfile?.executionMode).toBe('LOCAL_MODEL');
        expect(ollamaProfile?.isSimulated).toBe(false);

        expect(mockProfile?.executionMode).toBe('SIMULATED_MOCK');
        expect(mockProfile?.isSimulated).toBe(true);

        expect(geminiProfile?.executionMode).toBe('REMOTE_CLOUD');
        expect(geminiProfile?.isSimulated).toBe(false);
        expect(geminiProfile?.status).toBe('NOT_CONFIGURED');
      } finally {
        resetServerConfigOverrides();
      }
    });
  });
});
