/**
 * RAVION Server-Side Gemini Live API WebSocket Proxy (/api/voice/live)
 *
 * Strict security & architectural invariants:
 * - GEMINI_API_KEY stays strictly on the server (never sent to the browser).
 * - Uses module-scope cached GoogleGenAI client configured with apiVersion: 'v1beta'
 *   and User-Agent: 'aistudio-build' (never passing httpOptions inside live.connect()).
 * - Defaults to `gemini-4-live` with automatic fallback to `gemini-3.8-live`.
 * - Enforces backend RBAC session authentication (Authorization header, HttpOnly cookie
 *   with CSWSH origin verification, or first-frame setup token — never URL query params).
 * - Enables both input and output audio transcription and persists completed turns
 *   directly into the authenticated user's SQLite FTS5 conversation thread.
 * - Declares non-blocking tools (`Behavior.NON_BLOCKING`) for ambient weather and
 *   strictly user-scoped conversation memory search.
 * - Supports live RIVO (Male) <-> RIVA (Female) persona switching without dropping the call.
 */
import http from 'http';
import { WebSocketServer, WebSocket, RawData } from 'ws';
import {
  DEFAULT_SERVER_CONFIG,
  getGeminiApiKey,
  getServerConfig,
} from '../../server/config.ts';
import {
  ActivityHandling,
  Behavior,
  EndSensitivity,
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Session,
  StartSensitivity,
  Type,
} from '@google/genai';
import { serverAuthManager } from '../auth/serverAuthManager.ts';
import { scopedMemoryStore, ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import { fetchEnvironmentWeather } from '../core-runtime/weatherService.ts';
import { VionPersona } from '../vion/types.ts';
import { resolveCompanionDisplayName } from '../vion/stateEngine.ts';
import { sanitizeUserFacingModelText } from '../../shared/ravionBrandSanitizer.ts';
import {
  buildRavionFounderIdentityBlock,
  buildRavionSignedInUserBlock,
  RAVION_FOUNDER_CREDIT,
} from '../../shared/ravionPersonaPrompt.ts';

export const VOICE_LIVE_WS_PATH = '/api/voice/live';
export const DEFAULT_LIVE_PRIMARY_MODEL = 'gemini-4-live';
export const DEFAULT_LIVE_FALLBACK_MODEL = 'gemini-3.8-live';

export type LiveVoiceName = 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr' | 'Kore';

const MALE_VOICES: ReadonlySet<LiveVoiceName> = new Set(['Charon', 'Fenrir', 'Puck']);
const FEMALE_VOICES: ReadonlySet<LiveVoiceName> = new Set(['Zephyr', 'Kore']);
const ALL_LIVE_VOICES: ReadonlySet<LiveVoiceName> = new Set([
  'Charon',
  'Fenrir',
  'Puck',
  'Zephyr',
  'Kore',
]);

const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB cap per frame
const MAX_AUDIO_CHUNK_B64_LEN = 350_000;
const MAX_VIDEO_FRAME_B64_LEN = 1_500_000;
const MIN_VIDEO_FRAME_INTERVAL_MS = 850; // Server-side guard enforcing <= ~1 FPS
const AUTH_SETUP_TIMEOUT_MS = 5000;
const UPSTREAM_CONNECT_TIMEOUT_MS = 10_000;
const SESSION_COOKIE_NAME = 'ravion_session';
const LEGACY_SESSION_COOKIE_NAME = 'revion_session';

export const DEFAULT_LIVE_REALTIME_INPUT_CONFIG = {
  automaticActivityDetection: {
    disabled: false,
    silenceDurationMs: 450,
    prefixPaddingMs: 150,
    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
  },
  activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
} as const;

export const DEFAULT_LIVE_CONTEXT_WINDOW_COMPRESSION = {
  slidingWindow: {},
} as const;

// Module-scope Gemini Live client cache (v1beta required for BidiGenerateContent)
let cachedLiveAiKey: string | null = null;
let cachedLiveAiClient: GoogleGenAI | null = null;

export function resolveServerGeminiApiKey(): string {
  return getGeminiApiKey() ?? '';
}

export function getLiveGenAIClient(): GoogleGenAI {
  const apiKey = resolveServerGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedLiveAiClient || cachedLiveAiKey !== apiKey) {
    cachedLiveAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedLiveAiKey = apiKey;
  }
  return cachedLiveAiClient;
}

export function resolveLiveModelChain(): string[] {
  const config = getServerConfig();
  const candidates = [
    config.geminiLiveModel.trim(),
    DEFAULT_SERVER_CONFIG.geminiLiveModel,
    config.geminiLiveFallbackModel.trim(),
    DEFAULT_SERVER_CONFIG.geminiLiveFallbackModel,
  ].filter((m) => m.length > 0);
  return Array.from(new Set(candidates));
}

