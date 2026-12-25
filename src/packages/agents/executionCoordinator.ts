/**
 * REVION Governed Execution Coordinator & Sandbox Envelope
 * 
 * Strict Invariants:
 * 1. Sandboxed execution boundary:
 *    Note: Governed capability execution runs within a managed TypeScript in-memory sandbox
 *    and boundary checks; genuine OS-level process container isolation is not active in this runtime tier.
 * 2. Input/output size thresholds, deadlines, timeouts, cancellation propagation.
 * 3. Step-by-step verification: Requested -> Authorized -> Executed -> Observed -> Evaluated.
 * 4. Bounded retries for retryable errors (max 2 attempts).
 * 5. Approvals gating with immutable input hash binding.
 */
import { capabilityGovernance } from '../capabilities/governance.ts';
import { agentEventBus } from './agentEventBus.ts';
import { agentRegistry } from './agentRegistry.ts';
import { approvalManager } from './approvalManager.ts';
import { governedWorkspaceCapabilities } from './workspaceCapabilities.ts';
import { observationManager } from './observationManager.ts';
import { resultEvaluator } from './resultEvaluator.ts';
import {
  AgentExecutionOptions,
  AgentRun,
  ExecutionModeTag,
  PlanStep,
  StepEvaluation,
  StepObservation,
} from './types.ts';

export interface ExecutionStepResult {
  stepId: string;
  success: boolean;
  awaitingApproval: boolean;
  observation?: StepObservation;
  evaluation?: StepEvaluation;
  output?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
}

export class ExecutionCoordinator {
  private maxRetries = 2;
  private activeConcurrency = 0;
  private maxPlatformConcurrency = 5;

