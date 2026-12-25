import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRevionApp } from '../server.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('REVION Public Launch — Pro Waitlist, Licensing & SQLite Migration 5', () => {
  let server: Server;
  let baseUrl: string;
  let tempDir: string;
  let dbFile: string;
  let userAToken: string;
  let userBToken: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revion-public-launch-'));
    dbFile = path.join(tempDir, 'revion-test.sqlite');

    const app = createRevionApp(dbFile);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Bootstrap Master Admin (User A)
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'launch_admin',
        email: 'admin@revion.local',
        password: 'StrongLaunchPassword!2026',
        displayName: 'Launch Admin',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setupBody = await setupRes.json();
    userAToken = setupBody.session.token;

    // Register a second operator (User B)
    const signupRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'launch_member',
        email: 'member@revion.local',
        password: 'MemberLaunchPassword!2026',
        displayName: 'Launch Member',
      }),
    });
    expect(signupRes.status).toBe(201);
    const signupBody = await signupRes.json();
    userBToken = signupBody.session.token;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on temp dir
    }
  });

  it('applies SQLite Migration 5 (005_pro_billing_and_waitlist) and persists waitlist & licenses across restart', () => {
    const isolatedDb = path.join(tempDir, 'migration-check.sqlite');
    const engine1 = new SqliteDurableStorageEngine(isolatedDb);
    const migrations = engine1.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 5 && m.name === '005_pro_billing_and_waitlist')).toBe(
      true
    );

    const joined = engine1.billing.joinWaitlist({
      email: 'Founder@Example.com',
      preferredCurrency: 'INR',
      source: 'landing_pricing',
      notes: 'Excited for cloud frontier routing',
    });
    expect(joined.alreadyJoined).toBe(false);
    expect(joined.entry.email).toBe('founder@example.com');
    expect(joined.entry.preferredCurrency).toBe('INR');
    engine1.close();

    // Reopen fresh engine handle to verify durability on disk
    const engine2 = new SqliteDurableStorageEngine(isolatedDb);
    const reloaded = engine2.billing.getWaitlistEntryByEmail('founder@example.com');
    expect(reloaded).toBeDefined();
    expect(reloaded?.preferredCurrency).toBe('INR');
    expect(reloaded?.notes).toBe('Excited for cloud frontier routing');
    engine2.close();
  });

  it('validates and persists Pro waitlist signups via POST /api/billing/waitlist idempotently', async () => {
    const badRes = await fetch(`${baseUrl}/api/billing/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', preferredCurrency: 'USD' }),
    });
    expect(badRes.status).toBe(400);

    const firstRes = await fetch(`${baseUrl}/api/billing/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'visitor@revion.ai',
        preferredCurrency: 'INR',
        source: 'landing_pricing',
      }),
    });
    expect(firstRes.status).toBe(201);
    const firstJson = await firstRes.json();
    expect(firstJson.success).toBe(true);
    expect(firstJson.alreadyJoined).toBe(false);
    expect(firstJson.entry.preferredCurrency).toBe('INR');

    // Duplicate email updates currency idempotently without error
    const secondRes = await fetch(`${baseUrl}/api/billing/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'VISITOR@revion.ai',
        preferredCurrency: 'USD',
        source: 'upgrade_modal',
      }),
    });
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson.success).toBe(true);
    expect(secondJson.alreadyJoined).toBe(true);
    expect(secondJson.entry.preferredCurrency).toBe('USD');
  });

  it('enforces authentication, fails closed when no allowlist is configured, and prevents cross-user license reuse when allowlisted', async () => {
    const unauthStatus = await fetch(`${baseUrl}/api/billing/status`);
    expect(unauthStatus.status).toBe(401);

    const unauthActivate = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: 'REVION-PRO-ABCD-1234-EFGH' }),
    });
    expect(unauthActivate.status).toBe(401);

    // Initial status for User A is FREE and WAITLIST_ONLY when no server allowlist is configured
    const statusBefore = await fetch(`${baseUrl}/api/billing/status`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    expect(statusBefore.status).toBe(200);
    const statusBeforeJson = await statusBefore.json();
    expect(statusBeforeJson.planTier).toBe('FREE');
    expect(statusBeforeJson.licensingMode).toBe('WAITLIST_ONLY');
    expect(statusBeforeJson.licenseActivationEnabled).toBe(false);
    expect(statusBeforeJson.license).toBeNull();

    // Arbitrary regex-matching key MUST be rejected (403 PRO_ACTIVATION_GATED) when allowlist is empty
    const arbitraryKeyRes = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ licenseKey: 'RAVION-PRO-9X4K-M2P8-7Q5R' }),
    });
    expect(arbitraryKeyRes.status).toBe(403);
    const arbitraryKeyJson = await arbitraryKeyRes.json();
    expect(arbitraryKeyJson.code).toBe('PRO_ACTIVATION_GATED');

    // When a server allowlist is configured, only allowlisted keys activate and cannot be reused across users
    const validKey = 'RAVION-PRO-9X4K-M2P8-7Q5R';
    setServerConfigOverrides({ proLicenseKeys: [validKey] });
    try {
      const statusAllowlist = await fetch(`${baseUrl}/api/billing/status`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      const statusAllowlistJson = await statusAllowlist.json();
      expect(statusAllowlistJson.licensingMode).toBe('ALLOWLIST_PREVIEW');
      expect(statusAllowlistJson.licenseActivationEnabled).toBe(true);

      // Invalid / non-allowlisted key rejected with 400
      const badKeyRes = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({ licenseKey: 'INVALID-KEY-123' }),
      });
      expect(badKeyRes.status).toBe(400);

      // Allowlisted key activates Pro for User A with masked prefix
      const activateRes = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({ licenseKey: validKey }),
      });
      expect(activateRes.status).toBe(200);
      const activateJson = await activateRes.json();
      expect(activateJson.success).toBe(true);
      expect(activateJson.planTier).toBe('PRO');
      expect(activateJson.license.keyPrefix).toBe('RAVION-PRO-••••-7Q5R');

      // User A billing status now returns PRO
      const statusAfter = await fetch(`${baseUrl}/api/billing/status`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(statusAfter.status).toBe(200);
      const statusAfterJson = await statusAfter.json();
      expect(statusAfterJson.planTier).toBe('PRO');
      expect(statusAfterJson.license?.keyPrefix).toBe('RAVION-PRO-••••-7Q5R');

      // User B cannot reuse the exact same license key (409 Conflict)
      const reuseRes = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userBToken}`,
        },
        body: JSON.stringify({ licenseKey: validKey }),
      });
      expect(reuseRes.status).toBe(409);
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('enforces server-side proLicenseKeys allowlist configured in src/server/config.ts', async () => {
    setServerConfigOverrides({ proLicenseKeys: ['REVION-PRO-LIVE-9999-ALLOW'] });
    try {
      const rejectedRes = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userBToken}`,
        },
        body: JSON.stringify({ licenseKey: 'RAVION-PRO-0000-0000-0000' }),
      });
      expect(rejectedRes.status).toBe(400);

      // Legacy REVION-PRO key accepted via proLicenseKeys allowlist and normalized to RAVION-PRO prefix
      const acceptedRes = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userBToken}`,
        },
        body: JSON.stringify({ licenseKey: 'revion-pro-live-9999-allow' }),
      });
      expect(acceptedRes.status).toBe(200);
      const acceptedJson = await acceptedRes.json();
      expect(acceptedJson.planTier).toBe('PRO');
      expect(acceptedJson.license.keyPrefix).toBe('RAVION-PRO-••••-LLOW');
    } finally {
      resetServerConfigOverrides();
    }
  });
});
