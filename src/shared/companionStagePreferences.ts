/**
 * Companion Stage Preferences & State Mapping
 *
 * Optional presentation layer alongside `AppearancePreferences` and
 * `EditorialMoodPaletteId`. Keeps existing `AppearancePreferences` contracts
 * untouched so all baseline unit tests continue to pass verbatim.
 */
import { EditorialMoodPaletteId } from './editorialMoodPalettes.ts';
import { VionState } from '../packages/vion/types.ts';

export type CompanionStageMode = 'expressive-3d' | 'classic-portrait';

export type CompanionStageState =
  | 'STANDBY'
  | 'LISTENING'
  | 'SPEAKING'
  | 'THINKING'
  | 'CAPTURED'
  | 'PAUSED';

export const COMPANION_STAGE_STATES: ReadonlyArray<CompanionStageState> = [
  'STANDBY',
  'LISTENING',
  'SPEAKING',
  'THINKING',
  'CAPTURED',
  'PAUSED',
];

export interface CompanionStageStateMeta {
  state: CompanionStageState;
  label: string;
  cue: string;
  auraIntensity: number;
  ringSpeedMultiplier: number;
}

export const COMPANION_STAGE_STATE_META: Record<CompanionStageState, CompanionStageStateMeta> = {
  STANDBY: {
    state: 'STANDBY',
    label: 'Standby',
    cue: 'Calm breathing & ambient gaze',
    auraIntensity: 0.42,
    ringSpeedMultiplier: 1.0,
  },
  LISTENING: {
    state: 'LISTENING',
    label: 'Listening',
    cue: 'Attentive lean, raised brows & pulse rings',
    auraIntensity: 0.85,
    ringSpeedMultiplier: 1.9,
  },
  SPEAKING: {
    state: 'SPEAKING',
    label: 'Speaking',
    cue: 'Lip-sync cadence & expressive gestures',
    auraIntensity: 0.92,
    ringSpeedMultiplier: 1.65,
  },
  THINKING: {
    state: 'THINKING',
    label: 'Thinking',
    cue: 'Upward gaze, tilted head & chin gesture',
    auraIntensity: 0.72,
    ringSpeedMultiplier: 1.35,
  },
  CAPTURED: {
    state: 'CAPTURED',
    label: 'Captured',
    cue: 'Affirmative nod, bright rim burst & smile',
    auraIntensity: 0.96,
    ringSpeedMultiplier: 2.1,
  },
  PAUSED: {
    state: 'PAUSED',
    label: 'Paused',
    cue: 'Relaxed posture & soft resting eyelids',
    auraIntensity: 0.25,
    ringSpeedMultiplier: 0.45,
  },
};

export interface StageMoodColors {
  canvas: string;
  primary: string;
  secondary: string;
  rim: string;
  primaryRgb: [number, number, number];
  secondaryRgb: [number, number, number];
  rimRgb: [number, number, number];
}

export const STAGE_MOOD_COLORS: Record<EditorialMoodPaletteId, StageMoodColors> = {
  'obsidian-default': {
    canvas: '#030712',
    primary: '#00E5FF',
    secondary: '#8B5CF6',
    rim: '#22D3EE',
    primaryRgb: [0.0, 0.898, 1.0],
    secondaryRgb: [0.545, 0.361, 0.965],
    rimRgb: [0.133, 0.827, 0.933],
  },
  'crimson-velvet': {
    canvas: '#090407',
    primary: '#FB7185',
    secondary: '#E11D48',
    rim: '#FDA4AF',
    primaryRgb: [0.984, 0.443, 0.522],
    secondaryRgb: [0.882, 0.114, 0.282],
    rimRgb: [0.992, 0.643, 0.686],
  },
  'amber-gold': {
    canvas: '#090603',
    primary: '#FBBF24',
    secondary: '#D97706',
    rim: '#FDE68A',
    primaryRgb: [0.984, 0.749, 0.141],
    secondaryRgb: [0.851, 0.467, 0.024],
    rimRgb: [0.992, 0.902, 0.541],
  },
  'violet-swirl': {
    canvas: '#06040c',
    primary: '#C084FC',
    secondary: '#EC4899',
    rim: '#D8B4FE',
    primaryRgb: [0.753, 0.518, 0.988],
    secondaryRgb: [0.925, 0.282, 0.6],
    rimRgb: [0.847, 0.706, 0.996],
  },
};