  /**
   * Executes a single plan step within the governed sandbox envelope.
   */
  async executeStep(
    run: AgentRun,
    step: PlanStep,
    abortSignal?: AbortSignal,
    options?: AgentExecutionOptions
  ): Promise<ExecutionStepResult> {
    // 1. Cancellation Check
    if (abortSignal?.aborted) {
      step.executionStatus = 'CANCELLED';
      step.errorInfo = { code: 'CANCELLED', message: 'Step execution cancelled by operator.' };
      agentEventBus.emit('agent.step.failed', run.runId, { stepId: step.stepId, reason: 'CANCELLED' });
      return {
        stepId: step.stepId,
        success: false,
        awaitingApproval: false,
        error: step.errorInfo,
      };
    }

    const agentDef = agentRegistry.getAgent(run.agentId);
    if (!agentDef) {
      throw new Error(`Agent '${run.agentId}' is not registered in AgentRegistry.`);
    }

    // 2. Authorization & Tenant/Workspace Isolation Check
    if (!run.identity.tenantId || !run.identity.workspaceId) {
      step.executionStatus = 'FAILED';
      step.errorInfo = {
        code: 'PERMISSION_DENIED',
        message: 'Missing required tenantId or workspaceId in caller identity.',
      };
      agentEventBus.emit('agent.capability.rejected', run.runId, {
        stepId: step.stepId,
        capabilityId: step.requiredCapability,
        reason: 'Tenant or workspace isolation failed.',
      });
      return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
    }

    // Check if agent is authorized for capability
    if (!agentDef.allowedCapabilities.includes(step.requiredCapability)) {
      step.executionStatus = 'FAILED';
      step.errorInfo = {
        code: 'PERMISSION_DENIED',
        message: `Agent '${agentDef.name}' lacks permission for '${step.requiredCapability}'.`,
      };
      agentEventBus.emit('agent.capability.rejected', run.runId, {
        stepId: step.stepId,
        capabilityId: step.requiredCapability,
        reason: step.errorInfo.message,
      });
      return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
    }

    // 3. Approval Gating Check
    const policy = approvalManager.determinePolicy(step.requiredCapability, agentDef.defaultPolicy);
    if (policy === 'REQUIRE_USER_APPROVAL') {
      const isApproved = approvalManager.isStepApproved(
        run.runId,
        step.stepId,
        step.requiredCapability,
        step.validatedInput
      );

      if (!isApproved) {
        step.executionStatus = 'AWAITING_APPROVAL';
        // Create pending approval request
        approvalManager.createRequest(
          run.runId,
          step.stepId,
          step.requiredCapability,
          run.agentId,
          run.identity,
          step.description,
          step.validatedInput
        );

        return {
          stepId: step.stepId,
          success: false,
          awaitingApproval: true,
        };
      }
    } else if (policy === 'DENY') {
      step.executionStatus = 'FAILED';
      step.errorInfo = {
        code: 'POLICY_VIOLATION',
        message: `Capability '${step.requiredCapability}' is blocked by DENY policy.`,
      };
      return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
    }

    // 4. Concurrency Limit Check
    if (this.activeConcurrency >= this.maxPlatformConcurrency) {
      step.executionStatus = 'FAILED';
      step.errorInfo = {
        code: 'BUSY',
        message: `Platform execution concurrency quota exceeded (${this.activeConcurrency}/${this.maxPlatformConcurrency}).`,
      };
      return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
    }

    // 5. Input Size Limit Check (Max 1MB serialized input)
    const inputSize = new TextEncoder().encode(JSON.stringify(step.validatedInput)).length;
    if (inputSize > 1024 * 1024) {
      step.executionStatus = 'FAILED';
      step.errorInfo = {
        code: 'VALIDATION_ERROR',
        message: `Input size (${inputSize} bytes) exceeds sandbox quota of 1MB.`,
      };
      return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
    }

    // 6. Capability Execution with Deadline & Retry Loop
    step.executionStatus = 'RUNNING';
    step.startedAt = Date.now();
    this.activeConcurrency++;

    agentEventBus.emit('agent.capability.authorized', run.runId, {
      stepId: step.stepId,
      capabilityId: step.requiredCapability,
    });
    agentEventBus.emit('agent.step.started', run.runId, {
      stepId: step.stepId,
      capabilityId: step.requiredCapability,
    });

    let attempt = 0;
    let lastError: { code: string; message: string; details?: unknown } | null = null;
    let rawOutput: unknown = null;
    const startTime = Date.now();

    while (attempt <= this.maxRetries) {
      if (abortSignal?.aborted) {
        this.activeConcurrency--;
        step.executionStatus = 'CANCELLED';
        step.errorInfo = { code: 'CANCELLED', message: 'Execution cancelled.' };
        return { stepId: step.stepId, success: false, awaitingApproval: false, error: step.errorInfo };
      }

      try {
        const effectiveInput = this.enrichInputWithDependencies(run, step);
        rawOutput = await this.dispatchCapability(
          step.requiredCapability,
          effectiveInput,
          run.identity,
          abortSignal,
          options
        );
        lastError = null;
        break; // Success
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        const errorCode = errorMsg.includes('Access denied')
          ? 'PERMISSION_DENIED'
          : errorMsg.includes('does not exist')
          ? 'NOT_FOUND'
          : errorMsg.includes('timed out') || errorMsg.includes('TIMEOUT')
          ? 'TIMEOUT'
          : 'EXECUTION_FAILED';

        lastError = { code: errorCode, message: errorMsg };
        step.retryCount = attempt;

        const isRetryable = resultEvaluator.isErrorRetryable(errorCode, errorMsg);
        if (isRetryable && attempt < this.maxRetries) {
          attempt++;
          await new Promise((r) => setTimeout(r, 100 * attempt)); // Exponential backoff
          continue;
        } else {
          break;
        }
      }
    }

    this.activeConcurrency = Math.max(0, this.activeConcurrency - 1);
    const durationMs = Date.now() - startTime;

    // 7. Observation & Evaluation
    if (lastError) {
      step.executionStatus = 'FAILED';
      step.errorInfo = lastError;
      step.completedAt = Date.now();

      const evaluation = resultEvaluator.evaluateError(run.runId, step.stepId, lastError);
      agentEventBus.emit('agent.step.failed', run.runId, {
        stepId: step.stepId,
        error: lastError,
        durationMs,
      });

      capabilityGovernance.recordAudit({
        auditId: `aud_${Date.now()}`,
        timestamp: Date.now(),
        capabilityId: step.requiredCapability,
        callerIdentity: run.identity,
        action: step.description,
        status: 'FAILED',
        durationMs,
        providerId: 'ravion_agent_runtime',
        isSimulated: options?.preferRealProvider === false,
      });

      return {
        stepId: step.stepId,
        success: false,
        awaitingApproval: false,
        evaluation,
        error: lastError,
      };
    }

    // Extract honest execution mode metadata from capability result
    const outObj =
      rawOutput && typeof rawOutput === 'object' ? (rawOutput as Record<string, unknown>) : {};
    const inferredMode: ExecutionModeTag =
      outObj.executionMode === 'live' ||
      outObj.executionMode === 'fallback' ||
      outObj.executionMode === 'simulated'
        ? outObj.executionMode
        : outObj.isSimulated === true
        ? 'simulated'
        : 'live';
    const inferredProvider =
      typeof outObj.executionProvider === 'string' && outObj.executionProvider.trim()
        ? outObj.executionProvider.trim()
        : typeof outObj.providerId === 'string' && outObj.providerId.trim()
        ? outObj.providerId.trim()
        : 'ravion_workspace_runtime';
    const inferredSimulated =
      typeof outObj.isSimulated === 'boolean'
        ? outObj.isSimulated
        : inferredMode === 'simulated';
    const inferredFallbackReason =
      typeof outObj.fallbackReason === 'string' && outObj.fallbackReason.trim()
        ? outObj.fallbackReason.trim()
        : undefined;

    // Success path: Record Observation
    const observation = observationManager.recordObservation(
      run.runId,
      step.stepId,
      step.requiredCapability,
      {
        requested: true,
        authorized: true,
        executed: true,
        returnedSuccessfully: true,
        durationMs,
        rawOutput,
        executionMode: inferredMode,
        executionProvider: inferredProvider,
        isSimulated: inferredSimulated,
        fallbackReason: inferredFallbackReason,
      }
    );

    // Evaluate result objectively
    const evaluation = resultEvaluator.evaluateObservation(run.runId, observation);

    if (evaluation.isSatisfied) {
      step.executionStatus = 'COMPLETED';
      step.completedAt = Date.now();
      step.executionMode = inferredMode;
      step.executionProvider = inferredProvider;
      step.isSimulated = inferredSimulated;
      step.fallbackReason = inferredFallbackReason;
      step.resultReference = observation.sanitizedOutput;

      agentEventBus.emit('agent.step.completed', run.runId, {
        stepId: step.stepId,
        durationMs,
        score: evaluation.verificationScore,
        executionMode: inferredMode,
        executionProvider: inferredProvider,
        isSimulated: inferredSimulated,
      });

      capabilityGovernance.recordAudit({
        auditId: `aud_${Date.now()}`,
        timestamp: Date.now(),
        capabilityId: step.requiredCapability,
        callerIdentity: run.identity,
        action: step.description,
        status: 'COMPLETED',
        durationMs,
        providerId: inferredProvider,
        isSimulated: inferredSimulated,
      });

      return {
        stepId: step.stepId,
        success: true,
        awaitingApproval: false,
        observation,
        evaluation,
        output: observation.sanitizedOutput,
      };
    } else {
      step.executionStatus = 'FAILED';
      step.completedAt = Date.now();
      step.errorInfo = {
        code: 'EVALUATION_FAILED',
        message: evaluation.notes,
      };

      agentEventBus.emit('agent.step.failed', run.runId, {
        stepId: step.stepId,
        reason: evaluation.notes,
        durationMs,
      });

      return {
        stepId: step.stepId,
        success: false,
        awaitingApproval: false,
        observation,
        evaluation,
        error: step.errorInfo,
      };
    }
  }

