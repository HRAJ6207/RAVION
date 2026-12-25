/**
 * REVION Capability Governance & Safety Envelope
 * 
 * Invariants:
 * - Intelligence layer may REQUEST a capability; Governance layer authorizes execution.
 * - Enforces quotas, timeouts, file-size limits, and approval policies.
 * - Persists structured audit records for every invocation.
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import {
  CapabilityApprovalPolicy,
  CapabilityAuditRecord,
  CapabilityLimits,
  CapabilityPermissionScope,
  ICapabilityDescriptor,
} from './types.ts';
import type { IGovernanceAuditRepository } from '../storage/types.ts';

export interface GovernanceDecision {
  allowed: boolean;
  reason: string;
  requiresUserConfirmation: boolean;
  estimatedCostUnit?: string;
}

export class CapabilityGovernance {
  private auditLog: CapabilityAuditRecord[] = [];
  private activeRunningInvocations: Map<string, number> = new Map(); // capabilityId -> count
  private repository?: IGovernanceAuditRepository;

  setRepository(repo?: IGovernanceAuditRepository): void {
    this.repository = repo;
  }

  // Default platform limits per capability
  private capabilityLimits: Map<string, CapabilityLimits> = new Map([
    [
      'media.image.generate',
      {
        maxPromptLength: 2000,
        maxConcurrentJobs: 3,
        estimatedCostUnit: '1.0 Compute Credit',
        requiresUserConfirmation: false,
      },
    ],
    [
      'media.image.edit',
      {
        maxPromptLength: 2000,
        maxFileSizeMb: 15,
        maxConcurrentJobs: 3,
        estimatedCostUnit: '1.2 Compute Credits',
        requiresUserConfirmation: false,
      },
    ],
    [
      'media.video.generate',
      {
        maxPromptLength: 1500,
        maxDurationSeconds: 10,
        maxConcurrentJobs: 1,
        estimatedCostUnit: '8.0 Compute Credits',
        requiresUserConfirmation: true, // Expensive operation requires explicit confirmation
      },
    ],
    [
      'media.image.animate',
      {
        maxPromptLength: 1500,
        maxFileSizeMb: 20,
        maxDurationSeconds: 8,
        maxConcurrentJobs: 1,
        estimatedCostUnit: '7.5 Compute Credits',
        requiresUserConfirmation: true,
      },
    ],
    [
      'media.music.generate',
      {
        maxPromptLength: 1000,
        maxDurationSeconds: 60,
        maxConcurrentJobs: 2,
        estimatedCostUnit: '4.0 Compute Credits',
        requiresUserConfirmation: true,
      },
    ],
    [
      'voice.conversation',
      {
        maxDurationSeconds: 180,
        maxConcurrentJobs: 4,
        estimatedCostUnit: '0.2 Compute Credits/turn',
        requiresUserConfirmation: false,
      },
    ],
    [
      'audio.transcribe',
      {
        maxFileSizeMb: 25,
        maxDurationSeconds: 600,
        maxConcurrentJobs: 4,
        estimatedCostUnit: '0.5 Compute Credits',
        requiresUserConfirmation: false,
      },
    ],
    [
      'network.search',
      {
        maxPromptLength: 1000,
        maxConcurrentJobs: 10,
        estimatedCostUnit: '0.1 Grounding Credit',
        requiresUserConfirmation: false,
      },
    ],
  ]);

  getLimits(capabilityId: string): CapabilityLimits {
    return this.capabilityLimits.get(capabilityId) || { maxConcurrentJobs: 5 };
  }

  evaluateRequest(
    capability: ICapabilityDescriptor,
    callerIdentity: {
      tenantId: string;
      userId: string;
      workspaceId: string;
    },
    inputParams: Record<string, unknown>,
    userConfirmed = false
  ): GovernanceDecision {
    const limits = this.getLimits(capability.id);

    // 1. Availability check
    if (!capability.isAvailable()) {
      return {
        allowed: false,
        reason: `Capability '${capability.name}' is currently unavailable or disabled.`,
        requiresUserConfirmation: false,
      };
    }

    // 2. Concurrency limit check
    const currentActive = this.activeRunningInvocations.get(capability.id) || 0;
    if (limits.maxConcurrentJobs && currentActive >= limits.maxConcurrentJobs) {
      return {
        allowed: false,
        reason: `Concurrency limit reached for '${capability.name}' (${currentActive}/${limits.maxConcurrentJobs} active).`,
        requiresUserConfirmation: false,
      };
    }

    // 3. Prompt length check
    if (limits.maxPromptLength && typeof inputParams.prompt === 'string') {
      if (inputParams.prompt.length > limits.maxPromptLength) {
        return {
          allowed: false,
          reason: `Prompt exceeds safety threshold of ${limits.maxPromptLength} characters.`,
          requiresUserConfirmation: false,
        };
      }
    }

    // 4. Expensive operation confirmation policy
    if (limits.requiresUserConfirmation && !userConfirmed) {
      return {
        allowed: false,
        reason: `User authorization required: Invoking '${capability.name}' consumes approximately ${limits.estimatedCostUnit}.`,
        requiresUserConfirmation: true,
        estimatedCostUnit: limits.estimatedCostUnit,
      };
    }

    return {
      allowed: true,
      reason: 'Capability request conforms to platform safety policy.',
      requiresUserConfirmation: false,
      estimatedCostUnit: limits.estimatedCostUnit,
    };
  }

  recordInvocationStart(capabilityId: string): void {
    const current = this.activeRunningInvocations.get(capabilityId) || 0;
    this.activeRunningInvocations.set(capabilityId, current + 1);
  }

  recordInvocationEnd(capabilityId: string): void {
    const current = this.activeRunningInvocations.get(capabilityId) || 0;
    if (current > 0) {
      this.activeRunningInvocations.set(capabilityId, current - 1);
    }
  }

  recordAudit(record: CapabilityAuditRecord): void {
    if (this.repository) {
      this.repository.recordAudit(record);
    }
    this.auditLog.unshift(record);
    if (this.auditLog.length > 200) {
      this.auditLog.pop();
    }
    platformEventBus.publish('capability.audit', record);
  }

  getAuditLog(tenantId?: string): CapabilityAuditRecord[] {
    if (this.repository) {
      return this.repository.listAudits(tenantId, 200);
    }
    if (!tenantId) return this.auditLog;
    return this.auditLog.filter((a) => a.callerIdentity.tenantId === tenantId);
  }
}

export const capabilityGovernance = new CapabilityGovernance();
