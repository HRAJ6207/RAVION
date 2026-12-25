/**
 * REVION Core Runtime — Telemetry Provider
 * NOTE: Phase 1 provides an explicitly SIMULATED telemetry foundation
 * simulating system loads, memory bank usage, and neural link health.
 */
import { SystemTelemetry } from './types.ts';

export const INITIAL_TELEMETRY: SystemTelemetry = {
  platformState: 'ONLINE',
  systemMode: 'LOCAL_MODE',
  uptimeSeconds: 198272, // ~2d 14h 32m matching concept sheet
  cpuUsagePercent: 32,
  ramUsagePercent: 48,
  ramUsedGb: 8.6,
  ramTotalGb: 12.0,
  gpuUsagePercent: 68,
  storageUsagePercent: 62,
  networkSpeedMbps: 78,
  neuralLinkActive: false, // NOT CONFIGURED: No physical brain-computer or hardware neural link attached
  neuralLinkStatus: 'NOT CONFIGURED',
  memoryBankPercent: 98,
  overallHealthPercent: 92,
  isSimulated: true,
  subsystems: {
    coreRuntime: {
      name: 'RAVION Core Runtime',
      status: 'ONLINE',
      latencyMs: 1.2,
      loadPercent: 24,
      lastHeartbeat: Date.now(),
    },
    intelligenceEngine: {
      name: 'Cognitive Engine',
      status: 'ACTIVE',
      latencyMs: 14.5,
      loadPercent: 42,
      lastHeartbeat: Date.now(),
    },
    memoryFabric: {
      name: 'Unified Memory Fabric',
      status: 'ACTIVE',
      latencyMs: 4.8,
      loadPercent: 72,
      lastHeartbeat: Date.now(),
    },
    agentRuntime: {
      name: 'Agent Capability Sandbox',
      status: 'STANDBY',
      latencyMs: 0.8,
      loadPercent: 12,
      lastHeartbeat: Date.now(),
    },
    providerRouter: {
      name: 'Multi-Provider Abstraction',
      status: 'ONLINE',
      latencyMs: 22.0,
      loadPercent: 35,
      lastHeartbeat: Date.now(),
    },
    vionCompanion: {
      name: 'VION Experience Layer',
      status: 'ACTIVE',
      latencyMs: 2.1,
      loadPercent: 28,
      lastHeartbeat: Date.now(),
    },
  },
};

/**
 * Creates subtle, realistic simulated heartbeat variations for telemetry monitors.
 */
export function getSimulatedTelemetrySample(base: SystemTelemetry = INITIAL_TELEMETRY): SystemTelemetry {
  const jitter = (val: number, delta: number, min = 0, max = 100) => {
    const shift = (Math.random() - 0.5) * delta;
    return Math.max(min, Math.min(max, Math.round(val + shift)));
  };

  return {
    ...base,
    cpuUsagePercent: jitter(base.cpuUsagePercent, 4, 15, 85),
    gpuUsagePercent: jitter(base.gpuUsagePercent, 5, 20, 95),
    networkSpeedMbps: jitter(base.networkSpeedMbps, 6, 40, 120),
    uptimeSeconds: base.uptimeSeconds + 1,
  };
}