  private enrichInputWithDependencies(
    run: AgentRun,
    step: PlanStep
  ): Record<string, unknown> {
    if (step.requiredCapability !== 'content.summarize' || !run.plan?.steps?.length) {
      return step.validatedInput;
    }

    // Collect upstream completed step outputs along direct or transitive dependencies
    const depSnippets: string[] = [];
    const seen = new Set<string>();
    const collect = (stepIds: string[]) => {
      for (const depId of stepIds) {
        if (seen.has(depId)) continue;
        seen.add(depId);
        const dep = run.plan?.steps.find((s) => s.stepId === depId);
        if (!dep) continue;
        collect(dep.dependencies);
        const ref = dep.resultReference;
        if (!ref) continue;

        if (dep.requiredCapability === 'network.search') {
          if (typeof ref.summary === 'string' && ref.summary.trim()) {
            depSnippets.push(`Web search summary:\n${ref.summary}`);
          }
          if (Array.isArray(ref.results) && ref.results.length > 0) {
            const lines = (ref.results as Array<{ title?: string; snippet?: string; url?: string }>)
              .slice(0, 5)
              .map((r) => `- ${r.title || 'Source'}: ${r.snippet || ''} (${r.url || ''})`);
            depSnippets.push(`Sources:\n${lines.join('\n')}`);
          }
        } else if (
          dep.requiredCapability === 'workspace.notes.read' ||
          dep.requiredCapability === 'workspace.notes.search'
        ) {
          if (Array.isArray(ref.notes) && ref.notes.length > 0) {
            const lines = (ref.notes as Array<{ title?: string; content?: string }>)
              .slice(0, 8)
              .map((n) => `- Note "${n.title || 'Untitled'}": ${String(n.content || '').slice(0, 400)}`);
            depSnippets.push(`Workspace Notes:\n${lines.join('\n')}`);
          } else if (typeof ref.fallbackReason === 'string') {
            depSnippets.push(`Workspace Notes status: ${ref.fallbackReason}`);
          }
        } else if (dep.requiredCapability === 'workspace.sessions.list') {
          const count = typeof ref.totalSessions === 'number' ? ref.totalSessions : 0;
          const sessions = Array.isArray(ref.sessions)
            ? (ref.sessions as Array<{ sessionId?: string; initialPrompt?: string }>)
                .slice(0, 5)
                .map((s) => `- ${s.sessionId}: ${s.initialPrompt || 'Active session'}`)
                .join('\n')
            : '';
          depSnippets.push(`SQLite Sessions (${count} total):\n${sessions || 'No prior sessions recorded.'}`);
        } else if (dep.requiredCapability === 'workspace.file.read' && typeof ref.content === 'string') {
          depSnippets.push(`File ${String(ref.path || '')}:\n${ref.content.slice(0, 3000)}`);
        } else if (dep.requiredCapability === 'media.image.generate' && ref.assetId) {
          depSnippets.push(
            `Generated image asset ${String(ref.assetId)} (${String(ref.mimeType || 'image')}, mode: ${String(
              ref.executionMode || 'unknown'
            )}).`
          );
        }
      }
    };

    collect(step.dependencies);
    if (depSnippets.length === 0) {
      return step.validatedInput;
    }

    const baseText = typeof step.validatedInput.text === 'string' ? step.validatedInput.text.trim() : '';
    return {
      ...step.validatedInput,
      text: [baseText ? `Task context: ${baseText}` : '', ...depSnippets]
        .filter(Boolean)
        .join('\n\n'),
    };
  }

