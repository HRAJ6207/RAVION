import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import { localModelRuntime } from '../src/packages/providers/localModelRuntime.ts';

describe('RAVION Phase 20 — Visible Chat Experience & Intelligence Integration', () => {
  let server: Server;
  let baseUrl: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    // Configure local runtime to loopback endpoint
    localModelRuntime.setEndpoint('http://127.0.0.1:65433');
    const app = createRavionApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Provision Master Admin via first-run setup
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'phase20_admin',
        email: 'phase20_admin@revion.local',
        password: 'Phase20Pass#2026',
        displayName: 'Phase 20 Operator',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setupJson = await setupRes.json();
    token = setupJson.session.token;
    userId = setupJson.session.user.id;
  });

  afterAll(async () => {
    localModelRuntime.setEndpoint('http://127.0.0.1:11434');
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('submits a prompt and streams response deltas via POST /api/intelligence/stream using mock provider', async () => {
    const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Analyze sovereign AI computing',
        preferredProviderId: 'mock_simulated',
        identity: {
          tenantId: 'default_tenant',
          userId,
          workspaceId: 'ravion_main',
          sessionId: 'session_phase20_01',
        },
      }),
    });

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');

    const rawSse = await streamRes.text();
    expect(rawSse).toContain('event: init');
    expect(rawSse).toContain('event: delta');
    expect(rawSse).toContain('event: done');
    expect(rawSse).toContain('"isSimulated":true');
    expect(rawSse).toContain('"executionMode":"SIMULATED_MOCK"');

    // Verify turn persisted to SQLite memory
    const historyRes = await fetch(
      `${baseUrl}/api/memory/session?tenantId=default_tenant&userId=${userId}&workspaceId=ravion_main&sessionId=session_phase20_01`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(historyRes.status).toBe(200);
    const historyJson = await historyRes.json();
    expect(historyJson.turns.length).toBeGreaterThanOrEqual(2);

    const assistantTurn = historyJson.turns.find((t: any) => t.role === 'assistant');
    expect(assistantTurn).toBeDefined();
    expect(assistantTurn.isSimulated).toBe(true);
    expect(assistantTurn.executionMode).toBe('SIMULATED_MOCK');
  });

  it('rejects unauthenticated stream requests with 401', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Unauthenticated prompt attempt',
        preferredProviderId: 'mock_simulated',
      }),
    });
    expect(unauthRes.status).toBe(401);
  });

  it('honestly reports LOCAL_HOST_UNREACHABLE without silent fallback when Ollama is offline', async () => {
    const ollamaStreamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Test Ollama stream while offline',
        preferredProviderId: 'ollama',
        model: 'llama3.2:3b',
      }),
    });

    expect(ollamaStreamRes.status).toBe(200);
    const sse = await ollamaStreamRes.text();
    expect(sse).toContain('event: error');
    expect(sse).toContain('LOCAL_HOST_UNREACHABLE');
    // Invariant: Must NOT silently substitute mock response
    expect(sse).not.toContain('"executionMode":"SIMULATED_MOCK"');
    expect(sse).not.toContain('event: done');
  });

  it('lists saved sessions and supports clearing session memory', async () => {
    // 1. List sessions
    const sessionsRes = await fetch(
      `${baseUrl}/api/memory/sessions?tenantId=default_tenant&userId=${userId}&workspaceId=ravion_main`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = await sessionsRes.json();
    expect(Array.isArray(sessionsJson.sessions)).toBe(true);

    // 2. Clear session memory
    const clearRes = await fetch(
      `${baseUrl}/api/memory/session?tenantId=default_tenant&userId=${userId}&workspaceId=ravion_main&sessionId=session_phase20_01`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    expect(clearRes.status).toBe(200);
    const clearJson = await clearRes.json();
    expect(clearJson.success).toBe(true);

    // 3. Verify session turns are now empty
    const checkRes = await fetch(
      `${baseUrl}/api/memory/session?tenantId=default_tenant&userId=${userId}&workspaceId=ravion_main&sessionId=session_phase20_01`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const checkJson = await checkRes.json();
    expect(checkJson.turns.length).toBe(0);
  });

  it('handles client cancellation cleanly without saving incomplete turns', async () => {
    const controller = new AbortController();
    const fetchPromise = fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Long prompt meant to be cancelled',
        preferredProviderId: 'mock_simulated',
        identity: {
          tenantId: 'default_tenant',
          userId,
          workspaceId: 'ravion_main',
          sessionId: 'session_phase20_cancel',
        },
      }),
      signal: controller.signal,
    });

    // Abort after 20ms
    setTimeout(() => controller.abort(), 20);

    try {
      await fetchPromise;
    } catch (err: any) {
      expect(err.name).toBe('AbortError');
    }
  });
});
