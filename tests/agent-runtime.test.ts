import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import {
  agentRegistry,
  agentRuntime,
  agentRunStore,
  approvalManager,
  taskPlanner,
  executionCoordinator,
  observationManager,
  resultEvaluator,
  reflectionManager,
  agentEventBus,
  governedWorkspaceCapabilities,
  sanitizeWorkspacePath,
  computeInputHash,
} from '../src/packages/agents/index.ts';
import { platformEventBus } from '../src/packages/core-runtime/eventBus.ts';
import { capabilityGovernance } from '../src/packages/capabilities/governance.ts';
import { ScopedMemoryIdentity } from '../src/packages/memory/conversationStore.ts';
import { AgentDefinition, PlanStep, TaskPlan } from '../src/packages/agents/types.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Agent Runtime & Governed Tool Orchestration (Phase 4)', () => {
  beforeAll(() => {
    setServerConfigOverrides({ disableCloudProviders: true });
  });

  afterAll(() => {
    resetServerConfigOverrides();
  });

  const primaryIdentity: ScopedMemoryIdentity = {
    tenantId: 'tenant_alpha',
    userId: 'himanshu_lead',
    workspaceId: 'ws_multimodal',
    sessionId: 'session_phase4_01',
  };

  const foreignIdentity: ScopedMemoryIdentity = {
    tenantId: 'tenant_beta',
    userId: 'foreign_user',
    workspaceId: 'ws_foreign',
    sessionId: 'session_beta_01',
  };

  beforeEach(() => {
    agentRunStore.clear();
    approvalManager.clear();
    observationManager.clear();
    resultEvaluator.clear();
  });

  // 1. Agent Registration and Lookup
  it('1. verifies agent registration and lookup in AgentRegistry', () => {
    const agents = agentRegistry.listAgents();
    expect(agents.length).toBeGreaterThanOrEqual(4);

    const analyst = agentRegistry.getAgent('agent_workspace_analyst');
    expect(analyst).toBeDefined();
    expect(analyst?.name).toBe('Workspace Codebase Analyst');
    expect(analyst?.role).toBe('Auditor & Inspector');
    expect(analyst?.allowedCapabilities).toContain('workspace.metadata.read');
    expect(analyst?.allowedCapabilities).toContain('workspace.files.search');
    expect(analyst?.allowedCapabilities).toContain('workspace.file.read');

    // Register a custom test agent definition
    const customDef: AgentDefinition = {
      id: 'agent_test_sentinel',
      name: 'Test Sentinel Agent',
      version: '1.0.0',
      role: 'Test Verifier',
      description: 'Custom sentinel agent for verification testing.',
      allowedCapabilities: ['workspace.metadata.read'],
      defaultPolicy: 'ALLOW_WITHIN_SCOPE',
      maxPlanSteps: 3,
      timeoutMs: 10000,
      systemInstruction: 'Verify security boundaries.',
      isSimulated: true,
    };
    agentRegistry.registerAgent(customDef);

    const retrieved = agentRegistry.getAgent('agent_test_sentinel');
    expect(retrieved).toBeDefined();
    expect(retrieved?.id).toBe('agent_test_sentinel');
  });

  // 2. Agent Lifecycle Transitions
  it('2. tracks agent lifecycle transitions: CREATED -> PLANNING -> EXECUTING -> EVALUATING -> COMPLETED', async () => {
    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Inspect repository configuration'
    );

    expect(run.status).toBe('CREATED');
    expect(run.lifecyclePhase).toBe('PLAN');

    // Execute will transition through planning, executing, evaluating, and completion
    const completedRun = await agentRuntime.executeRun(run.runId, primaryIdentity);

    expect(completedRun.status).toBe('COMPLETED');
    expect(completedRun.lifecyclePhase).toBe('REFLECT');
    expect(completedRun.plan).toBeDefined();
    expect(completedRun.observations.length).toBeGreaterThan(0);
    expect(completedRun.reflection?.overallOutcome).toBe('SUCCESS');
    expect(completedRun.completedAt).toBeDefined();
  });

  // 3. Plan Schema Validation
  it('3. validates plan schema and rejects excessive plan step counts', () => {
    const agentDef = agentRegistry.getAgent('agent_workspace_analyst')!;

    // Construct plan exceeding maxPlanSteps (analyst max is 6)
    const excessiveSteps: PlanStep[] = Array.from({ length: 8 }).map((_, i) => ({
      stepId: `step_${i + 1}`,
      description: `Excessive step ${i + 1}`,
      requiredCapability: 'workspace.metadata.read',
      validatedInput: {},
      dependencies: [],
      permissionRequirements: ['workspace.read'],
      approvalRequirement: 'NONE',
      executionStatus: 'PENDING',
      retryCount: 0,
    }));

    const invalidPlan: TaskPlan = {
      planId: 'plan_excessive',
      runId: 'run_test',
      title: 'Excessive Plan',
      goal: 'Overload planner',
      steps: excessiveSteps,
      createdAt: Date.now(),
      estimatedDurationMs: 10000,
      validationStatus: 'VALID',
    };

    const validation = taskPlanner.validatePlan(invalidPlan, agentDef);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Excessive plan steps'))).toBe(true);
  });

  // 4. Circular Dependency Rejection
  it('4. detects and rejects circular dependencies in task plans', () => {
    const agentDef = agentRegistry.getAgent('agent_workspace_analyst')!;

    // Step A -> Step B -> Step C -> Step A (Cycle!)
    const cyclicSteps: PlanStep[] = [
      {
        stepId: 'step_A',
        description: 'Step Alpha',
        requiredCapability: 'workspace.metadata.read',
        validatedInput: {},
        dependencies: ['step_C'],
        permissionRequirements: ['workspace.read'],
        approvalRequirement: 'NONE',
        executionStatus: 'PENDING',
        retryCount: 0,
      },
      {
        stepId: 'step_B',
        description: 'Step Beta',
        requiredCapability: 'workspace.files.search',
        validatedInput: { query: 'test' },
        dependencies: ['step_A'],
        permissionRequirements: ['workspace.read'],
        approvalRequirement: 'NONE',
        executionStatus: 'PENDING',
        retryCount: 0,
      },
      {
        stepId: 'step_C',
        description: 'Step Gamma',
        requiredCapability: 'workspace.file.read',
        validatedInput: { path: 'README.md' },
        dependencies: ['step_B'],
        permissionRequirements: ['workspace.read'],
        approvalRequirement: 'NONE',
        executionStatus: 'PENDING',
        retryCount: 0,
      },
    ];

    const cyclicPlan: TaskPlan = {
      planId: 'plan_cyclic',
      runId: 'run_cyclic',
      title: 'Cyclic Plan',
      goal: 'Test circular graph',
      steps: cyclicSteps,
      createdAt: Date.now(),
      estimatedDurationMs: 3000,
      validationStatus: 'VALID',
    };

    const validation = taskPlanner.validatePlan(cyclicPlan, agentDef);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Circular dependency detected'))).toBe(true);
  });

  // 5. Capability Permission Enforcement
  it('5. enforces capability permission scopes and rejects unauthorized operations', async () => {
    const agentDef = agentRegistry.getAgent('agent_workspace_analyst')!;
    // workspace_analyst is NOT authorized for 'media.video.generate'
    expect(agentDef.allowedCapabilities.includes('media.video.generate')).toBe(false);

    const unauthorizedPlan: TaskPlan = {
      planId: 'plan_unauth',
      runId: 'run_unauth',
      title: 'Unauthorized Request',
      goal: 'Bypass role permissions',
      steps: [
        {
          stepId: 'step_illegal',
          description: 'Unauthorized video generation',
          requiredCapability: 'media.video.generate',
          validatedInput: { prompt: 'video prompt' },
          dependencies: [],
          permissionRequirements: ['media.generate.video'],
          approvalRequirement: 'NONE',
          executionStatus: 'PENDING',
          retryCount: 0,
        },
      ],
      createdAt: Date.now(),
      estimatedDurationMs: 2000,
      validationStatus: 'VALID',
    };

    const validation = taskPlanner.validatePlan(unauthorizedPlan, agentDef);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Unauthorized capability'))).toBe(true);
  });

  // 6. Approval Binding and Expiration
  it('6. verifies approval request binding, input hash validation, and expiration handling', () => {
    const runId = 'run_appr_01';
    const stepId = 'step_high_impact';
    const capabilityId = 'media.video.generate';
    const input = { prompt: 'Cinematic hyperdrive sequence', durationSeconds: 6 };

    // Create approval request with 100ms expiration for test
    const request = approvalManager.createRequest(
      runId,
      stepId,
      capabilityId,
      'agent_creative_director',
      primaryIdentity,
      'Render high-cost generative video',
      input,
      100 // 100ms expiration
    );

    expect(request.status).toBe('PENDING');
    expect(request.validatedInputHash).toBe(computeInputHash(input));

    // Approval is bound strictly to the validated input hash:
    const mutatedInput = { prompt: 'Cinematic hyperdrive sequence', durationSeconds: 60 };
    expect(approvalManager.isStepApproved(runId, stepId, capabilityId, mutatedInput)).toBe(false);

    // Grant approval with legitimate user
    approvalManager.grantApproval(request.approvalId, primaryIdentity.userId);
    expect(approvalManager.isStepApproved(runId, stepId, capabilityId, input)).toBe(true);

    // Test expiration
    const expiredReq = approvalManager.createRequest(
      'run_exp',
      'step_exp',
      'media.video.generate',
      'agent_creative_director',
      primaryIdentity,
      'Expiring request',
      input,
      1 // 1ms expiration
    );

    // Wait 10ms
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(() =>
          approvalManager.grantApproval(expiredReq.approvalId, primaryIdentity.userId)
        ).toThrow(/expired/);
        resolve();
      }, 10);
    });
  });

  // 7. Unauthorized Execution Rejection
  it('7. rejects unauthorized execution attempts without valid user approval', async () => {
    const run = agentRuntime.createRun(
      'agent_creative_director',
      primaryIdentity,
      'Generate generative media assets'
    );

    // Creative director plan includes media generation under default approval policy
    const plannedRun = agentRuntime.planRun(run.runId, primaryIdentity);
    expect(plannedRun.plan).toBeDefined();

    // Injects a high-impact step requiring user approval
    plannedRun.plan!.steps[0].approvalRequirement = 'REQUIRE_USER_APPROVAL';

    // Execution should halt in AWAITING_APPROVAL without executing
    const executedRun = await agentRuntime.executeRun(run.runId, primaryIdentity);

    expect(executedRun.status).toBe('AWAITING_APPROVAL');
    expect(executedRun.approvals.length).toBeGreaterThan(0);
    expect(executedRun.approvals[0].status).toBe('PENDING');
    expect(executedRun.plan!.steps[0].executionStatus).toBe('AWAITING_APPROVAL');
  });

  // 8. Tenant and Workspace Isolation
  it('8. enforces tenant and workspace isolation against cross-workspace data leakage', () => {
    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Tenant alpha inspection'
    );

    // Tenant Beta tries to access Tenant Alpha's run
    expect(() => {
      agentRunStore.getRun(run.runId, foreignIdentity);
    }).toThrow(/Unauthorized: Caller from tenant 'tenant_beta'/);

    // Tenant Beta listRuns should not reveal Tenant Alpha runs
    const betaRuns = agentRunStore.listRuns(foreignIdentity);
    expect(betaRuns.find((r) => r.runId === run.runId)).toBeUndefined();
  });

  // 9. Execution Timeouts
  it('9. enforces execution timeouts and aborts overdue agent tasks', async () => {
    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Timeout simulation test'
    );

    // Set artificially tight timeout (1ms)
    run.timeoutMs = 1;
    agentRunStore.saveRun(run);

    const timedOutRun = await agentRuntime.executeRun(run.runId, primaryIdentity);
    expect(['FAILED', 'CANCELLED']).toContain(timedOutRun.status);
  });

  // 10. Cancellation Propagation
  it('10. propagates cancellation immediately and reports CANCELLED status', async () => {
    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Cancellation verification run'
    );

    const cancelledRun = agentRuntime.cancelRun(run.runId, primaryIdentity);
    expect(cancelledRun.status).toBe('CANCELLED');
    expect(cancelledRun.error?.code).toBe('CANCELLED');

    // Attempting to re-execute returns cancelled state
    const rerun = await agentRuntime.executeRun(run.runId, primaryIdentity);
    expect(rerun.status).toBe('CANCELLED');
  });

  // 11. Retry Limits
  it('11. enforces bounded retry limits for retryable errors', () => {
    expect(resultEvaluator.isErrorRetryable('TIMEOUT', 'Connection timed out')).toBe(true);
    expect(resultEvaluator.isErrorRetryable('PERMISSION_DENIED', 'Access denied')).toBe(false);
    expect(resultEvaluator.isErrorRetryable('VALIDATION_ERROR', 'Invalid schema')).toBe(false);
  });

  // 12. Audit Event Generation
  it('12. records structured audit events in capability governance for every governed operation', async () => {
    const initialAuditCount = capabilityGovernance.getAuditLog().length;

    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Audit generation test'
    );

    await agentRuntime.executeRun(run.runId, primaryIdentity);

    const finalAuditCount = capabilityGovernance.getAuditLog().length;
    expect(finalAuditCount).toBeGreaterThan(initialAuditCount);

    const latestAudit = capabilityGovernance.getAuditLog()[0];
    expect(latestAudit).toBeDefined();
    expect(latestAudit.callerIdentity.tenantId).toBe(primaryIdentity.tenantId);
    expect(latestAudit.status).toBe('COMPLETED');
  });

  // 13. Observation and Result Verification
  it('13. objectively observes outputs and verifies completion independent of model claims', async () => {
    const observation = observationManager.recordObservation(
      'run_obs_test',
      'step_test_1',
      'workspace.metadata.read',
      {
        requested: true,
        authorized: true,
        executed: true,
        returnedSuccessfully: true,
        durationMs: 42,
        rawOutput: { totalFiles: 14, storageUsedBytes: 4096 },
      }
    );

    expect(observation.requested).toBe(true);
    expect(observation.authorized).toBe(true);
    expect(observation.executed).toBe(true);
    expect(observation.returnedSuccessfully).toBe(true);
    expect(observation.outputByteSize).toBeGreaterThan(0);

    const evaluation = resultEvaluator.evaluateObservation('run_obs_test', observation);
    expect(evaluation.isSatisfied).toBe(true);
    expect(evaluation.verificationScore).toBeGreaterThanOrEqual(0.75);
  });

  // 14. Partial Task Failure Recovery
  it('14. handles partial task failure gracefully and marks dependent steps skipped', async () => {
    const run = agentRuntime.createRun(
      'agent_workspace_analyst',
      primaryIdentity,
      'Partial failure test'
    );

    const planned = agentRuntime.planRun(run.runId, primaryIdentity);

    // Induce failure on step 3 by requesting non-existent file
    const fileStep = planned.plan!.steps.find((s) => s.stepId === 'step_3_read');
    if (fileStep) {
      fileStep.validatedInput = { path: 'non_existent_ghost_file.txt' };
    }
    agentRunStore.saveRun(planned);

    const executed = await agentRuntime.executeRun(run.runId, primaryIdentity);
    expect(executed.reflection).toBeDefined();
    expect(['PARTIAL', 'FAILED']).toContain(executed.reflection?.overallOutcome);

    // Step 4 depended on step 3, so step 4 should be SKIPPED
    const step4 = executed.plan!.steps.find((s) => s.stepId === 'step_4_summarize');
    expect(step4?.executionStatus).toBe('SKIPPED');
  });

  // 15. VION Event Integration
  it('15. connects agent lifecycle events to VION companion reactions', () => {
    let capturedVionState: string | null = null;

    const unbind = platformEventBus.subscribe<{ state: string }>(
      'vion.state.change',
      (evt) => {
        if (evt.payload?.state) {
          capturedVionState = evt.payload.state;
        }
      }
    );

    // Planning triggers THINKING
    agentEventBus.emit('agent.plan.started', 'run_vion_test', {});
    expect(capturedVionState).toBe('THINKING');

    // Approval request triggers WARNING
    agentEventBus.emit('agent.approval.requested', 'run_vion_test', {});
    expect(capturedVionState).toBe('WARNING');

    // Step started triggers EXECUTING
    agentEventBus.emit('agent.step.started', 'run_vion_test', {});
    expect(capturedVionState).toBe('EXECUTING');

    // Run completed triggers SUCCESS
    agentEventBus.emit('agent.run.completed', 'run_vion_test', {});
    expect(capturedVionState).toBe('SUCCESS');

    unbind();
  });

  // 16. API Authorization & Path Traversal Defense
  it('16. sanitizes workspace file paths and strictly rejects path traversal attempts', () => {
    // Normal workspace paths pass
    expect(sanitizeWorkspacePath('README.md')).toBe('README.md');
    expect(sanitizeWorkspacePath('config/platform.json')).toBe('config/platform.json');
    expect(sanitizeWorkspacePath('./docs/security-envelope.md')).toBe('docs/security-envelope.md');

    // Directory traversal attacks are denied
    expect(() => sanitizeWorkspacePath('../../../etc/passwd')).toThrow(/Access denied: Path traversal/);
    expect(() => sanitizeWorkspacePath('docs/../../secret.key')).toThrow(/Access denied: Path traversal/);
    expect(() => sanitizeWorkspacePath('/root/system.bin')).toThrow(/Access denied: Path traversal/);
  });

  // 17. End-to-End Governed Task Execution
  it('17. completes end-to-end governed task execution with plan, approval, execution, and reflection', async () => {
    // 1. Create run
    const run = agentRuntime.createRun(
      'agent_governed_orchestrator',
      primaryIdentity,
      'Execute complete governed workspace audit'
    );

    // 2. Plan run
    const planned = agentRuntime.planRun(run.runId, primaryIdentity);
    expect(planned.plan).toBeDefined();
    expect(planned.plan?.steps.length).toBeGreaterThan(0);

    // 3. Execute run
    const executed = await agentRuntime.executeRun(run.runId, primaryIdentity);
    expect(executed.status).toBe('COMPLETED');
    expect(executed.observations.length).toBeGreaterThan(0);
    expect(executed.evaluations.length).toBeGreaterThan(0);

    // 4. Verify reflection output
    expect(executed.reflection).toBeDefined();
    expect(executed.reflection?.overallOutcome).toBe('SUCCESS');
    expect(executed.reflection?.summary).toContain("Run 'run_");
    expect(executed.reflection?.summary).toContain('SUCCESS');
  });
});
