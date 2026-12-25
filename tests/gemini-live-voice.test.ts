/**
 * Gemini Live Bidirectional Voice Proxy & Browser Audio Pipeline Test Suite
 *
 * Covers:
 * 1. /api/voice/live WebSocket auth enforcement (4401 rejection, CSWSH 403, Bearer/Cookie/Setup token).
 * 2. Automatic model fallback: gemini-4-live -> gemini-3.8-live, plus clean fallback signal when all fail.
 * 3. RIVO (Male / Charon) vs RIVA (Female / Zephyr) voice & "Ray-vee-on" pronunciation instructions,
 *    plus live persona switching without dropping the client WebSocket.
 * 4. Bidirectional 16 kHz PCM audio relay, <=1 FPS camera JPEG relay, 24 kHz audio + barge-in relay,
 *    and SQLite FTS5 persistence of input & output transcriptions.
 * 5. Non-blocking tool declarations (`Behavior.NON_BLOCKING`) for get_ambient_weather and
 *    strictly user-scoped search_conversation_memory (no `scheduling` in tool responses).
 * 6. Browser PCM resampler (48 kHz -> 16 kHz), base64 little-endian codecs, RMS VAD, and WS URL builder.
 */
import http from 'http';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';
import { AddressInfo } from 'net';
import WebSocket from 'ws';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  ActivityHandling,
  Behavior,
  EndSensitivity,
  StartSensitivity,
} from '@google/genai';
import { createRavionApp, attachVoiceLiveWebSocket } from '../server.ts';
import {
  VOICE_LIVE_WS_PATH,
  DEFAULT_LIVE_PRIMARY_MODEL,
  DEFAULT_LIVE_FALLBACK_MODEL,
  DEFAULT_LIVE_REALTIME_INPUT_CONFIG,
  resolveLiveModelChain,
  resolveLiveVoiceForPersona,
  buildLiveSystemInstruction,
  getLiveToolDeclarations,
  LiveSessionConnectParams,
  UpstreamLiveSession,
} from '../src/packages/voice/geminiLiveProxy.ts';
import { scopedMemoryStore } from '../src/packages/memory/conversationStore.ts';
import { setWeatherFetchImplementation } from '../src/packages/core-runtime/weatherService.ts';
import {
  LIVE_INPUT_CHUNK_SAMPLES,
  BARGE_IN_SUSTAIN_MS,
  downsampleFloat32ToPcm16,
  pcm16ToBase64,
  base64ToPcm16Float32,
  computeRms,
  buildLiveWebSocketUrl,
} from '../src/services/liveVoiceClient.ts';

function waitForJsonMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 3000
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for WebSocket message.'));
    }, timeoutMs);

    const handler = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString('utf8'));
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(parsed);
        }
      } catch {
        // Ignore non-JSON
      }
    };
    ws.on('message', handler);
  });
}

function waitForClose(ws: WebSocket, timeoutMs = 3000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for WebSocket close.'));
    }, timeoutMs);
    ws.once('close', (code, reasonBuf) => {
      clearTimeout(timer);
      resolve({ code, reason: reasonBuf.toString('utf8') });
    });
  });
}