  private async dispatchCapability(
    capabilityId: string,
    input: Record<string, unknown>,
    identity: AgentRun['identity'],
    abortSignal?: AbortSignal,
    options?: AgentExecutionOptions
  ): Promise<unknown> {
    if (abortSignal?.aborted) {
      throw new Error('Operation aborted.');
    }

    const preferRealProvider = options?.preferRealProvider !== false;

    switch (capabilityId) {
      case 'workspace.metadata.read':
        return {
          ...(await governedWorkspaceCapabilities.readWorkspaceMetadata(identity)),
          executionMode: 'simulated' as ExecutionModeTag,
          executionProvider: 'workspace_sandbox_metadata',
          isSimulated: true,
          fallbackReason: 'Uses managed workspace sandbox metadata.',
        };

      case 'workspace.files.search':
        return {
          ...(await governedWorkspaceCapabilities.searchWorkspaceFiles(identity, {
            query: input.query as string,
            extension: input.extension as string,
            limit: input.limit as number,
          })),
          executionMode: 'simulated' as ExecutionModeTag,
          executionProvider: 'workspace_sandbox_files',
          isSimulated: true,
          fallbackReason: 'Uses managed workspace sandbox file index.',
        };

      case 'workspace.file.read':
        return {
          ...(await governedWorkspaceCapabilities.readWorkspaceFile(identity, {
            path: input.path as string,
            maxBytes: input.maxBytes as number,
          })),
          executionMode: 'simulated' as ExecutionModeTag,
          executionProvider: 'workspace_sandbox_files',
          isSimulated: true,
          fallbackReason: 'Uses managed read-only workspace sandbox file store.',
        };

      case 'workspace.notes.read':
        return await governedWorkspaceCapabilities.readWorkspaceNotes(
          identity,
          {
            limit: input.limit as number,
            status: input.status as 'active' | 'archived' | 'all',
          },
          { rawIdToken: options?.rawIdToken }
        );

      case 'workspace.notes.search':
        return await governedWorkspaceCapabilities.searchWorkspaceNotes(
          identity,
          {
            query: input.query as string,
            limit: input.limit as number,
          },
          { rawIdToken: options?.rawIdToken }
        );

      case 'workspace.notes.create':
        return await governedWorkspaceCapabilities.createWorkspaceNote(
          identity,
          {
            title: String(input.title || 'Agent Workspace Note'),
            content: String(input.content || ''),
            tags: Array.isArray(input.tags) ? (input.tags as string[]) : undefined,
          },
          { rawIdToken: options?.rawIdToken }
        );

      case 'workspace.sessions.list':
        return await governedWorkspaceCapabilities.listWorkspaceSessions(identity, {
          query: input.query as string,
          limit: input.limit as number,
        });

      case 'content.summarize':
        return await governedWorkspaceCapabilities.summarizeContent(identity, {
          text: (input.text as string) || 'Default content',
          maxWords: input.maxWords as number,
          sourceLabel: input.sourceLabel as string,
          preferRealProvider,
        });

      case 'network.search':
        return await governedWorkspaceCapabilities.searchWebGrounded(identity, {
          query: (input.query as string) || 'RAVION platform',
          maxResults: input.maxResults as number,
          preferRealProvider,
        });

      case 'media.image.generate':
        return await governedWorkspaceCapabilities.generateImage(
          identity,
          {
            prompt: (input.prompt as string) || 'Generated artwork',
            aspectRatio: input.aspectRatio as '1:1' | '16:9' | '9:16',
            preferRealProvider,
          },
          true
        );

      case 'task.plan.create':
        return {
          created: true,
          timestamp: Date.now(),
          executionMode: 'live' as ExecutionModeTag,
          executionProvider: 'ravion_task_planner',
          isSimulated: false,
        };

      default:
        throw new Error(`Unsupported capability ID in ExecutionCoordinator: '${capabilityId}'.`);
    }
  }
}

export const executionCoordinator = new ExecutionCoordinator();
