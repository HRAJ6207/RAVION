import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import { serverAuthManager } from '../src/packages/auth/serverAuthManager.ts';
import { LocalSovereignAuthProvider } from '../src/packages/auth/localSovereignAuthProvider.ts';
import { geminiProviderAdapter } from '../src/packages/providers/geminiAdapter.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Phase 12 — Security Audit & Integration Verification (End-to-End Server Routes)', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createRavionApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    serverAuthManager.resetRateLimits();
  });

  describe('1. Audit Authentication (Registration, Login, Session Validation, Expiration, Logout & Hardening)', () => {
    it('traces full registration -> session validation -> preference update -> logout -> revocation through actual server routes', async () => {
      const uniqueUsername = `sec_op_${Date.now()}`;
      const email = `${uniqueUsername}@ravion.local`;
      const password = 'SovereignStrongPassword!2026';

      // 1. Register via POST /api/auth/register
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: uniqueUsername,
          email,
          password,
          displayName: 'Security Operator',
          role: 'admin', // Attempt privilege escalation during registration
        }),
      });
      expect(regRes.status).toBe(201);
      const regData = await regRes.json();
      expect(regData.success).toBe(true);
      expect(regData.session?.token).toMatch(/^rvn_srv_[0-9a-f]{48}$/);

      // Registration must never allow self-assigning 'admin' role
      expect(regData.user?.role).toBe('operator');

      // Passwords or hashes must NEVER be returned in user or session payloads
      expect(JSON.stringify(regData)).not.toContain(password);
      expect(regData.user?.password).toBeUndefined();
      expect(regData.user?.hashHex).toBeUndefined();
      expect(regData.user?.saltHex).toBeUndefined();

      const token = regData.session.token as string;

      // 2. Validate session via GET /api/auth/session
      const sessRes = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(sessRes.status).toBe(200);
      const sessData = await sessRes.json();
      expect(sessData.authenticated).toBe(true);
      expect(sessData.user.id).toBe(regData.user.id);
      expect(sessData.user.username).toBe(uniqueUsername);

      // 3. Update companion preferences via PUT /api/auth/preferences
      const prefRes = await fetch(`${baseUrl}/api/auth/preferences`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          preferences: {
            companionName: 'VION_SENTINEL',
            persona: 'male',
          },
        }),
      });
      expect(prefRes.status).toBe(200);
      const prefData = await prefRes.json();
      expect(prefData.success).toBe(true);
      expect(prefData.user.companionPreferences.companionName).toBe('VION_SENTINEL');

      // 4. Logout via POST /api/auth/logout and verify immediate revocation
      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(logoutRes.status).toBe(200);
      const logoutData = await logoutRes.json();
      expect(logoutData.revoked).toBe(true);

      // Subsequent session validation with revoked token must return 401
      const afterLogoutRes = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(afterLogoutRes.status).toBe(401);
    });

    it('enforces session expiration on server routes', async () => {
      const expUser = `exp_user_${Date.now()}`;
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: expUser,
          email: `${expUser}@revion.local`,
          password: 'ExpUserPass#2026',
          displayName: 'Expiry Tester',
        }),
      });
      expect(regRes.status).toBe(201);

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usernameOrEmail: expUser,
          password: 'ExpUserPass#2026',
        }),
      });
      expect(loginRes.status).toBe(200);
      const loginData = await loginRes.json();
      const token = loginData.session.token as string;

      // Expire the session token on the server
      serverAuthManager.setSessionExpiry(token, Date.now() - 1000);

      // Verify GET /api/auth/session rejects expired token with 401
      const checkRes = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(checkRes.status).toBe(401);
      const checkData = await checkRes.json();
      expect(checkData.error).toContain('expired');

      // Verify protected route rejects expired token with 401
      const memRes = await fetch(`${baseUrl}/api/memory/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(memRes.status).toBe(401);
    });

    it('prevents account enumeration, enforces brute-force lockout, and eliminates session fixation', async () => {
      const lockUser = `lock_user_${Date.now()}`;
      const regLockRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: lockUser,
          email: `${lockUser}@revion.local`,
          password: 'LockUserPass#2026',
          displayName: 'Lockout Tester',
        }),
      });
      expect(regLockRes.status).toBe(201);

      // 1. Account enumeration check: non-existent user vs wrong password on existing user
      const missingUserRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usernameOrEmail: 'nonexistent_account_xyz',
          password: 'WrongPassword123!',
        }),
      });
      const existingUserWrongPassRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usernameOrEmail: lockUser,
          password: 'WrongPassword123!',
        }),
      });

      expect(missingUserRes.status).toBe(401);
      expect(existingUserWrongPassRes.status).toBe(401);

      const missingBody = await missingUserRes.json();
      const existingBody = await existingUserWrongPassRes.json();
      // Identical generic error message prevents account enumeration
      expect(missingBody.error).toBe('Invalid username or password.');
      expect(existingBody.error).toBe('Invalid username or password.');

      // 2. Brute-force lockout after 5 failed attempts
      serverAuthManager.resetRateLimits();
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            usernameOrEmail: lockUser,
            password: `wrong_attempt_${i}`,
          }),
        });
        expect(res.status).toBe(401);
      }

      const lockedRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usernameOrEmail: lockUser,
          password: 'LockUserPass#2026', // Even with valid password, account is locked
        }),
      });
      expect(lockedRes.status).toBe(429);

      serverAuthManager.resetRateLimits();

      // 3. Session fixation check: /api/auth/sync-session endpoint is removed (cannot inject arbitrary token/admin role)
      const fixationAttempt = await fetch(`${baseUrl}/api/auth/sync-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session: {
            token: 'attacker_fixed_token_123',
            expiresAt: Date.now() + 9999999,
            user: { id: 'usr_spoofed_admin', role: 'admin' },
          },
        }),
      });
      expect(fixationAttempt.status).toBe(404);

      const verifyFixedToken = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { Authorization: 'Bearer attacker_fixed_token_123' },
      });
      expect(verifyFixedToken.status).toBe(401);
    });

    it('verifies frontend login state corresponds to a real backend session and clears stale client sessions', async () => {
      const clientAuth = new LocalSovereignAuthProvider();
      const staleUser = `stale_user_${Date.now()}`;
      await clientAuth.register(
        staleUser,
        `${staleUser}@revion.local`,
        'StalePass#2026',
        'Stale Tester'
      );
      expect(clientAuth.getCurrentSession()).not.toBeNull();

      // Simulate browser environment pointing to the real Express server where the local token is not valid
      const originalWindow = (globalThis as any).window;
      const originalFetch = globalThis.fetch;
      try {
        (globalThis as any).window = {};
        globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
          const urlStr = String(url);
          if (urlStr.startsWith('/')) {
            return originalFetch(`${baseUrl}${urlStr}`, init);
          }
          return originalFetch(url, init);
        }) as typeof fetch;

        const verified = await clientAuth.verifyBackendSession();
        expect(verified).toBeNull();
        expect(clientAuth.getCurrentSession()).toBeNull();
        expect(clientAuth.getCurrentUser()).toBeNull();
      } finally {
        (globalThis as any).window = originalWindow;
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('2. Audit Authorization Across All Sensitive Routes (Unauthenticated Rejection, Cross-User Isolation & Server RBAC)', () => {
    let aliceToken: string;
    let aliceUserId: string;
    let bobToken: string;
    let bobUserId: string;
    let researcherToken: string;
    let researcherUserId: string;

    beforeAll(async () => {
      const ts = Date.now();
      const aliceReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `alice_op_${ts}`,
          email: `alice_${ts}@ravion.local`,
          password: 'AlicePassword123!',
          displayName: 'Alice Operator',
          role: 'operator',
        }),
      }).then((r) => r.json());
      aliceToken = aliceReg.session.token;
      aliceUserId = aliceReg.user.id;

      const bobReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `bob_op_${ts}`,
          email: `bob_${ts}@ravion.local`,
          password: 'BobPassword123!',
          displayName: 'Bob Operator',
          role: 'operator',
        }),
      }).then((r) => r.json());
      bobToken = bobReg.session.token;
      bobUserId = bobReg.user.id;

      const resReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `carol_res_${ts}`,
          email: `carol_${ts}@ravion.local`,
          password: 'CarolPassword123!',
          displayName: 'Carol Researcher',
          role: 'researcher',
        }),
      }).then((r) => r.json());
      researcherToken = resReg.session.token;
      researcherUserId = resReg.user.id;
    });

    it('rejects unauthenticated requests across every sensitive route with 401 UNAUTHORIZED (even if default/demo himanshu_admin identity is supplied)', async () => {
      const spoofedDemoIdentity = {
        tenantId: 'default_tenant',
        userId: 'himanshu_admin',
        workspaceId: 'ravion_main',
        sessionId: 'session_default',
      };

      const routesToTest: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/memory/session?userId=himanshu_admin' },
        {
          method: 'POST',
          path: '/api/memory/session/turn',
          body: { identity: spoofedDemoIdentity, turn: { role: 'user', content: 'unauth' } },
        },
        { method: 'GET', path: '/api/workspace/metadata?userId=himanshu_admin' },
        { method: 'GET', path: '/api/workspace/files?userId=himanshu_admin' },
        {
          method: 'POST',
          path: '/api/agents/runs',
          body: { agentId: 'agent_workspace_analyst', identity: spoofedDemoIdentity },
        },
        { method: 'GET', path: '/api/agents/runs?userId=himanshu_admin' },
        { method: 'GET', path: '/api/agents/runs/run_123' },
        { method: 'POST', path: '/api/agents/runs/run_123/plan', body: { identity: spoofedDemoIdentity } },
        { method: 'POST', path: '/api/agents/runs/run_123/execute', body: { identity: spoofedDemoIdentity } },
        {
          method: 'POST',
          path: '/api/agents/runs/run_123/approvals/appr_1/decide',
          body: { decision: 'APPROVE', userId: 'himanshu_admin', identity: spoofedDemoIdentity },
        },
        { method: 'POST', path: '/api/agents/runs/run_123/cancel', body: { identity: spoofedDemoIdentity } },
        {
          method: 'POST',
          path: '/api/capabilities/invoke',
          body: { capabilityId: 'media.image.generate', payload: { prompt: 'test' }, identity: spoofedDemoIdentity },
        },
        { method: 'GET', path: '/api/jobs' },
        { method: 'GET', path: '/api/jobs/job_123' },
        { method: 'POST', path: '/api/jobs/job_123/cancel' },
        { method: 'GET', path: '/api/media' },
        { method: 'POST', path: '/api/media', body: { assetId: 'ast_unauth', ownerId: 'himanshu_admin' } },
        { method: 'DELETE', path: '/api/media/ast_unauth' },
        { method: 'POST', path: '/api/local-runtime/configure', body: { endpoint: 'http://evil:11434' } },
        { method: 'POST', path: '/api/local-runtime/test-connection', body: { endpoint: 'http://evil:11434' } },
        {
          method: 'POST',
          path: '/api/intelligence/stream',
          body: { prompt: 'hello', identity: spoofedDemoIdentity },
        },
      ];

      for (const route of routesToTest) {
        const res = await fetch(`${baseUrl}${route.path}`, {
          method: route.method,
          headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
          body: route.body ? JSON.stringify(route.body) : undefined,
        });
        expect(res.status, `Expected 401 on ${route.method} ${route.path}`).toBe(401);
      }
    });

    it('prevents users from accessing or modifying another user’s memory, agent runs, jobs, or media assets (403 FORBIDDEN)', async () => {
      // 1. Memory isolation: Alice writes a turn to her memory; Bob cannot read or write Alice's memory scope
      const aliceWriteMem = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          identity: { userId: aliceUserId, sessionId: 'alice_private_sess' },
          turn: { role: 'user', content: 'Alice confidential project key' },
        }),
      });
      expect(aliceWriteMem.status).toBe(200);

      const bobReadAliceMem = await fetch(
        `${baseUrl}/api/memory/session?userId=${encodeURIComponent(aliceUserId)}&sessionId=alice_private_sess`,
        {
          headers: { Authorization: `Bearer ${bobToken}` },
        }
      );
      expect(bobReadAliceMem.status).toBe(403);

      const bobWriteAliceMem = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          identity: { userId: aliceUserId, sessionId: 'alice_private_sess' },
          turn: { role: 'user', content: 'Spoofed turn' },
        }),
      });
      expect(bobWriteAliceMem.status).toBe(403);

      // 2. Agent execution isolation: Alice creates an agent run; Bob cannot view, plan, execute, or cancel it
      const aliceCreateRun = await fetch(`${baseUrl}/api/agents/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          agentId: 'agent_workspace_analyst',
          userPrompt: 'Audit Alice workspace',
        }),
      });
      expect(aliceCreateRun.status).toBe(200);
      const { run: aliceRun } = await aliceCreateRun.json();
      expect(aliceRun.identity.userId).toBe(aliceUserId);

      const bobGetAliceRun = await fetch(`${baseUrl}/api/agents/runs/${aliceRun.runId}`, {
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      expect(bobGetAliceRun.status).toBe(403);

      const bobExecuteAliceRun = await fetch(`${baseUrl}/api/agents/runs/${aliceRun.runId}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({}),
      });
      expect(bobExecuteAliceRun.status).toBe(403);

      const bobCancelAliceRun = await fetch(`${baseUrl}/api/agents/runs/${aliceRun.runId}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({}),
      });
      expect(bobCancelAliceRun.status).toBe(403);

      // 3. Async Job isolation: Alice creates a video job; Bob cannot inspect or cancel Alice's job
      const aliceVideoJobRes = await fetch(`${baseUrl}/api/capabilities/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          capabilityId: 'media.video.generate',
          payload: { prompt: 'Orbital satellite deployment', durationSeconds: 5 },
          userConfirmed: true,
        }),
      });
      expect(aliceVideoJobRes.status).toBe(200);
      const { result: aliceJob } = await aliceVideoJobRes.json();
      expect(aliceJob.userId).toBe(aliceUserId);

      const bobGetAliceJob = await fetch(`${baseUrl}/api/jobs/${aliceJob.jobId}`, {
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      expect(bobGetAliceJob.status).toBe(403);

      const bobCancelAliceJob = await fetch(`${baseUrl}/api/jobs/${aliceJob.jobId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      expect(bobCancelAliceJob.status).toBe(403);

      // 4. Media Asset isolation: Alice saves a private asset; Bob cannot overwrite or delete it
      const aliceSaveMedia = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          assetId: 'ast_alice_private_01',
          type: 'IMAGE',
          title: 'Alice Private Schematic',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          providerId: 'mock_simulated',
          modelOrService: 'ravion-simulated-v1',
          status: 'READY',
          storageLocation: 'data:image/png;base64,iVBORw0KGgo=',
          mimeType: 'image/png',
          permissions: 'READ_ONLY',
          metadata: {},
          isSimulated: true,
        }),
      });
      expect(aliceSaveMedia.status).toBe(200);

      // Bob cannot see Alice's READ_ONLY private asset in GET /api/media
      const bobListMedia = await fetch(`${baseUrl}/api/media`, {
        headers: { Authorization: `Bearer ${bobToken}` },
      }).then((r) => r.json());
      expect(bobListMedia.assets.some((a: any) => a.assetId === 'ast_alice_private_01')).toBe(false);

      // Bob cannot overwrite Alice's asset
      const bobOverwriteMedia = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          assetId: 'ast_alice_private_01',
          title: 'Hacked by Bob',
        }),
      });
      expect(bobOverwriteMedia.status).toBe(403);

      // Bob cannot delete Alice's asset
      const bobDeleteMedia = await fetch(`${baseUrl}/api/media/ast_alice_private_01`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      expect(bobDeleteMedia.status).toBe(403);
    });

    it('enforces role permissions on the server: researcher role cannot mutate runtime config, manage agents, or write memory/media (403 FORBIDDEN)', async () => {
      // Researcher CAN read own memory and read workspace files
      const readMem = await fetch(`${baseUrl}/api/memory/session`, {
        headers: { Authorization: `Bearer ${researcherToken}` },
      });
      expect(readMem.status).toBe(200);

      const readFiles = await fetch(`${baseUrl}/api/workspace/files?query=package`, {
        headers: { Authorization: `Bearer ${researcherToken}` },
      });
      expect(readFiles.status).toBe(200);

      // Researcher CANNOT write memory turns directly (requires memory:write)
      const writeMem = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${researcherToken}`,
        },
        body: JSON.stringify({
          identity: { userId: researcherUserId },
          turn: { role: 'user', content: 'Unauthorized write' },
        }),
      });
      expect(writeMem.status).toBe(403);

      // Researcher CANNOT configure local runtime or model settings (requires runtime:configure)
      const configRuntime = await fetch(`${baseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${researcherToken}`,
        },
        body: JSON.stringify({ defaultModel: 'qwen2.5:7b' }),
      });
      expect(configRuntime.status).toBe(403);

      const testRuntime = await fetch(`${baseUrl}/api/local-runtime/test-connection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${researcherToken}`,
        },
        body: JSON.stringify({ endpoint: 'http://127.0.0.1:11434' }),
      });
      expect(testRuntime.status).toBe(403);

      // Researcher CANNOT create or execute agent runs (requires agent:manage)
      const createAgentRun = await fetch(`${baseUrl}/api/agents/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${researcherToken}`,
        },
        body: JSON.stringify({
          agentId: 'agent_workspace_analyst',
          userPrompt: 'Attempt unauthorized agent run',
        }),
      });
      expect(createAgentRun.status).toBe(403);

      // Researcher CANNOT approve agent steps (requires agent:approve)
      const approveAgentStep = await fetch(
        `${baseUrl}/api/agents/runs/run_any/approvals/appr_any/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${researcherToken}`,
          },
          body: JSON.stringify({ decision: 'APPROVE' }),
        }
      );
      expect(approveAgentStep.status).toBe(403);
    });
  });

  describe('3. Provider Configuration & Truthful Execution Mode Verification', () => {
    it('keeps Gemini marked NOT_CONFIGURED on /api/health when cloud is disabled and preserves distinct LOCAL_MODEL and SIMULATED_MOCK modes', async () => {
      setServerConfigOverrides({ disableCloudProviders: true });
      try {
        expect(geminiProviderAdapter.isConfigured()).toBe(false);
        expect(geminiProviderAdapter.getVerificationState()).toBe('NOT_CONFIGURED');

        const healthRes = await fetch(`${baseUrl}/api/health`);
        expect(healthRes.status).toBe(200);
        const health = await healthRes.json();

        // Gemini is explicitly NOT_CONFIGURED when cloud providers are disabled
        expect(health.providers.gemini.status).toBe('NOT_CONFIGURED');
        expect(health.providers.gemini.verificationState).toBe('NOT_CONFIGURED');

        // LOCAL_MODEL (ollama) and SIMULATED_MOCK (mock_simulated) are preserved as distinct modes
        expect(health.providers.ollama.isLocal).toBe(true);
        expect(health.providers.ollama.isReal).toBe(true);
        expect(health.providers.mock_simulated.status).toBe('EMULATED');
        expect(health.providers.mock_simulated.isEmulated).toBe(true);
        expect(health.providers.mock_simulated.isReal).toBe(false);
      } finally {
        resetServerConfigOverrides();
      }
    });
  });
});
