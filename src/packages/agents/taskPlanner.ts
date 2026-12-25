/**
 * REVION Task Planner & Plan Validator
 * 
 * Strict Invariants:
 * 1. Plans are strictly structured data (not free-form strings).
 * 2. Validate plan before executing:
 *    - Circular dependency rejection (cycle detection via DFS / topological sort).
 *    - Reject invalid capability references (must be registered).
 *    - Reject unauthorized capabilities (not in AgentDefinition.allowedCapabilities).
 *    - Reject excessive step counts (> agent.maxPlanSteps).
 *    - Validate input parameters.
 * 3. Calculate topological execution batches for ordered dependency resolution.
 */
import { AgentDefinition, PlanStep, TaskPlan } from './types.ts';
import { approvalManager } from './approvalManager.ts';
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { geminiProviderAdapter } from '../providers/geminiAdapter.ts';
import { localModelRuntime } from '../providers/localModelRuntime.ts';

export interface DynamicPlanOptions {
  preferredProviderId?: 'ollama' | 'gemini';
  model?: string;
  timeoutMs?: number;
}

export class TaskPlanner {
  // Known registered platform capability IDs
  private registeredCapabilities = new Set([
    'workspace.metadata.read',
    'workspace.files.search',
    'workspace.file.read',
    'workspace.notes.read',
    'workspace.notes.search',
    'workspace.notes.create',
    'workspace.sessions.list',
    'task.plan.create',
    'content.summarize',
    'network.search',
    'media.image.generate',
    'media.image.edit',
    'media.video.generate',
    'media.image.animate',
    'media.music.generate',
    'voice.conversation',
    'audio.transcribe',
  ]);

