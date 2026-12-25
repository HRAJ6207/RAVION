/**
 * RAVION Phase 21 — Local Memory, Hardware Profiling, Security Hardening & MCP Tests
 *
 * Verifies:
 * 1. SQLite FTS5 full-text search, BM25 ranking, and cross-user isolation.
 * 2. Hardware profiler telemetry honesty, RAM metrics, and GPU unavailability disclosure.
 * 3. Boundary guard secret scanning, sensitive path blocking, and prompt rejection.
 * 4. Governed MCP client tool execution, permission checks, path confinement, and audit trails.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import { boundaryGuard } from '../src/packages/security/boundaryGuard.ts';
import { hardwareProfiler } from '../src/packages/core-runtime/hardwareProfiler.ts';
import { mcpClientManager } from '../src/packages/mcp/mcpClient.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';

describe('RAVION Phase 21 — Local Memory, Hardware Profiling & Security Hardening', () => {
  let server: Server;
  let baseUrl: string;
  let userAToken: string;
  let userAId: string;
  let userBToken: string;
  let userBId: string;

  beforeAll(async () => {
    const app = createRavionApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Provision Master Admin via first-run setup (User A)
    const setupARes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'phase21_admin',
        email: 'phase21_admin@revion.local',
        password: 'Phase21Pass#2026',
        displayName: 'Phase 21 Admin',
      }),
    });
    expect(setupARes.status).toBe(201);
    const setupAJson = await setupARes.json();
    userAToken = setupAJson.session.token;
    userAId = setupAJson.session.user.id;

    // Register second user (User B)
    const regBRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'researcher_bob',
        email: 'bob@ravion.local',
        password: 'Password123!',
        displayName: 'Bob Operator',
        role: 'operator',
      }),
    });
    expect(regBRes.status).toBe(201);
    const regBJson = await regBRes.json();
    userBToken = regBJson.session.token;
    userBId = regBJson.user.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  // ==========================================
  // TASK 1: DURABLE LOCAL MEMORY VIA SQLITE FTS5
  // ==========================================
  describe('Task 1: Durable Local Memory via SQLite FTS5', () => {
    it('applies migration 003_fts5_memory_search and enables FTS5 virtual table', () => {
      const storage = new SqliteDurableStorageEngine(':memory:');
      const migrations = storage.getAppliedMigrations();
      const hasFts5Migration = migrations.some((m) => m.name === '003_fts5_memory_search');
      expect(hasFts5Migration).toBe(true);
    });

    it('indexes conversation turns and retrieves matches via BM25 full-text search', async () => {
      // User A records turns
      const turnRes1 = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          identity: {
            tenantId: 'default_tenant',
            userId: userAId,
            workspaceId: 'ravion_main',
            sessionId: 'session_fts_test',
          },
          turn: {
            role: 'user',
            content: 'Exploring quantum cryptography and sovereign zero-trust key management.',
          },
        }),
      });
      expect(turnRes1.status).toBe(200);

      const turnRes2 = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          identity: {
            tenantId: 'default_tenant',
            userId: userAId,
            workspaceId: 'ravion_main',
            sessionId: 'session_fts_test',
          },
          turn: {
            role: 'assistant',
            content: 'Sovereign cryptography ensures that cryptographic keys remain strictly local on host hardware.',
          },
        }),
      });
      expect(turnRes2.status).toBe(200);

      // Search memory using keyword "cryptography"
      const searchRes = await fetch(`${baseUrl}/api/memory/search?query=cryptography`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(searchRes.status).toBe(200);
      const searchJson = await searchRes.json();
      expect(searchJson.engine).toBe('SQLITE_FTS5');
      expect(searchJson.count).toBeGreaterThanOrEqual(2);
      expect(searchJson.results[0].content).toContain('cryptography');
      expect(searchJson.results[0].snippet).toBeDefined();
    });

    it('strictly isolates memory search results between different users', async () => {
      // User B records a turn with confidential data
      await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userBToken}`,
        },
        body: JSON.stringify({
          identity: {
            tenantId: 'default_tenant',
            userId: userBId,
            workspaceId: 'ravion_main',
            sessionId: 'session_bob_confidential',
          },
          turn: {
            role: 'user',
            content: 'Bob confidential project codename: AVALANCHE_SECRETS.',
          },
        }),
      });

      // User A searches for User B's term "AVALANCHE_SECRETS"
      const searchResA = await fetch(`${baseUrl}/api/memory/search?query=AVALANCHE_SECRETS`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(searchResA.status).toBe(200);
      const searchJsonA = await searchResA.json();
      // User A MUST NOT see User B's records!
      expect(searchJsonA.count).toBe(0);
      expect(searchJsonA.results).toHaveLength(0);

      // User B searches for their own term
      const searchResB = await fetch(`${baseUrl}/api/memory/search?query=AVALANCHE_SECRETS`, {
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      expect(searchResB.status).toBe(200);
      const searchJsonB = await searchResB.json();
      expect(searchJsonB.count).toBe(1);
      expect(searchJsonB.results[0].content).toContain('AVALANCHE_SECRETS');
    });

    it('rejects unauthenticated memory search requests (401)', async () => {
      const searchRes = await fetch(`${baseUrl}/api/memory/search?query=cryptography`);
      expect(searchRes.status).toBe(401);
    });
  });

  // ==========================================
  // TASK 2: HARDWARE PROFILING & TELEMETRY HONESTY
  // ==========================================
  describe('Task 2: Hardware Profiling & Telemetry Honesty', () => {
    it('accurately profiles host memory and CPU without fake GPU claims', () => {
      const profile = hardwareProfiler.getProfile();
      expect(profile.memory.totalGb).toBeGreaterThan(0);
      expect(profile.memory.freeGb).toBeGreaterThan(0);
      expect(profile.memory.measurementSource).toBe('ACTUAL_OS_METRICS');
      expect(profile.host.platform).toBeDefined();
      expect(profile.host.cpuCores).toBeGreaterThanOrEqual(1);

      // Strict requirement: Do not claim GPU/VRAM unless detected
      expect(profile.accelerator.status).toBe('UNAVAILABLE');
      expect(profile.accelerator.detected).toBe(false);
      expect(profile.accelerator.vramBytes).toBeNull();
      expect(profile.accelerator.message).toContain('GPU/VRAM detection is unavailable');
    });

    it('recommends models matching actual host RAM capacity', () => {
      const profile = hardwareProfiler.getProfile();
      expect(profile.capacity.suitability.length).toBeGreaterThan(0);

      // Verify each model has a status and reason
      for (const item of profile.capacity.suitability) {
        expect(['RECOMMENDED', 'COMPATIBLE_WITH_CAUTION', 'EXCEEDS_HOST_RAM', 'UNAVAILABLE']).toContain(
          item.status
        );
        expect(item.reason).toBeDefined();
      }
    });

    it('protects GET /api/hardware/profile from unauthenticated access', async () => {
      const unauthRes = await fetch(`${baseUrl}/api/hardware/profile`);
      expect(unauthRes.status).toBe(401);

      const authRes = await fetch(`${baseUrl}/api/hardware/profile`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(authRes.status).toBe(200);
      const json = await authRes.json();
      expect(json.memory.measurementSource).toBe('ACTUAL_OS_METRICS');
    });
  });

  // ==========================================
  // TASK 3: SECURITY HARDENING & BOUNDARY GUARDS
  // ==========================================
  describe('Task 3: Security Hardening & Secret Protection', () => {
    it('detects and redacts private keys and cloud API credentials in text', () => {
      const fakeRsaKey = `-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0wXYZ123fakefakefake\n-----END RSA PRIVATE KEY-----`;
      const fakeAwsKey = 'AKIAIOSFODNN7EXAMPLE';
      const fakeGeminiKey = 'AIzaSyA_fake_test_key_sample1234567890';
      const fakeBearer = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sample';

      const sample = `Here are secrets: ${fakeRsaKey} and AWS: ${fakeAwsKey} and Gemini: ${fakeGeminiKey} and ${fakeBearer}`;
      const scan = boundaryGuard.scanForSecrets(sample);

      expect(scan.hasSecret).toBe(true);
      expect(scan.detectedTypes).toContain('PRIVATE_KEY');
      expect(scan.detectedTypes).toContain('AWS_ACCESS_KEY');
      expect(scan.detectedTypes).toContain('GEMINI_API_KEY');
      expect(scan.detectedTypes).toContain('BEARER_AUTH_TOKEN');
      expect(scan.redactedText).not.toContain(fakeRsaKey);
      expect(scan.redactedText).not.toContain(fakeAwsKey);
      expect(scan.redactedText).not.toContain(fakeGeminiKey);
    });

    it('rejects prompts containing sensitive secrets before inference invocation', async () => {
      const maliciousPrompt = `Help me debug my server key: -----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgxyz123\n-----END PRIVATE KEY-----`;

      const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          prompt: maliciousPrompt,
          preferredProviderId: 'mock_simulated',
        }),
      });

      expect(streamRes.status).toBe(400);
      const json = await streamRes.json();
      expect(json.code).toBe('SENSITIVE_SECRET_DETECTED');
      expect(json.error).toContain('RAVION prevents leaking secret keys');
    });

    it('blocks sensitive path access and directory traversal attempts', () => {
      expect(boundaryGuard.isSensitivePath('.env').isSensitive).toBe(true);
      expect(boundaryGuard.isSensitivePath('/home/user/.ssh/id_rsa').isSensitive).toBe(true);
      expect(boundaryGuard.isSensitivePath('/etc/shadow').isSensitive).toBe(true);
      expect(boundaryGuard.isSensitivePath('../../../etc/passwd').isSensitive).toBe(true);
      expect(boundaryGuard.isSensitivePath('src/components/ChatWorkspace.tsx').isSensitive).toBe(false);
    });
  });

  // ==========================================
  // TASK 4: GOVERNED MCP ARCHITECTURE
  // ==========================================
  describe('Task 4: Governed MCP Client Architecture', () => {
    it('lists registered tools with schemas and approval requirements', async () => {
      const toolsRes = await fetch(`${baseUrl}/api/mcp/tools`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(toolsRes.status).toBe(200);
      const json = await toolsRes.json();
      expect(json.tools).toBeInstanceOf(Array);
      expect(json.tools.length).toBeGreaterThanOrEqual(2);

      const clockTool = json.tools.find((t: any) => t.name === 'system_clock');
      expect(clockTool).toBeDefined();
      expect(clockTool.requiredPermission).toBe('workspace:read');
    });

    it('executes a safe registered MCP tool and logs execution audit', async () => {
      const invokeRes = await fetch(`${baseUrl}/api/mcp/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          toolName: 'system_clock',
          parameters: {},
        }),
      });

      expect(invokeRes.status).toBe(200);
      const invokeJson = await invokeRes.json();
      expect(invokeJson.success).toBe(true);
      expect(invokeJson.content[0].json.iso).toBeDefined();

      // Verify audit trail entry exists
      const auditRes = await fetch(`${baseUrl}/api/mcp/audit`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      expect(auditRes.status).toBe(200);
      const auditJson = await auditRes.json();
      const recentClockAudit = auditJson.auditLogs.find((l: any) => l.toolName === 'system_clock');
      expect(recentClockAudit).toBeDefined();
      expect(recentClockAudit.success).toBe(true);
    });

    it('enforces human approval requirement on sensitive tools', async () => {
      // Register a temporary sensitive tool that requires approval
      mcpClientManager.registerTool(
        {
          name: 'deploy_production_asset',
          description: 'Deploys an asset to production.',
          inputSchema: { type: 'object', properties: {} },
          requiredPermission: 'capability:invoke',
          requiresApproval: true,
        },
        async () => [{ type: 'text', text: 'Asset deployed' }]
      );

      // 1. Invocation without user approval must be rejected
      const invokeNoApproval = await fetch(`${baseUrl}/api/mcp/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          toolName: 'deploy_production_asset',
          parameters: {},
          userApproved: false,
        }),
      });
      expect(invokeNoApproval.status).toBe(403);
      const noAppJson = await invokeNoApproval.json();
      expect(noAppJson.error).toContain('requires explicit human approval');

      // 2. Invocation with user approval succeeds
      const invokeApproved = await fetch(`${baseUrl}/api/mcp/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          toolName: 'deploy_production_asset',
          parameters: {},
          userApproved: true,
        }),
      });
      expect(invokeApproved.status).toBe(200);
      const appJson = await invokeApproved.json();
      expect(appJson.success).toBe(true);
    });

    it('blocks dangerous shell commands and directory traversal in MCP tool calls', async () => {
      // Try to invoke workspace_list_directory with path traversal
      const traversalRes = await fetch(`${baseUrl}/api/mcp/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          toolName: 'workspace_list_directory',
          parameters: { relativePath: '../../../../etc' },
        }),
      });
      expect(traversalRes.status).toBe(400);
      const traversalJson = await traversalRes.json();
      expect(traversalJson.error).toContain('Path traversal');

      // Try to pass dangerous command token
      const dangerousRes = await fetch(`${baseUrl}/api/mcp/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          toolName: 'workspace_list_directory',
          parameters: { relativePath: 'rm -rf /' },
        }),
      });
      expect(dangerousRes.status).toBe(400);
      const dangerousJson = await dangerousRes.json();
      expect(dangerousJson.error).toContain('prohibited token');
    });
  });
});
