/**
 * RAVION Companion Speech Utility
 * Shared Web Speech Synthesis helper matching active RIVO (male) / RIVA (female) personas,
 * with user-gesture audio unlock, voiceschanged timeout fallback, sentence chunking (~180 chars)
 * to prevent Chrome network voice cutoffs, safe rate clamping (0.9–1.15), natural RAVION
 * ("Ray-vee-on") pronunciation, safety-timeout recovery if Android Chrome skips onend,
 * and clean interruption support.
 */

export type CompanionPersonaId = 'male' | 'female';

export interface SpeakWithPersonaOptions {
  text: string;
  persona: CompanionPersonaId;
  rate?: number;
  volume?: number;
  voiceHint?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (errorMessage: string) => void;
}

export const MIN_SAFE_SPEECH_RATE = 0.9;
export const MAX_SAFE_SPEECH_RATE = 1.15;
export const DEFAULT_SPEECH_CHUNK_MAX_CHARS = 180;
export const VOICES_LOAD_TIMEOUT_MS = 600;
export const SPEECH_PAUSE_DEBOUNCE_MS = 850;

export interface ExtractedSpeechTranscript {
  finalText: string;
  interimText: string;
  combinedText: string;
  hasFinal: boolean;
}

/**
 * Reads both interim and final SpeechRecognitionResult items safely across desktop and Android Chrome
 * (where `isFinal` can be delayed or segments can overlap across result indices).
 */
export function extractSpeechTranscript(
  results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }> | null | undefined
): ExtractedSpeechTranscript {
  if (!results || typeof results.length !== 'number' || results.length === 0) {
    return { finalText: '', interimText: '', combinedText: '', hasFinal: false };
  }

  const finalSegments: string[] = [];
  const interimSegments: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const item = results[i];
    const raw = String(item?.[0]?.transcript || '').replace(/\s+/g, ' ').trim();
    if (!raw) continue;

    if (item?.isFinal) {
      // Avoid Android Chrome duplicating identical consecutive finalized segments
      if (finalSegments[finalSegments.length - 1]?.toLowerCase() !== raw.toLowerCase()) {
        finalSegments.push(raw);
      }
    } else {
      interimSegments.push(raw);
    }
  }

  const finalText = finalSegments.join(' ').trim();
  const interimText = interimSegments.join(' ').trim();

  let combinedText = finalText;
  if (interimText) {
    if (!finalText) {
      combinedText = interimText;
    } else if (finalText.toLowerCase().endsWith(interimText.toLowerCase())) {
      combinedText = finalText;
    } else if (interimText.toLowerCase().startsWith(finalText.toLowerCase())) {
      combinedText = interimText;
    } else {
      combinedText = `${finalText} ${interimText}`.trim();
    }
  }

  return {
    finalText,
    interimText,
    combinedText: combinedText.replace(/\s+/g, ' ').trim(),
    hasFinal: finalSegments.length > 0,
  };
}

let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesListenerBound = false;
let activeSpeechSessionId = 0;
let activeSafetyTimers: ReturnType<typeof setTimeout>[] = [];
let activeVoicesCleanup: (() => void) | null = null;

function clearActiveSpeechTimers(): void {
  for (const timer of activeSafetyTimers) {
    clearTimeout(timer);
  }
  activeSafetyTimers = [];
  if (activeVoicesCleanup) {
    activeVoicesCleanup();
    activeVoicesCleanup = null;
  }
}

function refreshVoicesCache(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    cachedVoices = voices;
  }
  if (!voicesListenerBound) {
    voicesListenerBound = true;
    try {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        const updated = window.speechSynthesis.getVoices();
        if (updated.length > 0) {
          cachedVoices = updated;
        }
      });
    } catch {
      // Fallback for older browsers using onvoiceschanged
      window.speechSynthesis.onvoiceschanged = () => {
        const updated = window.speechSynthesis.getVoices();
        if (updated.length > 0) {
          cachedVoices = updated;
        }
      };
    }
  }
  return cachedVoices.length > 0 ? cachedVoices : voices;
}

/**
 * Clamps speech rate strictly into the reliable Chrome/Android range [0.9, 1.15].
 */
