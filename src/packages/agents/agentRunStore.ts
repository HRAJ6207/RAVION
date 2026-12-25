/**
 * REVION Agent Run Store — Scoped Run History & Persistence
 * 
 * Strict Invariants:
 * 1. Runs strictly scoped by tenantId, userId, and workspaceId.
 * 2. Cross-user or cross-workspace access rejected.
 * 3. Persists full observable state: plan, observations, evaluations, approvals, reflections.
 * 4. Zero private model chain-of-thought tokens stored.
 */
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import { AgentRun } from './types.ts';
import { IAgentRunRepository } from '../storage/types.ts';

export class AgentRunStore {
  // Fallback in-memory Map when no durable repository is bound
  private runs: Map<string, AgentRun> = new Map();
  private repository?: IAgentRunRepository;

  setRepository(repository?: IAgentRunRepository): void {
    this.repository = repository;
  }

  hasDurableRepository(): boolean {
    return Boolean(this.repository);
  }

  saveRun(run: AgentRun): void {
    if (this.repository) {
      this.repository.saveRun(run);
      return;
    }
    this.runs.set(run.runId, { ...run });
  }

  getRun(runId: string, callerIdentity?: ScopedMemoryIdentity): AgentRun | undefined {
    if (this.repository) {
      return this.repository.getRun(runId, callerIdentity);
    }

    const run = this.runs.get(runId);
    if (!run) return undefined;

    if (callerIdentity) {
      if (
        run.identity.tenantId !== callerIdentity.tenantId ||
        run.identity.workspaceId !== callerIdentity.workspaceId ||
        run.identity.userId !== callerIdentity.userId
      ) {
        throw new Error(
          `Unauthorized: Caller from tenant '${callerIdentity.tenantId}' / workspace '${callerIdentity.workspaceId}' / user '${callerIdentity.userId}' cannot access run belonging to tenant '${run.identity.tenantId}' / workspace '${run.identity.workspaceId}' / user '${run.identity.userId}'.`
        );
      }
    }

    return run;
  }

  listRuns(callerIdentity: ScopedMemoryIdentity, limit = 20): AgentRun[] {
    if (this.repository) {
      return this.repository.listRuns(callerIdentity, limit);
    }

    const results: AgentRun[] = [];
    this.runs.forEach((run) => {
      if (
        run.identity.tenantId === callerIdentity.tenantId &&
        run.identity.workspaceId === callerIdentity.workspaceId &&
        run.identity.userId === callerIdentity.userId
      ) {
        results.push(run);
      }
    });

    return results.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }

  deleteRun(runId: string, callerIdentity?: ScopedMemoryIdentity): boolean {
    if (this.repository) {
      return this.repository.deleteRun(runId, callerIdentity);
    }

    const run = this.getRun(runId, callerIdentity);
    if (!run) return false;
    return this.runs.delete(runId);
  }

  clear(): void {
    if (this.repository) {
      this.repository.clear();
      return;
    }
    this.runs.clear();
  }
}

export const agentRunStore = new AgentRunStore();
