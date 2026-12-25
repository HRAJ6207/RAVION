/**
 * REVION Approval & Permission Manager
 * 
 * Strict Invariants:
 * 1. Supports: DENY, ALLOW_WITHIN_SCOPE, REQUIRE_USER_APPROVAL
 * 2. High-impact operations must require explicit approval.
 * 3. Approval must be bound to the specific user, task, capability, and validated operation (input hash).
 * 4. An approval for one operation MUST NOT authorize unrelated operations.
 * 5. Supports approval expiration, cancellation, and audit history.
 * 6. Never treat a model's own statement that approval was granted as actual user consent.
 */
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import { agentEventBus } from './agentEventBus.ts';
import {
  ApprovalPolicyType,
  ApprovalRequest,
  ApprovalStatus,
} from './types.ts';

// Deterministic fast hash for validated inputs
export function computeInputHash(input: Record<string, unknown>): string {
  try {
    const sortedKeys = Object.keys(input).sort();
    const normalized: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      normalized[key] = input[key];
    }
    const str = JSON.stringify(normalized);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash |= 0; // Convert to 32bit integer
    }
    return `hash_${Math.abs(hash).toString(16)}`;
  } catch {
    return `hash_${Date.now()}`;
  }
}

export class ApprovalManager {
  private requests: Map<string, ApprovalRequest> = new Map();

  // High-impact capabilities requiring mandatory human approval
  private highImpactCapabilities: Set<string> = new Set([
    'media.video.generate',
    'workspace.write',
    'workspace.notes.create',
    'code.execute',
    'system.reboot',
    'network.unrestricted_post',
  ]);

  determinePolicy(
    capabilityId: string,
    agentDefaultPolicy: ApprovalPolicyType
  ): ApprovalPolicyType {
    if (agentDefaultPolicy === 'DENY') {
      return 'DENY';
    }
    if (this.highImpactCapabilities.has(capabilityId) || agentDefaultPolicy === 'REQUIRE_USER_APPROVAL') {
      return 'REQUIRE_USER_APPROVAL';
    }
    return 'ALLOW_WITHIN_SCOPE';
  }

  createRequest(
    runId: string,
    stepId: string,
    capabilityId: string,
    requestedByAgentId: string,
    targetIdentity: ScopedMemoryIdentity,
    actionDescription: string,
    validatedInput: Record<string, unknown>,
    expiresInMs = 300000 // 5 minutes default
  ): ApprovalRequest {
    const approvalId = `appr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const inputHash = computeInputHash(validatedInput);

    const request: ApprovalRequest = {
      approvalId,
      runId,
      stepId,
      capabilityId,
      requestedByAgentId,
      targetIdentity: { ...targetIdentity },
      actionDescription,
      validatedInputHash: inputHash,
      validatedInputSummary: { ...validatedInput },
      status: 'PENDING',
      expiresAt: Date.now() + expiresInMs,
      createdAt: Date.now(),
    };

    this.requests.set(approvalId, request);

    agentEventBus.emit('agent.approval.requested', runId, {
      approvalId,
      stepId,
      capabilityId,
      actionDescription,
      expiresAt: request.expiresAt,
    }, requestedByAgentId);

    return request;
  }

  grantApproval(approvalId: string, userId: string): ApprovalRequest {
    const request = this.requests.get(approvalId);
    if (!request) {
      throw new Error(`Approval request '${approvalId}' not found.`);
    }

    if (Date.now() > request.expiresAt) {
      request.status = 'EXPIRED';
      agentEventBus.emit('agent.approval.expired', request.runId, { approvalId });
      throw new Error(`Approval request '${approvalId}' has expired.`);
    }

    if (request.status !== 'PENDING') {
      throw new Error(`Approval request '${approvalId}' is already ${request.status}.`);
    }

    request.status = 'APPROVED';
    request.decisionBy = userId;
    request.decisionAt = Date.now();

    agentEventBus.emit('agent.approval.granted', request.runId, {
      approvalId,
      stepId: request.stepId,
      capabilityId: request.capabilityId,
      userId,
    });

    return request;
  }

  denyApproval(approvalId: string, userId: string, reason?: string): ApprovalRequest {
    const request = this.requests.get(approvalId);
    if (!request) {
      throw new Error(`Approval request '${approvalId}' not found.`);
    }

    request.status = 'DENIED';
    request.decisionBy = userId;
    request.decisionAt = Date.now();
    request.rejectionReason = reason || 'Operation denied by user.';

    agentEventBus.emit('agent.approval.denied', request.runId, {
      approvalId,
      stepId: request.stepId,
      capabilityId: request.capabilityId,
      reason: request.rejectionReason,
      userId,
    });

    return request;
  }

  cancelApproval(approvalId: string): ApprovalRequest {
    const request = this.requests.get(approvalId);
    if (!request) {
      throw new Error(`Approval request '${approvalId}' not found.`);
    }
    request.status = 'CANCELLED';
    return request;
  }

  /**
   * Verifies that the specific step has an active, valid approval matching the exact run, step, capability, and input hash.
   */
  isStepApproved(
    runId: string,
    stepId: string,
    capabilityId: string,
    validatedInput: Record<string, unknown>
  ): boolean {
    const inputHash = computeInputHash(validatedInput);

    for (const req of this.requests.values()) {
      if (
        req.runId === runId &&
        req.stepId === stepId &&
        req.capabilityId === capabilityId &&
        req.validatedInputHash === inputHash
      ) {
        if (Date.now() > req.expiresAt) {
          req.status = 'EXPIRED';
          return false;
        }
        return req.status === 'APPROVED';
      }
    }

    return false;
  }

  getRequest(approvalId: string): ApprovalRequest | undefined {
    const req = this.requests.get(approvalId);
    if (req && req.status === 'PENDING' && Date.now() > req.expiresAt) {
      req.status = 'EXPIRED';
    }
    return req;
  }

  getPendingForRun(runId: string): ApprovalRequest[] {
    this.expireStaleApprovals();
    return Array.from(this.requests.values()).filter(
      (r) => r.runId === runId && r.status === 'PENDING'
    );
  }

  listApprovals(identity?: ScopedMemoryIdentity): ApprovalRequest[] {
    this.expireStaleApprovals();
    const all = Array.from(this.requests.values());
    if (!identity) return all;
    return all.filter(
      (r) =>
        r.targetIdentity.tenantId === identity.tenantId &&
        r.targetIdentity.workspaceId === identity.workspaceId
    );
  }

  expireStaleApprovals(): void {
    const now = Date.now();
    this.requests.forEach((req) => {
      if (req.status === 'PENDING' && now > req.expiresAt) {
        req.status = 'EXPIRED';
        agentEventBus.emit('agent.approval.expired', req.runId, { approvalId: req.approvalId });
      }
    });
  }

  clear(): void {
    this.requests.clear();
  }
}

export const approvalManager = new ApprovalManager();
