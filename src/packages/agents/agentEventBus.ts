/**
 * REVION Agent Event Bus & VION State Integration
 * 
 * Invariants:
 * - Emits strictly typed agent events
 * - Connects VION companion reactions to actual verified execution events
 * - Never emits events implying an operation occurred when it did not
 * - State flow: IDLE → THINKING → EXECUTING → PROCESSING → SUCCESS
 *   WARNING for approval required, ERROR for execution failure
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import { AgentEvent, AgentEventType } from './types.ts';

type AgentEventHandler<T = unknown> = (event: AgentEvent<T>) => void;

export class AgentEventBus {
  private handlers: Map<AgentEventType | '*', Set<AgentEventHandler>> = new Map();

  emit<T = unknown>(type: AgentEventType, runId: string, payload: T, agentId?: string): AgentEvent<T> {
    const event: AgentEvent<T> = {
      id: `agevt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type,
      timestamp: Date.now(),
      runId,
      agentId,
      payload,
    };

    // 1. Dispatch to direct subscribers
    const listeners = this.handlers.get(type);
    if (listeners) {
      listeners.forEach((handler) => {
        try {
          handler(event as AgentEvent<unknown>);
        } catch (err) {
          console.error(`[AgentEventBus Error] Listener for '${type}' threw:`, err);
        }
      });
    }

    // 2. Dispatch to wildcard subscribers
    const wildcards = this.handlers.get('*');
    if (wildcards) {
      wildcards.forEach((handler) => {
        try {
          handler(event as AgentEvent<unknown>);
        } catch (err) {
          console.error(`[AgentEventBus Error] Wildcard listener threw:`, err);
        }
      });
    }

    // 3. Mirror into platform event bus for global telemetry & audit
    platformEventBus.publish(`agent.${type}`, event, 'agent-runtime');

    // 4. Update VION Companion state based on actual lifecycle transitions
    this.updateVionState(type, payload);

    return event;
  }

  on<T = unknown>(type: AgentEventType | '*', handler: AgentEventHandler<T>): () => void {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set());
    }
    const set = this.handlers.get(type)!;
    set.add(handler as AgentEventHandler);

    return () => {
      set.delete(handler as AgentEventHandler);
      if (set.size === 0) {
        this.handlers.delete(type);
      }
    };
  }

  private updateVionState(type: AgentEventType, _payload: unknown): void {
    switch (type) {
      case 'agent.plan.started':
        platformEventBus.publish('vion.state.change', {
          state: 'THINKING',
          reason: 'Agent formulating structured plan',
        });
        break;

      case 'agent.approval.requested':
        platformEventBus.publish('vion.state.change', {
          state: 'WARNING',
          reason: 'High-impact operation awaits explicit user approval',
        });
        break;

      case 'agent.step.started':
        platformEventBus.publish('vion.state.change', {
          state: 'EXECUTING',
          reason: 'Governed capability executing',
        });
        break;

      case 'agent.observation.recorded':
      case 'agent.evaluation.completed':
        platformEventBus.publish('vion.state.change', {
          state: 'PROCESSING',
          reason: 'Evaluating execution results & contract invariants',
        });
        break;

      case 'agent.run.completed':
        platformEventBus.publish('vion.state.change', {
          state: 'SUCCESS',
          reason: 'Agent workflow successfully verified & completed',
        });
        // Auto-revert to IDLE resting state after 2.5 seconds
        setTimeout(() => {
          platformEventBus.publish('vion.state.change', {
            state: 'IDLE',
            reason: 'Task concluded',
          });
        }, 2500);
        break;

      case 'agent.run.failed':
      case 'agent.step.failed':
        platformEventBus.publish('vion.state.change', {
          state: 'ERROR',
          reason: 'Agent encountered failure or policy rejection',
        });
        setTimeout(() => {
          platformEventBus.publish('vion.state.change', {
            state: 'IDLE',
            reason: 'Resting after error condition',
          });
        }, 3000);
        break;

      case 'agent.run.cancelled':
        platformEventBus.publish('vion.state.change', {
          state: 'IDLE',
          reason: 'Agent run cancelled by operator',
        });
        break;
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

export const agentEventBus = new AgentEventBus();
