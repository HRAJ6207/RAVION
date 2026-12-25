/**
 * REVION Core Runtime — Platform Types & Contracts
 * Phase 1 Foundation: Event Bus, Telemetry & Lifecycle
 */

export type PlatformState = 
  | 'BOOTING'
  | 'ONLINE'
  | 'STANDBY'
  | 'DEGRADED'
  | 'OFFLINE';

export type SystemMode = 'LOCAL_MODE' | 'CLOUD_MODE' | 'HYBRID_MODE';

export interface PlatformEvent<T = unknown> {
  id: string;
  type: string;
  timestamp: number;
  source: string;
  payload: T;
}

export type EventHandler<T = unknown> = (event: PlatformEvent<T>) => void;

export interface IRavionEventBus {
  publish<T = unknown>(type: string, payload: T, source?: string): void;
  subscribe<T = unknown>(type: string, handler: EventHandler<T>): () => void;
  clear(): void;
}

export interface SubsystemHealth {
  name: string;
  status: 'ONLINE' | 'ACTIVE' | 'STANDBY' | 'WARNING' | 'ERROR';
  latencyMs: number;
  loadPercent: number;
  lastHeartbeat: number;
}

export interface SystemTelemetry {
  platformState: PlatformState;
  systemMode: SystemMode;
  uptimeSeconds: number;
  cpuUsagePercent: number;
  ramUsagePercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  gpuUsagePercent: number;
  storageUsagePercent: number;
  networkSpeedMbps: number;
  neuralLinkActive: boolean;
  neuralLinkStatus: 'NOT CONFIGURED' | 'EMULATED' | 'CONNECTED';
  memoryBankPercent: number;
  overallHealthPercent: number;
  isSimulated: true; // Explicitly labeled as simulated telemetry
  subsystems: {
    coreRuntime: SubsystemHealth;
    intelligenceEngine: SubsystemHealth;
    memoryFabric: SubsystemHealth;
    agentRuntime: SubsystemHealth;
    providerRouter: SubsystemHealth;
    vionCompanion: SubsystemHealth;
  };
}
