export type CompanionId = 'vion' | 'riva';

export type CompanionMode =
  | 'single-vion'
  | 'single-riva'
  | 'dual-split'
  | 'docked';

export type CompanionState =
  | 'idle'
  | 'focus'
  | 'projecting'
  | 'speaking'
  | 'switching'
  | 'docked';

export type UIMachineState =
  | 'idle'
  | 'hover'
  | 'pressed'
  | 'active'
  | 'loading'
  | 'alert'
  | 'companion-switch'
  | 'transitioning';

export interface RavionMotionTokens {
  readonly easeSettle: string;
  readonly easeTap: string;
  readonly easeExit: string;
  readonly bootDuration: number;
  readonly switchDuration: number;
  readonly panelDuration: number;
  readonly navDuration: number;
  readonly parallaxLambda: number;
  readonly rotationLambda: number;
  readonly maxYawRad: number;
  readonly maxPitchRad: number;
  readonly maxOffsetX: number;
  readonly maxOffsetY: number;
}

export const RAVION_TOKENS: RavionMotionTokens = {
  easeSettle: 'power3.out',
  easeTap: 'power2.out',
  easeExit: 'power2.in',
  bootDuration: 1.1,
  switchDuration: 0.56,
  panelDuration: 0.42,
  navDuration: 0.65,
  parallaxLambda: 6.5,
  rotationLambda: 5.2,
  maxYawRad: 0.14,
  maxPitchRad: 0.06,
  maxOffsetX: 0.16,
  maxOffsetY: 0.09,
};

export const DEPTH_ZONES = {
  foreground: 2.15,
  projectionCard: 1.85,
  midground: 0.0,
  backgroundGrid: -3.8,
} as const;

export const COMPANION_ASSETS: Record<CompanionId, string> = {
  vion: '/assets/vion.png',
  riva: '/assets/riva.png',
};

export interface LiveTelemetryRef {
  speakingAmplitude: number;
  alertIntensity: number;
  streamValues: [number, number, number, number];
}

export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-lambda * Math.min(dt, 0.05)));
