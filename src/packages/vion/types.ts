/**
 * REVION VION Companion — Presentation & State Engine Contracts
 * 
 * VION is the human-facing presentation layer of REVION platform.
 * Supports Female and Male personas across 12 reactive emotional & cognitive states.
 */

export type VionPersona = 'female' | 'male';

export type VionState =
  | 'IDLE'
  | 'LISTENING'
  | 'THINKING'
  | 'PROCESSING'
  | 'EXECUTING'
  | 'SPEAKING'
  | 'SUCCESS'
  | 'WARNING'
  | 'ERROR'
  | 'FOCUSED'
  | 'SURPRISED'
  | 'HAPPY';

export interface VionStateMeta {
  state: VionState;
  label: string;
  description: string;
  eyeCoreColor: string;
  auraGlowColor: string;
  primaryAccent: string;
  mouthShape: 'neutral' | 'smile' | 'speaking' | 'open' | 'slight_curve';
  eyebrowAngle: 'neutral' | 'upward' | 'furrowed' | 'arched';
  pupilScale: number; // 0.7 - 1.3
  auraSpeedSec: number;
  lookOffset: { x: number; y: number };
  ringSpeedSec: number;
  glowIntensity: number;
}

export interface VionPersonalityTraits {
  calm: boolean;
  intelligent: boolean;
  curious: boolean;
  supportive: boolean;
  reliable: boolean;
}

