/**
 * RAVION Shared Inline Live Voice Session Hook
 *
 * Powers inline bidirectional voice across both Home (Dashboard) and Chat without
 * navigating to a separate Voice Portal route:
 * - Primary: Authenticated `/api/voice/live` Gemini Live WebSocket proxy (`gemini-4-live`
 *   with automatic `gemini-3.8-live` server fallback).
 * - Automatic Fallback: Continuous browser `SpeechRecognition` + `speechSynthesis` loop
 *   (`FALLBACK VOICE`) whenever WebSocket Live is unavailable or local-only Ollama is active.
 * - Live `AnalyserNode` spectrum levels feed Dashboard REAL-TIME TRANSCRIPTION and Chat inline bars.
 * - Live input/output transcripts stream in place into the active conversation thread and
 *   finalize without duplication into SQLite FTS5 history.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { VionPersona } from '../packages/vion/types.ts';
import { ProviderId } from '../packages/providers/types.ts';
import { ConversationTurn } from '../packages/memory/conversationStore.ts';
import { vionEngine, resolveCompanionDisplayName } from '../packages/vion/stateEngine.ts';
import {
  LiveVoiceClient,
  LiveVoiceTransportState,
  LiveVoiceTurnSaved,
  LIVE_VIDEO_FRAME_INTERVAL_MS,
} from '../services/liveVoiceClient.ts';
import {
  unlockSpeechSynthesis,
  speakWithPersona,
  cancelCompanionSpeech,
  describeMediaPermissionError,
  extractSpeechTranscript,
  SPEECH_PAUSE_DEBOUNCE_MS,
} from '../utils/companionSpeech.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';

export const EQ_BAR_COUNT = 36;
const POST_SPEECH_RESTART_DELAY_MS = 350;
const ONEND_RESTART_DELAY_MS = 300;

export const IDLE_EQ_PROFILE: number[] = Array.from({ length: EQ_BAR_COUNT }, (_, idx) => {
  const center = (EQ_BAR_COUNT - 1) / 2;
  const dist = Math.abs(idx - center) / center;
  const bell = Math.exp(-dist * dist * 3.8);
  const ripple = 0.72 + 0.28 * Math.sin(idx * 1.15);
  return Math.max(0.08, Math.min(0.88, bell * ripple));
});

export type InlineVoiceStatus =
  | 'IDLE'
  | 'CONNECTING'
  | 'LISTENING'
  | 'THINKING'
  | 'SPEAKING'
  | 'FALLBACK VOICE'
  | 'MUTED';

function isAndroidOrMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
}

/**
 * Pure, idempotent upsert for finalized live voice turns saved to SQLite FTS5.
 * Prevents duplicate bubbles when switching between Home and Chat mid-call or
 * when a turn is refreshed from history.
 */
export function upsertLiveVoiceTurn(
  turns: ConversationTurn[],
  saved: LiveVoiceTurnSaved
): ConversationTurn[] {
  const cleaned = (saved.text || '').trim();
  if (!cleaned) return turns;

  const timestamp =
    typeof saved.timestamp === 'number' && Number.isFinite(saved.timestamp)
      ? saved.timestamp
      : Date.now();

  const nextTurn: ConversationTurn = {
    id: saved.turnId || `voice_${saved.role}_${timestamp}`,
    role: saved.role,
    content: cleaned,
    timestamp,
    ...(saved.role === 'assistant'
      ? {
          providerId: 'gemini' as ProviderId,
          model: saved.model || 'gemini-4-live',
          executionMode: 'REMOTE_CLOUD' as const,
          isSimulated: false,
        }
      : {}),
  };

  if (saved.turnId) {
    const existingIdx = turns.findIndex((t) => t.id === saved.turnId);
    if (existingIdx >= 0) {
      const copy = [...turns];
      copy[existingIdx] = { ...copy[existingIdx], ...nextTurn };
      return copy;
    }
  }

  const lastTurn = turns[turns.length - 1];
  if (
    lastTurn &&
    lastTurn.role === nextTurn.role &&
    lastTurn.content.trim() === nextTurn.content &&
    Math.abs((lastTurn.timestamp || 0) - timestamp) < 15_000
  ) {
    const copy = [...turns];
    copy[copy.length - 1] = { ...lastTurn, ...nextTurn };
    return copy;
  }

  return [...turns, nextTurn];
}