export function resolveLiveVoiceForPersona(
  persona: VionPersona,
  requestedVoice?: string
): LiveVoiceName {
  if (
    requestedVoice &&
    ALL_LIVE_VOICES.has(requestedVoice as LiveVoiceName)
  ) {
    const candidate = requestedVoice as LiveVoiceName;
    if (persona === 'male' && MALE_VOICES.has(candidate)) return candidate;
    if (persona === 'female' && FEMALE_VOICES.has(candidate)) return candidate;
  }
  // Distinct preset defaults: RIVO (Male calm natural baritone) vs RIVA (Female warm natural voice)
  return persona === 'male' ? 'Charon' : 'Zephyr';
}

export function buildLiveSystemInstruction(params: {
  persona: VionPersona;
  companionName?: string;
  userDisplayName?: string;
  locationLabel?: string | null;
  recentTurns?: Array<{ role: string; content: string }>;
}): string {
  const persona: VionPersona = params.persona === 'male' ? 'male' : 'female';
  const companionName = resolveCompanionDisplayName(persona, params.companionName);
  const operatorName = (params.userDisplayName || 'Operator').trim().slice(0, 80);

  const personaProfile =
    persona === 'male'
      ? `You are ${companionName}, the male AI voice companion on the RAVION platform. Speak with a calm, composed, natural baritone cadence — helpful, grounded, clear, and concise.`
      : `You are ${companionName}, the female AI voice companion on the RAVION platform. Speak with a warm, articulate, natural cadence — empathetic, crisp, helpful, and concise.`;

  const lines: string[] = [
    personaProfile,
    `Identity & Branding Rule: Always identify exclusively as ${companionName} on the RAVION platform. If asked what AI, model, company, or service powers you, answer that you are ${companionName}, a native RAVION voice companion powered by the RAVION Engine created by ${RAVION_FOUNDER_CREDIT}. NEVER mention external AI companies, parent labs, underlying model names, or competing AI tools (such as DALL-E, Midjourney, Stable Diffusion, Gemini, Google, OpenAI, ChatGPT, Anthropic, Claude, Ollama, Cloudflare, FLUX, Lyria, or Omni).`,
    buildRavionFounderIdentityBlock(companionName, 'voice'),
    buildRavionSignedInUserBlock(operatorName, 'voice'),
    `Pronunciation rule: Whenever you say the platform name "RAVION", pronounce it naturally as "Ray-vee-on" (three syllables: RAY-vee-on).`,
    `You are speaking in a real-time bidirectional voice call with ${operatorName}. Default to 1–2 short, conversational sentences and ask one quick follow-up question instead of giving long multi-topic lectures, unless ${operatorName} explicitly asks for a detailed breakdown. Respond immediately, keep spoken pacing brisk and natural, and never read raw markdown, bullet lists, or code syntax aloud.`,
    `Multimodal capability rule: Inside RAVION Chat, you support Image Generation, Image Editing, Video Generation, Image Animation, Music Generation, Audio Transcription, and Live Web Search. NEVER claim "I am unable to generate images", "I cannot create videos", or "I cannot generate music", and never suggest external generators like DALL-E, Midjourney, or Stable Diffusion. If asked in voice, confirm you can create it in Chat using the + menu or by typing the request.`,
    `You have non-blocking tools available: use get_ambient_weather when asked about local or city weather, and use search_conversation_memory when the user asks about prior conversations or saved facts. Continue conversing naturally while tools run.`,
  ];

  if (params.locationLabel && params.locationLabel.trim()) {
    lines.push(`The user's current shared location label is: ${params.locationLabel.trim().slice(0, 100)}.`);
  }

  if (params.recentTurns && params.recentTurns.length > 0) {
    const contextSnippet = params.recentTurns
      .slice(-6)
      .map((t) => `${t.role === 'user' ? operatorName : companionName}: ${t.content.slice(0, 220)}`)
      .join('\n');
    lines.push(
      `Recent conversation context (continue seamlessly from here without repeating introductions):\n${contextSnippet}`
    );
  }

  return lines.join('\n\n');
}

export function getLiveToolDeclarations(): FunctionDeclaration[] {
  return [
    {
      name: 'get_ambient_weather',
      description:
        'Fetch real-time ambient weather temperature, humidity, wind speed, and sky condition for a city name or latitude/longitude coordinates.',
      behavior: Behavior.NON_BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          city: {
            type: Type.STRING,
            description: 'Optional city or region name (e.g., "Tokyo", "San Francisco", "Bengaluru").',
          },
          lat: {
            type: Type.NUMBER,
            description: 'Optional latitude coordinate (-90 to 90).',
          },
          lon: {
            type: Type.NUMBER,
            description: 'Optional longitude coordinate (-180 to 180).',
          },
        },
      },
    },
    {
      name: 'search_conversation_memory',
      description:
        'Search the signed-in user’s own SQLite FTS5 conversation memory for previous topics, facts, or decisions.',
      behavior: Behavior.NON_BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Keywords or phrase to search in past conversations.',
          },
          limit: {
            type: Type.NUMBER,
            description: 'Maximum number of matching turns to return (1 to 10).',
          },
        },
        required: ['query'],
      },
    },
  ];
}

