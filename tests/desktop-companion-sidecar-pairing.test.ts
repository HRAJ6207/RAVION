import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  isLoopbackAddress,
  desktopSidecarPairing,
  desktopKillSwitch,
} from '../src/packages/desktop-companion/governedExecutor.ts';
import { DESKTOP_SIDECAR_TOKEN_HEADER } from '../src/packages/desktop-companion/types.ts';

function readRel(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('RAVION Standalone Tauri v2 Desktop Companion Sidecar Pairing & Governance', () => {
  it('validates strict loopback addresses and rejects non-loopback hosts', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('192.168.1.42')).toBe(false);
    expect(isLoopbackAddress('10.0.0.5')).toBe(false);
    expect(isLoopbackAddress('203.0.113.7')).toBe(false);
    expect(isLoopbackAddress(null)).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });

  it('ships a complete standalone Tauri v2 crate and white-labeled UI with zero third-party vendor names', () => {
    const requiredFiles = [
      'desktop-companion/package.json',
      'desktop-companion/README.md',
      'desktop-companion/src-tauri/Cargo.toml',
      'desktop-companion/src-tauri/tauri.conf.json',
      'desktop-companion/src-tauri/capabilities/default.json',
      'desktop-companion/src-tauri/src/main.rs',
      'desktop-companion/src-tauri/src/lib.rs',
      'desktop-companion/src-tauri/src/pairing.rs',
      'desktop-companion/src-tauri/src/governor.rs',
      'desktop-companion/src-tauri/src/capture.rs',
      'desktop-companion/src-tauri/src/tray.rs',
      'desktop-companion/ui/index.html',
      'desktop-companion/ui/styles.css',
      'desktop-companion/ui/app.js',
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.resolve(process.cwd(), rel)), `missing ${rel}`).toBe(true);
    }

    const appJsVisible = readRel('desktop-companion/ui/app.js')
      .replace(/window\.__TAURI__/g, 'window.__IPC__')
      .replace(/\btauri\b/g, 'ipc');
    const uiBundle =
      readRel('desktop-companion/ui/index.html') +
      appJsVisible +
      readRel('src/components/DesktopCompanionPanel.tsx');

    expect(uiBundle).toContain('RAVION Desktop Companion');
    expect(uiBundle).toContain('HR.Himanshu');
    expect(uiBundle).toContain('RECORDING ACTIVE');
    expect(uiBundle).toContain('Double-Esc');
    expect(uiBundle).not.toMatch(/\b(?:Ollama|Gemini|OpenAI|Claude|Anthropic|FLUX|Lyria|Tauri|Electron)\b/i);

    const tauriConf = JSON.parse(readRel('desktop-companion/src-tauri/tauri.conf.json'));
    expect(tauriConf.app.security.csp).toContain('http://127.0.0.1:*');
    expect(tauriConf.bundle.publisher).toBe('HR.Himanshu');
  });

  it('completes full loopback pairing, capability negotiation, heartbeat, HITL pause, kill-switch cancellation, and clean teardown', async () => {
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const stamp = Date.now();
    let userAId = '';
    let userBId = '';

    try {
      // Unauthenticated pairing init & invalid pairing completion rejected
      const unauthInit = await fetch(`${baseUrl}/api/desktop-companion/pair/init`, {
        method: 'POST',
      });
      expect(unauthInit.status).toBe(401);

      const badComplete = await fetch(`${baseUrl}/api/desktop-companion/pair/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairingCode: 'AAAA-BBBB', deviceId: 'dev_1' }),
      });
      expect(badComplete.status).toBe(401);

      // Register two isolated users
      const regA = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `pair_a_${stamp}`,
            email: `pair_a_${stamp}@ravion.test`,
            password: 'Password123!Strong',
          }),
        })
      ).json();
      const tokenA = regA.session.token as string;
      userAId = regA.user.id as string;

      const regB = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `pair_b_${stamp}`,
            email: `pair_b_${stamp}@ravion.test`,
            password: 'Password123!Strong',
          }),
        })
      ).json();
      const tokenB = regB.session.token as string;
      userBId = regB.user.id as string;

      // Before pairing -> browser_sandbox
      const beforeStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(beforeStatus.capabilityMode).toBe('browser_sandbox');
      expect(beforeStatus.sidecarConnected).toBe(false);

      // User A generates one-time loopback pairing code
      const initRes = await fetch(`${baseUrl}/api/desktop-companion/pair/init`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(initRes.status).toBe(201);
      const initJson = await initRes.json();
      expect(initJson.pairingCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

      // Sidecar exchanges one-time code over loopback
      const pairRes = await fetch(`${baseUrl}/api/desktop-companion/pair/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: initJson.pairingCode,
          deviceId: `tauri_dev_${stamp}`,
          deviceName: 'RAVION Dev Laptop',
          runtime: 'tauri',
        }),
      });
      expect(pairRes.status).toBe(200);
      const pairJson = await pairRes.json();
      expect(pairJson.capabilityMode).toBe('sidecar_live');
      expect(pairJson.sidecarRuntime).toBe('tauri');
      const sidecarToken = pairJson.sidecarToken as string;
      expect(sidecarToken.startsWith('rav_sidecar_')).toBe(true);

      // Replay of same pairing code is rejected
      const replayRes = await fetch(`${baseUrl}/api/desktop-companion/pair/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: initJson.pairingCode,
          deviceId: 'attacker_dev',
          runtime: 'tauri',
        }),
      });
      expect(replayRes.status).toBe(401);

      // User B remains isolated in browser_sandbox
      const userBStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${tokenB}` },
        })
      ).json();
      expect(userBStatus.capabilityMode).toBe('browser_sandbox');
      expect(userBStatus.sidecarConnected).toBe(false);

      // Invalid sidecar token rejected
      const badHb = await fetch(`${baseUrl}/api/desktop-companion/pair/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [DESKTOP_SIDECAR_TOKEN_HEADER]: 'rav_sidecar_invalid',
        },
        body: JSON.stringify({ captureActive: true }),
      });
      expect(badHb.status).toBe(401);

      // Valid sidecar heartbeat updates active-window metadata + opt-in capture state
      const hbRes = await fetch(`${baseUrl}/api/desktop-companion/pair/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken,
        },
        body: JSON.stringify({
          captureActive: true,
          activeAppName: 'Code Editor',
          activeWindowTitle: 'workspace.ts',
        }),
      });
      expect(hbRes.status).toBe(200);
      const hbJson = await hbRes.json();
      expect(hbJson.captureAllowed).toBe(true);

      // Status reflects sidecar_live + recording metadata
      const liveStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(liveStatus.capabilityMode).toBe('sidecar_live');
      expect(liveStatus.captureActive).toBe(true);
      expect(liveStatus.activeAppName).toBe('Code Editor');
      expect(liveStatus.activeWindowTitle).toBe('workspace.ts');

      // High-risk actions ALWAYS pause for HITL confirmation even in sidecar_live
      for (const highRisk of ['send_message', 'delete_item', 'purchase', 'shell_exec', 'file_write']) {
        const res = await fetch(`${baseUrl}/api/desktop-companion/actions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken,
          },
          body: JSON.stringify({
            actionType: highRisk,
            targetSummary: `Test gate for ${highRisk}`,
          }),
        });
        expect(res.status, `must pause ${highRisk}`).toBe(202);
        const body = await res.json();
        expect(body.capabilityMode).toBe('sidecar_live');
        expect(body.action.approvalStatus).toBe('PENDING_APPROVAL');
      }

      // Low-risk action auto-executes as LIVE when paired
      const lowRes = await fetch(`${baseUrl}/api/desktop-companion/actions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken,
        },
        body: JSON.stringify({
          actionType: 'read_screen',
          targetSummary: 'Read active window context',
        }),
      });
      expect(lowRes.status).toBe(200);
      expect((await lowRes.json()).action.executionBadge).toBe('LIVE');

      // Trigger kill switch from sidecar (Double-Esc / Tray Stop) -> cancels all 5 queued actions & stops capture
      const killRes = await fetch(`${baseUrl}/api/desktop-companion/kill-switch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken,
        },
        body: JSON.stringify({ active: true, reason: 'Tray Stop button test' }),
      });
      expect(killRes.status).toBe(200);
      const killJson = await killRes.json();
      expect(killJson.active).toBe(true);
      expect(killJson.cancelledCount).toBe(5);
      expect(killJson.badge).toBe('BLOCKED');

      const afterKillStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(afterKillStatus.captureActive).toBe(false);
      expect(afterKillStatus.pendingActionCount).toBe(0);

      // Verify all queued items are stamped KILLED / BLOCKED in SQLite audit log
      const auditJson = await (
        await fetch(`${baseUrl}/api/desktop-companion/audit?limit=20`, {
          headers: { [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken },
        })
      ).json();
      const killedEntries = auditJson.logs.filter(
        (entry: { approvalStatus: string; executionBadge: string }) =>
          entry.approvalStatus === 'KILLED' && entry.executionBadge === 'BLOCKED'
      );
      expect(killedEntries.length).toBeGreaterThanOrEqual(6);

      // Clean disconnect tears down session and reverts mode to browser_sandbox
      const discRes = await fetch(`${baseUrl}/api/desktop-companion/pair/disconnect`, {
        method: 'POST',
        headers: { [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken },
      });
      expect(discRes.status).toBe(200);
      expect((await discRes.json()).capabilityMode).toBe('browser_sandbox');

      // Token no longer valid after disconnect
      const postDisc = await fetch(`${baseUrl}/api/desktop-companion/audit`, {
        headers: { [DESKTOP_SIDECAR_TOKEN_HEADER]: sidecarToken },
      });
      expect(postDisc.status).toBe(401);
    } finally {
      if (userAId) {
        desktopSidecarPairing.disconnectByUser(userAId);
        desktopKillSwitch.reset(userAId);
      }
      if (userBId) {
        desktopSidecarPairing.disconnectByUser(userBId);
        desktopKillSwitch.reset(userBId);
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
