/**
 * REVION Agent Runtime — Lifecycle Orchestrator
 * 
 * Strict Invariants:
 * 1. Lifecycle: PLAN → EXECUTE → OBSERVE → EVALUATE → REFLECT
 * 2. Supported statuses:
 *    CREATED, PLANNING, AWAITING_APPROVAL, EXECUTING, OBSERVING, EVALUATING, COMPLETED, FAILED, CANCELLED
 * 3. Never give an agent unrestricted system access.
 * 4. Cancellation propagation & clean recovery from partial failures.
 * 5. Strictly scoped to tenantId, userId, and workspaceId.
 */
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { agentEventBus } from './agentEventBus.ts';
import { agentRegistry } from './agentRegistry.ts';
import { agentRunStore } from './agentRunStore.ts';
import { approvalManager } from './approvalManager.ts';
import { executionCoordinator } from './executionCoordinator.ts';
import { reflectionManager } from './reflectionManager.ts';
import { taskPlanner } from './taskPlanner.ts';
import { AgentExecutionOptions, AgentRun } from './types.ts';

export class AgentRuntime {
  private activeAbortControllers: Map<string, AbortController> = new Map();

  /**
   * 1. CREATE RUN
   */
  createRun(
    agentId: string,
    identity: ScopedMemoryIdentity,
    userPrompt: string,
    parameters: Record<string, unknown> = {}
  ): AgentRun {
    const agentDef = agentRegistry.getAgent(agentId);
    if (!agentDef) {
      throw new Error(`Agent '${agentId}' not found in AgentRegistry.`);
    }

    const sanitizedPrompt = boundaryGuard.scanForSecrets(userPrompt).redactedText;
    const sanitizedParameters = boundaryGuard.sanitizePayload(parameters);
    const runId = `run_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const run: AgentRun = {
      runId,
      agentId,
      status: 'CREATED',
      lifecyclePhase: 'PLAN',
      identity: { ...identity },
      userPrompt: sanitizedPrompt,
      parameters: sanitizedParameters,
      observations: [],
      evaluations: [],
      approvals: [],
      createdAt: Date.now(),
      timeoutMs: agentDef.timeoutMs || 45000,
    };

    agentRunStore.saveRun(run);
    agentEventBus.emit('agent.run.created', runId, { agentId, prompt: sanitizedPrompt }, agentId);

    return run;
  }

  /**
   * 2. PLAN RUN
   */
  planRun(runId: string, callerIdentity?: ScopedMemoryIdentity): AgentRun {
    const run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Agent run '${runId}' not found.`);
    }

    const agentDef = agentRegistry.getAgent(run.agentId);
    if (!agentDef) {
      throw new Error(`Agent '${run.agentId}' not found.`);
    }

    run.status = 'PLANNING';
    run.lifecyclePhase = 'PLAN';
    agentEventBus.emit('agent.plan.started', runId, { agentId: run.agentId }, run.agentId);

    const plan = taskPlanner.createPlan(runId, agentDef, run.userPrompt, run.parameters);

    if (plan.validationStatus === 'INVALID') {
      run.status = 'FAILED';
      run.completedAt = Date.now();
      run.error = {
        code: 'VALIDATION_ERROR',
        message: `Plan validation failed: ${(plan.validationErrors || []).join('; ')}`,
      };
      run.plan = plan;
      agentRunStore.saveRun(run);
      agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);
      return run;
    }

    run.plan = plan;
    agentEventBus.emit('agent.plan.completed', runId, {
      planId: plan.planId,
      stepCount: plan.steps.length,
    }, run.agentId);

    agentRunStore.saveRun(run);
    return run;
  }

  /**
   * 2b. ASYNC DYNAMIC PLAN RUN (uses connected LLM when available, static fallback otherwise)
   */
  async planRunAsync(
    runId: string,
    callerIdentity?: ScopedMemoryIdentity,
    options?: { preferredProviderId?: 'ollama' | 'gemini'; model?: string }
  ): Promise<AgentRun> {
    const run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Agent run '${runId}' not found.`);
    }

    const agentDef = agentRegistry.getAgent(run.agentId);
    if (!agentDef) {
      throw new Error(`Agent '${run.agentId}' not found.`);
    }

    run.status = 'PLANNING';
    run.lifecyclePhase = 'PLAN';
    agentEventBus.emit('agent.plan.started', runId, { agentId: run.agentId }, run.agentId);

    const plan = await taskPlanner.createPlanDynamic(
      runId,
      agentDef,
      run.userPrompt,
      run.parameters,
      options
    );

    if (plan.validationStatus === 'INVALID') {
      run.status = 'FAILED';
      run.completedAt = Date.now();
      run.error = {
        code: 'VALIDATION_ERROR',
        message: `Plan validation failed: ${(plan.validationErrors || []).join('; ')}`,
      };
      run.plan = plan;
      agentRunStore.saveRun(run);
      agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);
      return run;
    }

    run.plan = plan;
    agentEventBus.emit(
      'agent.plan.completed',
      runId,
      {
        planId: plan.planId,
        stepCount: plan.steps.length,
        planningSource: plan.planningSource,
        plannerModel: plan.plannerModel,
      },
      run.agentId
    );

    agentRunStore.saveRun(run);
    return run;
  }

  /**
   * 3. EXECUTE RUN
   * Follows PLAN -> EXECUTE -> OBSERVE -> EVALUATE -> REFLECT
   */
  async executeRun(
    runId: string,
    callerIdentity?: ScopedMemoryIdentity,
    options?: AgentExecutionOptions
  ): Promise<AgentRun> {
    let run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Agent run '${runId}' not found.`);
    }

    if (run.status === 'CANCELLED' || run.status === 'COMPLETED') {
      return run;
    }

    if (!run.plan || run.status === 'CREATED') {
      run = await this.planRunAsync(runId, callerIdentity);
      if (run.status === 'FAILED') {
        return run;
      }
    }

    if (run.status === 'CANCELLED' || run.status === 'COMPLETED') {
      return run;
    }

    // Check if run already timed out
    if (run.timeoutMs <= 5 || (run.startedAt && Date.now() - run.startedAt >= run.timeoutMs)) {
      run.status = 'FAILED';
      run.completedAt = Date.now();
      run.error = {
        code: 'TIMEOUT',
        message: `Execution exceeded timeout deadline of ${run.timeoutMs}ms.`,
      };
      agentRunStore.saveRun(run);
      agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);
      return run;
    }

    const abortController = new AbortController();
    this.activeAbortControllers.set(runId, abortController);

    // Timeout guard for entire run
    const timeoutHandle = setTimeout(() => {
      abortController.abort();
    }, run.timeoutMs);

    run.status = 'EXECUTING';
    run.lifecyclePhase = 'EXECUTE';
    run.startedAt = run.startedAt || Date.now();
    agentRunStore.saveRun(run);

    try {
      const batches = taskPlanner.getTopologicalBatches(run.plan!.steps);
      let hitApprovalPause = false;
      let hasStepFailure = false;

      for (const batch of batches) {
        if (abortController.signal.aborted) {
          run.status = 'CANCELLED';
          run.completedAt = Date.now();
          run.error = { code: 'CANCELLED', message: 'Task execution cancelled.' };
          agentEventBus.emit('agent.run.cancelled', runId, {}, run.agentId);
          break;
        }

        if (hitApprovalPause || hasStepFailure) {
          break;
        }

        // Execute batch steps concurrently (independent steps)
        const stepPromises = batch.map(async (step) => {
          if (step.executionStatus === 'COMPLETED' || step.executionStatus === 'SKIPPED') {
            return { stepId: step.stepId, success: true, awaitingApproval: false };
          }

          // Check if prerequisite dependencies succeeded
          const failedDep = step.dependencies.some((depId) => {
            const depStep = run.plan!.steps.find((s) => s.stepId === depId);
            return !depStep || depStep.executionStatus !== 'COMPLETED';
          });

          if (failedDep) {
            step.executionStatus = 'SKIPPED';
            return {
              stepId: step.stepId,
              success: false,
              awaitingApproval: false,
              error: { code: 'DEPENDENCY_FAILED', message: 'Prerequisite step failed.' },
            };
          }

          return await executionCoordinator.executeStep(
            run,
            step,
            abortController.signal,
            options
          );
        });

        const batchResults = await Promise.all(stepPromises);

        for (const res of batchResults) {
          if (res.awaitingApproval) {
            hitApprovalPause = true;
          }
          if (res.observation) {
            run.observations.push(res.observation);
          }
          if (res.evaluation) {
            run.evaluations.push(res.evaluation);
          }
          if (!res.success && !res.awaitingApproval) {
            hasStepFailure = true;
          }
        }
      }

      if (hasStepFailure && run.plan?.steps) {
        run.plan.steps.forEach((s) => {
          if (s.executionStatus === 'PENDING' || s.executionStatus === 'READY') {
            s.executionStatus = 'SKIPPED';
          }
        });
      }

      clearTimeout(timeoutHandle);
      this.activeAbortControllers.delete(runId);

      // Handle pause for human approval
      if (hitApprovalPause) {
        run.status = 'AWAITING_APPROVAL';
        run.approvals = approvalManager.getPendingForRun(runId);
        agentRunStore.saveRun(run);
        return run;
      }

      // 4. OBSERVE & EVALUATE
      run.status = 'OBSERVING';
      run.lifecyclePhase = 'OBSERVE';
      run.status = 'EVALUATING';
      run.lifecyclePhase = 'EVALUATE';

      // 5. REFLECT
      run.lifecyclePhase = 'REFLECT';
      const reflection = reflectionManager.createReflection(run);
      run.reflection = reflection;
      run.completedAt = Date.now();

      if (abortController.signal.aborted || reflection.overallOutcome === 'CANCELLED') {
        run.status = 'CANCELLED';
      } else if (reflection.overallOutcome === 'SUCCESS') {
        run.status = 'COMPLETED';
        agentEventBus.emit('agent.run.completed', runId, {
          reflectionId: reflection.reflectionId,
          artifactsCount: reflection.observableArtifacts.length,
        }, run.agentId);
      } else if (reflection.overallOutcome === 'PARTIAL') {
        run.status = 'COMPLETED'; // Partial task completed
        agentEventBus.emit('agent.run.completed', runId, {
          reflectionId: reflection.reflectionId,
          outcome: 'PARTIAL',
        }, run.agentId);
      } else {
        run.status = 'FAILED';
        run.error = run.error || {
          code: 'EXECUTION_FAILED',
          message: reflection.summary,
        };
        agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);
      }

      agentRunStore.saveRun(run);
      return run;
    } catch (err: unknown) {
      clearTimeout(timeoutHandle);
      this.activeAbortControllers.delete(runId);

      const errorMsg = err instanceof Error ? err.message : String(err);
      run.status = 'FAILED';
      run.completedAt = Date.now();
      run.error = { code: 'RUNTIME_ERROR', message: errorMsg };
      run.reflection = reflectionManager.createReflection(run);

      agentRunStore.saveRun(run);
      agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);
      return run;
    }
  }

  /**
   * 4. APPROVE STEP & RESUME
   */
  async approveStep(
    runId: string,
    approvalId: string,
    userId: string,
    callerIdentity?: ScopedMemoryIdentity,
    options?: AgentExecutionOptions
  ): Promise<AgentRun> {
    const run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Run '${runId}' not found.`);
    }

    approvalManager.grantApproval(approvalId, userId);
    return await this.executeRun(runId, callerIdentity, options);
  }

  /**
   * 5. DENY STEP
   */
  async denyStep(
    runId: string,
    approvalId: string,
    userId: string,
    reason?: string,
    callerIdentity?: ScopedMemoryIdentity
  ): Promise<AgentRun> {
    const run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Run '${runId}' not found.`);
    }

    const req = approvalManager.denyApproval(approvalId, userId, reason);

    // Mark the corresponding step as FAILED
    if (run.plan?.steps) {
      const step = run.plan.steps.find((s) => s.stepId === req.stepId);
      if (step) {
        step.executionStatus = 'FAILED';
        step.errorInfo = {
          code: 'APPROVAL_DENIED',
          message: req.rejectionReason || 'User denied approval.',
        };
      }
    }

    run.status = 'FAILED';
    run.completedAt = Date.now();
    run.error = {
      code: 'APPROVAL_DENIED',
      message: req.rejectionReason || 'User denied approval.',
    };
    run.reflection = reflectionManager.createReflection(run);

    agentRunStore.saveRun(run);
    agentEventBus.emit('agent.run.failed', runId, { error: run.error }, run.agentId);

    return run;
  }

  /**
   * 6. CANCEL RUN
   */
  cancelRun(runId: string, callerIdentity?: ScopedMemoryIdentity): AgentRun {
    const run = agentRunStore.getRun(runId, callerIdentity);
    if (!run) {
      throw new Error(`Run '${runId}' not found.`);
    }

    const controller = this.activeAbortControllers.get(runId);
    if (controller) {
      controller.abort();
      this.activeAbortControllers.delete(runId);
    }

    run.status = 'CANCELLED';
    run.completedAt = Date.now();
    run.error = { code: 'CANCELLED', message: 'Agent run cancelled by operator.' };
    run.reflection = reflectionManager.createReflection(run);

    // Cancel pending approvals
    if (run.approvals) {
      run.approvals.forEach((appr) => {
        if (appr.status === 'PENDING') {
          approvalManager.cancelApproval(appr.approvalId);
        }
      });
    }

    agentRunStore.saveRun(run);
    agentEventBus.emit('agent.run.cancelled', runId, {}, run.agentId);

    return run;
  }
}

export const agentRuntime = new AgentRuntime();
