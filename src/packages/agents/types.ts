/**
 * REVION Agent Runtime & Governed Tool Orchestration — Domain Contracts
 * 
 * Strict Invariants:
 * 1. REVION owns intelligence and orchestration contracts.
 * 2. Agents plan and coordinate tasks; capabilities execute authorized actions.
 * 3. Never give an agent unrestricted system access.
 * 4. Model-generated arguments are untrusted input. Validate independently.
 * 5. Lifecycle: PLAN → EXECUTE → OBSERVE → EVALUATE → REFLECT
 */
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';

// ---------------------------------------------------------------------------
// 1. Permission & Approval Enums
// ---------------------------------------------------------------------------

export type PermissionScope =
  | 'workspace.read'
  | 'workspace.write'
  | 'network.search'
  | 'network.outbound'
  | 'media.generate'
  | 'code.execute'
  | 'memory.query'
  | 'system.telemetry';

export type ApprovalPolicyType =
  | 'DENY'
  | 'ALLOW_WITHIN_SCOPE'
  | 'REQUIRE_USER_APPROVAL';

// Backward compatibility alias
export type ApprovalPolicy = 'AUTOMATIC' | 'USER_APPROVAL_REQUIRED' | 'BLOCKED';

export type ApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'DENIED'
  | 'EXPIRED'
  | 'CANCELLED';

// ---------------------------------------------------------------------------
// 2. Agent Run Status & Lifecycle
// ---------------------------------------------------------------------------

export type AgentRunStatus =
  | 'CREATED'
  | 'PLANNING'
  | 'AWAITING_APPROVAL'
  | 'EXECUTING'
  | 'OBSERVING'
  | 'EVALUATING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type AgentLifecyclePhase =
  | 'PLAN'
  | 'EXECUTE'
  | 'OBSERVE'
  | 'EVALUATE'
  | 'REFLECT';

export type PlanStepStatus =
  | 'PENDING'
  | 'READY'
  | 'AWAITING_APPROVAL'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';

export type ExecutionModeTag = 'live' | 'fallback' | 'simulated';

export interface AgentExecutionOptions {
  /** Transient verified Firebase ID token for user-scoped Firestore REST calls. Never persisted. */
  rawIdToken?: string;
  /** Prefer live cloud/local providers before degrading to fallback or simulated adapters. */
  preferRealProvider?: boolean;
}

// ---------------------------------------------------------------------------
// 3. Agent Definition
// ---------------------------------------------------------------------------

export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  version: string;
  role: string;
  allowedCapabilities: string[];
  defaultPolicy: ApprovalPolicyType;
  maxPlanSteps: number;
  timeoutMs: number;
  systemInstruction: string;
  isSimulated: boolean;
}

// ---------------------------------------------------------------------------
// 4. Task Plan & Plan Steps
// ---------------------------------------------------------------------------

export interface PlanStep {
  stepId: string;
  description: string;
  requiredCapability: string;
  validatedInput: Record<string, unknown>;
  dependencies: string[];
  permissionRequirements: string[];
  approvalRequirement: 'NONE' | 'REQUIRE_USER_APPROVAL';
  executionStatus: PlanStepStatus;
  executionMode?: ExecutionModeTag;
  executionProvider?: string;
  isSimulated?: boolean;
  fallbackReason?: string;
  resultReference?: Record<string, unknown>;
  errorInfo?: {
    code: string;
    message: string;
    details?: unknown;
  };
  startedAt?: number;
  completedAt?: number;
  retryCount: number;
}

export interface TaskPlan {
  planId: string;
  runId: string;
  title: string;
  goal: string;
  steps: PlanStep[];
  createdAt: number;
  estimatedDurationMs: number;
  validationStatus: 'VALID' | 'INVALID';
  validationErrors?: string[];
  planningSource?: 'LLM_DYNAMIC' | 'STATIC_FALLBACK' | 'CUSTOM_STEPS';
  plannerProviderId?: string;
  plannerModel?: string;
  fallbackReason?: string;
}

// ---------------------------------------------------------------------------
// 5. Governed Approval Request
// ---------------------------------------------------------------------------

