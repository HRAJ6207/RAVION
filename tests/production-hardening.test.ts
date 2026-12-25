import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRevionApp } from '../server.ts';
import { boundaryGuard } from '../src/packages/security/boundaryGuard.ts';
import { validateEndpointUrl } from '../src/packages/providers/localModelRuntime.ts';
import { realIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';
import { agentRuntime } from '../src/packages/agents/agentRuntime.ts';
import { agentRegistry } from '../src/packages/agents/agentRegistry.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

function extractCookieHeader(res: Response): string {
  const setCookie = res.headers.get('set-cookie') || '';
  return setCookie.split(';')[0] || '';
}

describe('RAVION Production-Readiness Security & Branding Upgrade', () => {
  let server: Server;
  let baseUrl: string;
  let adminCookie: string;
  let adminUserId: string;

  beforeAll(async () => {
    const app = createRevionApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('unifies platform branding to RAVION and emits Helmet + rate-limit headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.platform).toBe('RAVION');

    // Helmet security header
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();

    // Express rate-limit standard headers
    expect(res.headers.get('ratelimit') || res.headers.get('ratelimit-limit')).toBeTruthy();
  });

  it('requires first-run Master Admin setup when users table is empty, sets adaptive HttpOnly cookies (SameSite=Lax on HTTP, SameSite=None; Secure; Partitioned on HTTPS), and permanently locks setup afterwards', async () => {
    // 1. Setup required initially (no seeded default admin)
    const statusBefore = await fetch(`${baseUrl}/api/auth/setup-status`);
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({ setupRequired: true });

    // 2. Old hardcoded credentials must fail
    const legacyLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernameOrEmail: 'himanshu', password: 'ravion2026' }),
    });
    expect(legacyLogin.status).toBe(401);

    // 3. Create Master Admin via POST /api/auth/setup (plain HTTP -> SameSite=Lax)
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'master_owner',
        email: 'owner@revion.local',
        password: 'StrongMasterPass#2026',
        displayName: 'Master Owner',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setCookieHeader = setupRes.headers.get('set-cookie') || '';
    expect(setCookieHeader).toContain('ravion_session=');
    expect(setCookieHeader.toLowerCase()).toContain('httponly');
    expect(setCookieHeader.toLowerCase()).toContain('samesite=lax');

    adminCookie = extractCookieHeader(setupRes);
    const setupJson = await setupRes.json();
    expect(setupJson.success).toBe(true);
    expect(setupJson.user.role).toBe('admin');
    expect(typeof setupJson.session?.token).toBe('string');
    adminUserId = setupJson.user.id;

    // 4. Verify HTTPS forwarded login sets SameSite=None; Secure; Partitioned for cross-origin iframes
    const httpsLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({
        usernameOrEmail: 'master_owner',
        password: 'StrongMasterPass#2026',
      }),
    });
    expect(httpsLoginRes.status).toBe(200);
    const httpsCookie = (httpsLoginRes.headers.get('set-cookie') || '').toLowerCase();
    expect(httpsCookie).toContain('ravion_session=');
    expect(httpsCookie).toContain('httponly');
    expect(httpsCookie).toContain('samesite=none');
    expect(httpsCookie).toContain('secure');
    expect(httpsCookie).toContain('partitioned');

    const httpsLoginJson = await httpsLoginRes.json();
    const bearerToken: string = httpsLoginJson.session.token;

    // 5. Verify Authorization: Bearer works across protected routes with ZERO cookies (mobile iframe fallback)
    const bearerHwRes = await fetch(`${baseUrl}/api/hardware/profile`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    expect(bearerHwRes.status).toBe(200);

    const bearerRunsRes = await fetch(`${baseUrl}/api/agents/runs`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    expect(bearerRunsRes.status).toBe(200);

    const bearerCapsRes = await fetch(`${baseUrl}/api/capabilities`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    expect(bearerCapsRes.status).toBe(200);

    const bearerSessionsRes = await fetch(`${baseUrl}/api/memory/sessions`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    expect(bearerSessionsRes.status).toBe(200);

    // 6. Setup is now locked
    const statusAfter = await fetch(`${baseUrl}/api/auth/setup-status`);
    expect(await statusAfter.json()).toEqual({ setupRequired: false });

    const secondSetup = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'attacker_admin',
        email: 'attacker@revion.local',
        password: 'AttackerPass#2026',
      }),
    });
    expect(secondSetup.status).toBe(403);
  });

  it('authenticates protected routes using HttpOnly cookies without Authorization header and blocks cross-origin cookie mutations', async () => {
    // 1. Session validation succeeds via cookie only
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: adminCookie },
    });
    expect(sessionRes.status).toBe(200);
    const sessionJson = await sessionRes.json();
    expect(sessionJson.authenticated).toBe(true);
    expect(sessionJson.user.id).toBe(adminUserId);

    // 2. Protected route succeeds via canonical cookie and legacy revion_session cookie fallback
    const hwRes = await fetch(`${baseUrl}/api/hardware/profile`, {
      headers: { Cookie: adminCookie },
    });
    expect(hwRes.status).toBe(200);

    const legacyCookieName = adminCookie.replace(/^ravion_session=/, 'revion_session=');
    const legacyHwRes = await fetch(`${baseUrl}/api/hardware/profile`, {
      headers: { Cookie: legacyCookieName },
    });
    expect(legacyHwRes.status).toBe(200);

    // 3. Cross-origin cookie-authenticated POST is rejected with 403
    const csrfRes = await fetch(`${baseUrl}/api/memory/session/turn`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
        Origin: 'https://evil-attacker.example',
      },
      body: JSON.stringify({
        turn: { role: 'user', content: 'forged turn' },
      }),
    });
    expect(csrfRes.status).toBe(403);
    const csrfJson = await csrfRes.json();
    expect(csrfJson.code).toBe('CSRF_ORIGIN_MISMATCH');
  });

  it('redacts OpenAI sk- and sk-proj- keys in BoundaryGuard and across agent & capability inputs', async () => {
    const legacyOpenAiKey = 'sk-AbCdEf1234567890GhIjKlMnOpQrStUvWxYz123456';
    const projectOpenAiKey = 'sk-proj-AbCdEf1234567890_GhIjKlMnOpQrStUvWxYz-1234567890';

    const scanLegacy = boundaryGuard.scanForSecrets(`My key is ${legacyOpenAiKey}`);
    expect(scanLegacy.hasSecret).toBe(true);
    expect(scanLegacy.detectedTypes).toContain('OPENAI_API_KEY');
    expect(scanLegacy.redactedText).not.toContain(legacyOpenAiKey);
    expect(scanLegacy.redactedText).toContain('[REDACTED_OPENAI_KEY]');

    const scanProject = boundaryGuard.scanForSecrets(`Project key: ${projectOpenAiKey}`);
    expect(scanProject.hasSecret).toBe(true);
    expect(scanProject.detectedTypes).toContain('OPENAI_API_KEY');
    expect(scanProject.redactedText).not.toContain(projectOpenAiKey);

    // Agent runtime redacts secrets in userPrompt and nested parameters
    const firstAgentId = agentRegistry.listAgents()[0].id;
    const run = agentRuntime.createRun(
      firstAgentId,
      {
        tenantId: 'default_tenant',
        userId: adminUserId,
        workspaceId: 'ravion_main',
        sessionId: 'sess_redact',
      },
      `Inspect repo using ${projectOpenAiKey}`,
      { note: `backup=${legacyOpenAiKey}` }
    );
    expect(run.userPrompt).not.toContain(projectOpenAiKey);
    expect(run.userPrompt).toContain('[REDACTED_OPENAI_KEY]');
    expect(String(run.parameters.note)).not.toContain(legacyOpenAiKey);

    // Capability endpoint redacts secrets from payload before execution
    const capRes = await fetch(`${baseUrl}/api/capabilities/invoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        capabilityId: 'media.image.generate',
        payload: {
          prompt: `Futuristic skyline with token ${projectOpenAiKey}`,
          preferRealProvider: false,
        },
        userConfirmed: true,
      }),
    });
    expect(capRes.status).toBe(200);
    const capJson = await capRes.json();
    expect(JSON.stringify(capJson)).not.toContain(projectOpenAiKey);
  });

  it('enforces explicit userConfirmedCost approval for expensive multimodal intents in intelligencePipeline', async () => {
    const identity = {
      tenantId: 'default_tenant',
      userId: adminUserId,
      workspaceId: 'ravion_main',
      sessionId: 'sess_cost_gate',
    };

    // Unconfirmed video generation must be rejected by governance
    await expect(
      realIntelligencePipeline.executeStream({
        prompt: 'Generate video of orbital sunset over Mars',
        identity,
        preferredProviderId: 'mock_simulated',
        userConfirmedCost: false,
      })
    ).rejects.toThrow(/User authorization required/i);

    // Unconfirmed image animation must be rejected
    await expect(
      realIntelligencePipeline.executeStream({
        prompt: 'Animate image with gentle camera pan',
        identity,
        preferredProviderId: 'mock_simulated',
      })
    ).rejects.toThrow(/User authorization required/i);

    // Unconfirmed music generation must be rejected
    await expect(
      realIntelligencePipeline.executeStream({
        prompt: 'Generate music for calm focus session',
        identity,
        preferredProviderId: 'mock_simulated',
      })
    ).rejects.toThrow(/User authorization required/i);

    // Confirmed music generation succeeds
    const confirmed = await realIntelligencePipeline.executeStream({
      prompt: 'Generate music for calm focus session',
      identity,
      preferredProviderId: 'mock_simulated',
      userConfirmedCost: true,
    });
    expect(confirmed.text).toContain('Music generation pipeline has been initiated');
  });

  it('blocks private, link-local, loopback (non-Ollama), and cloud metadata endpoints in validateEndpointUrl while allowing local Ollama, Tailscale, and public hosts', () => {
    // Blocked targets
    expect(validateEndpointUrl('http://169.254.169.254/latest/meta-data/').valid).toBe(false);
    expect(validateEndpointUrl('http://metadata.google.internal/computeMetadata/v1/').valid).toBe(false);
    expect(validateEndpointUrl('http://10.0.0.5:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://172.16.0.10:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://192.168.1.50:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://0.0.0.0:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://127.0.0.2:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://[::1]:11434').valid).toBe(false);
    expect(validateEndpointUrl('http://[fe80::1]:11434').valid).toBe(false);

    // Explicitly allowed local Ollama, Tailscale mesh, and public tunnel hosts
    expect(validateEndpointUrl('http://127.0.0.1:11434').valid).toBe(true);
    expect(validateEndpointUrl('http://localhost:11434').valid).toBe(true);
    expect(validateEndpointUrl('http://100.82.14.92:11434').valid).toBe(true);
    expect(validateEndpointUrl('https://laptop.tail1234.ts.net:11434').valid).toBe(true);
    expect(validateEndpointUrl('https://ollama.example.com').valid).toBe(true);
  });

  it('auto-migrates legacy data/revion-local.sqlite to canonical data/ravion-local.sqlite without data loss and honors sqlitePath config override', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ravion-migrate-'));
    const dataDir = path.join(tmpDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const legacyPath = path.join(dataDir, 'revion-local.sqlite');
    const canonicalPath = path.join(dataDir, 'ravion-local.sqlite');

    const prevCwd = process.cwd();
    try {
      // Seed a legacy DB file at data/revion-local.sqlite
      const legacyDb = new SqliteDurableStorageEngine(legacyPath);
      legacyDb.runtimeConfig.saveSettings({
        endpoint: 'http://127.0.0.1:11434',
        defaultModel: 'qwen2.5:7b',
        connectionMode: 'LOCAL_LOOPBACK',
        updatedAt: Date.now(),
      });
      legacyDb.close();

      expect(fs.existsSync(legacyPath)).toBe(true);
      expect(fs.existsSync(canonicalPath)).toBe(false);

      resetServerConfigOverrides();
      process.chdir(tmpDir);

      // Opening default engine triggers automatic migration to data/ravion-local.sqlite
      const migratedDb = new SqliteDurableStorageEngine();
      expect(fs.existsSync(canonicalPath)).toBe(true);
      expect(fs.existsSync(legacyPath)).toBe(false);
      expect(migratedDb.runtimeConfig.getSettings()?.defaultModel).toBe('qwen2.5:7b');
      migratedDb.close();

      // Verify runtime sqlitePath override in src/server/config.ts is honored
      const customConfigPath = path.join(tmpDir, 'custom-config-override.sqlite');
      setServerConfigOverrides({ sqlitePath: customConfigPath });
      const customConfigDb = new SqliteDurableStorageEngine();
      expect(fs.existsSync(customConfigPath)).toBe(true);
      customConfigDb.close();
    } finally {
      process.chdir(prevCwd);
      resetServerConfigOverrides();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves a verified SQLite VACUUM INTO backup only to authenticated admin users at POST /api/storage/backup', async () => {
    // 1. Unauthenticated request is rejected (401)
    const unauthRes = await fetch(`${baseUrl}/api/storage/backup`, { method: 'POST' });
    expect(unauthRes.status).toBe(401);

    // 2. Register a non-admin operator and verify 403 Forbidden
    const opRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'backup_operator',
        email: 'backup_op@revion.local',
        password: 'OperatorPassword#2026!',
        displayName: 'Backup Operator',
      }),
    });
    expect(opRegRes.status).toBe(201);
    const opCookie = (opRegRes.headers.get('set-cookie') || '').split(';')[0];

    const opBackupRes = await fetch(`${baseUrl}/api/storage/backup`, {
      method: 'POST',
      headers: { Cookie: opCookie },
    });
    expect(opBackupRes.status).toBe(403);

    // 3. Authenticated Master Admin succeeds and downloads a valid SQLite 3 binary snapshot
    const adminBackupRes = await fetch(`${baseUrl}/api/storage/backup`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    expect(adminBackupRes.status).toBe(200);
    expect(adminBackupRes.headers.get('content-type')).toContain('application/x-sqlite3');
    expect(adminBackupRes.headers.get('content-disposition')).toMatch(/attachment; filename="ravion-backup-.*\.sqlite"/);
    expect(adminBackupRes.headers.get('x-ravion-integrity-verified')).toBe('true');

    const buf = Buffer.from(await adminBackupRes.arrayBuffer());
    expect(buf.length).toBeGreaterThan(4096);
    expect(buf.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\u0000');
  });

  it('returns real OS CPU and RAM telemetry from GET /api/hardware/profile', async () => {
    const res = await fetch(`${baseUrl}/api/hardware/profile`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const profile = await res.json();

    expect(profile.cpu).toBeDefined();
    expect(profile.cpu.measurementSource).toBe('ACTUAL_OS_METRICS');
    expect(typeof profile.cpu.usagePercentage).toBe('number');
    expect(profile.cpu.usagePercentage).toBeGreaterThanOrEqual(0);
    expect(profile.cpu.usagePercentage).toBeLessThanOrEqual(100);
    expect(profile.cpu.cores).toBeGreaterThan(0);

    expect(profile.memory.measurementSource).toBe('ACTUAL_OS_METRICS');
    expect(profile.memory.usagePercentage).toBeGreaterThanOrEqual(0);
    expect(profile.memory.usagePercentage).toBeLessThanOrEqual(100);
    expect(profile.accelerator.status).toBe('UNAVAILABLE');
  });

  it('keeps MAX_PROMPT_CHARACTERS in pure shared constants without client-side providerRouter coupling', async () => {
    const sharedConstants = await import('../src/shared/constants.ts');
    expect(sharedConstants.MAX_PROMPT_CHARACTERS).toBe(8000);

    const clientSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/intelligenceClient.ts'),
      'utf8'
    );
    expect(clientSrc).toContain('../shared/constants.ts');
    expect(clientSrc).not.toContain('providerRouter');
  });
});

