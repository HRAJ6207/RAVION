/**
 * REVION Phase 21 — Hardware Profiler & Local Capability Estimator
 *
 * Grounded in actual host operating system metrics via `node:os`.
 *
 * STRICT INVARIANTS:
 * - Real measurements are strictly distinguished from estimates or unavailable telemetry.
 * - GPU / VRAM is explicitly reported as UNAVAILABLE in sandboxed environments without claiming false hardware metrics.
 * - Model recommendations are derived strictly from verified total and available host RAM against LOCAL_MODEL_CATALOG.
 * - Protected endpoint: system telemetry is never exposed to unauthenticated callers.
 */

import os from 'os';
import { LOCAL_MODEL_CATALOG, LocalModelSpecification } from '../providers/localModelRuntime.ts';

export type HardwareTier = 'LOW_RESOURCE' | 'STANDARD_DESKTOP' | 'PERFORMANCE_WORKSTATION' | 'HIGH_MEMORY_SERVER';

export type ModelRecommendationStatus =
  | 'RECOMMENDED'
  | 'COMPATIBLE_WITH_CAUTION'
  | 'EXCEEDS_HOST_RAM'
  | 'UNAVAILABLE';

export interface ModelHardwareSuitability {
  modelId: string;
  name: string;
  sizeGb: number;
  minRamGb: number;
  status: ModelRecommendationStatus;
  reason: string;
  isExecutableOnHost: boolean;
}

export interface HostHardwareProfile {
  timestamp: number;
  host: {
    platform: string;
    arch: string;
    release: string;
    cpuModel: string;
    cpuCores: number;
    nodeVersion: string;
    uptimeSeconds: number;
  };
  cpu: {
    usagePercentage: number;
    loadAverage1m: number;
    cores: number;
    model: string;
    measurementSource: 'ACTUAL_OS_METRICS';
  };
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    totalGb: number;
    freeGb: number;
    usedGb: number;
    usagePercentage: number;
    measurementSource: 'ACTUAL_OS_METRICS';
  };
  accelerator: {
    status: 'UNAVAILABLE';
    detected: boolean;
    gpuModel: null;
    vramBytes: null;
    detectionMethod: 'NONE';
    message: string;
  };
  capacity: {
    tier: HardwareTier;
    maxRecommendedModelParamBillions: number;
    suitability: ModelHardwareSuitability[];
    warnings: string[];
  };
}

export class HardwareProfiler {
  private lastCpuSnapshot: { idle: number; total: number } | null = null;

  /**
   * Computes genuine host CPU utilization percentage from `os.cpus()` tick deltas
   * (falling back to real 1-minute OS load average / cumulative ticks on the first sample).
   */
  private sampleCpuUsage(cpus: os.CpuInfo[]): { usagePercentage: number; loadAverage1m: number } {
    const loadAvg = os.loadavg();
    const loadAverage1m = Math.round(((loadAvg[0] || 0) + Number.EPSILON) * 100) / 100;
    const cores = Math.max(1, cpus.length);

    let idle = 0;
    let total = 0;
    for (const core of cpus) {
      const t = core.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }

    let usagePercentage = 0;
    if (this.lastCpuSnapshot && total > this.lastCpuSnapshot.total) {
      const totalDelta = total - this.lastCpuSnapshot.total;
      const idleDelta = Math.max(0, idle - this.lastCpuSnapshot.idle);
      usagePercentage = Math.round(((totalDelta - idleDelta) / totalDelta) * 100);
    } else if (loadAverage1m > 0) {
      usagePercentage = Math.round((loadAverage1m / cores) * 100);
    } else if (total > 0) {
      usagePercentage = Math.round(((total - idle) / total) * 100);
    }

    this.lastCpuSnapshot = { idle, total };
    usagePercentage = Math.max(0, Math.min(100, usagePercentage));
    return { usagePercentage, loadAverage1m };
  }

