/**
 * REVION VION Companion — Reactive State Controller (Phase 9C Honest State Engine)
 *
 * Manages VION's reactive visual and cognitive states, synchronizing
 * genuine platform events without false or fabricated statuses:
 * - LISTENING: Active only while microphone capture is genuinely active.
 * - SPEAKING: Active only while real speech audio output is playing.
 * - THINKING / PROCESSING / EXECUTING: Active only while the corresponding task is running.
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import { VionPersona, VionState, VION_STATE_CONFIGS, VionStateMeta } from './types.ts';

type StateListener = (state: VionState, meta: VionStateMeta, persona: VionPersona) => void;

export function getDefaultCompanionNameForPersona(persona: VionPersona): 'RIVO' | 'RIVA' {
  return persona === 'male' ? 'RIVO' : 'RIVA';
}

export function resolveCompanionDisplayName(
  persona: VionPersona,
  storedName?: string | null
): string {
  const trimmed = storedName?.trim();
  if (!trimmed) {
    return getDefaultCompanionNameForPersona(persona);
  }
  const upper = trimmed.toUpperCase();
  if (upper === 'VION' || upper === 'RIVO' || upper === 'RIVA') {
    return getDefaultCompanionNameForPersona(persona);
  }
  return trimmed;
}

export const PLATFORM_WAKE_WORD = 'Hey RAVION';

export function getCompanionWakeWord(
  persona: VionPersona,
  storedName?: string | null
): string {
  return `Hey ${resolveCompanionDisplayName(persona, storedName)}`;
}

export function getSupportedWakeWords(
  persona: VionPersona,
  storedName?: string | null
): string[] {
  const companionWake = getCompanionWakeWord(persona, storedName);
  const words = [companionWake];
  if (companionWake.toLowerCase() !== PLATFORM_WAKE_WORD.toLowerCase()) {
    words.push(PLATFORM_WAKE_WORD);
  }
  return words;
}

export function matchesWakeWord(
  transcript: string,
  persona: VionPersona,
  storedName?: string | null
): boolean {
  const normalized = (transcript || '').trim().toLowerCase();
  if (!normalized) return false;
  return getSupportedWakeWords(persona, storedName).some((wake) => {
    const target = wake.toLowerCase();
    return normalized === target || normalized.startsWith(`${target} `) || normalized.includes(target);
  });
}

export function getCompanionStatusLabel(
  persona: VionPersona,
  storedName?: string | null,
  statusText = 'ONLINE'
): string {
  return `${resolveCompanionDisplayName(persona, storedName)} // ${statusText}`;
}

class VionStateEngine {
  private currentState: VionState = 'IDLE';
  private currentPersona: VionPersona = 'female';
  private listeners: Set<StateListener> = new Set();
  private revertTimeout: ReturnType<typeof setTimeout> | null = null;
  private companionName: string = 'VION';

  constructor() {
    // Listen for platform events triggering companion state mutations
    platformEventBus.subscribe<{ state: VionState; reason?: string; autoRevertMs?: number }>(
      'vion.state.change',
      (event) => {
        if (event.payload?.state) {
          this.setState(event.payload.state, event.payload.autoRevertMs);
        }
      }
    );

    platformEventBus.subscribe<{ persona: VionPersona }>(
      'vion.persona.change',
      (event) => {
        if (event.payload?.persona) {
          this.setPersona(event.payload.persona);
        }
      }
    );
  }

  getState(): VionState {
    return this.currentState;
  }

  getStateMeta(): VionStateMeta {
    return VION_STATE_CONFIGS[this.currentState];
  }

  getPersona(): VionPersona {
    return this.currentPersona;
  }

  getCompanionName(): string {
    return this.companionName;
  }

  getDisplayName(): string {
    return resolveCompanionDisplayName(this.currentPersona, this.companionName);
  }

  setCompanionName(name: string): void {
    this.companionName = name;
  }

  setPersona(persona: VionPersona): void {
    if (this.currentPersona !== persona) {
      this.currentPersona = persona;
      this.notify();
      platformEventBus.publish('vion.persona.change', { persona });
    }
  }

  togglePersona(): VionPersona {
    const next: VionPersona = this.currentPersona === 'female' ? 'male' : 'female';
    this.setPersona(next);
    return next;
  }

  setState(state: VionState, autoRevertMs?: number): void {
    if (this.revertTimeout) {
      clearTimeout(this.revertTimeout);
      this.revertTimeout = null;
    }

    this.currentState = state;
    this.notify();

    if (autoRevertMs && autoRevertMs > 0 && state !== 'IDLE') {
      this.revertTimeout = setTimeout(() => {
        this.setState('IDLE');
      }, autoRevertMs);
    }
  }

  /**
   * Genuine Platform Event Handlers
   */

  /** Triggered when user enters and dispatches an intelligence command */
  onPromptSubmit(): void {
    this.setState('THINKING');
  }

  /** Triggered as reasoning activities arrive while a task is genuinely running */
  onActivity(
    phase: 'planning' | 'memory' | 'execution' | 'evaluation' | string,
    isExecutingTool: boolean = false
  ): void {
    if (isExecutingTool || phase === 'execution') {
      this.setState('EXECUTING');
    } else if (phase === 'memory' || phase === 'processing' || phase === 'evaluation') {
      this.setState('PROCESSING');
    } else {
      this.setState('THINKING');
    }
  }

  /**
   * Triggered when streaming text tokens arrive from inference.
   * Shows PROCESSING during text streaming; shows SPEAKING only if real speech audio output is playing.
   */
  onStreamToken(isSpeechOutputPlaying: boolean = false): void {
    if (isSpeechOutputPlaying) {
      if (this.currentState !== 'SPEAKING') {
        this.setState('SPEAKING');
      }
    } else if (this.currentState !== 'PROCESSING') {
      this.setState('PROCESSING');
    }
  }

  /** Triggered ONLY when real vocal speech output begins playing */
  onSpeechStart(): void {
    this.setState('SPEAKING');
  }

  /** Triggered when real vocal speech output finishes or is stopped */
  onSpeechEnd(): void {
    if (this.currentState === 'SPEAKING') {
      this.setState('IDLE');
    }
  }

  /** Triggered ONLY when microphone audio capture is genuinely active */
  onVoiceListening(): void {
    this.setState('LISTENING');
  }

  /** Triggered when microphone audio capture stops */
  onVoiceListeningEnd(): void {
    if (this.currentState === 'LISTENING') {
      this.setState('IDLE');
    }
  }

  /** Triggered only when a task genuinely and successfully completes */
  onTaskSuccess(autoRevertMs: number = 3200): void {
    this.setState('SUCCESS', autoRevertMs);
  }

  /** Triggered when an error or rejection occurs */
  onTaskError(autoRevertMs: number = 4000): void {
    this.setState('ERROR', autoRevertMs);
  }

  /** Triggered when stream is cancelled or high load retry */
  onTaskWarning(autoRevertMs: number = 2500): void {
    this.setState('WARNING', autoRevertMs);
  }

  /** Triggered when deep focused mode is requested */
  onFocusMode(): void {
    this.setState('FOCUSED');
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    // Immediately call with current state
    listener(this.currentState, this.getStateMeta(), this.currentPersona);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const meta = this.getStateMeta();
    this.listeners.forEach((listener) => {
      try {
        listener(this.currentState, meta, this.currentPersona);
      } catch (e) {
        console.error('[VION Engine] Listener error:', e);
      }
    });
  }
}

export const vionEngine = new VionStateEngine();
