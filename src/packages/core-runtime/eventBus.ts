/**
 * REVION Core Runtime — In-Memory Event Bus Implementation
 */
import { IRavionEventBus, PlatformEvent, EventHandler } from './types.ts';

class RavionEventBus implements IRavionEventBus {
  private handlers: Map<string, Set<EventHandler>> = new Map();

  publish<T = unknown>(type: string, payload: T, source: string = 'ravion-core'): void {
    const event: PlatformEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      type,
      timestamp: Date.now(),
      source,
      payload,
    };

    const listeners = this.handlers.get(type);
    if (listeners) {
      listeners.forEach((handler) => {
        try {
          handler(event as PlatformEvent<unknown>);
        } catch (err) {
          console.error(`[RAVION Bus Error] Handler for '${type}' threw:`, err);
        }
      });
    }

    // Also trigger wildcard listeners
    const wildcardListeners = this.handlers.get('*');
    if (wildcardListeners) {
      wildcardListeners.forEach((handler) => {
        try {
          handler(event as PlatformEvent<unknown>);
        } catch (err) {
          console.error(`[RAVION Bus Error] Wildcard handler threw:`, err);
        }
      });
    }
  }

  subscribe<T = unknown>(type: string, handler: EventHandler<T>): () => void {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set());
    }
    const set = this.handlers.get(type)!;
    set.add(handler as EventHandler);

    // Return unbind function
    return () => {
      set.delete(handler as EventHandler);
      if (set.size === 0) {
        this.handlers.delete(type);
      }
    };
  }

  clear(): void {
    this.handlers.clear();
  }
}

// Platform singleton instance
export const platformEventBus: IRavionEventBus = new RavionEventBus();
