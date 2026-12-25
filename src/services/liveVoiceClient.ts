/**
 * RAVION Bidirectional Gemini Live Browser Audio Client
 *
 * Connects exclusively to RAVION's authenticated server WebSocket proxy (/api/voice/live):
 * - Zero direct Gemini SDK or API keys in the browser.
 * - Captures microphone audio via AudioWorkletNode (with ScriptProcessorNode fallback for
 *   older mobile WebViews) using echoCancellation, noiseSuppression, and autoGainControl.
 * - Downsamples & streams 16 kHz 16-bit little-endian PCM in ~30ms (480-sample) chunks.
 * - Decodes incoming 24 kHz 16-bit PCM into a gapless nextStartTime Web Audio playback queue.
 * - Supports instant barge-in (server `interrupted` + sustained local speech RMS detection),
 *   live RIVO/RIVA persona switching without dropping the call, mic mute, volume GainNode,
 *   AnalyserNode visualizer levels, and optional <=1 FPS camera JPEG frame streaming.
 */
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { VionPersona } from '../packages/vion/types.ts';
import { cancelCompanionSpeech } from '../utils/companionSpeech.ts';

export const LIVE_INPUT_SAMPLE_RATE = 16000;
export const LIVE_OUTPUT_SAMPLE_RATE = 24000;
export const LIVE_INPUT_CHUNK_SAMPLES = 320; // 20ms at 16 kHz (continuous 20-30ms streaming window)
export const LIVE_VIDEO_FRAME_INTERVAL_MS = 1000; // <= 1 FPS
export const BARGE_IN_RMS_THRESHOLD = 0.045;
export const BARGE_IN_SUSTAIN_MS = 100;

export type LiveVoiceTransportState =
  | 'IDLE'
  | 'CONNECTING'
  | 'LISTENING'
  | 'SPEAKING'
  | 'FALLBACK_VOICE';

export interface LiveVoiceModelInfo {
  model: string;
  persona: VionPersona;
  companionName: string;
  voiceName: string;
}

export interface LiveVoiceToolStatus {
  name: string;
  status: 'running' | 'completed' | 'error';
  summary?: string;
}

export interface LiveVoiceTurnSaved {
  role: 'user' | 'assistant';
  text: string;
  turnId?: string;
  model?: string;
  timestamp: number;
}

export interface LiveVoiceClientCallbacks {
  onStateChange?: (state: LiveVoiceTransportState) => void;
  onModelInfo?: (info: LiveVoiceModelInfo) => void;
  onInputTranscript?: (text: string, delta: string) => void;
  onOutputTranscript?: (text: string, delta: string) => void;
  onTurnComplete?: (model?: string) => void;
  onTurnSaved?: (turn: LiveVoiceTurnSaved) => void;
  onToolStatus?: (tool: LiveVoiceToolStatus) => void;
  onVisualizerLevels?: (levels: number[], dbLevel: number) => void;
  onFallbackRequired?: (reason: string) => void;
  onError?: (message: string, code?: string) => void;
}

export interface LiveVoiceStartOptions {
  persona: VionPersona;
  voiceName?: string;
  companionName?: string;
  sessionId?: string;
  locationLabel?: string | null;
  outputVolume?: number; // 0..1
  barCount?: number;
}

/**
 * Pure resampler converting arbitrary browser AudioContext Float32 samples into
 * 16-bit signed little-endian PCM at targetSampleRate (default 16 kHz).
 */
export function downsampleFloat32ToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = LIVE_INPUT_SAMPLE_RATE
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const safeInputRate =
    Number.isFinite(inputSampleRate) && inputSampleRate > 0
      ? inputSampleRate
      : targetSampleRate;

  if (Math.abs(safeInputRate - targetSampleRate) < 1) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = safeInputRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let acc = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      acc += input[j];
      count++;
    }
    const sample = count > 0 ? acc / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

/**
 * Encode Int16Array (16-bit signed little-endian PCM) to base64.
 */
export function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.byteLength);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(i * 2, pcm[i], true);
  }

  if (typeof Buffer !== 'undefined' && typeof btoa !== 'function') {
    return Buffer.from(bytes).toString('base64');
  }

  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decode base64 little-endian 16-bit PCM audio into Float32Array normalized to [-1, 1].
 */
