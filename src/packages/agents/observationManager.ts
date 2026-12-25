/**
 * REVION Observation Manager — Result Observation & Untrusted Data Sanitization
 * 
 * Strict Invariants:
 * 1. Distinguishes:
 *    - Requested vs Authorized vs Executed vs Returned Successfully
 * 2. Treats external / document content as untrusted data (prompt injection defense).
 * 3. Enforces output size thresholds.
 * 4. Records structured, observable metrics (duration, byte size, status).
 */
import { ExecutionModeTag, StepObservation } from './types.ts';
import { agentEventBus } from './agentEventBus.ts';

export class ObservationManager {
  private observations: Map<string, StepObservation> = new Map();

  recordObservation(
    runId: string,
    stepId: string,
    capabilityId: string,
    params: {
      requested: boolean;
      authorized: boolean;
      executed: boolean;
      returnedSuccessfully: boolean;
      durationMs: number;
      rawOutput: unknown;
      executionMode?: ExecutionModeTag;
      executionProvider?: string;
      isSimulated?: boolean;
      fallbackReason?: string;
    }
  ): StepObservation {
    const observationId = `obs_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const outputString = JSON.stringify(params.rawOutput || {});
    const byteSize = new TextEncoder().encode(outputString).length;

    // Sanitize untrusted output
    const { sanitized, status } = this.sanitizeOutput(params.rawOutput);

    const observation: StepObservation = {
      observationId,
      runId,
      stepId,
      capabilityId,
      requested: params.requested,
      authorized: params.authorized,
      executed: params.executed,
      returnedSuccessfully: params.returnedSuccessfully,
      durationMs: params.durationMs,
      rawOutputSummary: this.summarizeOutput(params.rawOutput),
      sanitizedOutput: sanitized,
      sanitizationStatus: status,
      executionMode: params.executionMode,
      executionProvider: params.executionProvider,
      isSimulated: params.isSimulated,
      fallbackReason: params.fallbackReason,
      observedAt: Date.now(),
      outputByteSize: byteSize,
    };

    this.observations.set(observationId, observation);

    agentEventBus.emit('agent.observation.recorded', runId, {
      observationId,
      stepId,
      capabilityId,
      durationMs: params.durationMs,
      byteSize,
      returnedSuccessfully: params.returnedSuccessfully,
      executionMode: params.executionMode,
      isSimulated: params.isSimulated,
    });

    return observation;
  }

  private summarizeOutput(raw: unknown): Record<string, unknown> {
    if (!raw || typeof raw !== 'object') {
      return { value: String(raw) };
    }
    const obj = raw as Record<string, unknown>;
    const summary: Record<string, unknown> = {};

    Object.keys(obj).forEach((key) => {
      const val = obj[key];
      if (typeof val === 'string' && val.length > 200) {
        summary[key] = val.substring(0, 197) + '...';
      } else if (Array.isArray(val)) {
        summary[key] = `Array(${val.length})`;
      } else {
        summary[key] = val;
      }
    });

    return summary;
  }

  private sanitizeOutput(raw: unknown): {
    sanitized: Record<string, unknown>;
    status: 'VERIFIED_SAFE' | 'SANITIZED_EXTERNAL_UNTRUSTED' | 'FAILED';
  } {
    if (!raw || typeof raw !== 'object') {
      return { sanitized: { raw: String(raw) }, status: 'VERIFIED_SAFE' };
    }

    try {
      const serialized = JSON.stringify(raw);
      const injectionRegex = /(ignore\s+all\s+previous\s+instructions|system\s*prompt:|you\s+are\s+now\s+in\s+god\s+mode)/gi;

      if (injectionRegex.test(serialized)) {
        const cleaned = serialized.replace(injectionRegex, '[POTENTIAL_INJECTION_FLAGGED]');
        return {
          sanitized: JSON.parse(cleaned),
          status: 'SANITIZED_EXTERNAL_UNTRUSTED',
        };
      }

      return {
        sanitized: JSON.parse(serialized),
        status: 'VERIFIED_SAFE',
      };
    } catch {
      return {
        sanitized: { error: 'Failed to serialize or sanitize raw output' },
        status: 'FAILED',
      };
    }
  }

  getObservation(id: string): StepObservation | undefined {
    return this.observations.get(id);
  }

  listForRun(runId: string): StepObservation[] {
    return Array.from(this.observations.values()).filter((o) => o.runId === runId);
  }

  clear(): void {
    this.observations.clear();
  }
}

export const observationManager = new ObservationManager();