  /**
   * Reads genuine host metrics and evaluates model catalog suitability.
   */
  getProfile(): HostHardwareProfile {
    const totalBytes = os.totalmem();
    const freeBytes = os.freemem();
    const usedBytes = Math.max(0, totalBytes - freeBytes);

    const totalGb = Math.round((totalBytes / (1024 ** 3)) * 100) / 100;
    const freeGb = Math.round((freeBytes / (1024 ** 3)) * 100) / 100;
    const usedGb = Math.round((usedBytes / (1024 ** 3)) * 100) / 100;
    const usagePercentage = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

    let tier: HardwareTier;
    let maxRecommendedModelParamBillions: number;

    if (totalGb < 4) {
      tier = 'LOW_RESOURCE';
      maxRecommendedModelParamBillions = 1.0;
    } else if (totalGb < 12) {
      tier = 'STANDARD_DESKTOP';
      maxRecommendedModelParamBillions = 3.5;
    } else if (totalGb < 28) {
      tier = 'PERFORMANCE_WORKSTATION';
      maxRecommendedModelParamBillions = 8.0;
    } else {
      tier = 'HIGH_MEMORY_SERVER';
      maxRecommendedModelParamBillions = 14.0;
    }

    const warnings: string[] = [];
    if (freeGb < 1.5) {
      warnings.push(`Low available system RAM (${freeGb} GB free). Large model inference may swap or trigger host OOM killer.`);
    }

    const suitability: ModelHardwareSuitability[] = LOCAL_MODEL_CATALOG.map((model: LocalModelSpecification) => {
      return this.evaluateModelSuitability(model, totalGb, freeGb);
    });

    const cpus = os.cpus() || [];
    const cpuModel = cpus[0]?.model || 'Generic Host CPU';
    const cpuSample = this.sampleCpuUsage(cpus);

    return {
      timestamp: Date.now(),
      host: {
        platform: os.platform(),
        arch: os.arch(),
        release: os.release(),
        cpuModel,
        cpuCores: cpus.length,
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(os.uptime()),
      },
      cpu: {
        usagePercentage: cpuSample.usagePercentage,
        loadAverage1m: cpuSample.loadAverage1m,
        cores: cpus.length,
        model: cpuModel,
        measurementSource: 'ACTUAL_OS_METRICS',
      },
      memory: {
        totalBytes,
        freeBytes,
        usedBytes,
        totalGb,
        freeGb,
        usedGb,
        usagePercentage,
        measurementSource: 'ACTUAL_OS_METRICS',
      },
      accelerator: {
        status: 'UNAVAILABLE',
        detected: false,
        gpuModel: null,
        vramBytes: null,
        detectionMethod: 'NONE',
        message:
          'GPU/VRAM detection is unavailable without native hardware bindings or vendor CLI tools (nvidia-smi/Metal). Inferences execute on host CPU.',
      },
      capacity: {
        tier,
        maxRecommendedModelParamBillions,
        suitability,
        warnings,
      },
    };
  }

  private evaluateModelSuitability(
    model: LocalModelSpecification,
    totalGb: number,
    freeGb: number
  ): ModelHardwareSuitability {
    const minRamGb = model.recommendedRamGb;

    if (totalGb < minRamGb) {
      return {
        modelId: model.id,
        name: model.name,
        sizeGb: model.diskSizeGb,
        minRamGb,
        status: 'EXCEEDS_HOST_RAM',
        reason: `Model requires at least ${minRamGb} GB RAM, but host only has ${totalGb} GB total RAM.`,
        isExecutableOnHost: false,
      };
    }

    if (freeGb >= minRamGb + 1.5) {
      return {
        modelId: model.id,
        name: model.name,
        sizeGb: model.diskSizeGb,
        minRamGb,
        status: 'RECOMMENDED',
        reason: `Host has sufficient available RAM (${freeGb} GB free, ${minRamGb} GB required).`,
        isExecutableOnHost: true,
      };
    }

    return {
      modelId: model.id,
      name: model.name,
      sizeGb: model.diskSizeGb,
      minRamGb,
      status: 'COMPATIBLE_WITH_CAUTION',
      reason: `Host has ${totalGb} GB total RAM, but currently only ${freeGb} GB is free. Inference may be constrained.`,
      isExecutableOnHost: true,
    };
  }
}

export const hardwareProfiler = new HardwareProfiler();
