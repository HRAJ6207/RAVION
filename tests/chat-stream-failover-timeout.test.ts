import { describe, it, expect, afterEach } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import fs from 'node:fs';
import path from 'node:path';
import { createRavionApp } from '../server.ts';
import {
  geminiProviderAdapter,
  GeminiClientLike,
} from '../src/packages/providers/geminiAdapter.ts';

describe('Chat Stream Per-Model First-Byte Timeout, SSE Keep-Alive & Fast Failover', () => {
  afterEach(() => {
    geminiProviderAdapter.setCustomClient(null);
    geminiProviderAdapter.resetRetryConfig();
  });

  it('aborts stalled models after firstByteTimeoutMs (both stream open stall and first-chunk stall) and rotates across the fast chat fallback chain', async () => {
    const calledModels: string[] = [];
    const seenAbortSignals: AbortSignal[] = [];

    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'unused' }),
        generateContentStream: async (params: Record<string, unknown>) => {
          const model = String(params.model || '');
          const cfg = (params.config || {}) as { abortSignal?: AbortSignal };
          calledModels.push(model);
          if (cfg.abortSignal) {
            seenAbortSignals.push(cfg.abortSignal);
          }

          if (model === 'gemini-3.5-flash-lite') {
            // Stall on generateContentStream() promise itself
            return new Promise<AsyncIterable<{ text?: string }>>(() => {});
          }

          if (model === 'gemini-3.1-flash-lite') {
            // Stream opens immediately, then stalls before yielding the first chunk
            return {
              async *[Symbol.asyncIterator]() {
                await new Promise(() => {});
                yield { text: 'never' };
              },
            };
          }

          if (model === 'gemini-3.8-flash') {
            throw Object.assign(new Error('503 UNAVAILABLE: overloaded'), { status: 503 });
          }

          // Fourth model succeeds cleanly, and subsequent chunks after first byte are NOT cut off by firstByteTimeoutMs
          return {
            async *[Symbol.asyncIterator]() {
              yield { text: 'Hello ' };
              await new Promise((r) => setTimeout(r, 85));
              yield { text: 'from fast failover!' };
            },
          };
        },
      },
    };

    geminiProviderAdapter.setCustomClient(mockClient);

    const streamedText: string[] = [];
    const response = await geminiProviderAdapter.generateStream(
      {
        requestId: 'req_first_byte_failover',
        model: 'gemini-3.5-flash-lite',
        fallbackModels: [
          'gemini-3.5-flash-lite',
          'gemini-3.1-flash-lite',
          'gemini-3.8-flash',
          'gemini-4-neon',
        ],
        retryDelaysMs: [],
        firstByteTimeoutMs: 60,
        timeoutMs: 5000,
        messages: [{ role: 'user', parts: [{ text: 'Respond quickly please.' }] }],
      },
      (chunk) => {
        if (chunk.deltaText) {
          streamedText.push(chunk.deltaText);
        }
      }
    );

    expect(calledModels).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-neon',
    ]);
    // Per-model AbortControllers for the two stalled models should have been aborted cleanly
    expect(seenAbortSignals.length).toBe(4);
    expect(seenAbortSignals[0].aborted).toBe(true);
    expect(seenAbortSignals[1].aborted).toBe(true);
    expect(seenAbortSignals[3].aborted).toBe(false);

    expect(response.model).toBe('gemini-4-neon');
    expect(response.text).toBe('Hello from fast failover!');
    expect(streamedText.join('')).toBe('Hello from fast failover!');
  });

  it('sets non-buffering SSE headers immediately on /api/intelligence/stream, emits : keep-alive heartbeats, and uses fast chat lane order', async () => {
    const calledModels: string[] = [];
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async (params: Record<string, unknown>) => {
          const model = String(params.model || '');
          calledModels.push(model);
          if (model === 'gemini-3.5-flash-lite') {
            throw Object.assign(new Error('404 NOT_FOUND'), { status: 404 });
          }
          if (model === 'gemini-3.1-flash-lite') {
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
          }
          return {
            async *[Symbol.asyncIterator]() {
              yield { text: 'SSE reply ' };
              yield { text: 'delivered via fast lane.' };
            },
          };
        },
      },
    };
    geminiProviderAdapter.setCustomClient(mockClient);

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `sse_test_${Date.now()}`,
          email: `sse_test_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const regData = await regRes.json();
      const token = regData.session.token as string;
      const userId = regData.user.id as string;

      const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: 'Verify SSE headers and failover.',
          preferredProviderId: 'gemini',
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: `sess_sse_${Date.now()}`,
          },
        }),
      });

      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
      expect(streamRes.headers.get('cache-control')).toContain('no-cache, no-transform');
      expect(streamRes.headers.get('x-accel-buffering')).toBe('no');

      const rawSseBody = await streamRes.text();
      expect(rawSseBody).toContain(': keep-alive');
      expect(rawSseBody).toContain('event: init');
      expect(rawSseBody).toContain('event: delta');
      expect(rawSseBody).toContain('event: done');
      expect(rawSseBody).toContain('SSE reply delivered via fast lane.');

      expect(calledModels).toEqual([
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
      ]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('sanitizes terminal timeout errors on /api/intelligence/stream without exposing raw model IDs', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async () => {
          return new Promise<AsyncIterable<{ text?: string }>>(() => {});
        },
      },
    };
    geminiProviderAdapter.setCustomClient(mockClient);

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `sse_timeout_${Date.now()}`,
          email: `sse_timeout_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const regData = await regRes.json();
      const token = regData.session.token as string;
      const userId = regData.user.id as string;

      const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: 'Timeout diagnostic check',
          preferredProviderId: 'gemini',
          timeoutMs: 45,
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: `sess_timeout_${Date.now()}`,
          },
        }),
      });

      const body = await streamRes.text();
      expect(body).toContain('event: error');
      const errorMatch = body.match(/event: error\s+data: (.+)/);
      expect(errorMatch).not.toBeNull();
      const errorJson = JSON.parse(errorMatch![1]) as { code?: string; message?: string };
      expect(errorJson.code).toBe('TIMEOUT');
      expect(errorJson.message).toContain(
        'RAVION Cloud took too long to respond across available routes'
      );
      expect(errorJson.message).not.toMatch(/gemini|google|cloudflare|ollama/i);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('skips SSE keep-alive comments in intelligenceClient, uses 45s timeout, and clears in-flight state on Clear Conversation', () => {
    const clientSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/intelligenceClient.ts'),
      'utf8'
    );
    const chatSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ChatWorkspace.tsx'),
      'utf8'
    );

    expect(clientSource).toContain('timeoutMs: number = 45000');
    expect(clientSource).toContain("trimmed.startsWith(':')");

    const clearIdx = chatSource.indexOf('const handleClearCurrentSession');
    const nextHandlerIdx = chatSource.indexOf('const handleFileChange', clearIdx);
    const clearBlock = chatSource.slice(clearIdx, nextHandlerIdx);
    expect(clearBlock).toContain('intelligenceClient.cancelActiveStream()');
    expect(clearBlock).toContain('setIsProcessing(false)');
    expect(clearBlock).toContain('setErrorMessage(null)');

    expect(chatSource).toContain('45000,');
  });
});