export function clampSpeechRate(rate: number = 1.0): number {
  if (!Number.isFinite(rate)) return 1.0;
  return Math.min(MAX_SAFE_SPEECH_RATE, Math.max(MIN_SAFE_SPEECH_RATE, rate));
}

/**
 * Must be invoked synchronously inside a direct user click/tap handler (before any `await`)
 * so Android and desktop Chrome unlock SpeechSynthesis playback for subsequent async AI replies.
 */
export function unlockSpeechSynthesis(): boolean {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const silentPrimer = new SpeechSynthesisUtterance(' ');
    silentPrimer.volume = 0;
    silentPrimer.rate = 1.0;
    silentPrimer.lang = 'en-US';
    window.speechSynthesis.speak(silentPrimer);
    refreshVoicesCache();
    return true;
  } catch {
    return false;
  }
}

/**
 * Waits once for `voiceschanged` up to `timeoutMs` (600ms) when getVoices() is initially empty,
 * then resolves with whatever voices are available (or [] so the browser default OS voice is used).
 */
function waitForVoicesOnce(
  sessionId: number,
  timeoutMs: number = VOICES_LOAD_TIMEOUT_MS
): Promise<SpeechSynthesisVoice[]> {
  const existing = refreshVoicesCache();
  if (existing.length > 0 || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve(existing);
  }

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
      } catch {
        // Ignore browsers without removeEventListener on speechSynthesis
      }
      if (activeVoicesCleanup === cleanup) {
        activeVoicesCleanup = null;
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (sessionId !== activeSpeechSessionId) {
        resolve([]);
        return;
      }
      resolve(refreshVoicesCache());
    };

    const handleVoicesChanged = () => {
      const loaded = window.speechSynthesis.getVoices();
      if (loaded.length > 0) {
        cachedVoices = loaded;
        finish();
      }
    };

    activeVoicesCleanup = cleanup;
    try {
      window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
    } catch {
      // Ignore if addEventListener is unavailable; timeout will still resolve cleanly
    }

    timer = setTimeout(finish, timeoutMs);
    activeSafetyTimers.push(timer);
  });
}

/**
 * Strips markdown formatting, code fences, URLs, and excess whitespace so TTS sounds natural.
 */