export function base64ToPcm16Float32(base64: string): Float32Array<ArrayBuffer> {
  if (!base64) return new Float32Array(new ArrayBuffer(0));

  let bytes: Uint8Array;
  if (typeof atob === 'function') {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } else {
    return new Float32Array(new ArrayBuffer(0));
  }

  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }
  return float32;
}

/**
 * Compute root-mean-square energy of a Float32 PCM frame.
 */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Build WebSocket URL for /api/voice/live without embedding any token in query params.
 */
export function buildLiveWebSocketUrl(
  locationLike?: { protocol: string; host: string }
): string {
  const loc =
    locationLike ||
    (typeof window !== 'undefined' ? window.location : { protocol: 'http:', host: 'localhost:3000' });
  const wsProto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${loc.host}/api/voice/live`;
}

const AUDIO_WORKLET_PROCESSOR_SOURCE = `
class RavionPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const copy = new Float32Array(input[0].length);
      copy.set(input[0]);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    } else {
      // Emit continuous zero frames rather than dropping silence so Gemini Live VAD measures silenceDurationMs accurately
      const silentFrame = new Float32Array(128);
      this.port.postMessage(silentFrame.buffer, [silentFrame.buffer]);
    }
    return true;
  }
}
registerProcessor('ravion-pcm-capture', RavionPcmCaptureProcessor);
`;

export class LiveVoiceClient {
  private callbacks: LiveVoiceClientCallbacks;
  private ws: WebSocket | null = null;
  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private outputGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private silentSinkGain: GainNode | null = null;
  private workletBlobUrl: string | null = null;

  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private pcmPendingBuffer: number[] = [];

  private state: LiveVoiceTransportState = 'IDLE';
  private isReady = false;
  private micMuted = false;
  private outputVolume = 1.0;
  private barCount = 24;
  private intentionalStop = false;
  private fallbackEmitted = false;
  private bargeInStartedAt = 0;

  private visualizerRafId: number | null = null;
  private videoIntervalId: ReturnType<typeof setInterval> | null = null;
  private connectTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: LiveVoiceClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getState(): LiveVoiceTransportState {
    return this.state;
  }

  public isActive(): boolean {
    return (
      this.state === 'CONNECTING' ||
      this.state === 'LISTENING' ||
      this.state === 'SPEAKING'
    );
  }

  public isMicMuted(): boolean {
    return this.micMuted;
  }

  private setState(next: LiveVoiceTransportState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private triggerFallback(reason: string): void {
    if (this.intentionalStop || this.fallbackEmitted) return;
    this.fallbackEmitted = true;
    this.teardownResources();
    this.setState('FALLBACK_VOICE');
    this.callbacks.onFallbackRequired?.(reason);
  }

  /**
   * Start bidirectional Gemini Live voice session over /api/voice/live.
   * Must be invoked inside a direct user click/tap gesture so mobile browsers
   * unlock Web Audio playback immediately.
   */
  public async start(options: LiveVoiceStartOptions): Promise<boolean> {
    this.stop();
    this.intentionalStop = false;
    this.fallbackEmitted = false;
    this.isReady = false;
    this.micMuted = false;
    this.pcmPendingBuffer = [];
    this.bargeInStartedAt = 0;
    this.outputVolume = Math.max(0, Math.min(1, options.outputVolume ?? 1.0));
    this.barCount = options.barCount ?? 24;

    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      this.triggerFallback('WebSocket is unavailable in this environment.');
      return false;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
      this.triggerFallback('Web Audio or microphone capture is unavailable in this browser.');
      return false;
    }

    this.setState('CONNECTING');

    // Create & unlock output AudioContext synchronously inside user gesture
    try {
      const outCtx = new AudioCtx({ sampleRate: LIVE_OUTPUT_SAMPLE_RATE });
      this.outputCtx = outCtx;
      if (outCtx.state === 'suspended') {
        outCtx.resume().catch(() => {});
      }

      const gain = outCtx.createGain();
      gain.gain.value = this.outputVolume;
      const analyser = outCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      gain.connect(analyser);
      analyser.connect(outCtx.destination);
      this.outputGain = gain;
      this.outputAnalyser = analyser;
    } catch {
      this.triggerFallback('Unable to initialize Web Audio output.');
      return false;
    }

    // Request microphone access with acoustic echo cancellation & noise suppression
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      this.teardownResources();
      this.setState('IDLE');
      const errObj = err as { name?: string; message?: string };
      const message =
        errObj?.name === 'NotAllowedError' || errObj?.name === 'PermissionDeniedError'
          ? 'Microphone permission was denied. Allow microphone access in your browser settings and try again.'
          : errObj?.message || 'Unable to access microphone.';
      this.callbacks.onError?.(message, errObj?.name || 'MIC_ERROR');
      return false;
    }

    if (this.intentionalStop) {
      this.teardownResources();
      return false;
    }

    // Initialize input AudioContext + AudioWorkletNode (with ScriptProcessorNode fallback)
    try {
      const inCtx = new AudioCtx({ sampleRate: LIVE_INPUT_SAMPLE_RATE });
      this.inputCtx = inCtx;
      if (inCtx.state === 'suspended') {
        await inCtx.resume().catch(() => {});
      }

      const micSource = inCtx.createMediaStreamSource(this.micStream);
      this.micSourceNode = micSource;

      const inAnalyser = inCtx.createAnalyser();
      inAnalyser.fftSize = 128;
      inAnalyser.smoothingTimeConstant = 0.78;
      micSource.connect(inAnalyser);
      this.inputAnalyser = inAnalyser;

      const silentSink = inCtx.createGain();
      silentSink.gain.value = 0;
      silentSink.connect(inCtx.destination);
      this.silentSinkGain = silentSink;

      const attachedWorklet = await this.attachAudioWorklet(inCtx, micSource, silentSink);
      if (!attachedWorklet) {
        this.attachScriptProcessorFallback(inCtx, micSource, silentSink);
      }
    } catch {
      this.triggerFallback('Unable to initialize microphone PCM capture pipeline.');
      return false;
    }

    if (this.intentionalStop) {
      this.teardownResources();
      return false;
    }

    // Open authenticated WebSocket connection to /api/voice/live
    const wsUrl = buildLiveWebSocketUrl();
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    this.connectTimeoutId = setTimeout(() => {
      if (!this.isReady && !this.intentionalStop) {
        this.triggerFallback('Live voice connection timed out.');
      }
    }, 12_000);

    ws.onopen = () => {
      if (this.intentionalStop || this.ws !== ws) return;
      const token = authProvider.getAuthToken();
      ws.send(
        JSON.stringify({
          type: 'setup',
          token: token || undefined,
          persona: options.persona,
          voiceName: options.voiceName,
          companionName: options.companionName,
          sessionId: options.sessionId || 'session_prod_01',
          locationLabel: options.locationLabel || undefined,
        })
      );
    };

    ws.onmessage = (event) => {
      if (this.intentionalStop || this.ws !== ws) return;
      this.handleServerMessage(event.data);
    };

    ws.onerror = () => {
      if (this.intentionalStop || this.ws !== ws) return;
      this.triggerFallback('Live WebSocket connection encountered a network error.');
    };

    ws.onclose = (event) => {
      if (this.intentionalStop || this.ws !== ws) return;
      if (event.code === 4401) {
        this.teardownResources();
        this.setState('IDLE');
        this.callbacks.onError?.(
          'Session expired — please sign in again to use Live Voice.',
          'UNAUTHORIZED'
        );
        return;
      }
      if (event.code === 4403) {
        this.teardownResources();
        this.setState('IDLE');
        this.callbacks.onError?.(
          event.reason || 'Email verification is required to use Live Voice.',
          'EMAIL_NOT_VERIFIED'
        );
        return;
      }
      this.triggerFallback(
        event.reason || `Live voice WebSocket closed (code ${event.code}).`
      );
    };

    this.startVisualizerLoop();
    return true;
  }

  private async attachAudioWorklet(
    inCtx: AudioContext,
    micSource: MediaStreamAudioSourceNode,
    silentSink: GainNode
  ): Promise<boolean> {
    if (
      !inCtx.audioWorklet ||
      typeof AudioWorkletNode === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }

    try {
      const blob = new Blob([AUDIO_WORKLET_PROCESSOR_SOURCE], {
        type: 'application/javascript',
      });
      const blobUrl = URL.createObjectURL(blob);
      this.workletBlobUrl = blobUrl;
      await inCtx.audioWorklet.addModule(blobUrl);

      if (this.intentionalStop || this.inputCtx !== inCtx) {
        return false;
      }

      const worklet = new AudioWorkletNode(inCtx, 'ravion-pcm-capture');
      worklet.port.onmessage = (evt: MessageEvent<ArrayBuffer>) => {
        if (evt.data instanceof ArrayBuffer) {
          this.handleCapturedFloat32(new Float32Array(evt.data), inCtx.sampleRate);
        }
      };
      micSource.connect(worklet);
      worklet.connect(silentSink);
      this.workletNode = worklet;
      return true;
    } catch {
      return false;
    }
  }

  private attachScriptProcessorFallback(
    inCtx: AudioContext,
    micSource: MediaStreamAudioSourceNode,
    silentSink: GainNode
  ): void {
    // 512 samples keeps capture chunks inside ~10-32ms for low-latency streaming
    const processor = inCtx.createScriptProcessor(512, 1, 1);
    processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      if (channel && channel.length > 0) {
        this.handleCapturedFloat32(channel, inCtx.sampleRate);
      } else {
        this.handleCapturedFloat32(new Float32Array(512), inCtx.sampleRate);
      }
    };
    micSource.connect(processor);
    processor.connect(silentSink);
    this.scriptProcessor = processor;
  }

  private handleCapturedFloat32(samples: Float32Array, sourceSampleRate: number): void {
    if (this.intentionalStop || this.micMuted || !this.isReady) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Instant local barge-in: if user speaks above threshold while AI is speaking, flush all queued playback immediately
    if (this.activeSources.size > 0) {
      const rms = computeRms(samples);
      const now = Date.now();
      if (rms >= BARGE_IN_RMS_THRESHOLD) {
        if (this.bargeInStartedAt === 0) {
          this.bargeInStartedAt = now;
        } else if (now - this.bargeInStartedAt >= BARGE_IN_SUSTAIN_MS) {
          this.bargeInStartedAt = 0;
          this.clearPlaybackQueue();
        }
      } else {
        this.bargeInStartedAt = 0;
      }
    } else {
      this.bargeInStartedAt = 0;
    }

    // Always downsample and stream continuous 16 kHz PCM (including quiet/zero frames)
    // so Gemini Live automaticActivityDetection commits turns after silenceDurationMs (450ms).
    const pcm16 = downsampleFloat32ToPcm16(samples, sourceSampleRate, LIVE_INPUT_SAMPLE_RATE);
    for (let i = 0; i < pcm16.length; i++) {
      this.pcmPendingBuffer.push(pcm16[i]);
    }

    // Stream continuous ~20ms (320-sample) 16 kHz mono PCM frames immediately with zero batching delay
    while (this.pcmPendingBuffer.length >= LIVE_INPUT_CHUNK_SAMPLES) {
      const chunk = new Int16Array(
        this.pcmPendingBuffer.splice(0, LIVE_INPUT_CHUNK_SAMPLES)
      );
      const data = pcm16ToBase64(chunk);
      try {
        this.ws.send(
          JSON.stringify({
            type: 'audio',
            data,
            mimeType: 'audio/pcm;rate=16000',
          })
        );
      } catch {
        break;
      }
    }
  }

  private handleServerMessage(rawData: unknown): void {
    if (typeof rawData !== 'string') return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawData);
    } catch {
      return;
    }

    const msgType = typeof msg.type === 'string' ? msg.type : '';

    if (msgType === 'ready' || msgType === 'persona_switched') {
      if (this.connectTimeoutId) {
        clearTimeout(this.connectTimeoutId);
        this.connectTimeoutId = null;
      }
      this.isReady = true;
      if (this.activeSources.size === 0) {
        this.setState('LISTENING');
      }
      this.callbacks.onModelInfo?.({
        model: String(msg.model || 'gemini-4-live'),
        persona: msg.persona === 'female' ? 'female' : 'male',
        companionName: String(msg.companionName || (msg.persona === 'female' ? 'RIVA' : 'RIVO')),
        voiceName: String(msg.voiceName || (msg.persona === 'female' ? 'Zephyr' : 'Charon')),
      });
      return;
    }

    if (msgType === 'audio' && typeof msg.data === 'string') {
      this.enqueueOutputPcm24k(msg.data);
      return;
    }

    if (msgType === 'interrupted') {
      this.clearPlaybackQueue();
      return;
    }

    if (msgType === 'input_transcript' && typeof msg.text === 'string') {
      // If user speech is being transcribed while stale assistant audio is still queued, cut playback immediately
      if (this.activeSources.size > 0) {
        this.clearPlaybackQueue();
      }
      this.callbacks.onInputTranscript?.(
        msg.text,
        typeof msg.delta === 'string' ? msg.delta : msg.text
      );
      return;
    }

    if (msgType === 'output_transcript' && typeof msg.text === 'string') {
      this.callbacks.onOutputTranscript?.(
        msg.text,
        typeof msg.delta === 'string' ? msg.delta : msg.text
      );
      return;
    }

    if (msgType === 'turn_complete') {
      this.callbacks.onTurnComplete?.(
        typeof msg.model === 'string' ? msg.model : undefined
      );
      return;
    }

    if (msgType === 'turn_saved' && typeof msg.text === 'string') {
      this.callbacks.onTurnSaved?.({
        role: msg.role === 'user' ? 'user' : 'assistant',
        text: msg.text,
        turnId: typeof msg.turnId === 'string' ? msg.turnId : undefined,
        model: typeof msg.model === 'string' ? msg.model : undefined,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
      });
      return;
    }

    if (msgType === 'tool_status' && typeof msg.name === 'string') {
      const status =
        msg.status === 'completed' || msg.status === 'error' ? msg.status : 'running';
      this.callbacks.onToolStatus?.({
        name: msg.name,
        status,
        summary: typeof msg.summary === 'string' ? msg.summary : undefined,
      });
      return;
    }

    if (msgType === 'error') {
      const message =
        typeof msg.message === 'string' ? msg.message : 'Live voice stream error.';
      const code = typeof msg.code === 'string' ? msg.code : undefined;
      if (msg.fallbackRecommended === true) {
        this.triggerFallback(message);
      } else {
        this.callbacks.onError?.(message, code);
      }
    }
  }

  private enqueueOutputPcm24k(base64Pcm: string): void {
    const outCtx = this.outputCtx;
    const outputGain = this.outputGain;
    if (!outCtx || !outputGain || this.intentionalStop) return;

    if (outCtx.state === 'suspended') {
      outCtx.resume().catch(() => {});
    }

    const float32 = base64ToPcm16Float32(base64Pcm);
    if (float32.length === 0) return;

    const audioBuffer = outCtx.createBuffer(1, float32.length, LIVE_OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(float32, 0);

    const source = outCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(outputGain);

    const now = outCtx.currentTime;
    const scheduleTime = Math.max(now + 0.005, this.nextStartTime);
    this.nextStartTime = scheduleTime + audioBuffer.duration;

    this.activeSources.add(source);
    this.setState('SPEAKING');

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.intentionalStop && this.isReady) {
        this.nextStartTime = 0;
        this.setState('LISTENING');
      }
    };

    try {
      source.start(scheduleTime);
    } catch {
      this.activeSources.delete(source);
    }
  }

  /**
   * Immediately cancel all scheduled & playing output Web Audio buffers and any browser SpeechSynthesis
   * queue (instant barge-in so stale audio never plays sequentially behind a new question).
   */
  public clearPlaybackQueue(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    cancelCompanionSpeech();
    if (this.isReady && !this.intentionalStop) {
      this.setState('LISTENING');
    }
  }

  public setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    this.pcmPendingBuffer = [];
    if (muted && this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady) {
      try {
        this.ws.send(JSON.stringify({ type: 'audio_stream_end' }));
      } catch {
        // Ignore
      }
    }
  }

  public setOutputVolume(volume01: number): void {
    const clamped = Math.max(0, Math.min(1, volume01));
    this.outputVolume = clamped;
    if (this.outputGain && this.outputCtx) {
      try {
        this.outputGain.gain.setTargetAtTime(clamped, this.outputCtx.currentTime, 0.02);
      } catch {
        this.outputGain.gain.value = clamped;
      }
    }
  }

  /**
   * Switch RIVO (Male) <-> RIVA (Female) live without dropping the client WebSocket call.
   */
  public switchPersona(
    persona: VionPersona,
    voiceName?: string,
    companionName?: string
  ): void {
    this.clearPlaybackQueue();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(
        JSON.stringify({
          type: 'switch_persona',
          persona,
          voiceName,
          companionName,
        })
      );
    } catch {
      // Ignore
    }
  }

  /**
   * Send a typed text message inside an active Gemini Live voice call.
   */
  public sendTextPrompt(text: string): boolean {
    const cleaned = text.trim();
    if (!cleaned || !this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
      return false;
    }
    // Interrupt any currently speaking output before sending the new question
    this.clearPlaybackQueue();
    try {
      this.ws.send(JSON.stringify({ type: 'text', text: cleaned }));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stream optional JPEG camera frames at most once per second (<= 1 FPS).
   */
  public startCameraFrames(
    videoEl: HTMLVideoElement,
    intervalMs: number = LIVE_VIDEO_FRAME_INTERVAL_MS
  ): void {
    this.stopCameraFrames();
    const safeInterval = Math.max(LIVE_VIDEO_FRAME_INTERVAL_MS, intervalMs);
    const canvas = document.createElement('canvas');

    const captureAndSend = () => {
      if (
        this.intentionalStop ||
        !this.isReady ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
      const targetW = Math.max(1, Math.round(videoEl.videoWidth * scale));
      const targetH = Math.max(1, Math.round(videoEl.videoHeight * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      if (!base64) return;
      try {
        this.ws.send(
          JSON.stringify({
            type: 'video',
            data: base64,
            mimeType: 'image/jpeg',
          })
        );
      } catch {
        // Ignore send errors
      }
    };

    captureAndSend();
    this.videoIntervalId = setInterval(captureAndSend, safeInterval);
  }

  public stopCameraFrames(): void {
    if (this.videoIntervalId !== null) {
      clearInterval(this.videoIntervalId);
      this.videoIntervalId = null;
    }
  }

  private startVisualizerLoop(): void {
    if (this.visualizerRafId !== null) {
      cancelAnimationFrame(this.visualizerRafId);
      this.visualizerRafId = null;
    }

    const tick = () => {
      if (this.intentionalStop || (!this.inputAnalyser && !this.outputAnalyser)) {
        return;
      }

      const activeAnalyser =
        this.state === 'SPEAKING' && this.outputAnalyser
          ? this.outputAnalyser
          : !this.micMuted && this.inputAnalyser
          ? this.inputAnalyser
          : null;

      if (activeAnalyser) {
        const bins = new Uint8Array(activeAnalyser.frequencyBinCount);
        activeAnalyser.getByteFrequencyData(bins);
        const count = this.barCount;
        const levels: number[] = new Array(count).fill(0.08);
        const half = Math.floor(count / 2);
        let sum = 0;

        for (let i = 0; i < half; i++) {
          const binIdx = Math.min(
            bins.length - 1,
            Math.floor((i / Math.max(1, half)) * (bins.length * 0.7))
          );
          const val = bins[binIdx] || 0;
          sum += val;
          const norm = Math.max(0.08, Math.min(1, val / 215));
          levels[half - 1 - i] = norm;
          levels[half + i] = norm;
        }
        const avg = sum / Math.max(1, half);
        const db = Math.max(-70, Math.min(0, Math.round(20 * Math.log10((avg || 1) / 255))));
        this.callbacks.onVisualizerLevels?.(levels, db);
      } else {
        this.callbacks.onVisualizerLevels?.(new Array(this.barCount).fill(0.08), -60);
      }

      this.visualizerRafId = requestAnimationFrame(tick);
    };

    this.visualizerRafId = requestAnimationFrame(tick);
  }

  private teardownResources(): void {
    if (this.connectTimeoutId) {
      clearTimeout(this.connectTimeoutId);
      this.connectTimeoutId = null;
    }
    this.stopCameraFrames();

    if (this.visualizerRafId !== null) {
      cancelAnimationFrame(this.visualizerRafId);
      this.visualizerRafId = null;
    }

    this.clearPlaybackQueue();

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Client stop');
        }
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }

    if (this.scriptProcessor) {
      try {
        this.scriptProcessor.onaudioprocess = null;
        this.scriptProcessor.disconnect();
      } catch {
        // Ignore
      }
      this.scriptProcessor = null;
    }

    if (this.micSourceNode) {
      try {
        this.micSourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.micSourceNode = null;
    }

    if (this.silentSinkGain) {
      try {
        this.silentSinkGain.disconnect();
      } catch {
        // Ignore
      }
      this.silentSinkGain = null;
    }

    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore
      }
      this.workletBlobUrl = null;
    }

    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }

    if (this.inputCtx) {
      this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }

    if (this.outputCtx) {
      this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }

    this.inputAnalyser = null;
    this.outputAnalyser = null;
    this.outputGain = null;
    this.isReady = false;
    this.pcmPendingBuffer = [];
  }

  public stop(): void {
    this.intentionalStop = true;
    this.teardownResources();
    this.setState('IDLE');
  }
}
