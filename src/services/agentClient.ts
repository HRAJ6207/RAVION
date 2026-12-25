/**
 * REVION Agent Client — Frontend API Service for Governed Agent Runtime
 */
import { AgentDefinition, AgentRun } from '../packages/agents/types.ts';
import { ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';

export class AgentClient {
  private getRequestHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return authProvider.getAuthHeaders(extra);
  }

  private resolveIdentity(identity?: ScopedMemoryIdentity): ScopedMemoryIdentity {
    const activeUser = authProvider.getCurrentUser();
    return {
      tenantId: identity?.tenantId || 'default_tenant',
      userId: activeUser?.id || identity?.userId || 'unauthenticated',
      workspaceId: identity?.workspaceId || 'ravion_main',
      sessionId: identity?.sessionId || 'session_default',
    };
  }

  async listAgents(): Promise<AgentDefinition[]> {
    try {
      const res = await fetch('/api/agents', {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (!res.ok) throw new Error('Failed to fetch agents catalog');
      const data = await res.json();
      return data.agents || [];
    } catch {
      const { agentRegistry } = await import('../packages/agents/agentRegistry.ts');
      return agentRegistry.listAgents();
    }
  }

  async createRun(
    agentId: string,
    userPrompt: string,
    parameters: Record<string, unknown> = {},
    identity?: ScopedMemoryIdentity
  ): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      res = await fetch('/api/agents/runs', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ agentId, userPrompt, parameters, identity: id }),
      });
    } catch {
      throw new Error('Unable to reach the RAVION backend to start this agent run. Check your connection and try again.');
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to create agent run (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  async listRuns(identity?: ScopedMemoryIdentity): Promise<AgentRun[]> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      const q = new URLSearchParams({
        tenantId: id.tenantId,
        userId: id.userId,
        workspaceId: id.workspaceId,
      });
      res = await fetch(`/api/agents/runs?${q.toString()}`, {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
    } catch {
      const { agentRunStore } = await import('../packages/agents/agentRunStore.ts');
      return agentRunStore.listRuns(id);
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to fetch runs (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.runs || [];
  }

  async getRun(runId: string, identity?: ScopedMemoryIdentity): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      const q = new URLSearchParams({
        tenantId: id.tenantId,
        userId: id.userId,
        workspaceId: id.workspaceId,
      });
      res = await fetch(`/api/agents/runs/${runId}?${q.toString()}`, {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
    } catch {
      const { agentRunStore } = await import('../packages/agents/agentRunStore.ts');
      const run = agentRunStore.getRun(runId, id);
      if (!run) throw new Error(`Run '${runId}' not found.`);
      return run;
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to fetch run (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  async planRun(runId: string, identity?: ScopedMemoryIdentity): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      res = await fetch(`/api/agents/runs/${runId}/plan`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ identity: id }),
      });
    } catch {
      throw new Error('Unable to reach the RAVION backend to plan this agent run. Check your connection and try again.');
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to plan run (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  async executeRun(runId: string, identity?: ScopedMemoryIdentity): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      res = await fetch(`/api/agents/runs/${runId}/execute`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ identity: id }),
      });
    } catch {
      throw new Error('Unable to reach the RAVION backend to execute this agent run. Check your connection and try again.');
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to execute run (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  async decideApproval(
    runId: string,
    approvalId: string,
    decision: 'APPROVE' | 'DENY',
    reason?: string,
    identity?: ScopedMemoryIdentity
  ): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      res = await fetch(`/api/agents/runs/${runId}/approvals/${approvalId}/decide`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          decision,
          userId: id.userId,
          reason,
          identity: id,
        }),
      });
    } catch {
      throw new Error('Unable to reach the RAVION backend to record your approval decision. Check your connection and try again.');
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to decide approval (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  async cancelRun(runId: string, identity?: ScopedMemoryIdentity): Promise<AgentRun> {
    const id = this.resolveIdentity(identity);
    let res: Response;
    try {
      res = await fetch(`/api/agents/runs/${runId}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ identity: id }),
      });
    } catch {
      throw new Error('Unable to reach the RAVION backend to cancel this agent run. Check your connection and try again.');
    }

    if (!res.ok) {
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to cancel run (HTTP ${res.status})`);
    }
    const data = await res.json();
    return data.run;
  }

  subscribeToRunStream(
    runId: string,
    callbacks: {
      onSnapshot?: (run: AgentRun) => void;
      onUpdate?: (payload: { event?: { type?: string; payload?: unknown }; run?: AgentRun }) => void;
      onOpen?: () => void;
      onError?: (err: Event) => void;
    },
    identity?: ScopedMemoryIdentity
  ): () => void {
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return () => {};
    }

    const id = this.resolveIdentity(identity);
    const q = new URLSearchParams({
      tenantId: id.tenantId,
      userId: id.userId,
      workspaceId: id.workspaceId,
      sessionId: id.sessionId,
    });

    const controller = new AbortController();
    let closed = false;

    const url = `/api/agents/runs/${encodeURIComponent(runId)}/stream?${q.toString()}`;

    (async () => {
      try {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: this.getRequestHeaders({ Accept: 'text/event-stream' }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          if (res.status === 401) authProvider.handleUnauthorizedResponse();
          if (!closed) {
            callbacks.onError?.(new Event('error'));
          }
          return;
        }

        callbacks.onOpen?.();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';

        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue;

            if (trimmed.startsWith('event:')) {
              currentEvent = trimmed.slice('event:'.length).trim();
              continue;
            }

            if (trimmed.startsWith('data:')) {
              const jsonStr = trimmed.slice('data:'.length).trim();
              try {
                const parsed = JSON.parse(jsonStr);
                if (currentEvent === 'snapshot' && parsed?.run) {
                  callbacks.onSnapshot?.(parsed.run as AgentRun);
                } else if (currentEvent === 'update') {
                  callbacks.onUpdate?.(parsed);
                }
              } catch {
                // ignore malformed SSE payload
              }
              currentEvent = 'message';
            }
          }
        }
      } catch (err) {
        if (!closed && (err as Error)?.name !== 'AbortError') {
          callbacks.onError?.(new Event('error'));
        }
      }
    })();

    return () => {
      closed = true;
      controller.abort();
    };
  }
}

export const agentClient = new AgentClient();