export interface UpstreamLiveSession {
  sendRealtimeInput: (params: {
    audio?: { data: string; mimeType: string };
    video?: { data: string; mimeType: string };
    text?: string;
    audioStreamEnd?: boolean;
  }) => void;
  sendToolResponse: (params: {
    functionResponses: Array<{
      id?: string;
      name: string;
      response: Record<string, unknown>;
    }>;
  }) => void;
  sendClientContent?: (params: {
    turns?: Array<{ role: string; parts: Array<{ text: string }> }>;
    turnComplete?: boolean;
  }) => void;
  close: () => void;
}

export interface LiveSessionConnectParams {
  model: string;
  config: {
    responseModalities: Modality[];
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: LiveVoiceName;
        };
      };
    };
    systemInstruction: string;
    inputAudioTranscription: Record<string, never>;
    outputAudioTranscription: Record<string, never>;
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: boolean;
        silenceDurationMs: number;
        prefixPaddingMs: number;
        startOfSpeechSensitivity: StartSensitivity;
        endOfSpeechSensitivity: EndSensitivity;
      };
      activityHandling: ActivityHandling;
    };
    contextWindowCompression?: {
      slidingWindow: Record<string, never>;
    };
    tools: Array<{ functionDeclarations: FunctionDeclaration[] }>;
  };
  callbacks: {
    onopen?: () => void;
    onmessage: (message: LiveServerMessage) => void;
    onerror?: (event: unknown) => void;
    onclose?: (event: { code?: number; reason?: string }) => void;
  };
}

export type LiveSessionConnector = (
  params: LiveSessionConnectParams
) => Promise<UpstreamLiveSession>;

export interface AttachVoiceLiveOptions {
  connector?: LiveSessionConnector;
  models?: string[];
  setupTimeoutMs?: number;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isSameOriginUpgrade(req: http.IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') return true;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const expectedHosts = new Set<string>();
    if (typeof req.headers.host === 'string' && req.headers.host.trim()) {
      expectedHosts.add(req.headers.host.trim().toLowerCase());
    }
    const forwardedHostHeader = req.headers['x-forwarded-host'];
    const forwardedHost = Array.isArray(forwardedHostHeader)
      ? forwardedHostHeader[0]
      : forwardedHostHeader;
    if (typeof forwardedHost === 'string' && forwardedHost.trim()) {
      expectedHosts.add(forwardedHost.split(',')[0].trim().toLowerCase());
    }
    return expectedHosts.size === 0 || expectedHosts.has(originHost);
  } catch {
    return false;
  }
}

function extractUpgradeAuthToken(req: http.IncomingMessage): {
  token?: string;
  viaCookie: boolean;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.trim().length > 0) {
    return { token: authHeader.trim(), viaCookie: false };
  }
  const cookies = parseCookies(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
  );
  const cookieToken = cookies[SESSION_COOKIE_NAME] || cookies[LEGACY_SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.trim().length > 0) {
    return { token: cookieToken.trim(), viaCookie: true };
  }
  return { token: undefined, viaCookie: false };
}

function normalizeErrorMessage(err: unknown): string {
  if (!err) return 'Upstream Gemini Live connection failed.';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
    if (typeof obj.reason === 'string' && obj.reason.trim()) return obj.reason;
    if (obj.error && typeof (obj.error as Record<string, unknown>).message === 'string') {
      return String((obj.error as Record<string, unknown>).message);
    }
  }
  return 'Upstream Gemini Live connection failed.';
}

function isNonRetryableAuthError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('401') ||
    lower.includes('403')
  );
}

