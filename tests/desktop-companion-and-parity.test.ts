import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import { evaluateProductReadiness } from '../src/packages/core-runtime/capabilityReadiness.ts';
import {
  getSemanticBackendConfig,
  registerSemanticBackend,
  resetSemanticBackendConfig,
} from '../src/packages/memory/semanticBackendConfig.ts';
import {
  evaluateDesktopActionRisk,
  resolveDesktopExecutionBadge,
} from '../src/packages/desktop-companion/governedExecutor.ts';

function readFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Phase 1–3 Parity, Monetization Clarity & Ravion Desktop Companion', () => {
  it('Phase 1: memory.extended_tiers accurately reflects live-hydrated + local-derived tiers and semantic backend hook works', () => {
    const report = evaluateProductReadiness({
      localHealth: {
        status: 'LOCAL_RUNTIME_UNAVAILABLE',
        hostStatus: 'LOCAL_HOST_UNREACHABLE',
        modelStatus: 'LOCAL_MODEL_MISSING',
        endpoint: 'http://127.0.0.1:11434',
        installedModels: [],
        activeModel: 'default',
        isAvailable: false,
        isHostReachable: false,
        connectionMode: 'LOCAL_LOOPBACK',
        isRemote: false,
        hasAuthToken: false,
        appAvailability: 'ONLINE',
        inferenceAvailability: 'UNAVAILABLE',
        setupInstructions: [],
        message: 'offline',
      },
      geminiConfigured: false,
      geminiVerificationState: 'NOT_CONFIGURED',
      durableStorageActive: true,
      firestoreSyncConfigured: true,
    });

    const extended = report.entries.find((e) => e.id === 'memory.extended_tiers');
    expect(extended).toBeDefined();
    expect(extended?.readinessStatus).toBe('IMPLEMENTED AND VERIFIED');
    expect(extended?.isSimulated).toBe(false);
    expect(extended?.persistence).toBe('SQLITE_AND_FIRESTORE');
    expect(extended?.survivesServerRestart).toBe(true);

    // Optional semantic backend config hook defaults to local_derived
    const def = getSemanticBackendConfig();
    expect(def.mode).toBe('local_derived');
    expect(def.vectorEnabled).toBe(false);
    expect(def.graphExtractionEnabled).toBe(false);
    expect(def.label).toBe('LOCAL / DERIVED');

    const registered = registerSemanticBackend({
      mode: 'hybrid',
      vectorEnabled: true,
      label: 'CUSTOM VECTOR',
    });
    expect(registered.vectorEnabled).toBe(true);
    expect(registered.label).toBe('CUSTOM VECTOR');
    resetSemanticBackendConfig();
    expect(getSemanticBackendConfig().mode).toBe('local_derived');

    const memorySrc = readFile('src/components/MemoryVisualizerModal.tsx');
    expect(memorySrc).toContain('getSemanticBackendConfig');
    expect(memorySrc).toContain('LOCAL / DERIVED');
  });

  it('Phase 2: ProUpgradeModal clearly separates Free vs Pro entitlements with white-label copy and no fake checkouts', () => {
    const proSrc = readFile('src/components/ProUpgradeModal.tsx');
    expect(proSrc).toContain('RAVION Free');
    expect(proSrc).toContain('RAVION Pro');
    expect(proSrc).toContain('Workspace Notes');
    expect(proSrc).toContain('SQLite FTS5 Search');
    expect(proSrc).toContain('RAVION Local Engine');
    expect(proSrc).toContain('Web Search Grounding');
    expect(proSrc).toContain('Ravion Desktop Companion');
    expect(proSrc).toContain('Checkout Unavailable (Waitlist Open)');
    expect(proSrc).not.toMatch(/\b(?:Ollama|Gemini|OpenAI|Claude|FLUX|Lyria)\b/i);
  });

  it('Phase 3: Desktop Companion UI is Developer-gated, exposes Double-Esc kill switch, and keeps explicit capture indicator', () => {
    const panelSrc = readFile('src/components/DesktopCompanionPanel.tsx');
    expect(panelSrc).toContain('BROWSER SANDBOX PREVIEW');
    expect(panelSrc).toContain('CAPTURE ACTIVE');
    expect(panelSrc).toContain('Double-Esc');
    expect(panelSrc).toContain('getDisplayMedia');
    expect(panelSrc).toContain('HITL Gate');
    expect(panelSrc).not.toMatch(/\b(?:Ollama|Gemini|OpenAI|Claude|FLUX|Lyria)\b/i);

    const autoSrc = readFile('src/components/AutomationWorkflowPanel.tsx');
    expect(autoSrc).toContain('automation-tab-desktop');
    expect(autoSrc).toContain('developerMode && subTab === \'desktop\'');
    expect(autoSrc).toContain('<DesktopCompanionPanel />');
  });

  it('Phase 3: Risk classifier and execution badge resolver enforce HITL & kill switch rules', () => {
    for (const highRisk of ['send_message', 'delete_item', 'purchase', 'shell_exec', 'file_write'] as const) {
      const ev = evaluateDesktopActionRisk(highRisk);
      expect(ev.requiresApproval).toBe(true);
    }
    expect(evaluateDesktopActionRisk('read_screen').requiresApproval).toBe(false);
    expect(
      resolveDesktopExecutionBadge({
        killSwitchActive: true,
        approvalStatus: 'AUTO_ALLOWED',
        sidecarRuntime: 'tauri',
      })
    ).toBe('BLOCKED');
    expect(
      resolveDesktopExecutionBadge({
        killSwitchActive: false,
        approvalStatus: 'APPROVED',
        sidecarRuntime: 'tauri',
      })
    ).toBe('LIVE');
    expect(
      resolveDesktopExecutionBadge({
        killSwitchActive: false,
        approvalStatus: 'APPROVED',
        sidecarRuntime: 'browser_sandbox',
      })
    ).toBe('SIMULATED');
  });

  it('Phase 3: /api/desktop-companion/* enforces auth, HITL pause, owner isolation, kill switch, and SQLite audit logs', async () => {
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated rejected
      const unauth = await fetch(`${baseUrl}/api/desktop-companion/status`);
      expect(unauth.status).toBe(401);

      const stamp = Date.now();
      const regA = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `desk_a_${stamp}`,
          email: `desk_a_${stamp}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const tokenA = (await regA.json()).session.token as string;

      const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `desk_b_${stamp}`,
          email: `desk_b_${stamp}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const tokenB = (await regB.json()).session.token as string;

      // Status reports browser sandbox honestly
      const statusRes = await fetch(`${baseUrl}/api/desktop-companion/status`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(statusRes.status).toBe(200);
      const statusJson = await statusRes.json();
      expect(statusJson.sidecarRuntime).toBe('browser_sandbox');
      expect(statusJson.osInputAvailable).toBe(false);
      expect(statusJson.killSwitchActive).toBe(false);

      // Low-risk action auto-logs as SIMULATED
      const lowRes = await fetch(`${baseUrl}/api/desktop-companion/actions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          actionType: 'read_screen',
          targetSummary: 'Inspect active window',
          // Even if a malicious client sends sidecarRuntime: 'tauri', server stays in browser_sandbox
          sidecarRuntime: 'tauri',
        }),
      });
      expect(lowRes.status).toBe(200);
      const lowJson = await lowRes.json();
      expect(lowJson.action.executionBadge).toBe('SIMULATED');
      expect(lowJson.action.approvalStatus).toBe('AUTO_ALLOWED');

      // High-risk action pauses for HITL approval
      const highRes = await fetch(`${baseUrl}/api/desktop-companion/actions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          actionType: 'send_message',
          targetSummary: 'Send email draft to team',
        }),
      });
      expect(highRes.status).toBe(202);
      const highJson = await highRes.json();
      expect(highJson.action.approvalStatus).toBe('PENDING_APPROVAL');
      expect(highJson.action.requiresApproval).toBe(true);
      const pendingId = highJson.action.id as string;

      // User B cannot approve User A's action
      const crossUser = await fetch(
        `${baseUrl}/api/desktop-companion/actions/${pendingId}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenB}`,
          },
          body: JSON.stringify({ decision: 'approve' }),
        }
      );
      expect(crossUser.status).toBe(404);

      // User A denies -> BLOCKED
      const denyRes = await fetch(
        `${baseUrl}/api/desktop-companion/actions/${pendingId}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ decision: 'deny' }),
        }
      );
      expect(denyRes.status).toBe(200);
      expect((await denyRes.json()).action.executionBadge).toBe('BLOCKED');

      // Trigger instant kill switch -> subsequent actions return 423 BLOCKED
      const killRes = await fetch(`${baseUrl}/api/desktop-companion/kill-switch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ active: true, reason: 'Double-Esc abort test' }),
      });
      expect(killRes.status).toBe(200);
      expect((await killRes.json()).badge).toBe('BLOCKED');

      const blockedRes = await fetch(`${baseUrl}/api/desktop-companion/actions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          actionType: 'click',
          targetSummary: 'Should be halted by kill switch',
        }),
      });
      expect(blockedRes.status).toBe(423);
      expect((await blockedRes.json()).action.executionBadge).toBe('BLOCKED');

      // Reset kill switch
      const resetRes = await fetch(`${baseUrl}/api/desktop-companion/kill-switch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ active: false }),
      });
      expect(resetRes.status).toBe(200);
      expect((await resetRes.json()).active).toBe(false);

      // Audit logs persist in SQLite and isolate users
      const auditA = await (
        await fetch(`${baseUrl}/api/desktop-companion/audit`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(auditA.logs.length).toBeGreaterThanOrEqual(4);

      const auditB = await (
        await fetch(`${baseUrl}/api/desktop-companion/audit`, {
          headers: { Authorization: `Bearer ${tokenB}` },
        })
      ).json();
      expect(auditB.logs.length).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
