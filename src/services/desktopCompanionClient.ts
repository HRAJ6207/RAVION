/**
 * RAVION Desktop Companion Client Service
 *
 * Talks to the server-side governed device-control bridge (/api/desktop-companion/*).
 */
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import type {
  DesktopActionAuditRecord,
  DesktopActionIntent,
  DesktopCompanionStatus,
  DesktopPairingInitResponse,
} from '../packages/desktop-companion/types.ts';

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return authProvider.getAuthHeaders(extra || {});
}

export const desktopCompanionClient = {
  async getStatus(): Promise<DesktopCompanionStatus | null> {
    try {
      const res = await fetch('/api/desktop-companion/status', {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return null;
      return (await res.json()) as DesktopCompanionStatus;
    } catch {
      return null;
    }
  },

  async submitAction(
    intent: DesktopActionIntent
  ): Promise<{ ok: boolean; status: number; action?: DesktopActionAuditRecord; error?: string }> {
    try {
      const res = await fetch('/api/desktop-companion/actions', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(intent),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 202 && res.status !== 423) {
        return { ok: false, status: res.status, error: data.error || `HTTP ${res.status}` };
      }
      return {
        ok: Boolean(data.success),
        status: res.status,
        action: data.action as DesktopActionAuditRecord | undefined,
      };
    } catch (err) {
      return { ok: false, status: 0, error: (err as Error).message };
    }
  },

  async decideAction(
    actionId: string,
    decision: 'approve' | 'deny'
  ): Promise<{ ok: boolean; action?: DesktopActionAuditRecord; error?: string }> {
    try {
      const res = await fetch(
        `/api/desktop-companion/actions/${encodeURIComponent(actionId)}/decide`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ decision }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 423) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      return { ok: Boolean(data.success), action: data.action as DesktopActionAuditRecord };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },

  async initPairing(): Promise<DesktopPairingInitResponse | null> {
    try {
      const res = await fetch('/api/desktop-companion/pair/init', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
      });
      if (!res.ok) return null;
      return (await res.json()) as DesktopPairingInitResponse;
    } catch {
      return null;
    }
  },

  async disconnectSidecar(): Promise<boolean> {
    try {
      const res = await fetch('/api/desktop-companion/pair/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async setKillSwitch(
    active: boolean,
    reason?: string
  ): Promise<{ active: boolean; cancelledCount?: number; badge?: string } | null> {
    try {
      const res = await fetch('/api/desktop-companion/kill-switch', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ active, reason }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  },

  async getAuditLogs(limit = 40): Promise<DesktopActionAuditRecord[]> {
    try {
      const res = await fetch(`/api/desktop-companion/audit?limit=${Math.max(1, limit)}`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.logs) ? (data.logs as DesktopActionAuditRecord[]) : [];
    } catch {
      return [];
    }
  },
};
