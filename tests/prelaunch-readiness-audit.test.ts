import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import { desktopSidecarPairing } from '../src/packages/desktop-companion/governedExecutor.ts';
import {
  formatRavionModelBadge,
  sanitizeUserFacingModelText,
} from '../src/shared/ravionBrandSanitizer.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Pre-Launch Readiness Audit', () => {
  it('verifies privacy export, clear-history, and delete-account-data routes with strict isolation & pairing revocation', async () => {
    const app = createRavionApp(':memory:');
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Unauthenticated checks
      expect((await fetch(`${baseUrl}/api/privacy/export`)).status).toBe(401);
      expect(
        (await fetch(`${baseUrl}/api/privacy/clear-history`, { method: 'POST' })).status
      ).toBe(401);
      expect(
        (
          await fetch(`${baseUrl}/api/privacy/account-data`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: 'DELETE MY ACCOUNT DATA' }),
          })
        ).status
      ).toBe(401);

      const stamp = Date.now();
      const regA = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `audit_a_${stamp}`,
            email: `audit_a_${stamp}@ravion.test`,
            password: 'StrongPassword!2026',
          }),
        })
      ).json();
      const tokenA = regA.session.token as string;
      const userAId = regA.user.id as string;

      const regB = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `audit_b_${stamp}`,
            email: `audit_b_${stamp}@ravion.test`,
            password: 'StrongPassword!2026',
          }),
        })
      ).json();
      const tokenB = regB.session.token as string;
      const userBId = regB.user.id as string;

      const authA = { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' };
      const authB = { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' };

      // Seed conversations for both Alice & Bob
      await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          identity: { tenantId: 'default_tenant', userId: userAId, workspaceId: 'ravion_main', sessionId: 'priv_a1' },
          turn: { role: 'user', content: 'Alice private export test note' },
        }),
      });
      await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          identity: { tenantId: 'default_tenant', userId: userBId, workspaceId: 'ravion_main', sessionId: 'priv_b1' },
          turn: { role: 'user', content: 'Bob strictly private thread' },
        }),
      });

      // Pair a desktop companion challenge for Alice over loopback
      const pairInitRes = await fetch(`${baseUrl}/api/desktop-companion/pair/init`, {
        method: 'POST',
        headers: authA,
      });
      expect(pairInitRes.status).toBe(201);
      const pairInit = await pairInitRes.json();

      // Complete pairing handshake over loopback
      const pairCompleteRes = await fetch(`${baseUrl}/api/desktop-companion/pair/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: pairInit.pairingCode,
          deviceId: 'dev_audit_a',
          deviceName: 'Alice Test Laptop',
          runtime: 'tauri_sidecar',
        }),
      });
      expect(pairCompleteRes.status).toBe(200);
      const pairComplete = await pairCompleteRes.json();
      const sidecarToken = pairComplete.sidecarToken as string;

      // Export Alice's data (must have no-store, Content-Disposition, no hashes, and no Bob data)
      const exportRes = await fetch(`${baseUrl}/api/privacy/export`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('cache-control')).toContain('no-store');
      expect(exportRes.headers.get('content-disposition')).toContain('ravion-data-export-');
      const exportText = await exportRes.text();
      expect(exportText).toContain('Alice private export test note');
      expect(exportText).not.toContain('Bob strictly private thread');
      expect(exportText).not.toContain('passwordHash');
      expect(exportText).not.toContain('password_hash');

      // Clear Alice's chat history (Bob stays untouched)
      const clearRes = await fetch(`${baseUrl}/api/privacy/clear-history`, {
        method: 'POST',
        headers: authA,
      });
      expect(clearRes.status).toBe(200);
      expect(clearRes.headers.get('cache-control')).toContain('no-store');
      const clearData = await clearRes.json();
      expect(clearData.deletedSessions).toBeGreaterThanOrEqual(1);

      const bobAfterClear = await (
        await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, {
          headers: { Authorization: `Bearer ${tokenB}` },
        })
      ).json();
      expect(bobAfterClear.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual(['priv_b1']);

      // Delete account data requires exact confirmation phrase
      const badConfirm = await fetch(`${baseUrl}/api/privacy/account-data`, {
        method: 'DELETE',
        headers: authA,
        body: JSON.stringify({ confirm: 'yes' }),
      });
      expect(badConfirm.status).toBe(400);

      // Delete Alice's account data -> revokes Desktop Companion sidecar token!
      const deleteRes = await fetch(`${baseUrl}/api/privacy/account-data`, {
        method: 'DELETE',
        headers: authA,
        body: JSON.stringify({ confirm: 'DELETE MY ACCOUNT DATA' }),
      });
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.headers.get('cache-control')).toContain('no-store');
      const deleteData = await deleteRes.json();
      expect(deleteData.success).toBe(true);
      expect(deleteData.pairingRevoked).toBe(true);

      // Revoked sidecar token must immediately fail heartbeat
      const hbRes = await fetch(`${baseUrl}/api/desktop-companion/pair/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ravion-sidecar-token': sidecarToken,
        },
        body: JSON.stringify({ captureActive: false }),
      });
      expect(hbRes.status).toBe(401);

      // Alice's session token is now invalid; Bob's data remains untouched
      expect(
        (await fetch(`${baseUrl}/api/privacy/export`, { headers: { Authorization: `Bearer ${tokenA}` } })).status
      ).toBe(401);
      const bobExport = await (
        await fetch(`${baseUrl}/api/privacy/export`, { headers: { Authorization: `Bearer ${tokenB}` } })
      ).json();
      expect(bobExport.conversations.sessionCount).toBe(1);

      // Billing activation must reject raw client booleans
      const fakeActivate = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({ isPro: true, paid: true, activated: true }),
      });
      expect([400, 403]).toContain(fakeActivate.status);

      // Billing checkout safely returns 503 when provider keys are unset
      if (!process.env.RAZORPAY_KEY_ID && !process.env.RAZORPAY_KEY_SECRET) {
        const chk = await fetch(`${baseUrl}/api/billing/checkout`, {
          method: 'POST',
          headers: authB,
          body: JSON.stringify({ currency: 'INR', plan: 'pro_monthly' }),
        });
        expect(chk.status).toBe(503);
        expect((await chk.json()).code).toBe('BILLING_PROVIDER_UNCONFIGURED');
      }
    } finally {
      server.close();
    }
  });

  it('revokes pending pairing challenges as well as active tokens in disconnectByUser', () => {
    const challenge = desktopSidecarPairing.createPairingChallenge({
      userId: 'u_revoke',
      tenantId: 'default_tenant',
      workspaceId: 'ravion_main',
      sessionId: 's1',
      loopbackEndpoint: 'http://127.0.0.1:3000',
    });
    expect(desktopSidecarPairing.disconnectByUser('u_revoke')).toBe(true);
    const attempt = desktopSidecarPairing.completePairing({
      pairingCode: challenge.pairingCode,
      deviceId: 'd1',
    });
    expect(attempt.ok).toBe(false);
  });

  it('sanitizes third-party vendor and model names across user-facing copy and badges', () => {
    const sample =
      'Powered by Gemini 2.5 Pro, OpenAI, Anthropic Claude, FLUX.2 Klein, Cloudflare Workers AI, Ollama, Veo 3, Lyria, and Imagen.';
    const cleaned = sanitizeUserFacingModelText(sample);
    expect(cleaned).not.toMatch(/\b(gemini|openai|anthropic|claude|flux|cloudflare|ollama|veo|lyria|imagen)\b/i);
    expect(formatRavionModelBadge('gemini-2.5-flash', 'gemini')).toBe('RAVION Cloud');
    expect(formatRavionModelBadge('@cf/black-forest-labs/flux-1-schnell', 'cloudflare-workers-ai')).toBe(
      'RAVION High-Speed'
    );
  });

  it('verifies CI workflow uses Tauri v2 action v1, projectPath, and tag-scoped write permissions', () => {
    const wf = readProjectFile('.github/workflows/companion-build.yml');
    expect(wf).toContain('uses: tauri-apps/tauri-action@v1');
    expect(wf).not.toContain('uses: tauri-apps/tauri-action@v0');
    expect(wf).toContain('projectPath: desktop-companion');
    expect(wf).toContain("startsWith(github.ref, 'refs/tags/companion-v') && 'write' || 'read'");
    expect(wf).toContain('releaseDraft: true');
  });

  it('verifies SW network-only /api/* rule and SettingsControlPanel privacy controls', () => {
    const sw = readProjectFile('public/sw.js');
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain("acceptHeader.includes('text/event-stream')");
    expect(sw).toContain("if (request.method !== 'GET') return;");

    const settings = readProjectFile('src/components/SettingsControlPanel.tsx');
    expect(settings).toContain('privacy-export-btn');
    expect(settings).toContain('privacy-clear-history-btn');
    expect(settings).toContain('privacy-delete-account-btn');
    expect(settings).toContain('privacy-clear-history-modal');
    expect(settings).toContain('privacy-delete-account-modal');
    expect(settings).toContain('DELETE MY ACCOUNT DATA');
  });

  it('emits hardened security headers, report-only CSP with frame-ancestors, /api no-store, and blocks sensitive paths', async () => {
    const app = createRavionApp(':memory:');
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(healthRes.headers.get('permissions-policy')).toBe(
        'camera=(self), microphone=(self), geolocation=(self)'
      );
      expect(healthRes.headers.get('cache-control')).toContain('no-store');
      const csp = healthRes.headers.get('content-security-policy-report-only') || '';
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain('frame-ancestors');
      expect(csp).toContain('https://aistudio.google.com');

      for (const blocked of [
        '/.env',
        '/.env.local',
        '/.git/config',
        '/AUDIT.md',
        '/data/ravion-local.sqlite',
        '/dump.bak',
        '/RAVION_Feature_Audit_Report.pdf',
        '/RAVION_Readiness_Audit_Report.pdf',
        '/docs/audits/RAVION_Feature_Audit_Report.pdf',
      ]) {
        const res = await fetch(`${baseUrl}${blocked}`);
        expect(res.status, `expected 404 for ${blocked}`).toBe(404);
      }

      const publicEntries = fs.readdirSync(path.resolve(process.cwd(), 'public'), { recursive: true }) as string[];
      for (const entry of publicEntries) {
        expect(entry).not.toMatch(/(?:audit|report.*\.pdf$|\.sqlite|\.env|\.bak$|\.backup$)/i);
      }

      const gitignore = readProjectFile('.gitignore');
      expect(gitignore).toContain('.env*');
      expect(gitignore).toContain('data/');
      expect(gitignore).toContain('*.sqlite*');
      expect(gitignore).toContain('AUDIT*.md');
      expect(gitignore).toContain('docs/audits/');
    } finally {
      server.close();
    }
  });
});