export function getStageMoodColors(mood: EditorialMoodPaletteId): StageMoodColors {
  return STAGE_MOOD_COLORS[mood] || STAGE_MOOD_COLORS['obsidian-default'];
}

export function resolveCompanionStageState(params: {
  vionState?: VionState;
  isListening?: boolean;
  isSpeaking?: boolean;
  isThinking?: boolean;
  isCaptured?: boolean;
  isPaused?: boolean;
}): CompanionStageState {
  if (params.isPaused) return 'PAUSED';
  if (params.isCaptured) return 'CAPTURED';
  if (params.isSpeaking) return 'SPEAKING';
  if (params.isListening) return 'LISTENING';
  if (params.isThinking) return 'THINKING';

  switch (params.vionState) {
    case 'LISTENING':
      return 'LISTENING';
    case 'SPEAKING':
      return 'SPEAKING';
    case 'THINKING':
    case 'PROCESSING':
    case 'EXECUTING':
    case 'FOCUSED':
      return 'THINKING';
    case 'SUCCESS':
    case 'HAPPY':
    case 'SURPRISED':
      return 'CAPTURED';
    case 'WARNING':
    case 'ERROR':
      return 'PAUSED';
    case 'IDLE':
    default:
      return 'STANDBY';
  }
}

export function detectWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { antialias: false, alpha: true }) ||
      canvas.getContext('webgl', { antialias: false, alpha: true }) ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

export const DEFAULT_COMPANION_STAGE_MODE: CompanionStageMode = 'expressive-3d';

const VALID_MODES = new Set<CompanionStageMode>(['expressive-3d', 'classic-portrait']);
const STAGE_MODE_CHANGE_EVENT = 'ravion-companion-stage-mode-change';

export function getCompanionStageStorageKey(userId?: string | null): string {
  const cleanId = (userId || 'global').trim() || 'global';
  return `ravion_companion_stage_${cleanId}`;
}

export function loadCompanionStageMode(userId?: string | null): CompanionStageMode {
  if (typeof window === 'undefined') return DEFAULT_COMPANION_STAGE_MODE;
  try {
    const raw =
      localStorage.getItem(getCompanionStageStorageKey(userId)) ||
      localStorage.getItem(getCompanionStageStorageKey('global'));
    if (raw && VALID_MODES.has(raw as CompanionStageMode)) {
      return raw as CompanionStageMode;
    }
    return DEFAULT_COMPANION_STAGE_MODE;
  } catch {
    return DEFAULT_COMPANION_STAGE_MODE;
  }
}

export function saveCompanionStageMode(
  mode: CompanionStageMode,
  userId?: string | null
): CompanionStageMode {
  const normalized = VALID_MODES.has(mode) ? mode : DEFAULT_COMPANION_STAGE_MODE;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getCompanionStageStorageKey(userId), normalized);
      if (userId) {
        localStorage.setItem(getCompanionStageStorageKey('global'), normalized);
      }
    } catch {
      // Ignore storage quota restrictions
    }
    window.dispatchEvent(
      new CustomEvent<CompanionStageMode>(STAGE_MODE_CHANGE_EVENT, { detail: normalized })
    );
  }
  return normalized;
}

export function subscribeCompanionStageMode(
  listener: (mode: CompanionStageMode) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const custom = event as CustomEvent<CompanionStageMode>;
    if (custom.detail && VALID_MODES.has(custom.detail)) {
      listener(custom.detail);
    }
  };
  window.addEventListener(STAGE_MODE_CHANGE_EVENT, handler);
  return () => window.removeEventListener(STAGE_MODE_CHANGE_EVENT, handler);
}