export interface ApprovalRequest {
  approvalId: string;
  runId: string;
  stepId: string;
  capabilityId: string;
  requestedByAgentId: string;
  targetIdentity: ScopedMemoryIdentity;
  actionDescription: string;
  validatedInputHash: string;
  validatedInputSummary: Record<string, unknown>;
  status: ApprovalStatus;
  decisionBy?: string;
  decisionAt?: number;
  expiresAt: number;
  rejectionReason?: string;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// 6. Observation, Evaluation, and Reflection
// ---------------------------------------------------------------------------

export interface StepObservation {
  observationId: string;
  runId: string;
  stepId: string;
  capabilityId: string;
  requested: boolean;
  authorized: boolean;
  executed: boolean;
  returnedSuccessfully: boolean;
  durationMs: number;
  rawOutputSummary: Record<string, unknown>;
  sanitizedOutput: Record<string, unknown>;
  sanitizationStatus: 'VERIFIED_SAFE' | 'SANITIZED_EXTERNAL_UNTRUSTED' | 'FAILED';
  executionMode?: ExecutionModeTag;
  executionProvider?: string;
  isSimulated?: boolean;
  fallbackReason?: string;
  observedAt: number;
  outputByteSize: number;
}

export interface StepEvaluation {
  evaluationId: string;
  stepId: string;
  isSatisfied: boolean;
  verificationScore: number; // 0.0 - 1.0
  criteriaChecked: string[];
  isRetryable: boolean;
  evaluatedAt: number;
  notes: string;
}

export interface ObservableArtifact {
  id: string;
  type: string;
  title: string;
  uriOrContent: string;
  createdAt: number;
  sourceCapability: string;
}

export interface TaskReflection {
  reflectionId: string;
  runId: string;
  overallOutcome: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  stepsPlanned: number;
  stepsExecuted: number;
  stepsSuccessful: number;
  summary: string;
  observableArtifacts: ObservableArtifact[];
  auditEventsCount: number;
  liveStepsCount?: number;
  fallbackStepsCount?: number;
  simulatedStepsCount?: number;
  completedAt: number;
  retryHistory: Array<{
    stepId: string;
    attempt: number;
    error: string;
  }>;
}

// ---------------------------------------------------------------------------
// 7. Agent Run Aggregate Entity
// ---------------------------------------------------------------------------

export interface AgentRun {
  runId: string;
  agentId: string;
  status: AgentRunStatus;
  lifecyclePhase: AgentLifecyclePhase;
  identity: ScopedMemoryIdentity;
  userPrompt: string;
  parameters: Record<string, unknown>;
  plan?: TaskPlan;
  observations: StepObservation[];
  evaluations: StepEvaluation[];
  approvals: ApprovalRequest[];
  reflection?: TaskReflection;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  timeoutMs: number;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ---------------------------------------------------------------------------
// 8. Event Types
// ---------------------------------------------------------------------------

export type AgentEventType =
  | 'agent.run.created'
  | 'agent.plan.started'
  | 'agent.plan.completed'
  | 'agent.approval.requested'
  | 'agent.approval.granted'
  | 'agent.approval.denied'
  | 'agent.approval.expired'
  | 'agent.capability.authorized'
  | 'agent.capability.rejected'
  | 'agent.step.started'
  | 'agent.step.completed'
  | 'agent.step.failed'
  | 'agent.observation.recorded'
  | 'agent.evaluation.completed'
  | 'agent.run.completed'
  | 'agent.run.failed'
  | 'agent.run.cancelled';

export interface AgentEvent<T = unknown> {
  id: string;
  type: AgentEventType;
  timestamp: number;
  runId: string;
  agentId?: string;
  payload: T;
}

// ---------------------------------------------------------------------------
// 9. Legacy / Prototype Types (Retained for Backward Compatibility)
// ---------------------------------------------------------------------------

export interface CapabilityDefinition {
  id: string;
  name: string;
  version: string;
  description: string;
  scope: PermissionScope;
  approvalPolicy: ApprovalPolicy;
  timeoutMs: number;
  memoryLimitMb: number;
  isSimulated: boolean;
}

export interface CapabilityInvocation {
  invocationId: string;
  capabilityId: string;
  callerAgentId: string;
  inputParameters: Record<string, unknown>;
  timestamp: number;
  timeoutMs: number;
}

export interface AuditEvent {
  auditId: string;
  timestamp: number;
  capabilityId: string;
  agentId: string;
  action: string;
  status: 'ALLOWED' | 'REJECTED' | 'TIMEOUT' | 'ERROR';
  executionDurationMs: number;
  inputHash: string;
  exitCode: number;
  isSimulated: boolean;
}
