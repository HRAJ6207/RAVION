import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import {
  CAPABILITY_READINESS_STATUSES,
  evaluateProductReadiness,
} from '../src/packages/core-runtime/capabilityReadiness.ts';
import { localModelRuntime } from '../src/packages/providers/localModelRuntime.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Phase 15 — Local-First Product Readiness & Capability-Status Verification', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    localModelRuntime.setEndpoint('http://127.0.0.1:65431');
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
    localModelRuntime.setEndpoint('http://127.0.0.1:11434');
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('defines all 5 canonical capability-status categories and evaluates offline local-first state accurately', async () => {
    expect(CAPABILITY_READINESS_STATUSES).toEqual([
      'IMPLEMENTED AND VERIFIED',
      'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE',
      'SIMULATED',
      'NOT CONFIGURED',
      'UNAVAILABLE',
    ]);

    const localHealth = await localModelRuntime.checkHealth();
    const report = evaluateProductReadiness({
      localHealth,
      geminiConfigured: false,
      geminiVerificationState: 'NOT_CONFIGURED',
    });

    expect(report.durableDatabaseConfigured).toBe(false);

    // 1. LOCAL_MODEL is implemented in code, not verified against a real Ollama daemon, and currently UNAVAILABLE
    expect(report.executionModes.LOCAL_MODEL.readinessStatus).toBe(
      'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
    );
    expect(report.executionModes.LOCAL_MODEL.operationalAvailability).toBe('UNAVAILABLE');
    expect(report.executionModes.LOCAL_MODEL.isRealInferenceVerified).toBe(false);

    // 2. SIMULATED_MOCK is explicitly SIMULATED
    expect(report.executionModes.SIMULATED_MOCK.readinessStatus).toBe('SIMULATED');
    expect(report.executionModes.SIMULATED_MOCK.isRealInferenceVerified).toBe(false);

    // 3. REMOTE_CLOUD (Gemini) is NOT CONFIGURED
    expect(report.executionModes.REMOTE_CLOUD.readinessStatus).toBe('NOT CONFIGURED');
    expect(report.executionModes.REMOTE_CLOUD.isRealInferenceVerified).toBe(false);

    // 4. Core verified subsystems vs simulated subsystems
    const byId = Object.fromEntries(report.entries.map((e) => [e.id, e]));
    expect(byId['auth.session_rbac'].readinessStatus).toBe('IMPLEMENTED AND VERIFIED');
    expect(byId['vion.companion_stage'].readinessStatus).toBe('IMPLEMENTED AND VERIFIED');
    expect(byId['memory.working_conversation'].readinessStatus).toBe('IMPLEMENTED AND VERIFIED');
    expect(byId['memory.extended_tiers'].readinessStatus).toBe('IMPLEMENTED AND VERIFIED');
    expect(byId['memory.extended_tiers'].isSimulated).toBe(false);
    expect(byId['telemetry.hardware_metrics'].readinessStatus).toBe('SIMULATED');
    expect(byId['capability.multimodal_suite'].readinessStatus).toBe('SIMULATED');
  });

  it('transitions LOCAL_MODEL to IMPLEMENTED AND VERIFIED only when a reachable host and installed model are confirmed', () => {
    const verifiedReport = evaluateProductReadiness({
      localHealth: {
        status: 'LOCAL_MODEL_AVAILABLE',
        hostStatus: 'LOCAL_HOST_AVAILABLE',
        modelStatus: 'LOCAL_MODEL_AVAILABLE',
        endpoint: 'http://127.0.0.1:11434',
        installedModels: ['llama3.2:3b'],
        activeModel: 'llama3.2:3b',
        isAvailable: true,
        isHostReachable: true,
        connectionMode: 'LOCAL_LOOPBACK',
        isRemote: false,
        hasAuthToken: false,
        appAvailability: 'ONLINE',
        inferenceAvailability: 'AVAILABLE',
        setupInstructions: [],
        message: 'Verified',
      },
      geminiConfigured: false,
      geminiVerificationState: 'NOT_CONFIGURED',
    });

    expect(verifiedReport.executionModes.LOCAL_MODEL.readinessStatus).toBe(
      'IMPLEMENTED AND VERIFIED'
    );
    expect(verifiedReport.executionModes.LOCAL_MODEL.operationalAvailability).toBe(
      'IMPLEMENTED AND VERIFIED'
    );
    expect(verifiedReport.executionModes.LOCAL_MODEL.isRealInferenceVerified).toBe(true);
  });

  it('documents persistence durability accurately distinguishing SQLite durable records from intentionally temporary in-memory records', async () => {
    const res = await fetch(`${baseUrl}/api/readiness`);
    expect(res.status).toBe(200);
    const report = await res.json();

    expect(report.durableDatabaseConfigured).toBe(true);
    expect(Array.isArray(report.persistenceInventory)).toBe(true);

    const durableItems = report.persistenceInventory.filter(
      (item: any) => item.storageMechanism === 'SQLITE_DURABLE'
    );
    expect(durableItems.length).toBeGreaterThanOrEqual(4);
    for (const item of durableItems) {
      expect(item.survivesServerRestart).toBe(true);
    }

    const inMemoryItems = report.persistenceInventory.filter(
      (item: any) => item.storageMechanism === 'IN_MEMORY_ONLY'
    );
    expect(inMemoryItems.length).toBeGreaterThanOrEqual(2);
    for (const item of inMemoryItems) {
      expect(item.survivesServerRestart).toBe(false);
    }
  });

  it('exposes capability readiness statuses on /api/health and /api/capabilities on startup', async () => {
    setServerConfigOverrides({ disableCloudProviders: true });
    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = await healthRes.json();

      expect(healthJson.status).toBe('ONLINE');
      expect(healthJson.auth.persistence).toBe('SQLITE_DURABLE');
      expect(healthJson.providers.ollama.readinessStatus).toBe(
        'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
      );
      expect(healthJson.providers.ollama.operationalAvailability).toBe('UNAVAILABLE');
      expect(healthJson.providers.mock_simulated.readinessStatus).toBe('SIMULATED');
      expect(healthJson.providers.gemini.readinessStatus).toBe('NOT CONFIGURED');

      const capRes = await fetch(`${baseUrl}/api/capabilities`);
      expect(capRes.status).toBe(200);
      const capJson = await capRes.json();
      expect(capJson.capabilities.length).toBe(8);
      for (const cap of capJson.capabilities) {
        expect(cap.readinessStatus).toBe('SIMULATED');
        expect(cap.realAdapterStatus).toBe('IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE');
        expect(cap.cloudConfigStatus).toBe('NOT CONFIGURED');
        expect(cap.persistence).toBe('SQLITE_DURABLE');
        expect(cap.isSimulated).toBe(true);
      }
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('verifies startup authentication, protected route rejection, distinct execution modes, and session revocation', async () => {
    // 1. Unauthenticated requests to protected endpoints are rejected with 401
    const unauthChecks = await Promise.all([
      fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello' }),
      }),
      fetch(`${baseUrl}/api/memory/session?userId=himanshu_admin`),
      fetch(`${baseUrl}/api/capabilities/invoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capabilityId: 'network.search', payload: { query: 'test' } }),
      }),
      fetch(`${baseUrl}/api/local-runtime/configure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: 'http://127.0.0.1:11434' }),
      }),
    ]);
    for (const resp of unauthChecks) {
      expect(resp.status).toBe(401);
    }

    // 2. First-run Master Admin setup + login works
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'readiness_admin',
        email: 'readiness_admin@revion.local',
        password: 'ReadinessPass#2026',
        displayName: 'Readiness Admin',
      }),
    });
    expect(setupRes.status).toBe(201);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        usernameOrEmail: 'readiness_admin',
        password: 'ReadinessPass#2026',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = await loginRes.json();
    expect(loginJson.success).toBe(true);
    const token = loginJson.session.token as string;
    expect(typeof token).toBe('string');

    // 3. SIMULATED_MOCK works and explicitly labels output as simulated
    const mockRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Verify readiness',
        preferredProviderId: 'mock_simulated',
      }),
    });
    expect(mockRes.status).toBe(200);
    const mockSse = await mockRes.text();
    expect(mockSse).toContain('event: done');
    expect(mockSse).toContain('"isSimulated":true');
    expect(mockSse).toContain('"executionMode":"SIMULATED_MOCK"');

    // 4. LOCAL_MODEL fails honestly without falling back to SIMULATED_MOCK when Ollama is unreachable
    const localRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Verify local model',
        preferredProviderId: 'ollama',
      }),
    });
    expect(localRes.status).toBe(200);
    const localSse = await localRes.text();
    expect(localSse).toContain('event: error');
    expect(localSse).toContain('LOCAL_HOST_UNREACHABLE');
    expect(localSse).not.toContain('SIMULATED_MOCK');

    // 5. Logout revokes token immediately
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogoutRes = await fetch(`${baseUrl}/api/memory/session`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterLogoutRes.status).toBe(401);
  });
});