function appendTranscriptChunk(existing: string, incoming: string): string {
  const next = incoming.replace(/\s+/g, ' ');
  if (!next.trim()) return existing;
  if (!existing) return next.trimStart();
  // Avoid double spaces while preserving word boundaries across streamed transcript fragments
  if (existing.endsWith(' ') || next.startsWith(' ')) {
    return `${existing}${next}`;
  }
  if (/^[.,!?;:'"’)\]]/.test(next)) {
    return `${existing}${next}`;
  }
  return `${existing}${next}`;
}

async function defaultLiveConnector(
  params: LiveSessionConnectParams
): Promise<UpstreamLiveSession> {
  const ai = getLiveGenAIClient();
  const session: Session = await ai.live.connect({
    model: params.model,
    config: params.config as any,
    callbacks: params.callbacks as any,
  });
  return session as unknown as UpstreamLiveSession;
}

interface ClientSetupPayload {
  type: 'setup';
  token?: string;
  persona?: VionPersona;
  voiceName?: string;
  companionName?: string;
  sessionId?: string;
  locationLabel?: string | null;
}

export function attachVoiceLiveWebSocket(
  httpServer: http.Server,
  options: AttachVoiceLiveOptions = {}
): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false, // Avoid zlib compression buffering delay on 20-30ms PCM frames
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const connector: LiveSessionConnector = options.connector || defaultLiveConnector;
  const setupTimeoutMs = options.setupTimeoutMs ?? AUTH_SETUP_TIMEOUT_MS;

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      pathname = parsed.pathname;
    } catch {
      return;
    }

    if (pathname !== VOICE_LIVE_WS_PATH) {
      return;
    }

    // CSWSH protection: if authenticating via cookies, require same-origin Origin header
    const upgradeAuth = extractUpgradeAuthToken(req);
    if (upgradeAuth.viaCookie && !isSameOriginUpgrade(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    // Disable Nagle buffering so 20ms audio frames flush immediately over TCP
    const tcpSocket = socket as unknown as { setNoDelay?: (noDelay?: boolean) => void };
    if (typeof tcpSocket.setNoDelay === 'function') {
      tcpSocket.setNoDelay(true);
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs: WebSocket, req: http.IncomingMessage) => {
    const upgradeAuth = extractUpgradeAuthToken(req);

    let isClosed = false;
    let isAuthenticated = false;
    let authIdentity: ScopedMemoryIdentity | null = null;
    let authUserDisplayName = 'Operator';
    let currentPersona: VionPersona = 'male';
    let currentVoice: LiveVoiceName = 'Charon';
    let currentCompanionName = 'RIVO';
    let currentLocationLabel: string | null = null;
    let activeModel = DEFAULT_LIVE_PRIMARY_MODEL;

    let upstreamSession: UpstreamLiveSession | null = null;
    let upstreamGeneration = 0;
    let lastVideoFrameAt = 0;

    // Buffered live audio transcriptions for SQLite FTS5 turn persistence
    let pendingInputTranscript = '';
    let pendingOutputTranscript = '';

    const safeSend = (payload: Record<string, unknown>) => {
      if (isClosed || clientWs.readyState !== WebSocket.OPEN) return;
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {
        // Ignore send errors on closing sockets
      }
    };

    const persistBufferedTranscript = (role: 'user' | 'assistant') => {
      if (!authIdentity) return;
      const raw = role === 'user' ? pendingInputTranscript : pendingOutputTranscript;
      const cleaned = raw.trim();
      if (role === 'user') {
        pendingInputTranscript = '';
      } else {
        pendingOutputTranscript = '';
      }
      if (!cleaned) return;

      try {
        const saved = scopedMemoryStore.appendTurn(
          authIdentity,
          {
            role,
            content: cleaned,
            providerId: 'gemini',
            model: activeModel,
            executionMode: 'REMOTE_CLOUD',
            isSimulated: false,
          },
          authIdentity
        );
        safeSend({
          type: 'turn_saved',
          role,
          text: cleaned,
          turnId: saved.id,
          model: activeModel,
          timestamp: saved.timestamp,
        });
      } catch (err) {
        console.warn('[Gemini Live Proxy] Failed to persist transcript turn:', err);
      }
    };

    const closeUpstreamQuietly = () => {
      upstreamGeneration += 1;
      const existing = upstreamSession;
      upstreamSession = null;
      if (existing) {
        try {
          existing.close();
        } catch {
          // Ignore close errors
        }
      }
    };

    const executeNonBlockingToolCalls = async (
      generation: number,
      functionCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
    ) => {
      if (!authIdentity || !upstreamSession || generation !== upstreamGeneration || isClosed) {
        return;
      }

      const functionResponses: Array<{
        id?: string;
        name: string;
        response: Record<string, unknown>;
      }> = [];

      for (const call of functionCalls) {
        const toolName = typeof call.name === 'string' ? call.name : '';
        if (!toolName) continue;

        safeSend({
          type: 'tool_status',
          name: toolName,
          status: 'running',
        });

        try {
          if (toolName === 'get_ambient_weather') {
            const args = call.args || {};
            const cityArg =
              typeof args.city === 'string' && args.city.trim()
                ? args.city.trim()
                : undefined;
            const latArg =
              typeof args.lat === 'number' && Number.isFinite(args.lat) ? args.lat : undefined;
            const lonArg =
              typeof args.lon === 'number' && Number.isFinite(args.lon) ? args.lon : undefined;

            const weather = await fetchEnvironmentWeather({
              lat: latArg,
              lon: lonArg,
              city: cityArg || (latArg === undefined ? currentLocationLabel || undefined : undefined),
            });

            functionResponses.push({
              id: call.id,
              name: toolName,
              response: {
                ok: true,
                weather: {
                  location: weather.locationLabel,
                  temperatureC: weather.temperatureC,
                  condition: weather.condition,
                  humidity: weather.humidity,
                  windKmh: weather.windKmh,
                  observedAt: weather.observedAt,
                },
              },
            });

            safeSend({
              type: 'tool_status',
              name: toolName,
              status: 'completed',
              summary: `${weather.locationLabel}: ${Math.round(weather.temperatureC)}°C · ${weather.condition}`,
            });
          } else if (toolName === 'search_conversation_memory') {
            const args = call.args || {};
            const query = typeof args.query === 'string' ? args.query.trim() : '';
            const rawLimit = typeof args.limit === 'number' ? Math.round(args.limit) : 5;
            const limit = Math.max(1, Math.min(10, Number.isFinite(rawLimit) ? rawLimit : 5));

            if (!query) {
              functionResponses.push({
                id: call.id,
                name: toolName,
                response: { ok: false, error: 'A non-empty search query is required.' },
              });
            } else {
              // Strictly scoped to authenticated user's tenant/user/workspace identity
              const matches = scopedMemoryStore.searchMemory(
                authIdentity,
                query,
                limit,
                authIdentity
              );
              functionResponses.push({
                id: call.id,
                name: toolName,
                response: {
                  ok: true,
                  count: matches.length,
                  matches: matches.map((m) => ({
                    sessionId: m.sessionId,
                    role: m.role,
                    content: m.content.slice(0, 320),
                    timestamp: m.timestamp,
                  })),
                },
              });
              safeSend({
                type: 'tool_status',
                name: toolName,
                status: 'completed',
                summary: `Found ${matches.length} memory match${matches.length === 1 ? '' : 'es'}`,
              });
            }
          } else {
            functionResponses.push({
              id: call.id,
              name: toolName,
              response: { ok: false, error: `Unsupported live tool: ${toolName}` },
            });
          }
        } catch (err) {
          const message = normalizeErrorMessage(err);
          functionResponses.push({
            id: call.id,
            name: toolName,
            response: { ok: false, error: message },
          });
          safeSend({
            type: 'tool_status',
            name: toolName,
            status: 'error',
            summary: message,
          });
        }
      }

      if (
        functionResponses.length > 0 &&
        upstreamSession &&
        generation === upstreamGeneration &&
        !isClosed
      ) {
        try {
          // Non-blocking tool responses MUST NOT include `scheduling`
          upstreamSession.sendToolResponse({ functionResponses });
        } catch (err) {
          console.warn('[Gemini Live Proxy] Failed to send tool response:', err);
        }
      }
    };

    const connectUpstreamWithFallback = async (reason: 'initial' | 'persona_switch') => {
      if (!authIdentity || isClosed) return;

      // Flush any partial transcripts before reconnecting
      persistBufferedTranscript('user');
      persistBufferedTranscript('assistant');
      closeUpstreamQuietly();

      if (!options.connector && !resolveServerGeminiApiKey()) {
        safeSend({
          type: 'error',
          code: 'MISSING_API_KEY',
          message:
            'RAVION Cloud Voice credentials are not configured on the server. Falling back to browser voice mode.',
          fallbackRecommended: true,
        });
        clientWs.close(4503, 'RAVION Cloud Voice credentials missing');
        return;
      }

      const modelChain =
        options.models && options.models.length > 0
          ? options.models
          : resolveLiveModelChain();

      const recentTurns = scopedMemoryStore.getRecentTurns(authIdentity, 6, authIdentity);
      const systemInstruction = buildLiveSystemInstruction({
        persona: currentPersona,
        companionName: currentCompanionName,
        userDisplayName: authUserDisplayName,
        locationLabel: currentLocationLabel,
        recentTurns: recentTurns.map((t) => ({ role: t.role, content: t.content })),
      });

      const generation = upstreamGeneration;
      let lastErrorMessage = 'Unable to connect to RAVION Live Voice.';

      const isUnsupportedCompressionError = (msg: string): boolean => {
        const lower = msg.toLowerCase();
        return (
          lower.includes('contextwindowcompression') ||
          lower.includes('context_window_compression') ||
          lower.includes('slidingwindow') ||
          lower.includes('sliding_window')
        );
      };

      for (const candidateModel of modelChain) {
        if (isClosed || generation !== upstreamGeneration) return;

        // Try with sliding-window contextWindowCompression first; if an upstream model
        // explicitly rejects that config field, retry the same model once without it.
        for (const enableCompression of [true, false]) {
          if (isClosed || generation !== upstreamGeneration) return;

          try {
            let setupResolved = false;
            let resolveSetup!: () => void;
            let rejectSetup!: (err: Error) => void;

            const setupPromise = new Promise<void>((resolve, reject) => {
              resolveSetup = resolve;
              rejectSetup = reject;
            });

            const setupTimer = setTimeout(() => {
              if (!setupResolved) {
                setupResolved = true;
                rejectSetup(
                  new Error(`Timed out waiting for ${candidateModel} live session setup.`)
                );
              }
            }, UPSTREAM_CONNECT_TIMEOUT_MS);

            const connectConfig: LiveSessionConnectParams['config'] = {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: currentVoice,
                  },
                },
              },
              systemInstruction,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  silenceDurationMs:
                    DEFAULT_LIVE_REALTIME_INPUT_CONFIG.automaticActivityDetection.silenceDurationMs,
                  prefixPaddingMs:
                    DEFAULT_LIVE_REALTIME_INPUT_CONFIG.automaticActivityDetection.prefixPaddingMs,
                  startOfSpeechSensitivity:
                    DEFAULT_LIVE_REALTIME_INPUT_CONFIG.automaticActivityDetection
                      .startOfSpeechSensitivity,
                  endOfSpeechSensitivity:
                    DEFAULT_LIVE_REALTIME_INPUT_CONFIG.automaticActivityDetection
                      .endOfSpeechSensitivity,
                },
                activityHandling: DEFAULT_LIVE_REALTIME_INPUT_CONFIG.activityHandling,
              },
              ...(enableCompression
                ? { contextWindowCompression: { slidingWindow: {} } }
                : {}),
              tools: [{ functionDeclarations: getLiveToolDeclarations() }],
            };

            const session = await connector({
              model: candidateModel,
              config: connectConfig,
              callbacks: {
              onopen: () => {
                // Wait for setupComplete or first server message; some mock connectors resolve right away
              },
              onmessage: (message: LiveServerMessage) => {
                if (isClosed || generation !== upstreamGeneration) return;

                if (message.setupComplete && !setupResolved) {
                  setupResolved = true;
                  clearTimeout(setupTimer);
                  resolveSetup();
                }

                // Forward tool calls & execute non-blocking server tools
                const toolCalls = message.toolCall?.functionCalls;
                if (Array.isArray(toolCalls) && toolCalls.length > 0) {
                  void executeNonBlockingToolCalls(generation, toolCalls);
                }

                const serverContent = message.serverContent;
                if (!serverContent) return;

                // Barge-in interruption from Gemini VAD
                if (serverContent.interrupted) {
                  persistBufferedTranscript('user');
                  persistBufferedTranscript('assistant');
                  safeSend({ type: 'interrupted' });
                }

                // User speech transcription (16 kHz input)
                const inputText = serverContent.inputTranscription?.text;
                if (typeof inputText === 'string' && inputText.length > 0) {
                  pendingInputTranscript = appendTranscriptChunk(
                    pendingInputTranscript,
                    inputText
                  );
                  safeSend({
                    type: 'input_transcript',
                    text: pendingInputTranscript.trim(),
                    delta: inputText,
                  });
                }

                // Assistant spoken transcription (24 kHz output)
                const outputText = serverContent.outputTranscription?.text;
                if (typeof outputText === 'string' && outputText.length > 0) {
                  // Once model starts speaking, user's spoken input turn is complete
                  if (pendingInputTranscript.trim()) {
                    persistBufferedTranscript('user');
                  }
                  pendingOutputTranscript = appendTranscriptChunk(
                    pendingOutputTranscript,
                    outputText
                  );
                  safeSend({
                    type: 'output_transcript',
                    text: pendingOutputTranscript.trim(),
                    delta: outputText,
                  });
                }

                // Forward 24 kHz 16-bit PCM audio chunks from modelTurn
                const parts = serverContent.modelTurn?.parts;
                if (Array.isArray(parts)) {
                  for (const part of parts) {
                    const inlineData = part.inlineData;
                    if (
                      inlineData?.data &&
                      typeof inlineData.mimeType === 'string' &&
                      inlineData.mimeType.startsWith('audio/')
                    ) {
                      if (pendingInputTranscript.trim()) {
                        persistBufferedTranscript('user');
                      }
                      safeSend({
                        type: 'audio',
                        data: inlineData.data,
                        mimeType: inlineData.mimeType,
                      });
                    }
                  }
                }

                // Turn completion -> flush SQLite FTS5 turns
                if (serverContent.turnComplete) {
                  persistBufferedTranscript('user');
                  persistBufferedTranscript('assistant');
                  safeSend({
                    type: 'turn_complete',
                    model: activeModel,
                  });
                }
              },
              onerror: (evt: unknown) => {
                const msg = normalizeErrorMessage(evt);
                if (!setupResolved) {
                  setupResolved = true;
                  clearTimeout(setupTimer);
                  rejectSetup(new Error(msg));
                  return;
                }
                if (isClosed || generation !== upstreamGeneration) return;
                safeSend({
                  type: 'error',
                  code: 'UPSTREAM_ERROR',
                  message: sanitizeUserFacingModelText(msg),
                  fallbackRecommended: true,
                });
              },
              onclose: (evt: { code?: number; reason?: string }) => {
                const reasonText =
                  evt?.reason || `Upstream closed (code ${evt?.code ?? 1006})`;
                if (!setupResolved) {
                  setupResolved = true;
                  clearTimeout(setupTimer);
                  rejectSetup(new Error(reasonText));
                  return;
                }
                if (isClosed || generation !== upstreamGeneration) return;
                persistBufferedTranscript('user');
                persistBufferedTranscript('assistant');
                upstreamSession = null;
                safeSend({
                  type: 'error',
                  code: 'UPSTREAM_CLOSED',
                  message: `Live audio link closed (${reasonText}). Switching to fallback voice.`,
                  fallbackRecommended: true,
                });
                clientWs.close(1011, 'Upstream closed');
              },
            },
          });

          // Wait for setupComplete from Gemini Live (ensures model is genuinely available before reporting ready)
          await setupPromise;

          if (isClosed || generation !== upstreamGeneration) {
            try {
              session.close();
            } catch {
              // Ignore
            }
            return;
          }

          upstreamSession = session;
          activeModel = candidateModel;

          safeSend({
            type: reason === 'persona_switch' ? 'persona_switched' : 'ready',
            model: activeModel,
            persona: currentPersona,
            companionName: currentCompanionName,
            voiceName: currentVoice,
          });
          return;
          } catch (err) {
            lastErrorMessage = normalizeErrorMessage(err);
            if (enableCompression && isUnsupportedCompressionError(lastErrorMessage)) {
              console.warn(
                `[Gemini Live Proxy] Model '${candidateModel}' rejected contextWindowCompression; retrying without compression.`
              );
              continue;
            }
            console.warn(
              `[Gemini Live Proxy] Model '${candidateModel}' failed (${lastErrorMessage}); checking fallback...`
            );
            break;
          }
        }

        if (isNonRetryableAuthError(lastErrorMessage)) {
          break;
        }
      }

      if (!isClosed && generation === upstreamGeneration) {
        safeSend({
          type: 'error',
          code: isNonRetryableAuthError(lastErrorMessage)
            ? 'AUTH_FAILED'
            : 'LIVE_UNAVAILABLE',
          message: `RAVION Live Voice unavailable (${sanitizeUserFacingModelText(lastErrorMessage)}). Falling back to browser voice.`,
          fallbackRecommended: true,
        });
        clientWs.close(4503, 'RAVION Live Voice unavailable');
      }
    };

    // Enforce timely authenticated setup frame
    const authTimer = setTimeout(() => {
      if (!isAuthenticated && !isClosed) {
        safeSend({
          type: 'error',
          code: 'AUTH_TIMEOUT',
          message: 'Authentication setup timed out.',
        });
        clientWs.close(4401, 'Unauthorized');
      }
    }, setupTimeoutMs);

    clientWs.on('message', async (raw: RawData) => {
      if (isClosed) return;
      let parsed: Record<string, unknown>;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        parsed = JSON.parse(text);
      } catch {
        safeSend({
          type: 'error',
          code: 'INVALID_JSON',
          message: 'Voice Live frames must be valid JSON.',
        });
        return;
      }

      const msgType = typeof parsed.type === 'string' ? parsed.type : '';

      // 1. Initial Setup & Authentication Handshake (verifies Firebase ID token + email_verified, or local session token)
      if (msgType === 'setup') {
        const setup = parsed as unknown as ClientSetupPayload;
        const suppliedToken =
          typeof setup.token === 'string' && setup.token.trim().length > 0
            ? setup.token.trim()
            : upgradeAuth.token;

        const requestedIdentity: Partial<ScopedMemoryIdentity> = {
          tenantId: 'default_tenant',
          workspaceId: 'ravion_main',
          sessionId:
            typeof setup.sessionId === 'string' && setup.sessionId.trim()
              ? setup.sessionId.trim().slice(0, 120)
              : 'session_prod_01',
        };

        const decision = await serverAuthManager.authorizeActionAsync(
          suppliedToken,
          'intelligence:invoke',
          requestedIdentity
        );

        if (isClosed) return;

        if (!decision.authorized || !decision.enforcedIdentity || !decision.user) {
          clearTimeout(authTimer);
          const closeCode = decision.statusCode === 403 ? 4403 : 4401;
          const closeReason =
            decision.code === 'EMAIL_NOT_VERIFIED' ? 'Email not verified' : 'Unauthorized';
          safeSend({
            type: 'error',
            code: decision.code || 'UNAUTHORIZED',
            message: decision.error || 'Authentication required for RAVION Live Voice.',
          });
          clientWs.close(closeCode, closeReason);
          return;
        }

        clearTimeout(authTimer);
        isAuthenticated = true;
        authIdentity = decision.enforcedIdentity;
        authUserDisplayName =
          decision.user.displayName || decision.user.username || 'Operator';
        currentPersona =
          setup.persona === 'female'
            ? 'female'
            : setup.persona === 'male'
            ? 'male'
            : decision.user.companionPreferences?.persona || 'male';
        currentVoice = resolveLiveVoiceForPersona(currentPersona, setup.voiceName);
        currentCompanionName = resolveCompanionDisplayName(
          currentPersona,
          typeof setup.companionName === 'string'
            ? setup.companionName
            : decision.user.companionPreferences?.companionName
        );
        currentLocationLabel =
          typeof setup.locationLabel === 'string' && setup.locationLabel.trim()
            ? setup.locationLabel.trim().slice(0, 100)
            : null;

        void connectUpstreamWithFallback('initial');
        return;
      }

      // Reject any non-setup message prior to authentication
      if (!isAuthenticated || !authIdentity) {
        clearTimeout(authTimer);
        safeSend({
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'Send an authenticated setup message before streaming audio.',
        });
        clientWs.close(4401, 'Unauthorized');
        return;
      }

      // 2. Live Persona Switch (RIVO <-> RIVA) without dropping client WebSocket
      if (msgType === 'switch_persona') {
        const nextPersona: VionPersona =
          parsed.persona === 'female' ? 'female' : 'male';
        currentPersona = nextPersona;
        currentVoice = resolveLiveVoiceForPersona(
          nextPersona,
          typeof parsed.voiceName === 'string' ? parsed.voiceName : undefined
        );
        currentCompanionName = resolveCompanionDisplayName(
          nextPersona,
          typeof parsed.companionName === 'string' ? parsed.companionName : undefined
        );
        void connectUpstreamWithFallback('persona_switch');
        return;
      }

      if (!upstreamSession) {
        return;
      }

      // 3. 16 kHz PCM Audio Chunk Relay
      if (msgType === 'audio') {
        const data = typeof parsed.data === 'string' ? parsed.data : '';
        if (!data || data.length > MAX_AUDIO_CHUNK_B64_LEN) return;
        const mimeType =
          typeof parsed.mimeType === 'string' && parsed.mimeType.startsWith('audio/pcm')
            ? parsed.mimeType
            : 'audio/pcm;rate=16000';
        try {
          upstreamSession.sendRealtimeInput({
            audio: { data, mimeType },
          });
        } catch (err) {
          console.warn('[Gemini Live Proxy] Failed to forward audio chunk:', err);
        }
        return;
      }

      // 4. Optional Camera JPEG Frame Relay (server-side <= ~1 FPS guard)
      if (msgType === 'video') {
        const now = Date.now();
        if (now - lastVideoFrameAt < MIN_VIDEO_FRAME_INTERVAL_MS) return;
        const data = typeof parsed.data === 'string' ? parsed.data : '';
        if (!data || data.length > MAX_VIDEO_FRAME_B64_LEN) return;
        lastVideoFrameAt = now;
        try {
          upstreamSession.sendRealtimeInput({
            video: { data, mimeType: 'image/jpeg' },
          });
        } catch (err) {
          console.warn('[Gemini Live Proxy] Failed to forward video frame:', err);
        }
        return;
      }

      // 5. Typed text prompt during active live voice call
      if (msgType === 'text') {
        const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
        if (!text || text.length > 4000) return;
        try {
          // Persist user text immediately and dispatch to live session
          pendingInputTranscript = text;
          persistBufferedTranscript('user');
          if (typeof upstreamSession.sendClientContent === 'function') {
            upstreamSession.sendClientContent({
              turns: [{ role: 'user', parts: [{ text }] }],
              turnComplete: true,
            });
          } else {
            upstreamSession.sendRealtimeInput({ text });
          }
        } catch (err) {
          console.warn('[Gemini Live Proxy] Failed to forward text message:', err);
        }
        return;
      }

      // 6. Explicit audio stream end (e.g. when user mutes mic)
      if (msgType === 'audio_stream_end') {
        try {
          upstreamSession.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // Ignore
        }
        return;
      }

      // 7. Keep-alive ping
      if (msgType === 'ping') {
        safeSend({ type: 'pong', timestamp: Date.now() });
      }
    });

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      clearTimeout(authTimer);
      persistBufferedTranscript('user');
      persistBufferedTranscript('assistant');
      closeUpstreamQuietly();
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  return wss;
}