  /**
   * Validates a TaskPlan against safety rules, capability boundaries, and graph constraints.
   */
  validatePlan(plan: TaskPlan, agentDef: AgentDefinition): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!plan.steps || plan.steps.length === 0) {
      errors.push('Plan must contain at least one step.');
      return { valid: false, errors };
    }

    // 1. Excessive step count check
    if (plan.steps.length > agentDef.maxPlanSteps) {
      errors.push(
        `Excessive plan steps: Plan contains ${plan.steps.length} steps, exceeding maximum permitted of ${agentDef.maxPlanSteps} for agent '${agentDef.name}'.`
      );
    }

    const stepIdSet = new Set<string>();
    plan.steps.forEach((step) => {
      if (stepIdSet.has(step.stepId)) {
        errors.push(`Duplicate step ID detected: '${step.stepId}'.`);
      }
      stepIdSet.add(step.stepId);
    });

    // 2. Validate individual step capability authorizations and schemas
    plan.steps.forEach((step) => {
      // Capability existence check
      if (!this.registeredCapabilities.has(step.requiredCapability)) {
        errors.push(
          `Invalid capability reference: '${step.requiredCapability}' is not a registered platform capability.`
        );
      }

      // Capability permission scope check for the agent
      if (!agentDef.allowedCapabilities.includes(step.requiredCapability)) {
        errors.push(
          `Unauthorized capability: Agent '${agentDef.name}' is not authorized to invoke '${step.requiredCapability}'.`
        );
      }

      // Check self-dependency
      if (step.dependencies.includes(step.stepId)) {
        errors.push(`Self-dependency error: Step '${step.stepId}' cannot depend on itself.`);
      }

      // Check dependency existence
      step.dependencies.forEach((depId) => {
        if (!stepIdSet.has(depId)) {
          errors.push(
            `Missing dependency: Step '${step.stepId}' depends on unknown step '${depId}'.`
          );
        }
      });
    });

    // 3. Circular dependency detection (Cycle Detection via DFS)
    const cycle = this.detectCircularDependency(plan.steps);
    if (cycle) {
      errors.push(`Circular dependency detected: Steps form a dependency cycle: ${cycle.join(' -> ')}.`);
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Detects circular dependencies using DFS graph coloring.
   * Returns cycle path if found, or null if acyclic.
   */
  private detectCircularDependency(steps: PlanStep[]): string[] | null {
    const adjList = new Map<string, string[]>();
    steps.forEach((s) => {
      adjList.set(s.stepId, [...s.dependencies]);
    });

    // 0: unvisited, 1: visiting (in stack), 2: visited
    const visited = new Map<string, number>();
    const parentMap = new Map<string, string>();
    const pathStack: string[] = [];

    const dfs = (node: string): string[] | null => {
      visited.set(node, 1);
      pathStack.push(node);

      const neighbors = adjList.get(node) || [];
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor) || visited.get(neighbor) === 0) {
          parentMap.set(neighbor, node);
          const res = dfs(neighbor);
          if (res) return res;
        } else if (visited.get(neighbor) === 1) {
          // Cycle found!
          const cycleStartIdx = pathStack.indexOf(neighbor);
          const cycle = pathStack.slice(cycleStartIdx);
          cycle.push(neighbor);
          return cycle;
        }
      }

      pathStack.pop();
      visited.set(node, 2);
      return null;
    };

    for (const step of steps) {
      if (!visited.has(step.stepId) || visited.get(step.stepId) === 0) {
        const cycle = dfs(step.stepId);
        if (cycle) return cycle;
      }
    }

    return null;
  }

  /**
   * Resolves steps into topological execution tiers/batches for orderly execution.
   */
  getTopologicalBatches(steps: PlanStep[]): PlanStep[][] {
    const remaining = new Map<string, PlanStep>();
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>(); // stepId -> steps that depend on it

    steps.forEach((s) => {
      remaining.set(s.stepId, s);
      inDegree.set(s.stepId, s.dependencies.length);
      dependents.set(s.stepId, []);
    });

    steps.forEach((s) => {
      s.dependencies.forEach((dep) => {
        if (dependents.has(dep)) {
          dependents.get(dep)!.push(s.stepId);
        }
      });
    });

    const batches: PlanStep[][] = [];

    while (remaining.size > 0) {
      const currentBatch: PlanStep[] = [];

      remaining.forEach((step, stepId) => {
        if ((inDegree.get(stepId) || 0) === 0) {
          currentBatch.push(step);
        }
      });

      if (currentBatch.length === 0) {
        // Break out to prevent infinite loop if invalid graph slipped through
        break;
      }

      currentBatch.forEach((step) => {
        remaining.delete(step.stepId);
        const deps = dependents.get(step.stepId) || [];
        deps.forEach((depId) => {
          const currentDeg = inDegree.get(depId) || 0;
          inDegree.set(depId, Math.max(0, currentDeg - 1));
        });
      });

      batches.push(currentBatch);
    }

    return batches;
  }

  /**
   * Generates a structured TaskPlan based on agent definition and user prompt.
   */
  createPlan(
    runId: string,
    agentDef: AgentDefinition,
    userPrompt: string,
    parameters: Record<string, unknown> = {}
  ): TaskPlan {
    const planId = `plan_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    let steps: PlanStep[] = [];

    // If explicit custom steps are passed in parameters, validate and map them
    if (Array.isArray(parameters.customSteps) && parameters.customSteps.length > 0) {
      steps = parameters.customSteps.map((s, idx) => {
        const policy = approvalManager.determinePolicy(s.requiredCapability, agentDef.defaultPolicy);
        return {
          stepId: s.stepId || `step_${idx + 1}`,
          description: s.description || `Step ${idx + 1}: ${s.requiredCapability}`,
          requiredCapability: s.requiredCapability,
          validatedInput: s.validatedInput || {},
          dependencies: Array.isArray(s.dependencies) ? s.dependencies : [],
          permissionRequirements: s.permissionRequirements || [s.requiredCapability],
          approvalRequirement: policy === 'REQUIRE_USER_APPROVAL' ? 'REQUIRE_USER_APPROVAL' : 'NONE',
          executionStatus: 'PENDING',
          retryCount: 0,
        };
      });
    } else {
      // Generate standard archetype plan according to agent role
      if (agentDef.id === 'agent_workspace_analyst') {
        steps = [
          {
            stepId: 'step_1_meta',
            description: 'Inspect user SQLite workspace sessions and metadata',
            requiredCapability: 'workspace.sessions.list',
            validatedInput: { query: typeof parameters.query === 'string' ? parameters.query : undefined, limit: 10 },
            dependencies: [],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_2_search',
            description: 'Search synced Workspace Notes matching task context',
            requiredCapability: 'workspace.notes.search',
            validatedInput: { query: (parameters.query as string) || '', limit: 10 },
            dependencies: ['step_1_meta'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_3_read',
            description: 'Read permitted project documentation file',
            requiredCapability: 'workspace.file.read',
            validatedInput: { path: (parameters.filePath as string) || 'docs/security-envelope.md' },
            dependencies: ['step_2_search'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_4_summarize',
            description: 'Synthesize sessions, Workspace Notes, and workspace document findings',
            requiredCapability: 'content.summarize',
            validatedInput: {
              text: userPrompt || 'Summarize workspace sessions, notes, and security envelope findings',
              maxWords: 120,
              sourceLabel: 'workspace_analyst_pipeline',
            },
            dependencies: ['step_3_read'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
        ];
      } else if (agentDef.id === 'agent_research_synthesizer') {
        steps = [
          {
            stepId: 'step_1_search',
            description: 'Execute live grounded web search query',
            requiredCapability: 'network.search',
            validatedInput: { query: (parameters.query as string) || userPrompt || 'RAVION platform', maxResults: 5 },
            dependencies: [],
            permissionRequirements: ['network.search'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_2_summarize',
            description: 'Sanitize grounded results and synthesize key findings',
            requiredCapability: 'content.summarize',
            validatedInput: {
              text: userPrompt || 'Synthesize grounded search findings',
              maxWords: 140,
              sourceLabel: 'grounded_web_research',
            },
            dependencies: ['step_1_search'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
        ];
      } else if (agentDef.id === 'agent_creative_director') {
        steps = [
          {
            stepId: 'step_1_image_gen',
            description: 'Generate visual asset via governed media pipeline',
            requiredCapability: 'media.image.generate',
            validatedInput: {
              prompt: (parameters.prompt as string) || userPrompt || 'Futuristic minimal obsidian studio interface concept',
              aspectRatio: (parameters.aspectRatio as '1:1' | '16:9' | '9:16') || '16:9',
            },
            dependencies: [],
            permissionRequirements: ['media.generate'],
            approvalRequirement: 'REQUIRE_USER_APPROVAL',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_2_summary',
            description: 'Summarize generated asset metadata and creative brief',
            requiredCapability: 'content.summarize',
            validatedInput: {
              text: userPrompt || 'Visual asset generation summary',
              maxWords: 80,
              sourceLabel: 'creative_director_pipeline',
            },
            dependencies: ['step_1_image_gen'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
        ];
      } else {
        // Governed orchestrator default multi-capability plan
        steps = [
          {
            stepId: 'step_1_inspect',
            description: 'Inspect user SQLite sessions and Workspace Notes',
            requiredCapability: 'workspace.sessions.list',
            validatedInput: { limit: 10 },
            dependencies: [],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_2_notes',
            description: 'Read user synced Workspace Notes',
            requiredCapability: 'workspace.notes.read',
            validatedInput: { limit: 10, status: 'active' },
            dependencies: ['step_1_inspect'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
          {
            stepId: 'step_3_summarize',
            description: 'Synthesize governed workspace brief',
            requiredCapability: 'content.summarize',
            validatedInput: {
              text: userPrompt || 'Workspace validated under governed policies',
              maxWords: 120,
              sourceLabel: 'governed_orchestrator',
            },
            dependencies: ['step_2_notes'],
            permissionRequirements: ['workspace.read'],
            approvalRequirement: 'NONE',
            executionStatus: 'PENDING',
            retryCount: 0,
          },
        ];
      }
    }

    const isCustom = Array.isArray(parameters.customSteps) && parameters.customSteps.length > 0;
    const plan: TaskPlan = {
      planId,
      runId,
      title: `Execution Plan for ${agentDef.name}`,
      goal: userPrompt || 'Autonomous governed task coordination',
      steps,
      createdAt: Date.now(),
      estimatedDurationMs: steps.length * 1500,
      validationStatus: 'VALID',
      planningSource: isCustom ? 'CUSTOM_STEPS' : 'STATIC_FALLBACK',
    };

    const validation = this.validatePlan(plan, agentDef);
    if (!validation.valid) {
      plan.validationStatus = 'INVALID';
      plan.validationErrors = validation.errors;
    }

    return plan;
  }

  /**
   * Dynamically generates a structured DAG TaskPlan using a connected LLM provider
   * (local Ollama or cloud Gemini), validates it against the strict DAG & capability
   * schema, and cleanly falls back to static templates when offline or invalid.
   */
  async createPlanDynamic(
    runId: string,
    agentDef: AgentDefinition,
    userPrompt: string,
    parameters: Record<string, unknown> = {},
    options: DynamicPlanOptions = {}
  ): Promise<TaskPlan> {
    // Explicit custom steps always bypass LLM planning so caller-provided DAGs are respected
    if (Array.isArray(parameters.customSteps) && parameters.customSteps.length > 0) {
      return this.createPlan(runId, agentDef, userPrompt, parameters);
    }

    const providerChoice = this.selectConnectedPlanningProvider(options.preferredProviderId);
    if (!providerChoice) {
      const fallback = this.createPlan(runId, agentDef, userPrompt, parameters);
      fallback.planningSource = 'STATIC_FALLBACK';
      fallback.fallbackReason = 'No live LLM provider (Ollama or Gemini) is currently connected.';
      return fallback;
    }

    const { providerId, provider, model } = providerChoice;
    const allowedCaps = agentDef.allowedCapabilities.filter((c) =>
      this.registeredCapabilities.has(c)
    );
    const maxSteps = Math.max(1, agentDef.maxPlanSteps);

    const systemInstruction = [
      'You are the RAVION Task Planner. Output ONLY a single valid JSON object with NO markdown prose or commentary.',
      'JSON schema:',
      '{"title": string, "steps": [{"stepId": string, "description": string, "requiredCapability": string, "validatedInput": object, "dependencies": string[]}]}',
      `Strict constraints:`,
      `- Allowed capabilities ONLY: ${JSON.stringify(allowedCaps)}`,
      `- Maximum steps: ${maxSteps}`,
      `- Dependencies MUST form an acyclic DAG referencing earlier stepIds.`,
      `- Every step must have a unique stepId like "step_1", "step_2".`,
    ].join('\n');

    const promptText = [
      `Agent: ${agentDef.name} (${agentDef.role})`,
      `Agent instructions: ${agentDef.systemInstruction}`,
      `User goal: ${userPrompt || 'Autonomous governed task coordination'}`,
      `Parameters: ${JSON.stringify(parameters)}`,
      'Return ONLY the JSON plan.',
    ].join('\n');

    try {
      const response = await provider.generateText({
        requestId: `plan_${runId}_${Date.now()}`,
        model: options.model || model,
        systemInstruction,
        messages: [{ role: 'user', parts: [{ text: promptText }] }],
        temperature: 0.2,
        maxTokens: 1500,
        timeoutMs: options.timeoutMs || 15000,
      });

      const parsed = this.extractJsonObject(response.text);
      if (!parsed || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
        throw new Error('LLM planner returned no valid JSON steps array.');
      }

      const steps: PlanStep[] = parsed.steps.map((raw: unknown, idx: number) => {
        const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const requiredCapability =
          typeof item.requiredCapability === 'string' ? item.requiredCapability.trim() : '';
        const policy = approvalManager.determinePolicy(requiredCapability, agentDef.defaultPolicy);
        const rawInput =
          item.validatedInput && typeof item.validatedInput === 'object' && !Array.isArray(item.validatedInput)
            ? (item.validatedInput as Record<string, unknown>)
            : {};
        const sanitizedInput = boundaryGuard.sanitizePayload(rawInput);

        const rawDeps = Array.isArray(item.dependencies)
          ? item.dependencies.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
          : [];

        const rawPerms = Array.isArray(item.permissionRequirements)
          ? item.permissionRequirements.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          : [requiredCapability];

        return {
          stepId:
            typeof item.stepId === 'string' && item.stepId.trim().length > 0
              ? item.stepId.trim()
              : `step_${idx + 1}`,
          description:
            typeof item.description === 'string' && item.description.trim().length > 0
              ? item.description.trim().slice(0, 300)
              : `Step ${idx + 1}: ${requiredCapability}`,
          requiredCapability,
          validatedInput: sanitizedInput,
          dependencies: rawDeps,
          permissionRequirements: rawPerms,
          approvalRequirement:
            policy === 'REQUIRE_USER_APPROVAL' ? 'REQUIRE_USER_APPROVAL' : 'NONE',
          executionStatus: 'PENDING',
          retryCount: 0,
        };
      });

      const candidatePlan: TaskPlan = {
        planId: `plan_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        runId,
        title:
          typeof parsed.title === 'string' && parsed.title.trim().length > 0
            ? parsed.title.trim().slice(0, 140)
            : `Dynamic Plan for ${agentDef.name}`,
        goal: userPrompt || 'Autonomous governed task coordination',
        steps,
        createdAt: Date.now(),
        estimatedDurationMs: steps.length * 1500,
        validationStatus: 'VALID',
        planningSource: 'LLM_DYNAMIC',
        plannerProviderId: response.providerId || providerId,
        plannerModel: response.model || options.model || model,
      };

      const validation = this.validatePlan(candidatePlan, agentDef);
      if (!validation.valid) {
        console.warn(
          `[RAVION TaskPlanner] Dynamic LLM plan rejected by DAG validator (${validation.errors.join('; ')}); falling back to static template.`
        );
        const fallback = this.createPlan(runId, agentDef, userPrompt, parameters);
        fallback.planningSource = 'STATIC_FALLBACK';
        fallback.fallbackReason = `Dynamic LLM plan failed validation: ${validation.errors.join('; ')}`;
        return fallback;
      }

      return candidatePlan;
    } catch (err: unknown) {
      const reason =
        err instanceof Error
          ? err.message
          : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
          ? (err as { message: string }).message
          : String(err);
      console.warn(
        `[RAVION TaskPlanner] Dynamic LLM planning via '${providerId}' failed (${reason}); falling back to static template.`
      );
      const fallback = this.createPlan(runId, agentDef, userPrompt, parameters);
      fallback.planningSource = 'STATIC_FALLBACK';
      fallback.fallbackReason = `Dynamic LLM planning error (${providerId}): ${reason}`;
      return fallback;
    }
  }

  private selectConnectedPlanningProvider(preferred?: 'ollama' | 'gemini'): {
    providerId: 'ollama' | 'gemini';
    provider: typeof localModelRuntime | typeof geminiProviderAdapter;
    model: string;
  } | null {
    const ollamaReady = localModelRuntime.isConfigured();
    const geminiReady = geminiProviderAdapter.isConfigured();

    if (preferred === 'ollama' && ollamaReady) {
      return {
        providerId: 'ollama',
        provider: localModelRuntime,
        model: localModelRuntime.getDefaultModel(),
      };
    }
    if (preferred === 'gemini' && geminiReady) {
      return {
        providerId: 'gemini',
        provider: geminiProviderAdapter,
        model: geminiProviderAdapter.getPlanningModel(),
      };
    }
    if (ollamaReady) {
      return {
        providerId: 'ollama',
        provider: localModelRuntime,
        model: localModelRuntime.getDefaultModel(),
      };
    }
    if (geminiReady) {
      return {
        providerId: 'gemini',
        provider: geminiProviderAdapter,
        model: geminiProviderAdapter.getPlanningModel(),
      };
    }
    return null;
  }

  private extractJsonObject(rawText: string): Record<string, unknown> | null {
    if (!rawText || typeof rawText !== 'string') return null;
    const stripped = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```\s*$/i, '')
      .trim();

    try {
      const direct = JSON.parse(stripped);
      if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
        return direct as Record<string, unknown>;
      }
    } catch {
      // Try isolating outermost JSON object block
    }

    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(stripped.slice(start, end + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}

export const taskPlanner = new TaskPlanner();
