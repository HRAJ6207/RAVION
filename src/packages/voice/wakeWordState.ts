/**
 * Smart Listening wake-word state helpers for RAVION (RIVO / RIVA).
 * Pure, framework-agnostic state resolution and permission fallback text
 * with strict white-label copy (zero third-party vendor or model names).
 */

export type WakeWordState = 'STANDBY' | 'LISTENING' | 'CAPTURED' | 'PAUSED';

export interface WakeWordStateInput {
  isActive: boolean;
  isMicMuted?: boolean;
  isOutputMuted?: boolean;
  isListening?: boolean;
  isFallbackVoice?: boolean;
  isSpeaking?: boolean;
  isStreaming?: boolean;
  isConnecting?: boolean;
  hasError?: boolean;
  capturedActive?: boolean;
}

export interface WakeWordStateMeta {
  state: WakeWordState;
  label: string;
  description: string;
  badgeClass: string;
  dotClass: string;
  showPulseRing: boolean;
}

export const WAKE_WORD_STATE_META: Record<WakeWordState, WakeWordStateMeta> = {
  STANDBY: {
    state: 'STANDBY',
    label: 'STANDBY',
    description: 'Ready for wake phrase',
    badgeClass: 'bg-white/[0.04] border-white/[0.10] text-white/60',
    dotClass: 'bg-white/40',
    showPulseRing: false,
  },
  LISTENING: {
    state: 'LISTENING',
    label: 'LISTENING',
    description: 'Hearing your voice',
    badgeClass: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200',
    dotClass: 'bg-emerald-400 animate-pulse',
    showPulseRing: true,
  },
  CAPTURED: {
    state: 'CAPTURED',
    label: 'CAPTURED',
    description: 'Wake phrase captured',
    badgeClass: 'bg-sky-500/15 border-sky-400/40 text-sky-200',
    dotClass: 'bg-sky-400 animate-pulse',
    showPulseRing: true,
  },
  PAUSED: {
    state: 'PAUSED',
    label: 'PAUSED',
    description: 'Microphone paused',
    badgeClass: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
    dotClass: 'bg-amber-400',
    showPulseRing: false,
  },
};

const EXTRA_WAKE_ALIASES = ['rivo', 'riva', 'ravion'];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Checks whether a spoken transcript contains a RAVION wake phrase
 * such as "Hey RIVO", "Hey RIVA", or "Hey RAVION" (case-insensitive,
 * tolerant of punctuation and extra whitespace).
 */
export function detectWakeWordPhrase(transcript: string, customWakeWord?: string): boolean {
  const normalized = (transcript || '').trim().toLowerCase();
  if (!normalized) return false;

  const candidates = new Set<string>();
  const trimmedCustom = (customWakeWord || '').trim().toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  if (trimmedCustom) {
    candidates.add(trimmedCustom);
    const stripped = trimmedCustom.replace(/^(hey|hi|ok|okay)\s+/i, '').trim();
    if (stripped) {
      candidates.add(`hey ${stripped}`);
      candidates.add(`ok ${stripped}`);
      candidates.add(`okay ${stripped}`);
      candidates.add(`hi ${stripped}`);
    }
  }

  for (const alias of EXTRA_WAKE_ALIASES) {
    candidates.add(`hey ${alias}`);
    candidates.add(`hi ${alias}`);
    candidates.add(`ok ${alias}`);
    candidates.add(`okay ${alias}`);
  }

  const cleanText = normalized.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const phrase of candidates) {
    const pattern = new RegExp(`(?:^|\\s)${escapeRegex(phrase)}(?:\\s|$)`, 'i');
    if (pattern.test(cleanText)) {
      return true;
    }
  }

  return false;
}

/**
 * Maps live voice session flags into the 4 crisp wake-word visual states:
 * STANDBY, LISTENING, CAPTURED, and PAUSED.
 */
export function resolveWakeWordState(input: WakeWordStateInput): WakeWordState {
  if (input.capturedActive && !input.isMicMuted && !input.hasError) {
    return 'CAPTURED';
  }

  if (input.hasError || (input.isActive && input.isMicMuted)) {
    return 'PAUSED';
  }

  if (!input.isActive) {
    return input.isMicMuted ? 'PAUSED' : 'STANDBY';
  }

  if (input.isListening || input.isFallbackVoice || input.isConnecting || input.isSpeaking || input.isStreaming) {
    return 'LISTENING';
  }

  if (input.isOutputMuted) {
    return 'PAUSED';
  }

  return 'LISTENING';
}

/**
 * Returns concise, white-labeled mic-permission or mobile-browser fallback
 * guidance when microphone capture is blocked, denied, or unavailable.
 */
export function getMicPermissionFallbackText(
  errorMessage?: string | null,
  isMobile = false,
): string | null {
  const raw = (errorMessage || '').trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  const isDenied =
    lower.includes('permission') ||
    lower.includes('denied') ||
    lower.includes('notallowed') ||
    lower.includes('blocked') ||
    lower.includes('refused');
  const isUnsupported =
    lower.includes('not supported') ||
    lower.includes('unsupported') ||
    lower.includes('unavailable') ||
    lower.includes('no microphone') ||
    lower.includes('notfound') ||
    lower.includes('getusermedia');

  if (isDenied) {
    return isMobile
      ? 'Microphone access is blocked. Allow microphone permission in your mobile browser site settings, or type your command below.'
      : 'Microphone access is blocked. Allow microphone permission in your browser site settings, or type your command below.';
  }

  if (isUnsupported) {
    return isMobile
      ? 'Voice wake listening is unavailable on this mobile browser. Tap the mic to retry or type your command below.'
      : 'Voice wake listening is unavailable in this browser. Check your microphone connection or type your command below.';
  }

  if (lower.includes('interrupt') || lower.includes('audio') || lower.includes('mic')) {
    return isMobile
      ? 'Microphone paused on this mobile device. Tap the mic to resume listening or type your command below.'
      : 'Microphone paused. Tap the mic to resume listening or type your command below.';
  }

  return null;
}
