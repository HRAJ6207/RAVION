import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRevionApp } from '../server.ts';
import {
  setWeatherFetchImplementation,
  describeWmoWeatherCode,
} from '../src/packages/core-runtime/weatherService.ts';
import { geminiProviderAdapter } from '../src/packages/providers/geminiAdapter.ts';
import {
  stripMarkdownForSpeech,
  formatTextForSpeechPronunciation,
  clampSpeechRate,
  splitSpeechChunks,
  unlockSpeechSynthesis,
  speakWithPersona,
  cancelCompanionSpeech,
  describeMediaPermissionError,
  extractSpeechTranscript,
  SPEECH_PAUSE_DEBOUNCE_MS,
} from '../src/utils/companionSpeech.ts';
import {
  PLATFORM_WAKE_WORD,
  getCompanionWakeWord,
  getSupportedWakeWords,
  matchesWakeWord,
} from '../src/packages/vion/stateEngine.ts';
import { realIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';

describe('RAVION Live Voice, Camera Snapshot Vision, Permissions-Policy & Open-Meteo Weather', () => {
  let server: Server;
  let baseUrl: string;
  let tempDir: string;
  let dbFile: string;
  let authToken: string;
  let userId: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revion-live-media-'));
    dbFile = path.join(tempDir, 'revion-live-media.sqlite');

    const app = createRevionApp(dbFile);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'media_admin',
        email: 'media@revion.local',
        password: 'StrongMediaPassword!2026',
        displayName: 'Media Operator',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setupJson = await setupRes.json();
    authToken = setupJson.session.token;
    userId = setupJson.session.user.id;
  });

  afterEach(() => {
    setWeatherFetchImplementation(null);
  });

  afterAll(async () => {
    setWeatherFetchImplementation(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it('sets Permissions-Policy allowing camera=(self), microphone=(self), geolocation=(self)', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('permissions-policy')).toBe(
      'camera=(self), microphone=(self), geolocation=(self)'
    );
  });

  it('enforces authentication and input validation on GET /api/environment/weather', async () => {
    const unauth = await fetch(`${baseUrl}/api/environment/weather?lat=28.61&lon=77.21`);
    expect(unauth.status).toBe(401);

    const missingParams = await fetch(`${baseUrl}/api/environment/weather`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(missingParams.status).toBe(400);

    const outOfRange = await fetch(`${baseUrl}/api/environment/weather?lat=999&lon=77.21`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(outOfRange.status).toBe(400);
  });

  it('fetches live ambient weather by coordinates from Open-Meteo without an API key', async () => {
    const requestedUrls: string[] = [];
    setWeatherFetchImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          latitude: 28.61,
          longitude: 77.21,
          current: {
            time: '2026-04-12T10:00',
            temperature_2m: 29.4,
            relative_humidity_2m: 44,
            weather_code: 2,
            wind_speed_10m: 11.3,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await fetch(`${baseUrl}/api/environment/weather?lat=28.61&lon=77.21`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(requestedUrls.length).toBe(1);
    expect(requestedUrls[0]).toContain('https://api.open-meteo.com/v1/forecast');
    expect(requestedUrls[0]).toContain('temperature_2m');
    expect(body.temperatureC).toBe(29.4);
    expect(body.humidity).toBe(44);
    expect(body.windKmh).toBe(11.3);
    expect(body.weatherCode).toBe(2);
    expect(body.condition).toBe('Partly Cloudy');
    expect(body.locationLabel).toBe('28.61°, 77.21°');
    expect(body.source).toBe('OPEN_METEO');
  });

  it('geocodes a manual city name via Open-Meteo and returns 404 for unknown cities', async () => {
    setWeatherFetchImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://geocoding-api.open-meteo.com/v1/search')) {
        if (url.includes('NowhereCityXYZ')) {
          return new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            results: [
              {
                name: 'Tokyo',
                country: 'Japan',
                latitude: 35.6895,
                longitude: 139.6917,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          latitude: 35.69,
          longitude: 139.69,
          current: {
            time: '2026-04-12T14:00',
            temperature_2m: 18.7,
            relative_humidity_2m: 62,
            weather_code: 0,
            wind_speed_10m: 9.2,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const cityRes = await fetch(`${baseUrl}/api/environment/weather?city=Tokyo`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(cityRes.status).toBe(200);
    const cityJson = await cityRes.json();
    expect(cityJson.locationLabel).toBe('Tokyo, Japan');
    expect(cityJson.temperatureC).toBe(18.7);
    expect(cityJson.condition).toBe('Clear Sky');

    const unknownRes = await fetch(`${baseUrl}/api/environment/weather?city=NowhereCityXYZ`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(unknownRes.status).toBe(404);
  });

  it('formats inline JPEG camera snapshots into Gemini inlineData parts', () => {
    const payload = geminiProviderAdapter.formatRequestPayload({
      requestId: 'req_vision_snapshot_1',
      model: 'gemini-3.8-flash',
      messages: [
        {
          role: 'user',
          parts: [
            { text: 'What is on my desk?' },
            { mediaMimeType: 'image/jpeg', mediaData: 'AAECAwQF' },
          ],
        },
      ],
    });

    expect(payload.contents).toHaveLength(1);
    expect(payload.contents[0].parts).toEqual([
      { text: 'What is on my desk?' },
      { inlineData: { mimeType: 'image/jpeg', data: 'AAECAwQF' } },
    ]);
  });

  it('validates camera snapshot payloads on POST /api/intelligence/stream and avoids storing raw base64 in memory', async () => {
    const invalidMime = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        prompt: 'Describe this frame',
        preferredProviderId: 'mock_simulated',
        imageMimeType: 'image/svg+xml',
        imageBase64: 'AAECAwQF',
      }),
    });
    expect(invalidMime.status).toBe(400);

    const sessionId = 'session_camera_vision_test';
    const validVision = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        prompt: 'What do you see?',
        preferredProviderId: 'mock_simulated',
        identity: {
          tenantId: 'default_tenant',
          userId,
          workspaceId: 'ravion_main',
          sessionId,
        },
        imageMimeType: 'image/jpeg',
        imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      }),
    });
    expect(validVision.status).toBe(200);
    const sseBody = await validVision.text();
    expect(sseBody).toContain('event: done');

    const memRes = await fetch(
      `${baseUrl}/api/memory/session?tenantId=default_tenant&userId=${encodeURIComponent(
        userId
      )}&workspaceId=ravion_main&sessionId=${sessionId}`,
      { headers: { Authorization: `Bearer ${authToken}` } }
    );
    expect(memRes.status).toBe(200);
    const memJson = await memRes.json();
    const userTurn = memJson.turns.find((t: { role: string }) => t.role === 'user');
    expect(userTurn?.content).toContain('[Camera Snapshot] What do you see?');
    expect(userTurn?.content).not.toContain('/9j/4AAQSkZJRg');
  });

  it('sanitizes markdown for speech synthesis and maps WMO weather codes & permission errors cleanly', () => {
    expect(describeWmoWeatherCode(0)).toBe('Clear Sky');
    expect(describeWmoWeatherCode(63)).toBe('Rain');
    expect(describeWmoWeatherCode(95)).toBe('Thunderstorm');

    expect(
      stripMarkdownForSpeech('### Hello **RIVO**! Check `npm test` and [docs](https://example.com).')
    ).toBe('Hello RIVO! Check npm test and docs.');

    const micErr = describeMediaPermissionError({ name: 'NotAllowedError' }, 'microphone');
    expect(micErr.toLowerCase()).toContain('microphone');
    expect(micErr.toLowerCase()).toContain('iframe');
  });

  it('pronounces standalone RAVION as Ray-vee-on in TTS while supporting Hey RIVO, Hey RIVA, and Hey RAVION wake-words', () => {
    expect(
      formatTextForSpeechPronunciation('Welcome to RAVION! Ask RAVION anything with RIVO and RIVA.')
    ).toBe('Welcome to Ray-vee-on! Ask Ray-vee-on anything with RIVO and RIVA.');

    expect(formatTextForSpeechPronunciation('ravion is online')).toBe('Ray-vee-on is online');
    expect(formatTextForSpeechPronunciation('gravitation stays unchanged')).toBe(
      'gravitation stays unchanged'
    );

    expect(getCompanionWakeWord('male')).toBe('Hey RIVO');
    expect(getCompanionWakeWord('female')).toBe('Hey RIVA');
    expect(PLATFORM_WAKE_WORD).toBe('Hey RAVION');
    expect(getSupportedWakeWords('male')).toEqual(['Hey RIVO', 'Hey RAVION']);
    expect(getSupportedWakeWords('female')).toEqual(['Hey RIVA', 'Hey RAVION']);

    expect(matchesWakeWord('Hey RIVO, open my workspace', 'male')).toBe(true);
    expect(matchesWakeWord('Hey RAVION, check the weather', 'male')).toBe(true);
    expect(matchesWakeWord('Hey RIVA, summarize my notes', 'female')).toBe(true);
    expect(matchesWakeWord('hey ravion what is the time', 'female')).toBe(true);
    expect(matchesWakeWord('hello there', 'male')).toBe(false);
  });

  it('clamps speech rate to [0.9, 1.15] and splits replies longer than 180 chars on sentence boundaries', () => {
    expect(clampSpeechRate(0.4)).toBe(0.9);
    expect(clampSpeechRate(1.0)).toBe(1.0);
    expect(clampSpeechRate(1.12)).toBe(1.12);
    expect(clampSpeechRate(2.5)).toBe(1.15);
    expect(clampSpeechRate(Number.NaN)).toBe(1.0);

    const longReply =
      'RAVION is online and running your local workspace smoothly. ' +
      'Every turn is persisted to your own SQLite database with full-text search enabled. ' +
      'You can speak continuously with RIVO or RIVA without touching a button until you tap Stop. ' +
      'Replies longer than one hundred eighty characters are split cleanly along sentence boundaries so Chrome never cuts off mid-reply.';

    const chunks = splitSpeechChunks(longReply, 180);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(180);
      expect(chunk.trim().length).toBeGreaterThan(0);
    }
    expect(chunks.join(' ')).toBe(longReply);
  });

  it('unlocks speechSynthesis synchronously with a silent primer and speaks chunked utterances even when getVoices() is initially empty', async () => {
    const prevWindow = (globalThis as any).window;
    const prevUtterance = (globalThis as any).SpeechSynthesisUtterance;

    const spokenUtterances: Array<{ text: string; volume: number; rate: number; lang: string }> = [];
    let cancelCount = 0;

    class MockUtterance {
      text: string;
      volume = 1;
      rate = 1;
      pitch = 1;
      lang = '';
      voice: any = null;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const mockSynth = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      resume: () => {},
      cancel: () => {
        cancelCount += 1;
      },
      speak: (u: MockUtterance) => {
        spokenUtterances.push({
          text: u.text,
          volume: u.volume,
          rate: u.rate,
          lang: u.lang,
        });
        setTimeout(() => {
          u.onstart?.();
          u.onend?.();
        }, 5);
      },
    };

    try {
      (globalThis as any).SpeechSynthesisUtterance = MockUtterance;
      (globalThis as any).window = { speechSynthesis: mockSynth };

      // 1. Synchronous user-tap unlock emits cancel() + zero-volume space utterance immediately
      expect(unlockSpeechSynthesis()).toBe(true);
      expect(cancelCount).toBe(1);
      expect(spokenUtterances).toHaveLength(1);
      expect(spokenUtterances[0]).toMatchObject({ text: ' ', volume: 0 });

      spokenUtterances.length = 0;

      // 2. speakWithPersona waits max 600ms for empty voices, falls back to OS default voice,
      // clamps rate, pronounces RAVION -> Ray-vee-on, and speaks all sentence chunks sequentially
      const longReply =
        'Welcome to RAVION live voice mode. ' +
        'This first sentence verifies natural pronunciation for RAVION in spoken audio. ' +
        'This second sentence pushes the total length well past one hundred eighty characters so chunking kicks in cleanly.';

      await new Promise<void>((resolve) => {
        speakWithPersona({
          text: longReply,
          persona: 'male',
          rate: 2.4,
          onEnd: () => resolve(),
        });
      });

      expect(spokenUtterances.length).toBeGreaterThanOrEqual(2);
      expect(spokenUtterances.every((u) => u.rate === 1.15)).toBe(true);
      expect(spokenUtterances.every((u) => u.text.length <= 180)).toBe(true);
      const combinedSpoken = spokenUtterances.map((u) => u.text).join(' ');
      expect(combinedSpoken).toContain('Ray-vee-on');
      expect(combinedSpoken).not.toContain('RAVION');
    } finally {
      cancelCompanionSpeech();
      (globalThis as any).window = prevWindow;
      (globalThis as any).SpeechSynthesisUtterance = prevUtterance;
    }
  });

  it('extracts both interim and final SpeechRecognition results with 850ms pause debounce and Android Chrome deduplication', () => {
    expect(SPEECH_PAUSE_DEBOUNCE_MS).toBe(850);

    // 1. Interim-only (Android Chrome delayed isFinal) must not be dropped
    const interimOnly = extractSpeechTranscript([
      { isFinal: false, 0: { transcript: 'Hey RIVO what is the weather today' } },
    ]);
    expect(interimOnly.finalText).toBe('');
    expect(interimOnly.interimText).toBe('Hey RIVO what is the weather today');
    expect(interimOnly.combinedText).toBe('Hey RIVO what is the weather today');
    expect(interimOnly.hasFinal).toBe(false);

    // 2. Mixed final + interim results combine cleanly
    const mixed = extractSpeechTranscript([
      { isFinal: true, 0: { transcript: 'Good morning RIVO' } },
      { isFinal: false, 0: { transcript: 'check my reminders' } },
    ]);
    expect(mixed.finalText).toBe('Good morning RIVO');
    expect(mixed.interimText).toBe('check my reminders');
    expect(mixed.combinedText).toBe('Good morning RIVO check my reminders');
    expect(mixed.hasFinal).toBe(true);

    // 3. Duplicate consecutive Android Chrome segments are deduplicated cleanly
    const androidDuplicates = extractSpeechTranscript([
      { isFinal: true, 0: { transcript: 'Hello' } },
      { isFinal: true, 0: { transcript: 'Hello' } },
      { isFinal: false, 0: { transcript: 'Hello' } },
    ]);
    expect(androidDuplicates.finalText).toBe('Hello');
    expect(androidDuplicates.combinedText).toBe('Hello');
  });

  it('injects active RIVO or RIVA persona name (never VION) into intelligencePipeline system instructions', () => {
    const testIdentity = {
      tenantId: 'default_tenant',
      userId,
      workspaceId: 'ravion_main',
      sessionId: 'session_companion_prompt_test',
    };

    const rivoMessages = realIntelligencePipeline.assembleContext(
      testIdentity,
      'Introduce yourself briefly',
      undefined,
      undefined,
      'RIVO'
    );
    expect(rivoMessages[0]?.parts[0]?.text).toContain('You are RIVO');
    expect(rivoMessages[0]?.parts[0]?.text).toContain('never introduce yourself as "VION"');

    const rivaMessages = realIntelligencePipeline.assembleContext(
      testIdentity,
      'Introduce yourself briefly',
      undefined,
      undefined,
      'RIVA'
    );
    expect(rivaMessages[0]?.parts[0]?.text).toContain('You are RIVA');
    expect(rivaMessages[0]?.parts[0]?.text).toContain('never introduce yourself as "VION"');

    // Legacy VION value normalizes cleanly to RIVO
    const legacyMessages = realIntelligencePipeline.assembleContext(
      testIdentity,
      'Hi',
      undefined,
      undefined,
      'VION'
    );
    expect(legacyMessages[0]?.parts[0]?.text).toContain('You are RIVO');
  });
});