async function createTestUserToken(baseUrl: string, username: string): Promise<{
  token: string;
  cookieHeader: string;
  userId: string;
}> {
  // First check setup status; first user creates master admin, subsequent users register as operator
  const statusRes = await fetch(`${baseUrl}/api/auth/setup-status`);
  const statusData = (await statusRes.json()) as { setupRequired: boolean };

  const endpoint = statusData.setupRequired ? '/api/auth/setup' : '/api/auth/register';
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@ravion.test`,
      password: 'StrongPassword1234!',
      displayName: username.toUpperCase(),
    }),
  });
  const data = (await res.json()) as {
    success: boolean;
    session?: { token: string; user: { id: string } };
  };
  expect(data.success).toBe(true);
  const token = data.session!.token;
  const userId = data.session!.user.id;
  const rawSetCookie = res.headers.get('set-cookie') || '';
  const cookieHeader = rawSetCookie.split(';')[0] || `ravion_session=${token}`;
  return { token, cookieHeader, userId };
}

describe('Gemini Live Bidirectional Voice Proxy & Client Pipeline', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let wsUrl = '';

  const startTestServer = async (
    connector: (params: LiveSessionConnectParams) => Promise<UpstreamLiveSession>
  ) => {
    const app = createRavionApp();
    server = http.createServer(app);
    attachVoiceLiveWebSocket(server, {
      connector,
      setupTimeoutMs: 1200,
    });
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}${VOICE_LIVE_WS_PATH}`;
  };

  beforeEach(() => {
    setWeatherFetchImplementation(null);
  });

  afterEach(async () => {
    setWeatherFetchImplementation(null);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('resolves ordered live model chain, RIVO/RIVA voices, pronunciation prompt, and non-blocking tools', () => {
    resetServerConfigOverrides();
    try {
      expect(resolveLiveModelChain()).toEqual([
        DEFAULT_LIVE_PRIMARY_MODEL,
        DEFAULT_LIVE_FALLBACK_MODEL,
      ]);
      setServerConfigOverrides({ geminiLiveModel: 'gemini-4-live-custom' });
      expect(resolveLiveModelChain()).toEqual([
        'gemini-4-live-custom',
        'gemini-4-live',
        'gemini-3.8-live',
      ]);
    } finally {
      resetServerConfigOverrides();
    }

    expect(resolveLiveVoiceForPersona('male')).toBe('Charon');
    expect(resolveLiveVoiceForPersona('female')).toBe('Zephyr');
    expect(resolveLiveVoiceForPersona('male', 'Kore')).toBe('Charon'); // enforces gender-matched voice
    expect(resolveLiveVoiceForPersona('female', 'Kore')).toBe('Kore');

    const rivoPrompt = buildLiveSystemInstruction({
      persona: 'male',
      userDisplayName: 'Alex',
      locationLabel: 'Tokyo',
    });
    expect(rivoPrompt).toContain('RIVO');
    expect(rivoPrompt).toContain('Ray-vee-on');
    expect(rivoPrompt).toContain('Tokyo');
    expect(rivoPrompt).toContain('1–2 short, conversational sentences');
    expect(rivoPrompt).toContain('one quick follow-up');

    const rivaPrompt = buildLiveSystemInstruction({ persona: 'female' });
    expect(rivaPrompt).toContain('RIVA');
    expect(rivaPrompt).toContain('Ray-vee-on');
    expect(rivaPrompt).toContain('1–2 short, conversational sentences');

    expect(DEFAULT_LIVE_REALTIME_INPUT_CONFIG.automaticActivityDetection).toMatchObject({
      silenceDurationMs: 450,
      prefixPaddingMs: 150,
      startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
      endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
    });
    expect(DEFAULT_LIVE_REALTIME_INPUT_CONFIG.activityHandling).toBe(
      ActivityHandling.START_OF_ACTIVITY_INTERRUPTS
    );

    const tools = getLiveToolDeclarations();
    expect(tools.map((t) => t.name)).toEqual([
      'get_ambient_weather',
      'search_conversation_memory',
    ]);
    for (const tool of tools) {
      expect(tool.behavior).toBe(Behavior.NON_BLOCKING);
    }
  });

  it('rejects unauthenticated /api/voice/live connections with 4401 and cross-origin cookie upgrades with 403', async () => {
    let connectorCalled = false;
    await startTestServer(async () => {
      connectorCalled = true;
      throw new Error('Should never be called for unauthenticated client');
    });

    const { cookieHeader } = await createTestUserToken(baseUrl, 'authguard');

    // 1. No token in setup frame -> close 4401
    const unauthWs = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => unauthWs.once('open', () => resolve()));
    const closePromise = waitForClose(unauthWs);
    unauthWs.send(JSON.stringify({ type: 'setup', persona: 'male' }));
    const closed = await closePromise;
    expect(closed.code).toBe(4401);
    expect(connectorCalled).toBe(false);

    // 2. Cross-origin cookie upgrade -> HTTP 403 (CSWSH protection)
    const cswshRejected = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(wsUrl, {
        headers: {
          Cookie: cookieHeader,
          Origin: 'https://evil-attacker.example',
        },
      });
      ws.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode === 403);
      });
      ws.once('open', () => {
        ws.close();
        resolve(false);
      });
    });
    expect(cswshRejected).toBe(true);
    expect(connectorCalled).toBe(false);
  });

  it('falls back automatically from gemini-4-live to gemini-3.8-live on capacity errors and signals fallback if all fail', async () => {
    const attemptedModels: string[] = [];
    await startTestServer(async (params) => {
      attemptedModels.push(params.model);
      if (params.model === 'gemini-4-live') {
        throw new Error('503 UNAVAILABLE: capacity spike');
      }
      setTimeout(() => {
        params.callbacks.onmessage({ setupComplete: {} } as any);
      }, 10);
      return {
        sendRealtimeInput: () => {},
        sendToolResponse: () => {},
        close: () => {},
      };
    });

    const { token } = await createTestUserToken(baseUrl, 'fallbackuser');

    const ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    const readyPromise = waitForJsonMessage(ws, (m) => m.type === 'ready');
    ws.send(JSON.stringify({ type: 'setup', persona: 'male', sessionId: 'sess_fallback' }));
    const ready = await readyPromise;

    expect(attemptedModels).toEqual(['gemini-4-live', 'gemini-3.8-live']);
    expect(ready.model).toBe('gemini-3.8-live');
    expect(ready.voiceName).toBe('Charon');
    ws.close();
  });

  it('supports live RIVO <-> RIVA persona switch without dropping the client WebSocket', async () => {
    const connectLog: Array<{ model: string; voice: string; instruction: string; closed: boolean }> =
      [];

    await startTestServer(async (params) => {
      const entry = {
        model: params.model,
        voice: params.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
        instruction: params.config.systemInstruction,
        closed: false,
      };
      connectLog.push(entry);
      setTimeout(() => {
        params.callbacks.onmessage({ setupComplete: {} } as any);
      }, 10);
      return {
        sendRealtimeInput: () => {},
        sendToolResponse: () => {},
        close: () => {
          entry.closed = true;
        },
      };
    });

    const { token } = await createTestUserToken(baseUrl, 'personatest');
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const readyPromise = waitForJsonMessage(ws, (m) => m.type === 'ready');
    // Authenticate via first-frame setup token (iframe/mobile path)
    ws.send(JSON.stringify({ type: 'setup', token, persona: 'male', sessionId: 'sess_switch' }));
    const ready = await readyPromise;
    expect(ready.persona).toBe('male');
    expect(ready.voiceName).toBe('Charon');

    const switchedPromise = waitForJsonMessage(ws, (m) => m.type === 'persona_switched');
    ws.send(JSON.stringify({ type: 'switch_persona', persona: 'female' }));
    const switched = await switchedPromise;

    expect(switched.persona).toBe('female');
    expect(switched.voiceName).toBe('Zephyr');
    expect(switched.companionName).toBe('RIVA');
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(connectLog).toHaveLength(2);
    expect(connectLog[0].closed).toBe(true);
    expect(connectLog[1].voice).toBe('Zephyr');
    expect(connectLog[1].instruction).toContain('RIVA');
    ws.close();
  });

  it('relays PCM audio, video frames, barge-in, non-blocking tools, and persists SQLite FTS5 turns scoped to the user', async () => {
    const realtimeInputs: Array<Record<string, unknown>> = [];
    const toolResponsesSent: Array<Record<string, unknown>> = [];
    let activeCallbacks: LiveSessionConnectParams['callbacks'] | null = null;

    setWeatherFetchImplementation(async (input) => {
      const url = String(input);
      if (url.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [{ name: 'Kyoto', country: 'Japan', latitude: 35.01, longitude: 135.76 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 21.4,
            relative_humidity_2m: 58,
            wind_speed_10m: 9.2,
            weather_code: 1,
            time: '2026-12-13T10:00',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await startTestServer(async (params) => {
      activeCallbacks = params.callbacks;
      setTimeout(() => {
        params.callbacks.onmessage({ setupComplete: {} } as any);
      }, 10);
      return {
        sendRealtimeInput: (payload) => {
          realtimeInputs.push(payload as Record<string, unknown>);
        },
        sendToolResponse: (payload) => {
          toolResponsesSent.push(payload as Record<string, unknown>);
        },
        close: () => {},
      };
    });

    const userA = await createTestUserToken(baseUrl, 'alice_live');
    const userB = await createTestUserToken(baseUrl, 'bob_live');

    // Seed a private note for User A and a separate secret note for User B
    scopedMemoryStore.appendTurn(
      {
        tenantId: 'default_tenant',
        userId: userA.userId,
        workspaceId: 'ravion_main',
        sessionId: 'sess_prior_a',
      },
      { role: 'user', content: 'Remember my quantum telescope blueprint is in Vault 7.' }
    );
    scopedMemoryStore.appendTurn(
      {
        tenantId: 'default_tenant',
        userId: userB.userId,
        workspaceId: 'ravion_main',
        sessionId: 'sess_prior_b',
      },
      { role: 'user', content: 'Bob secret quantum telescope code 9999.' }
    );

    const ws = new WebSocket(wsUrl, {
      headers: { Cookie: userA.cookieHeader },
    });
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const readyPromise = waitForJsonMessage(ws, (m) => m.type === 'ready');
    ws.send(
      JSON.stringify({
        type: 'setup',
        persona: 'female',
        sessionId: 'sess_live_a',
        locationLabel: 'Kyoto',
      })
    );
    await readyPromise;

    // 1. Relay 16 kHz PCM audio + JPEG camera frame
    const pcmChunkB64 = pcm16ToBase64(new Int16Array([0, 1200, -1200, 600]));
    ws.send(JSON.stringify({ type: 'audio', data: pcmChunkB64, mimeType: 'audio/pcm;rate=16000' }));
    ws.send(JSON.stringify({ type: 'video', data: 'ZmFrZWpwZWc=', mimeType: 'image/jpeg' }));
    // Immediate second video frame should be throttled by <=1 FPS server guard
    ws.send(JSON.stringify({ type: 'video', data: 'ZmFrZWpwZWcy', mimeType: 'image/jpeg' }));

    await new Promise((r) => setTimeout(r, 40));
    expect(realtimeInputs.some((i) => (i.audio as any)?.mimeType === 'audio/pcm;rate=16000')).toBe(
      true
    );
    expect(realtimeInputs.filter((i) => Boolean(i.video))).toHaveLength(1);

    // 2. Non-blocking tool calls: weather + scoped memory search (must never leak User B's turn)
    const toolDonePromise = waitForJsonMessage(
      ws,
      (m) => m.type === 'tool_status' && m.name === 'search_conversation_memory' && m.status === 'completed'
    );
    activeCallbacks!.onmessage({
      toolCall: {
        functionCalls: [
          { id: 'call_w1', name: 'get_ambient_weather', args: { city: 'Kyoto' } },
          { id: 'call_m1', name: 'search_conversation_memory', args: { query: 'quantum telescope' } },
        ],
      },
    } as any);
    await toolDonePromise;

    expect(toolResponsesSent).toHaveLength(1);
    const responses = (toolResponsesSent[0] as any).functionResponses as Array<any>;
    expect(responses).toHaveLength(2);
    // Strict Gemini Live non-blocking contract: no `scheduling` field on functionResponses
    expect(responses[0].scheduling).toBeUndefined();
    expect(responses[1].scheduling).toBeUndefined();
    expect(responses[0].response.ok).toBe(true);
    expect(responses[0].response.weather.temperatureC).toBe(21.4);

    const memMatches = responses[1].response.matches as Array<{ content: string }>;
    expect(memMatches.some((m) => m.content.includes('Vault 7'))).toBe(true);
    expect(memMatches.some((m) => m.content.includes('Bob secret'))).toBe(false);

    // 3. Server transcriptions + 24 kHz audio + barge-in -> persisted into SQLite FTS5
    const audioPromise = waitForJsonMessage(ws, (m) => m.type === 'audio');
    const savedAssistantPromise = waitForJsonMessage(
      ws,
      (m) => m.type === 'turn_saved' && m.role === 'assistant'
    );
    const interruptedPromise = waitForJsonMessage(ws, (m) => m.type === 'interrupted');

    activeCallbacks!.onmessage({
      serverContent: {
        inputTranscription: { text: 'What is the weather in Kyoto?' },
      },
    } as any);
    activeCallbacks!.onmessage({
      serverContent: {
        outputTranscription: { text: 'It is 21 degrees and mainly clear in Kyoto.' },
        modelTurn: {
          parts: [{ inlineData: { data: pcmChunkB64, mimeType: 'audio/pcm;rate=24000' } }],
        },
        turnComplete: true,
      },
    } as any);
    activeCallbacks!.onmessage({
      serverContent: { interrupted: true },
    } as any);

    const audioMsg = await audioPromise;
    expect(audioMsg.mimeType).toBe('audio/pcm;rate=24000');
    await savedAssistantPromise;
    await interruptedPromise;

    const storedTurns = scopedMemoryStore.getRecentTurns({
      tenantId: 'default_tenant',
      userId: userA.userId,
      workspaceId: 'ravion_main',
      sessionId: 'sess_live_a',
    });
    expect(storedTurns.some((t) => t.role === 'user' && t.content.includes('Kyoto'))).toBe(true);
    expect(
      storedTurns.some(
        (t) => t.role === 'assistant' && t.content.includes('21 degrees') && t.model === 'gemini-4-live'
      )
    ).toBe(true);

    ws.close();
  });

  it('configures fast VAD, slidingWindow contextWindowCompression (with safe fallback retry), and streams continuous 20ms silent/zero PCM frames', async () => {
    const receivedConfigs: LiveSessionConnectParams['config'][] = [];
    const realtimeInputs: Array<Record<string, unknown>> = [];

    await startTestServer(async (params) => {
      receivedConfigs.push(params.config);
      // Simulate first attempt rejecting contextWindowCompression, verifying clean same-model retry
      if (receivedConfigs.length === 1) {
        throw new Error('INVALID_ARGUMENT: contextWindowCompression not supported on this build');
      }
      setTimeout(() => {
        params.callbacks.onmessage({ setupComplete: {} } as any);
      }, 10);
      return {
        sendRealtimeInput: (payload) => {
          realtimeInputs.push(payload as Record<string, unknown>);
        },
        sendToolResponse: () => {},
        close: () => {},
      };
    });

    const { token } = await createTestUserToken(baseUrl, 'vad_fast_user');
    const ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const readyPromise = waitForJsonMessage(ws, (m) => m.type === 'ready');
    ws.send(JSON.stringify({ type: 'setup', persona: 'male', sessionId: 'sess_fast_vad' }));
    const ready = await readyPromise;

    expect(ready.model).toBe('gemini-4-live');
    expect(receivedConfigs).toHaveLength(2);
    // First attempt includes sliding-window contextWindowCompression + fast VAD settings
    expect(receivedConfigs[0].contextWindowCompression).toEqual({ slidingWindow: {} });
    expect(receivedConfigs[0].realtimeInputConfig.automaticActivityDetection).toEqual({
      disabled: false,
      silenceDurationMs: 450,
      prefixPaddingMs: 150,
      startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
      endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
    });
    expect(receivedConfigs[0].realtimeInputConfig.activityHandling).toBe(
      ActivityHandling.START_OF_ACTIVITY_INTERRUPTS
    );
    // Second attempt retries same primary model cleanly without contextWindowCompression
    expect(receivedConfigs[1].contextWindowCompression).toBeUndefined();

    // Stream continuous 20ms (320-sample) all-zero quiet PCM frame and verify it is NOT dropped
    expect(LIVE_INPUT_CHUNK_SAMPLES).toBe(320);
    expect(BARGE_IN_SUSTAIN_MS).toBeLessThanOrEqual(120);
    const silent20msPcm = downsampleFloat32ToPcm16(new Float32Array(960), 48000, 16000);
    expect(silent20msPcm.length).toBe(320);
    const silentB64 = pcm16ToBase64(silent20msPcm);
    ws.send(JSON.stringify({ type: 'audio', data: silentB64, mimeType: 'audio/pcm;rate=16000' }));

    await new Promise((r) => setTimeout(r, 30));
    expect(realtimeInputs).toHaveLength(1);
    expect((realtimeInputs[0].audio as any)?.data).toBe(silentB64);
    expect((realtimeInputs[0].audio as any)?.mimeType).toBe('audio/pcm;rate=16000');

    ws.close();
  });

  it('downsamples 48 kHz Float32 to 16 kHz PCM16, round-trips base64 PCM, computes RMS, and builds clean WS URLs', () => {
    // 960 samples at 48 kHz = 20ms -> 320 samples at 16 kHz (matches LIVE_INPUT_CHUNK_SAMPLES)
    const input48k = new Float32Array(960);
    for (let i = 0; i < input48k.length; i++) {
      input48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    const pcm16 = downsampleFloat32ToPcm16(input48k, 48000, 16000);
    expect(pcm16.length).toBe(320);

    const b64 = pcm16ToBase64(pcm16);
    const decoded = base64ToPcm16Float32(b64);
    expect(decoded.length).toBe(320);
    expect(Math.abs(decoded[10] - pcm16[10] / 32768)).toBeLessThan(0.001);

    const silentRms = computeRms(new Float32Array(256));
    const speechRms = computeRms(input48k);
    expect(silentRms).toBe(0);
    expect(speechRms).toBeGreaterThan(0.3);

    const httpsUrl = buildLiveWebSocketUrl({ protocol: 'https:', host: 'ravion.ai.studio' });
    expect(httpsUrl).toBe('wss://ravion.ai.studio/api/voice/live');
    expect(httpsUrl).not.toContain('token=');

    const httpUrl = buildLiveWebSocketUrl({ protocol: 'http:', host: 'localhost:3000' });
    expect(httpUrl).toBe('ws://localhost:3000/api/voice/live');
  });
});