export interface ResolveInlineVoiceStatusInput {
  transportState: LiveVoiceTransportState;
  isFallbackVoice: boolean;
  isHandsFreeActive: boolean;
  isListening: boolean;
  isSpeaking: boolean;
  isStreamingReply: boolean;
  isMicMuted: boolean;
  effectiveVolume: number;
}

/**
 * Deterministic status resolver for inline voice badges across Home and Chat.
 */
export function resolveInlineVoiceStatus(
  input: ResolveInlineVoiceStatusInput
): InlineVoiceStatus {
  const {
    transportState,
    isFallbackVoice,
    isHandsFreeActive,
    isListening,
    isSpeaking,
    isStreamingReply,
    isMicMuted,
    effectiveVolume,
  } = input;

  if (transportState === 'CONNECTING') {
    return 'CONNECTING';
  }
  if (transportState === 'SPEAKING') {
    return effectiveVolume <= 0 ? 'MUTED' : 'SPEAKING';
  }
  if (transportState === 'LISTENING') {
    return isMicMuted ? 'MUTED' : 'LISTENING';
  }
  if (isFallbackVoice && (isHandsFreeActive || isListening || isSpeaking)) {
    if (isMicMuted) return 'MUTED';
    if (isStreamingReply) return 'THINKING';
    if (isSpeaking) return effectiveVolume <= 0 ? 'MUTED' : 'SPEAKING';
    return 'FALLBACK VOICE';
  }
  if (isHandsFreeActive && isStreamingReply) {
    return 'THINKING';
  }
  if (isSpeaking) {
    return effectiveVolume <= 0 ? 'MUTED' : 'SPEAKING';
  }
  if (isListening) {
    return isMicMuted ? 'MUTED' : 'LISTENING';
  }
  return 'IDLE';
}

export interface UseLiveVoiceSessionOptions {
  persona: VionPersona;
  companionNameOverride?: string;
  sessionId: string;
  locationLabel?: string | null;
  geminiConfigured: boolean;
  selectedProvider: ProviderId;
  isStreamingReply: boolean;
  onTurnSaved: (turn: LiveVoiceTurnSaved) => void;
  onSubmitFallbackTranscript: (transcript: string) => Promise<void> | void;
  onCancelActiveTextStream?: () => void;
}

export interface LiveVoiceSessionController {
  transportState: LiveVoiceTransportState;
  status: InlineVoiceStatus;
  isActive: boolean;
  isGeminiLiveActive: boolean;
  isFallbackVoice: boolean;
  isListening: boolean;
  isSpeaking: boolean;
  isMicMuted: boolean;
  isOutputMuted: boolean;
  outputVolume: number;
  liveModel: string;
  liveUserTranscript: string;
  liveAssistantTranscript: string;
  lastVoiceReply: string;
  error: string | null;
  eqLevels: number[];
  toggleVoiceSession: () => void;
  stopSession: () => void;
  toggleMicMute: () => void;
  toggleOutputMute: () => void;
  switchPersona: (nextPersona: VionPersona, nextCompanionName?: string) => void;
  interruptPlayback: () => void;
  speakFallbackReply: (replyText: string, rearmHandsFreeAfterSpeech?: boolean) => void;
  handleFallbackError: (errorMessage: string, rearmHandsFreeAfterError?: boolean) => void;
  syncCameraVideoElement: (videoEl: HTMLVideoElement | null, active: boolean) => void;
}