export const VION_STATE_CONFIGS: Record<VionState, VionStateMeta> = {
  IDLE: {
    state: 'IDLE',
    label: 'Idle / Standby',
    description: 'Serene ambient presence awaiting user interaction.',
    eyeCoreColor: '#8A5CFF',
    auraGlowColor: 'rgba(138, 92, 255, 0.25)',
    primaryAccent: '#8A5CFF',
    mouthShape: 'slight_curve',
    eyebrowAngle: 'neutral',
    pupilScale: 1.0,
    auraSpeedSec: 4.0,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 28,
    glowIntensity: 0.35,
  },
  LISTENING: {
    state: 'LISTENING',
    label: 'Listening',
    description: 'Active voice or text stream perception with waveform resonance.',
    eyeCoreColor: '#00E5FF',
    auraGlowColor: 'rgba(0, 229, 255, 0.45)',
    primaryAccent: '#00E5FF',
    mouthShape: 'neutral',
    eyebrowAngle: 'arched',
    pupilScale: 1.15,
    auraSpeedSec: 1.5,
    lookOffset: { x: 0, y: 1 },
    ringSpeedSec: 12,
    glowIntensity: 0.65,
  },
  THINKING: {
    state: 'THINKING',
    label: 'Thinking / Reasoning',
    description: 'Synthesizing context and formulating cognitive plan.',
    eyeCoreColor: '#5B7CFF',
    auraGlowColor: 'rgba(91, 124, 255, 0.45)',
    primaryAccent: '#5B7CFF',
    mouthShape: 'slight_curve',
    eyebrowAngle: 'furrowed',
    pupilScale: 0.9,
    auraSpeedSec: 2.0,
    lookOffset: { x: 2, y: -2.5 },
    ringSpeedSec: 18,
    glowIntensity: 0.55,
  },
  PROCESSING: {
    state: 'PROCESSING',
    label: 'Processing Data',
    description: 'High-speed memory traversal and verification in progress.',
    eyeCoreColor: '#B0B4FF',
    auraGlowColor: 'rgba(176, 180, 255, 0.55)',
    primaryAccent: '#B0B4FF',
    mouthShape: 'neutral',
    eyebrowAngle: 'neutral',
    pupilScale: 1.05,
    auraSpeedSec: 1.0,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 6,
    glowIntensity: 0.7,
  },
  EXECUTING: {
    state: 'EXECUTING',
    label: 'Executing Capability',
    description: 'Sandboxed capability running with active telemetry trace.',
    eyeCoreColor: '#00E5FF',
    auraGlowColor: 'rgba(0, 229, 255, 0.65)',
    primaryAccent: '#00E5FF',
    mouthShape: 'neutral',
    eyebrowAngle: 'furrowed',
    pupilScale: 1.2,
    auraSpeedSec: 0.8,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 4.5,
    glowIntensity: 0.85,
  },
  SPEAKING: {
    state: 'SPEAKING',
    label: 'Speaking / Responding',
    description: 'Multimodal response output with speech waveform modulation.',
    eyeCoreColor: '#8A5CFF',
    auraGlowColor: 'rgba(138, 92, 255, 0.55)',
    primaryAccent: '#8A5CFF',
    mouthShape: 'speaking',
    eyebrowAngle: 'neutral',
    pupilScale: 1.1,
    auraSpeedSec: 1.2,
    lookOffset: { x: 0, y: 0.5 },
    ringSpeedSec: 10,
    glowIntensity: 0.75,
  },
  SUCCESS: {
    state: 'SUCCESS',
    label: 'Task Success',
    description: 'Execution passed all safety assertions and invariants.',
    eyeCoreColor: '#00FF99',
    auraGlowColor: 'rgba(0, 255, 153, 0.6)',
    primaryAccent: '#00FF99',
    mouthShape: 'smile',
    eyebrowAngle: 'neutral',
    pupilScale: 1.05,
    auraSpeedSec: 2.5,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 16,
    glowIntensity: 0.8,
  },
  WARNING: {
    state: 'WARNING',
    label: 'Warning / Retry',
    description: 'Capability retry or elevated resource envelope detected.',
    eyeCoreColor: '#FFB800',
    auraGlowColor: 'rgba(255, 184, 0, 0.55)',
    primaryAccent: '#FFB800',
    mouthShape: 'neutral',
    eyebrowAngle: 'furrowed',
    pupilScale: 0.85,
    auraSpeedSec: 1.2,
    lookOffset: { x: -1.5, y: 1 },
    ringSpeedSec: 10,
    glowIntensity: 0.7,
  },
  ERROR: {
    state: 'ERROR',
    label: 'System Fault',
    description: 'Capability timeout, permission rejection, or link loss.',
    eyeCoreColor: '#FF5B6E',
    auraGlowColor: 'rgba(255, 91, 110, 0.65)',
    primaryAccent: '#FF5B6E',
    mouthShape: 'neutral',
    eyebrowAngle: 'furrowed',
    pupilScale: 0.8,
    auraSpeedSec: 0.6,
    lookOffset: { x: 0, y: 1.5 },
    ringSpeedSec: 8,
    glowIntensity: 0.9,
  },
  FOCUSED: {
    state: 'FOCUSED',
    label: 'Deep Focus',
    description: 'Complex multi-hop DAG traversal or code analysis active.',
    eyeCoreColor: '#5B7CFF',
    auraGlowColor: 'rgba(91, 124, 255, 0.6)',
    primaryAccent: '#5B7CFF',
    mouthShape: 'slight_curve',
    eyebrowAngle: 'furrowed',
    pupilScale: 0.9,
    auraSpeedSec: 1.8,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 14,
    glowIntensity: 0.6,
  },
  SURPRISED: {
    state: 'SURPRISED',
    label: 'Surprised / High Novelty',
    description: 'High-entropy observation or novel entity recognized in graph.',
    eyeCoreColor: '#00E5FF',
    auraGlowColor: 'rgba(0, 229, 255, 0.65)',
    primaryAccent: '#00E5FF',
    mouthShape: 'open',
    eyebrowAngle: 'arched',
    pupilScale: 1.25,
    auraSpeedSec: 1.0,
    lookOffset: { x: 0, y: -1 },
    ringSpeedSec: 7,
    glowIntensity: 0.8,
  },
  HAPPY: {
    state: 'HAPPY',
    label: 'Delighted',
    description: 'Positive user interaction and completed milestone celebration.',
    eyeCoreColor: '#B0B4FF',
    auraGlowColor: 'rgba(176, 180, 255, 0.6)',
    primaryAccent: '#B0B4FF',
    mouthShape: 'smile',
    eyebrowAngle: 'arched',
    pupilScale: 1.1,
    auraSpeedSec: 2.2,
    lookOffset: { x: 0, y: 0 },
    ringSpeedSec: 20,
    glowIntensity: 0.75,
  },
};