export function stripMarkdownForSpeech(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formats spoken audio text for natural TTS pronunciation without altering visible chat text.
 * Replaces standalone "RAVION" with "Ray-vee-on".
 */
export function formatTextForSpeechPronunciation(text: string): string {
  return text.replace(/\bRAVION\b/gi, 'Ray-vee-on');
}

/**
 * Splits spoken text longer than `maxChunkChars` (~180 chars) along sentence boundaries
 * (falling back to clause or word boundaries for extra-long sentences) so Chrome network
 * voices never stall or cut off mid-reply.
 */
export function splitSpeechChunks(
  text: string,
  maxChunkChars: number = DEFAULT_SPEECH_CHUNK_MAX_CHARS
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChunkChars) return [normalized];

  // Extract sentences keeping their punctuation intact
  const sentenceMatches = normalized.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g);
  const sentences = (sentenceMatches || [normalized])
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const pushOversizedSentence = (sentence: string) => {
    // First try clause boundaries (, ; : — -)
    const clauses = sentence
      .split(/(?<=[,;:\u2014])\s+|\s+-\s+/)
      .map((part) => part.trim())
      .filter(Boolean);

    let buffer = '';
    for (const clause of clauses) {
      if (clause.length > maxChunkChars) {
        if (buffer) {
          chunks.push(buffer);
          buffer = '';
        }
        // Fallback: split cleanly on word boundaries
        const words = clause.split(/\s+/);
        let wordBuf = '';
        for (const word of words) {
          if (!wordBuf) {
            wordBuf = word;
          } else if (wordBuf.length + 1 + word.length <= maxChunkChars) {
            wordBuf = `${wordBuf} ${word}`;
          } else {
            chunks.push(wordBuf);
            wordBuf = word;
          }
        }
        if (wordBuf) chunks.push(wordBuf);
      } else if (!buffer) {
        buffer = clause;
      } else if (buffer.length + 1 + clause.length <= maxChunkChars) {
        buffer = `${buffer} ${clause}`;
      } else {
        chunks.push(buffer);
        buffer = clause;
      }
    }
    if (buffer) {
      chunks.push(buffer);
    }
  };

  for (const sentence of sentences) {
    if (sentence.length > maxChunkChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushOversizedSentence(sentence);
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChunkChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

const MALE_VOICE_KEYWORDS = [
  'daniel',
  'david',
  'alex',
  'aaron',
  'arthur',
  'mark',
  'george',
  'james',
  'guy',
  'ryan',
  'christopher',
  'eric',
  'matthew',
  'male',
  'uk english male',
  'google us english',
];

const FEMALE_VOICE_KEYWORDS = [
  'samantha',
  'zira',
  'aria',
  'jenny',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'susan',
  'sara',
  'ava',
  'allison',
  'female',
  'uk english female',
  'google uk english female',
];

export function pickPersonaVoice(
  persona: CompanionPersonaId,
  voiceHint?: string,
  voicesOverride?: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  const voices = voicesOverride && voicesOverride.length > 0 ? voicesOverride : refreshVoicesCache();
  if (!voices.length) return null;

  const englishVoices = voices.filter((v) => v.lang?.toLowerCase().startsWith('en'));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  if (voiceHint) {
    const normalizedHint = voiceHint.toLowerCase();
    const directMatch = pool.find((v) => v.name.toLowerCase().includes(normalizedHint));
    if (directMatch) return directMatch;
  }

  const preferredKeywords = persona === 'female' ? FEMALE_VOICE_KEYWORDS : MALE_VOICE_KEYWORDS;
  for (const keyword of preferredKeywords) {
    const found = pool.find((v) => v.name.toLowerCase().includes(keyword));
    if (found) return found;
  }

  // Fallback: prefer a distinct voice index per persona if multiple English voices exist
  if (persona === 'female' && pool.length > 1) {
    return pool[1];
  }
  return pool[0] || null;
}

export function cancelCompanionSpeech(): void {
  activeSpeechSessionId += 1;
  clearActiveSpeechTimers();
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech cancellation edge errors
  }
}

export function speakWithPersona(options: SpeakWithPersonaOptions): boolean {
  const { text, persona, rate = 1.0, volume = 1.0, voiceHint, onStart, onEnd, onError } = options;

  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    onEnd?.();
    return false;
  }

  const cleanText = formatTextForSpeechPronunciation(stripMarkdownForSpeech(text));
  const chunks = splitSpeechChunks(cleanText.slice(0, 1800), DEFAULT_SPEECH_CHUNK_MAX_CHARS);
  if (chunks.length === 0) {
    onEnd?.();
    return false;
  }

  // Invalidate any previous speech session and cancel active synthesis cleanly
  const sessionId = ++activeSpeechSessionId;
  clearActiveSpeechTimers();

  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }

  const safeRate = clampSpeechRate(rate);
  const safeVolume = Math.min(1, Math.max(0, volume));
  const safePitch = persona === 'female' ? 1.06 : 0.94;

  let started = false;
  let finished = false;

  const notifyStartOnce = () => {
    if (started || sessionId !== activeSpeechSessionId) return;
    started = true;
    onStart?.();
  };

  const finishOnce = () => {
    if (finished) return;
    finished = true;
    if (sessionId === activeSpeechSessionId) {
      clearActiveSpeechTimers();
    }
    onEnd?.();
  };

  const speakChunksSequentially = (voices: SpeechSynthesisVoice[]) => {
    if (sessionId !== activeSpeechSessionId) return;

    const selectedVoice = pickPersonaVoice(persona, voiceHint, voices);
    let chunkIndex = 0;

    const speakNextChunk = () => {
      if (sessionId !== activeSpeechSessionId || finished) return;
      if (chunkIndex >= chunks.length) {
        finishOnce();
        return;
      }

      const chunkText = chunks[chunkIndex];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.rate = safeRate;
      utterance.volume = safeVolume;
      utterance.pitch = safePitch;

      if (selectedVoice) {
        utterance.voice = selectedVoice;
        utterance.lang = selectedVoice.lang || 'en-US';
      } else {
        // Default OS voice fallback when getVoices() returned empty
        utterance.lang = 'en-US';
      }

      let chunkSettled = false;
      let chunkSafetyTimer: ReturnType<typeof setTimeout> | null = null;
      let chunkHardCapTimer: ReturnType<typeof setTimeout> | null = null;

      const clearChunkTimers = () => {
        if (chunkSafetyTimer) {
          clearTimeout(chunkSafetyTimer);
          chunkSafetyTimer = null;
        }
        if (chunkHardCapTimer) {
          clearTimeout(chunkHardCapTimer);
          chunkHardCapTimer = null;
        }
      };

      const advanceChunk = () => {
        if (chunkSettled) return;
        chunkSettled = true;
        clearChunkTimers();
        if (sessionId !== activeSpeechSessionId) return;
        chunkIndex += 1;
        if (chunkIndex < chunks.length) {
          speakNextChunk();
        } else {
          finishOnce();
        }
      };

      utterance.onstart = () => {
        if (sessionId !== activeSpeechSessionId) return;
        notifyStartOnce();
      };

      utterance.onend = () => {
        advanceChunk();
      };

      utterance.onerror = (event) => {
        if (sessionId !== activeSpeechSessionId) return;
        // 'interrupted' and 'canceled' happen intentionally on Stop or Barge-in
        if (event.error === 'interrupted' || event.error === 'canceled') {
          chunkSettled = true;
          clearChunkTimers();
          return;
        }
        onError?.(`Voice playback error: ${event.error}`);
        advanceChunk();
      };

      // Safety fallback in case Android Chrome skips `onend` for an utterance
      const estimatedMs = Math.max(
        3500,
        Math.min(18000, Math.round((chunkText.length / (11 * safeRate)) * 1000) + 3000)
      );

      chunkSafetyTimer = setTimeout(() => {
        if (chunkSettled || sessionId !== activeSpeechSessionId) return;
        // If synth already stopped speaking without firing onend, advance immediately
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          advanceChunk();
        } else {
          // Hard cap in case Android Chrome freezes in speaking=true state
          chunkHardCapTimer = setTimeout(() => {
            if (chunkSettled || sessionId !== activeSpeechSessionId) return;
            try {
              window.speechSynthesis.cancel();
            } catch {
              // Ignore
            }
            advanceChunk();
          }, 5000);
          activeSafetyTimers.push(chunkHardCapTimer);
        }
      }, estimatedMs);
      activeSafetyTimers.push(chunkSafetyTimer);

      try {
        notifyStartOnce();
        window.speechSynthesis.speak(utterance);
        // Chrome desktop/Android occasionally starts paused after cancel()
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch (err: any) {
        clearChunkTimers();
        onError?.(err?.message || 'Speech synthesis unavailable in this browser.');
        finishOnce();
      }
    };

    speakNextChunk();
  };

  // If voices are already loaded, speak immediately; otherwise wait once for voiceschanged (max 600ms)
  const immediateVoices = refreshVoicesCache();
  if (immediateVoices.length > 0) {
    speakChunksSequentially(immediateVoices);
  } else {
    waitForVoicesOnce(sessionId, VOICES_LOAD_TIMEOUT_MS).then((loadedVoices) => {
      speakChunksSequentially(loadedVoices);
    });
  }

  return true;
}

export function describeMediaPermissionError(
  err: unknown,
  feature: 'microphone' | 'camera' | 'location'
): string {
  const name = (err as { name?: string })?.name || '';
  const message = (err as { message?: string })?.message || '';
  const combined = `${name} ${message}`.toLowerCase();

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    combined.includes('permission') ||
    combined.includes('denied') ||
    combined.includes('not-allowed') ||
    combined.includes('service-not-allowed')
  ) {
    return `${feature === 'microphone' ? 'Microphone' : feature === 'camera' ? 'Camera' : 'Location'} access was blocked. Allow ${feature} permissions in your browser settings — or open RAVION in a standalone tab if this preview iframe restricts ${feature} access.`;
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `No ${feature} device was detected on this system.`;
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `Your ${feature} appears to be in use by another application.`;
  }

  if (name === 'SecurityError' || combined.includes('secure context')) {
    return `${feature === 'microphone' ? 'Microphone' : feature === 'camera' ? 'Camera' : 'Location'} access requires HTTPS or localhost.`;
  }

  return message || `Unable to access ${feature} in this browser environment.`;
}