export function useLiveVoiceSession(
  options: UseLiveVoiceSessionOptions
): LiveVoiceSessionController {
  const {
    persona,
    companionNameOverride,
    sessionId,
    locationLabel = null,
    geminiConfigured,
    selectedProvider,
    isStreamingReply,
    onTurnSaved,
    onSubmitFallbackTranscript,
    onCancelActiveTextStream,
  } = options;

  const [outputVolume] = useState<number>(70);
  const [isOutputMuted, setIsOutputMuted] = useState<boolean>(false);
  const [transportState, setTransportState] = useState<LiveVoiceTransportState>('IDLE');
  const [isFallbackVoice, setIsFallbackVoice] = useState<boolean>(false);
  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [liveModel, setLiveModel] = useState<string>('gemini-4-live');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isHandsFreeActive, setIsHandsFreeActive] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [liveUserTranscript, setLiveUserTranscript] = useState<string>('');
  const [liveAssistantTranscript, setLiveAssistantTranscript] = useState<string>('');
  const [lastVoiceReply, setLastVoiceReply] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [eqLevels, setEqLevels] = useState<number[]>(IDLE_EQ_PROFILE);

  const liveClientRef = useRef<LiveVoiceClient | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const speechRecRef = useRef<any>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraActiveRef = useRef<boolean>(false);

  const voiceSessionActiveRef = useRef<boolean>(false);
  const isSpeakingRef = useRef<boolean>(false);
  const isMicMutedRef = useRef<boolean>(false);
  const isStreamingRef = useRef<boolean>(isStreamingReply);
  const personaRef = useRef<VionPersona>(persona);
  const companionNameOverrideRef = useRef<string | undefined>(companionNameOverride);
  const effectiveVolumeRef = useRef<number>(70);
  const liveUserTranscriptRef = useRef<string>('');
  const speechFinalSubmittedRef = useRef<boolean>(false);

  const silenceDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRearmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEndRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onTurnSavedRef = useRef(onTurnSaved);
  const onSubmitFallbackRef = useRef(onSubmitFallbackTranscript);
  const onCancelStreamRef = useRef(onCancelActiveTextStream);
  const startHandsFreeTurnRef = useRef<() => void>(() => {});

  useEffect(() => {
    onTurnSavedRef.current = onTurnSaved;
  }, [onTurnSaved]);
  useEffect(() => {
    onSubmitFallbackRef.current = onSubmitFallbackTranscript;
  }, [onSubmitFallbackTranscript]);
  useEffect(() => {
    onCancelStreamRef.current = onCancelActiveTextStream;
  }, [onCancelActiveTextStream]);
  useEffect(() => {
    personaRef.current = persona;
  }, [persona]);
  useEffect(() => {
    companionNameOverrideRef.current = companionNameOverride;
  }, [companionNameOverride]);
  useEffect(() => {
    isStreamingRef.current = isStreamingReply;
  }, [isStreamingReply]);
  useEffect(() => {
    const vol = isOutputMuted ? 0 : outputVolume;
    effectiveVolumeRef.current = vol;
    liveClientRef.current?.setOutputVolume(vol / 100);
  }, [isOutputMuted, outputVolume]);

  const stopMicCaptureOnly = useCallback(() => {
    if (silenceDebounceTimerRef.current) {
      clearTimeout(silenceDebounceTimerRef.current);
      silenceDebounceTimerRef.current = null;
    }
    if (onEndRestartTimerRef.current) {
      clearTimeout(onEndRestartTimerRef.current);
      onEndRestartTimerRef.current = null;
    }
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onspeechstart = null;
        speechRecRef.current.onresult = null;
        speechRecRef.current.onerror = null;
        speechRecRef.current.onend = null;
        speechRecRef.current.abort();
      } catch {
        // Ignore stop errors
      }
      speechRecRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsListening(false);
    setEqLevels(IDLE_EQ_PROFILE);
  }, []);

  const stopSession = useCallback(() => {
    voiceSessionActiveRef.current = false;
    isMicMutedRef.current = false;
    setIsHandsFreeActive(false);
    setIsFallbackVoice(false);
    setIsMicMuted(false);
    setTransportState('IDLE');

    if (liveClientRef.current) {
      liveClientRef.current.stop();
      liveClientRef.current = null;
    }
    speechFinalSubmittedRef.current = true;
    if (autoRearmTimerRef.current) {
      clearTimeout(autoRearmTimerRef.current);
      autoRearmTimerRef.current = null;
    }
    stopMicCaptureOnly();
    cancelCompanionSpeech();
    isSpeakingRef.current = false;
    setIsSpeaking(false);
    onCancelStreamRef.current?.();
    liveUserTranscriptRef.current = '';
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
    vionEngine.setState('IDLE');
  }, [stopMicCaptureOnly]);

  // Cleanup only when the host (Dashboard) unmounts
  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  // Ambient / fallback waveform animation (paused when LiveVoiceClient AnalyserNode or desktop mic AnalyserNode drives eqLevels)
  useEffect(() => {
    const isLiveAnalyserDriving =
      transportState === 'LISTENING' || transportState === 'SPEAKING';
    if (isLiveAnalyserDriving || (isListening && audioCtxRef.current)) return;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setEqLevels(IDLE_EQ_PROFILE);
      return;
    }

    let phase = 0;
    const intervalMs =
      isListening || isSpeaking || transportState === 'CONNECTING' ? 110 : 180;
    const timer = setInterval(() => {
      phase += isListening || isSpeaking ? 0.42 : 0.22;
      setEqLevels(
        IDLE_EQ_PROFILE.map((base, idx) => {
          const boost = isListening ? 1.15 : isSpeaking ? 1.08 : 1.0;
          const wave = 0.72 + 0.28 * Math.sin(phase + idx * 0.45);
          return Math.max(0.08, Math.min(0.98, base * wave * boost));
        })
      );
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isListening, isSpeaking, transportState]);

  const scheduleFallbackRecognitionRestart = useCallback((delayMs: number) => {
    if (onEndRestartTimerRef.current) {
      clearTimeout(onEndRestartTimerRef.current);
      onEndRestartTimerRef.current = null;
    }
    onEndRestartTimerRef.current = setTimeout(() => {
      onEndRestartTimerRef.current = null;
      if (
        voiceSessionActiveRef.current &&
        !isMicMutedRef.current &&
        !isStreamingRef.current &&
        !isSpeakingRef.current
      ) {
        startHandsFreeTurnRef.current();
      }
    }, delayMs);
  }, []);

  const startHandsFreeListeningTurn = useCallback(() => {
    if (
      !voiceSessionActiveRef.current ||
      isMicMutedRef.current ||
      isStreamingRef.current ||
      isSpeakingRef.current
    ) {
      return;
    }

    setError(null);
    speechFinalSubmittedRef.current = false;
    liveUserTranscriptRef.current = '';
    setLiveUserTranscript('');

    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRec) {
      voiceSessionActiveRef.current = false;
      setIsHandsFreeActive(false);
      setIsFallbackVoice(false);
      setTransportState('IDLE');
      setError(
        'Browser SpeechRecognition is unavailable. Use Chrome, Edge, or Safari — or configure RAVION Live Voice for real-time voice.'
      );
      return;
    }

    try {
      stopMicCaptureOnly();

      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      const dispatchSpokenTurn = (transcript: string) => {
        const submitted = transcript.trim();
        if (!submitted || speechFinalSubmittedRef.current) return;
        speechFinalSubmittedRef.current = true;
        if (silenceDebounceTimerRef.current) {
          clearTimeout(silenceDebounceTimerRef.current);
          silenceDebounceTimerRef.current = null;
        }
        stopMicCaptureOnly();
        liveUserTranscriptRef.current = '';
        setLiveUserTranscript('');
        void onSubmitFallbackRef.current(submitted);
      };

      rec.onstart = () => {
        if (!voiceSessionActiveRef.current) return;
        setIsListening(true);
        vionEngine.onVoiceListening();
      };

      rec.onspeechstart = () => {
        if (!voiceSessionActiveRef.current) return;
        liveClientRef.current?.clearPlaybackQueue();
        cancelCompanionSpeech();
        if (isSpeakingRef.current) {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
        }
      };

      rec.onresult = (event: any) => {
        if (!voiceSessionActiveRef.current || speechFinalSubmittedRef.current) return;

        liveClientRef.current?.clearPlaybackQueue();
        cancelCompanionSpeech();
        if (isSpeakingRef.current) {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
        }

        const { combinedText } = extractSpeechTranscript(event.results);
        if (combinedText) {
          liveUserTranscriptRef.current = combinedText;
          setLiveUserTranscript(combinedText);

          if (silenceDebounceTimerRef.current) {
            clearTimeout(silenceDebounceTimerRef.current);
          }
          silenceDebounceTimerRef.current = setTimeout(() => {
            if (
              voiceSessionActiveRef.current &&
              !speechFinalSubmittedRef.current &&
              liveUserTranscriptRef.current.trim()
            ) {
              dispatchSpokenTurn(liveUserTranscriptRef.current);
            }
          }, SPEECH_PAUSE_DEBOUNCE_MS);
        }
      };

      rec.onerror = (event: any) => {
        const code = String(event?.error || '');
        if (code === 'aborted' || code === 'no-speech' || code === 'network') {
          if (
            voiceSessionActiveRef.current &&
            !isMicMutedRef.current &&
            !isStreamingRef.current &&
            !isSpeakingRef.current &&
            !speechFinalSubmittedRef.current
          ) {
            scheduleFallbackRecognitionRestart(ONEND_RESTART_DELAY_MS);
          }
          return;
        }

        stopMicCaptureOnly();
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          voiceSessionActiveRef.current = false;
          setIsHandsFreeActive(false);
          setIsFallbackVoice(false);
          setTransportState('IDLE');
          setError(
            describeMediaPermissionError({ name: 'NotAllowedError', message: code }, 'microphone')
          );
          vionEngine.setState('IDLE');
          return;
        }
        if (code === 'audio-capture') {
          voiceSessionActiveRef.current = false;
          setIsHandsFreeActive(false);
          setIsFallbackVoice(false);
          setTransportState('IDLE');
          setError(describeMediaPermissionError({ name: 'NotFoundError' }, 'microphone'));
          vionEngine.setState('IDLE');
          return;
        }
        setError(`Voice capture paused (${code || 'unknown error'}).`);
      };

      rec.onend = () => {
        speechRecRef.current = null;
        if (silenceDebounceTimerRef.current) {
          clearTimeout(silenceDebounceTimerRef.current);
          silenceDebounceTimerRef.current = null;
        }
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }
        if (audioCtxRef.current) {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
        }
        setIsListening(false);

        const buffered = liveUserTranscriptRef.current.trim();
        if (buffered && !speechFinalSubmittedRef.current && voiceSessionActiveRef.current) {
          dispatchSpokenTurn(buffered);
          return;
        }

        if (
          voiceSessionActiveRef.current &&
          !isMicMutedRef.current &&
          !isStreamingRef.current &&
          !isSpeakingRef.current
        ) {
          scheduleFallbackRecognitionRestart(ONEND_RESTART_DELAY_MS);
        } else if (!isStreamingRef.current && !isSpeakingRef.current) {
          vionEngine.onVoiceListeningEnd();
        }
      };

      speechRecRef.current = rec;
      rec.start();

      // Desktop-only best-effort Web Audio AnalyserNode for waveform visualization
      if (!isAndroidOrMobileBrowser() && navigator.mediaDevices?.getUserMedia) {
        navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((stream) => {
            if (!voiceSessionActiveRef.current || !speechRecRef.current) {
              stream.getTracks().forEach((t) => t.stop());
              return;
            }
            micStreamRef.current = stream;
            const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            const source = ctx.createMediaStreamSource(stream);
            source.connect(analyser);
            audioCtxRef.current = ctx;

            const bins = new Uint8Array(analyser.frequencyBinCount);
            const tick = () => {
              if (!audioCtxRef.current) return;
              analyser.getByteFrequencyData(bins);
              const half = Math.floor(EQ_BAR_COUNT / 2);
              const nextBars: number[] = new Array(EQ_BAR_COUNT).fill(0.1);
              for (let i = 0; i < half; i++) {
                const binIdx = Math.min(
                  bins.length - 1,
                  Math.floor((i / half) * (bins.length * 0.65))
                );
                const norm = Math.max(0.12, Math.min(1, bins[binIdx] / 210));
                nextBars[half - 1 - i] = norm;
                nextBars[half + i] = norm;
              }
              setEqLevels(nextBars);
              animFrameRef.current = requestAnimationFrame(tick);
            };
            tick();
          })
          .catch(() => {
            // Optional visualizer; SpeechRecognition remains active
          });
      }
    } catch (err) {
      stopSession();
      setError(describeMediaPermissionError(err, 'microphone'));
    }
  }, [scheduleFallbackRecognitionRestart, stopMicCaptureOnly, stopSession]);

  useEffect(() => {
    startHandsFreeTurnRef.current = startHandsFreeListeningTurn;
  }, [startHandsFreeListeningTurn]);

  const startGeminiLiveSession = useCallback(() => {
    setError(null);
    setIsFallbackVoice(false);
    setIsMicMuted(false);
    isMicMutedRef.current = false;
    liveUserTranscriptRef.current = '';
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
    setLastVoiceReply('');
    voiceSessionActiveRef.current = true;
    setIsHandsFreeActive(true);

    const client = new LiveVoiceClient({
      onStateChange: (nextState) => {
        setTransportState(nextState);
        if (nextState === 'LISTENING') {
          setIsListening(true);
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          vionEngine.onVoiceListening();
        } else if (nextState === 'SPEAKING') {
          setIsSpeaking(true);
          isSpeakingRef.current = true;
          vionEngine.onSpeechStart();
        } else if (nextState === 'IDLE') {
          setIsListening(false);
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          vionEngine.setState('IDLE');
        }
      },
      onModelInfo: (info) => {
        setLiveModel(info.model);
        if (cameraActiveRef.current && cameraVideoRef.current) {
          client.startCameraFrames(cameraVideoRef.current, LIVE_VIDEO_FRAME_INTERVAL_MS);
        }
      },
      onInputTranscript: (text) => {
        if (isSpeakingRef.current) {
          liveClientRef.current?.clearPlaybackQueue();
          isSpeakingRef.current = false;
          setIsSpeaking(false);
        }
        cancelCompanionSpeech();
        liveUserTranscriptRef.current = text;
        setLiveUserTranscript(text);
      },
      onOutputTranscript: (text) => {
        setLiveAssistantTranscript(text);
        setLastVoiceReply(text);
      },
      onTurnSaved: (saved) => {
        if (saved.role === 'user') {
          liveUserTranscriptRef.current = '';
          setLiveUserTranscript('');
        } else {
          setLiveAssistantTranscript('');
          setLastVoiceReply(saved.text);
        }
        onTurnSavedRef.current(saved);
      },
      onTurnComplete: () => {
        liveUserTranscriptRef.current = '';
        setLiveUserTranscript('');
        setLiveAssistantTranscript('');
      },
      onVisualizerLevels: (levels) => {
        setEqLevels(levels);
      },
      onFallbackRequired: (reason) => {
        if (!voiceSessionActiveRef.current) return;
        if (liveClientRef.current) {
          liveClientRef.current.stop();
          liveClientRef.current = null;
        }
        setTransportState('FALLBACK_VOICE');
        setIsFallbackVoice(true);
        setError(sanitizeUserFacingModelText(reason));
        startHandsFreeTurnRef.current();
      },
      onError: (msg, code) => {
        setError(sanitizeUserFacingModelText(msg));
        if (
          code === 'NotAllowedError' ||
          code === 'PermissionDeniedError' ||
          code === 'UNAUTHORIZED'
        ) {
          voiceSessionActiveRef.current = false;
          setIsHandsFreeActive(false);
          setTransportState('IDLE');
        }
      },
    });

    liveClientRef.current = client;

    void client.start({
      persona: personaRef.current,
      voiceName: personaRef.current === 'female' ? 'Zephyr' : 'Charon',
      companionName: resolveCompanionDisplayName(
        personaRef.current,
        companionNameOverrideRef.current
      ),
      sessionId,
      locationLabel,
      outputVolume: effectiveVolumeRef.current / 100,
      barCount: EQ_BAR_COUNT,
    });
  }, [locationLabel, sessionId]);

  const toggleMicMute = useCallback(() => {
    const nextMuted = !isMicMutedRef.current;
    isMicMutedRef.current = nextMuted;
    setIsMicMuted(nextMuted);

    if (liveClientRef.current?.isActive()) {
      liveClientRef.current.setMicMuted(nextMuted);
      return;
    }

    if (voiceSessionActiveRef.current) {
      if (nextMuted) {
        stopMicCaptureOnly();
      } else if (!isStreamingRef.current && !isSpeakingRef.current) {
        startHandsFreeTurnRef.current();
      }
    }
  }, [stopMicCaptureOnly]);

  const toggleOutputMute = useCallback(() => {
    setIsOutputMuted((prev) => {
      const next = !prev;
      if (next && (voiceSessionActiveRef.current || isSpeakingRef.current)) {
        cancelCompanionSpeech();
      }
      return next;
    });
  }, []);

  const switchPersona = useCallback(
    (nextPersona: VionPersona, nextCompanionName?: string) => {
      personaRef.current = nextPersona;
      if (nextCompanionName !== undefined) {
        companionNameOverrideRef.current = nextCompanionName;
      }
      const nextVoice = nextPersona === 'female' ? 'Zephyr' : 'Charon';
      const resolvedName = resolveCompanionDisplayName(nextPersona, nextCompanionName);
      if (liveClientRef.current?.isActive()) {
        liveClientRef.current.switchPersona(nextPersona, nextVoice, resolvedName);
      }
    },
    []
  );

  const interruptPlayback = useCallback(() => {
    liveClientRef.current?.clearPlaybackQueue();
    cancelCompanionSpeech();
    if (isSpeakingRef.current) {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
    }
  }, []);

  const speakFallbackReply = useCallback(
    (replyText: string, rearmHandsFreeAfterSpeech: boolean = true) => {
      const cleaned = replyText.trim();
      if (!cleaned) return;

      setLastVoiceReply(cleaned);
      setError(null);
      stopMicCaptureOnly();

      const scheduleRearmAfterSpeech = () => {
        if (rearmHandsFreeAfterSpeech && voiceSessionActiveRef.current && !isMicMutedRef.current) {
          if (autoRearmTimerRef.current) clearTimeout(autoRearmTimerRef.current);
          autoRearmTimerRef.current = setTimeout(() => {
            if (
              voiceSessionActiveRef.current &&
              !isMicMutedRef.current &&
              !isStreamingRef.current &&
              !isSpeakingRef.current
            ) {
              startHandsFreeTurnRef.current();
            }
          }, POST_SPEECH_RESTART_DELAY_MS);
        }
      };

      if (effectiveVolumeRef.current <= 0) {
        scheduleRearmAfterSpeech();
        return;
      }

      const started = speakWithPersona({
        text: cleaned,
        persona: personaRef.current,
        rate: 1.0,
        volume: effectiveVolumeRef.current / 100,
        onStart: () => {
          isSpeakingRef.current = true;
          setIsSpeaking(true);
          vionEngine.onSpeechStart();
        },
        onEnd: () => {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          vionEngine.onSpeechEnd();
          scheduleRearmAfterSpeech();
        },
      });

      if (!started) {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        scheduleRearmAfterSpeech();
      }
    },
    [stopMicCaptureOnly]
  );

  const handleFallbackError = useCallback(
    (errorMessage: string, rearmHandsFreeAfterError: boolean = true) => {
      setError(errorMessage);
      if (rearmHandsFreeAfterError && voiceSessionActiveRef.current && !isMicMutedRef.current) {
        if (autoRearmTimerRef.current) clearTimeout(autoRearmTimerRef.current);
        autoRearmTimerRef.current = setTimeout(() => {
          if (
            voiceSessionActiveRef.current &&
            !isMicMutedRef.current &&
            !isStreamingRef.current &&
            !isSpeakingRef.current
          ) {
            startHandsFreeTurnRef.current();
          }
        }, 1000);
      }
    },
    []
  );

  const syncCameraVideoElement = useCallback(
    (videoEl: HTMLVideoElement | null, active: boolean) => {
      cameraVideoRef.current = videoEl;
      cameraActiveRef.current = active;
      if (active && videoEl && liveClientRef.current?.isActive()) {
        liveClientRef.current.startCameraFrames(videoEl, LIVE_VIDEO_FRAME_INTERVAL_MS);
      } else {
        liveClientRef.current?.stopCameraFrames();
      }
    },
    []
  );

  // Direct onClick handler for all inline mic buttons (Home Smart Listening, Live Chat card, Hero bar, Chat composer)
  const toggleVoiceSession = useCallback(() => {
    // 1. Prime Chrome/Android SpeechSynthesis synchronously inside user gesture before any await
    unlockSpeechSynthesis();
    setError(null);

    if (isOutputMuted) {
      setIsOutputMuted(false);
      effectiveVolumeRef.current = outputVolume > 0 ? outputVolume : 70;
      liveClientRef.current?.setOutputVolume(effectiveVolumeRef.current / 100);
    }

    // Active Gemini Live call: barge-in if speaking, unmute if muted, or stop
    if (liveClientRef.current?.isActive()) {
      if (transportState === 'SPEAKING') {
        liveClientRef.current.clearPlaybackQueue();
        return;
      }
      if (isMicMutedRef.current) {
        isMicMutedRef.current = false;
        setIsMicMuted(false);
        liveClientRef.current.setMicMuted(false);
      } else {
        stopSession();
      }
      return;
    }

    if (isStreamingRef.current && voiceSessionActiveRef.current) return;

    // Fallback barge-in if companion is currently speaking
    if (voiceSessionActiveRef.current && isSpeakingRef.current) {
      cancelCompanionSpeech();
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      if (isMicMutedRef.current) {
        isMicMutedRef.current = false;
        setIsMicMuted(false);
      }
      startHandsFreeListeningTurn();
      return;
    }

    // Fallback unmute if muted
    if (voiceSessionActiveRef.current && isMicMutedRef.current) {
      isMicMutedRef.current = false;
      setIsMicMuted(false);
      startHandsFreeListeningTurn();
      return;
    }

    // Fallback: if already active & listening, flush buffered speech or stop cleanly
    if (voiceSessionActiveRef.current && isListening) {
      const buffered = liveUserTranscriptRef.current.trim();
      if (buffered && !speechFinalSubmittedRef.current) {
        speechFinalSubmittedRef.current = true;
        stopMicCaptureOnly();
        liveUserTranscriptRef.current = '';
        setLiveUserTranscript('');
        void onSubmitFallbackRef.current(buffered);
      } else {
        stopSession();
      }
      return;
    }

    // Start fresh live voice session
    if (autoRearmTimerRef.current) {
      clearTimeout(autoRearmTimerRef.current);
      autoRearmTimerRef.current = null;
    }
    if (geminiConfigured && selectedProvider !== 'ollama') {
      startGeminiLiveSession();
    } else {
      voiceSessionActiveRef.current = true;
      isMicMutedRef.current = false;
      setIsMicMuted(false);
      setIsHandsFreeActive(true);
      setIsFallbackVoice(true);
      setTransportState('FALLBACK_VOICE');
      startHandsFreeListeningTurn();
    }
  }, [
    geminiConfigured,
    isListening,
    isOutputMuted,
    outputVolume,
    selectedProvider,
    startGeminiLiveSession,
    startHandsFreeListeningTurn,
    stopMicCaptureOnly,
    stopSession,
    transportState,
  ]);

  const effectiveVolume = isOutputMuted ? 0 : outputVolume;
  const isGeminiLiveActive =
    transportState === 'CONNECTING' ||
    transportState === 'LISTENING' ||
    transportState === 'SPEAKING';

  const status = resolveInlineVoiceStatus({
    transportState,
    isFallbackVoice,
    isHandsFreeActive,
    isListening,
    isSpeaking,
    isStreamingReply,
    isMicMuted,
    effectiveVolume,
  });

  const isActive =
    isGeminiLiveActive || isHandsFreeActive || isListening || isSpeaking;

  return {
    transportState,
    status,
    isActive,
    isGeminiLiveActive,
    isFallbackVoice,
    isListening,
    isSpeaking,
    isMicMuted,
    isOutputMuted,
    outputVolume,
    liveModel,
    liveUserTranscript,
    liveAssistantTranscript,
    lastVoiceReply,
    error,
    eqLevels,
    toggleVoiceSession,
    stopSession,
    toggleMicMute,
    toggleOutputMute,
    switchPersona,
    interruptPlayback,
    speakFallbackReply,
    handleFallbackError,
    syncCameraVideoElement,
  };
}
