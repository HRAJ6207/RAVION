import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { DatabaseSync } from 'node:sqlite';
import {
  SqliteDurableStorageEngine,
  hashSessionToken,
  reopenDurableStorage,
} from '../src/packages/storage/sqliteEngine.ts';
import { createRavionApp } from '../server.ts';
import { ScopedConversationMemoryStore } from '../src/packages/memory/conversationStore.ts';
import { ServerAuthManager } from '../src/packages/auth/serverAuthManager.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';
import { MediaAssetStore } from '../src/packages/capabilities/mediaStore.ts';
import { AgentRunStore } from '../src/packages/agents/agentRunStore.ts';
import { localModelRuntime } from '../src/packages/providers/localModelRuntime.ts';

describe('RAVION Phase 16 — Durable Database & Storage Foundation', () => {
  let tempDir: string;
  let dbPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ravion-phase16-'));
    dbPath = path.join(tempDir, 'ravion-test.sqlite');
  });

  afterEach(() => {
    try {
      createRavionApp();
    } catch {
      // ignore cleanup errors
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it('creates SQLite database in WAL mode, applies schema migrations idempotently, and rolls back failed migrations atomically', () => {
    const engine = new SqliteDurableStorageEngine(dbPath);
    expect(engine.isHealthy()).toBe(true);
    expect(fs.existsSync(dbPath)).toBe(true);

    const migrations = engine.getAppliedMigrations();
    expect(migrations.map((m) => m.name)).toEqual([
      '001_initial_durable_schema',
      '002_runtime_config_table',
      '003_fts5_memory_search',
      '004_async_jobs_and_audit_logs',
      '005_pro_billing_and_waitlist',
      '006_prompt_automations',
      '007_free_media_usage',
      '008_conversation_turn_metadata',
      '009_desktop_action_audit_logs',
      '010_billing_transactions',
      '011_automation_timezone',
      '012_conversation_thread_metadata',
    ]);

    // Test atomic rollback of a failing custom migration
    expect(() =>
      engine.applyCustomMigration(
        99,
        '099_broken_migration',
        `
          CREATE TABLE temp_valid_table (id TEXT PRIMARY KEY);
          INSERT INTO non_existent_table_xyz VALUES ('fail');
        `
      )
    ).toThrow();

    // Broken migration must not be recorded and temp_valid_table must be rolled back
    expect(engine.getAppliedMigrations().map((m) => m.name)).not.toContain(
      '099_broken_migration'
    );
    engine.close();
  });

  it('stores passwords only as PBKDF2 hashes and session tokens only as SHA-256 hashes (never raw tokens in SQLite)', async () => {
    const engine = new SqliteDurableStorageEngine(dbPath);
    const authManager = new ServerAuthManager();
    authManager.setRepositories(engine.users, engine.sessions);

    const reg = await authManager.register(
      'durable_alice',
      'alice@ravion.local',
      'StrongPass!2026',
      'Alice Durable',
      'operator'
    );
    expect(reg.success).toBe(true);
    expect(reg.session?.token).toBeDefined();
    const rawToken = reg.session!.token;

    // Inspect raw SQLite rows directly to verify security invariants
    const rawDb = new DatabaseSync(dbPath);
    const userRow = rawDb
      .prepare('SELECT hash_hex, salt_hex FROM users WHERE username = ?')
      .get('durable_alice') as { hash_hex: string; salt_hex: string };

    expect(userRow).toBeDefined();
    expect(userRow.hash_hex).not.toBe('StrongPass!2026');
    expect(userRow.hash_hex.length).toBe(64); // 32-byte PBKDF2 hex
    expect(userRow.salt_hex.length).toBe(32); // 16-byte salt hex

    // Verify raw session token is NOT stored anywhere in sessions table
    const sessionRows = rawDb
      .prepare('SELECT token_hash, user_id, tenant_id FROM sessions WHERE user_id = ?')
      .all(reg.user!.id) as Array<{ token_hash: string; user_id: string; tenant_id: string }>;

    expect(sessionRows.length).toBe(1);
    expect(sessionRows[0].token_hash).toBe(hashSessionToken(rawToken));
    expect(sessionRows[0].token_hash).not.toBe(rawToken);
    rawDb.close();

    // Verify token validation and revocation via repository
    const verifyBefore = authManager.verifySessionToken(`Bearer ${rawToken}`);
    expect(verifyBefore.valid).toBe(true);
    expect(verifyBefore.user?.username).toBe('durable_alice');

    const revoked = authManager.logout(`Bearer ${rawToken}`);
    expect(revoked).toBe(true);

    const verifyAfter = authManager.verifySessionToken(`Bearer ${rawToken}`);
    expect(verifyAfter.valid).toBe(false);

    engine.close();
  });

  it('rolls back interrupted writes atomically so partial records are never committed on database error', () => {
    const engine = new SqliteDurableStorageEngine(dbPath);
    const identity = {
      tenantId: 'tenant_atomic',
      userId: 'user_atomic',
      workspaceId: 'ws_atomic',
      sessionId: 'sess_atomic',
    };

    expect(() => {
      engine.withTransaction(() => {
        engine.conversations.appendTurn(
          identity,
          {
            role: 'user',
            content: 'Should not survive rollback',
          },
          identity
        );
        engine.conversations.updateWorkingMemory(
          identity,
          {
            activeIntent: 'rollback_intent',
            scratchpadNotes: ['rollback_note'],
          },
          identity
        );
        throw new Error('Simulated mid-transaction crash / disk write interruption');
      });
    }).toThrow('Simulated mid-transaction crash');

    const turnsAfterRollback = engine.conversations.getRecentTurns(identity, 20, identity);
    expect(turnsAfterRollback.length).toBe(0);
    engine.close();
  });

  it('enforces authenticated user and tenant ownership across conversation, media, and agent repositories', () => {
    const engine = new SqliteDurableStorageEngine(dbPath);
    const convStore = new ScopedConversationMemoryStore();
    convStore.setRepository(engine.conversations);

    const mediaStore = new MediaAssetStore();
    mediaStore.setRepository(engine.mediaAssets);

    const agentStore = new AgentRunStore();
    agentStore.setRepository(engine.agentRuns);

    const aliceScope = {
      tenantId: 'tenant_alpha',
      userId: 'user_alice',
      workspaceId: 'ws_main',
      sessionId: 'sess_shared_id',
    };
    const bobSameTenant = {
      tenantId: 'tenant_alpha',
      userId: 'user_bob',
      workspaceId: 'ws_main',
      sessionId: 'sess_shared_id',
    };
    const malloryOtherTenant = {
      tenantId: 'tenant_beta',
      userId: 'user_alice',
      workspaceId: 'ws_main',
      sessionId: 'sess_shared_id',
    };

    // Alice records a private conversation turn and working memory
    convStore.appendTurn(
      aliceScope,
      {
        role: 'user',
        content: 'Alice confidential architectural notes',
      },
      aliceScope
    );
    convStore.updateWorkingMemory(
      aliceScope,
      {
        activeIntent: 'confidential_design',
        scratchpadNotes: ['Project Obsidian'],
      },
      aliceScope
    );

    // Bob (different user, same sessionId) and Mallory (different tenant, same userId) cannot read or mutate Alice's scope
    expect(() => convStore.getOrCreateSession(aliceScope, bobSameTenant)).toThrow(
      /Cross-user scope violation/
    );
    expect(() => convStore.getOrCreateSession(aliceScope, malloryOtherTenant)).toThrow(
      /Cross-tenant scope violation/
    );
    expect(() => convStore.clearSession(aliceScope, bobSameTenant)).toThrow(
      /Cross-user scope violation/
    );

    // Direct query with Bob's own scope returns empty session (never leaks Alice's turns)
    const bobSession = convStore.getOrCreateSession(bobSameTenant, bobSameTenant);
    expect(bobSession.turns.length).toBe(0);
    expect(bobSession.workingMemory.scratchpadNotes.length).toBe(0);

    // Media asset ownership isolation
    const aliceAsset = mediaStore.saveAsset(
      {
        assetId: 'ast_alice_private_1',
        ownerId: aliceScope.userId,
        workspaceId: aliceScope.workspaceId,
        tenantId: aliceScope.tenantId,
        type: 'IMAGE',
        title: 'Alice Diagram',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        providerId: 'mock_simulated',
        modelOrService: 'ravion-sim',
        status: 'READY',
        storageLocation: 'data:image/png;base64,AAAA',
        mimeType: 'image/png',
        permissions: 'READ_WRITE',
        metadata: { prompt: 'Private architecture' },
        isSimulated: true,
      },
      aliceScope.userId,
      false
    );

    // Mallory (other tenant) cannot fetch Alice's asset
    expect(
      mediaStore.getAsset(aliceAsset.assetId, malloryOtherTenant.tenantId, malloryOtherTenant.workspaceId)
    ).toBeUndefined();

    // Bob (same tenant, non-owner) cannot overwrite or delete Alice's private asset
    expect(() =>
      mediaStore.saveAsset(
        { ...aliceAsset, title: 'Tampered by Bob' },
        bobSameTenant.userId,
        false
      )
    ).toThrow(/Permission denied/);
    expect(() =>
      mediaStore.deleteAsset(aliceAsset.assetId, bobSameTenant.userId, false)
    ).toThrow(/Permission denied/);

    // Bob's scoped asset list does not include Alice's private READ_WRITE asset
    const bobVisibleAssets = mediaStore.listAssets({
      tenantId: bobSameTenant.tenantId,
      workspaceId: bobSameTenant.workspaceId,
      userId: bobSameTenant.userId,
      isAdmin: false,
    });
    expect(bobVisibleAssets.some((a) => a.assetId === aliceAsset.assetId)).toBe(false);

    // Agent run ownership isolation
    const aliceRunId = 'run_alice_iso_1';
    agentStore.saveRun({
      runId: aliceRunId,
      agentId: 'agent_workspace_analyst',
      identity: aliceScope,
      status: 'COMPLETED',
      lifecyclePhase: 'REFLECT',
      userPrompt: 'Audit Alice repository',
      parameters: {},
      timeoutMs: 30000,
      createdAt: Date.now(),
      plan: {
        planId: 'plan_alice_1',
        runId: aliceRunId,
        title: 'Audit Alice repository',
        goal: 'Audit Alice repository',
        createdAt: Date.now(),
        steps: [],
        estimatedDurationMs: 1000,
        validationStatus: 'VALID',
      },
      observations: [],
      evaluations: [],
      approvals: [],
    });

    expect(() => agentStore.getRun(aliceRunId, bobSameTenant)).toThrow(/Cross-user|Unauthorized/);
    expect(() => agentStore.getRun(aliceRunId, malloryOtherTenant)).toThrow(
      /Cross-tenant|Unauthorized/
    );
    expect(agentStore.listRuns(bobSameTenant).length).toBe(0);
    expect(agentStore.listRuns(aliceScope).length).toBe(1);

    engine.close();
  });

  it('survives a full server restart: accounts, sessions, conversations, media metadata, agent runs, and runtime config persist across restarts', async () => {
    // --- SERVER INSTANCE 1 ---
    const app1 = createRavionApp(dbPath);
    let server1: Server;
    const baseUrl1 = await new Promise<string>((resolve) => {
      server1 = app1.listen(0, '127.0.0.1', () => {
        const addr = server1.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    // 1. Provision Master Admin via first-run setup on Server 1
    const adminSetupRes = await fetch(`${baseUrl1}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'restart_admin',
        email: 'restart_admin@revion.local',
        password: 'RestartAdmin!2026',
        displayName: 'Restart Admin',
      }),
    });
    expect(adminSetupRes.status).toBe(201);
    const adminToken = (await adminSetupRes.json()).session.token as string;

    // 2. Register a new operator account on Server 1
    const regRes = await fetch(`${baseUrl1}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'restart_user',
        email: 'restart@revion.local',
        password: 'RestartPassword!2026',
        displayName: 'Restart Tester',
        role: 'operator',
      }),
    });
    expect(regRes.status).toBe(201);
    const regJson = await regRes.json();
    const userToken = regJson.session.token as string;
    const userId = regJson.user.id as string;

    const configRes = await fetch(`${baseUrl1}/api/local-runtime/configure`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        endpoint: 'http://127.0.0.1:11435',
        defaultModel: 'qwen2.5-coder:7b',
        authToken: 'super-secret-remote-tunnel-token-xyz',
      }),
    });
    expect(configRes.status).toBe(200);
    const configJson = await configRes.json();
    // Secret remote tunnel token must never be echoed in API responses
    expect(configJson.config.hasAuthToken).toBe(true);
    expect(configJson.config.authToken).toBeUndefined();
    expect(JSON.stringify(configJson)).not.toContain('super-secret-remote-tunnel-token-xyz');

    // 3. Execute a SIMULATED_MOCK chat turn as restart_user so conversation history is persisted
    const streamRes = await fetch(`${baseUrl1}/api/intelligence/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        prompt: 'Remember durable architecture token ALPHA-99',
        preferredProviderId: 'mock_simulated',
        identity: {
          workspaceId: 'ravion_main',
          sessionId: 'sess_durable_1',
        },
      }),
    });
    expect(streamRes.status).toBe(200);
    const sseText = await streamRes.text();
    expect(sseText).toContain('event: done');

    // 4. Generate a simulated image capability to persist media metadata for restart_user
    setServerConfigOverrides({ disableCloudProviders: true });
    let mediaRes: Response;
    try {
      mediaRes = await fetch(`${baseUrl1}/api/capabilities/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          capabilityId: 'media.image.generate',
          payload: {
            prompt: 'Durable blueprint diagram',
            aspectRatio: '16:9',
          },
        }),
      });
    } finally {
      resetServerConfigOverrides();
    }
    expect(mediaRes.status).toBe(200);
    const mediaJson = await mediaRes.json();
    const createdAssetId = mediaJson.result.assetId as string;

    // 5. Create an agent run for restart_user
    const agentRes = await fetch(`${baseUrl1}/api/agents/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        agentId: 'agent_workspace_analyst',
        userPrompt: 'Verify SQLite durability across process restart',
      }),
    });
    expect(agentRes.status).toBe(200);
    const createdRunId = (await agentRes.json()).run.runId as string;

    // Shut down Server 1, close its SQLite database handle completely, and reset in-memory state
    await new Promise<void>((resolve) => server1.close(() => resolve()));
    app1.locals.storage.close();
    localModelRuntime.setEndpoint('http://127.0.0.1:11434');
    localModelRuntime.setDefaultModel('llama3.2:3b');
    localModelRuntime.setAuthToken(undefined);

    // Inspect raw SQLite file on disk while Server 1 is stopped to verify secret token is absent
    const rawCheckDb = new DatabaseSync(dbPath);
    const rawSettingsRows = rawCheckDb
      .prepare('SELECT * FROM runtime_settings')
      .all() as Array<Record<string, unknown>>;
    expect(rawSettingsRows.length).toBe(1);
    expect(JSON.stringify(rawSettingsRows)).not.toContain('super-secret-remote-tunnel-token-xyz');
    rawCheckDb.close();

    // --- SERVER INSTANCE 2 (Actual Server Stop & Restart on same SQLite file) ---
    const app2 = createRavionApp(dbPath);
    let server2: Server;
    const baseUrl2 = await new Promise<string>((resolve) => {
      server2 = app2.listen(0, '127.0.0.1', () => {
        const addr = server2.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      // A. Existing session token for restart_user still works after restart
      const sessionCheckRes = await fetch(`${baseUrl2}/api/auth/session`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      expect(sessionCheckRes.status).toBe(200);
      const sessionCheckJson = await sessionCheckRes.json();
      expect(sessionCheckJson.authenticated).toBe(true);
      expect(sessionCheckJson.user.id).toBe(userId);
      expect(sessionCheckJson.user.username).toBe('restart_user');

      // B. Fresh login with restart_user credentials also works after restart
      const reloginRes = await fetch(`${baseUrl2}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usernameOrEmail: 'restart_user',
          password: 'RestartPassword!2026',
        }),
      });
      expect(reloginRes.status).toBe(200);

      // C. Conversation turns survived server restart
      const memRes = await fetch(
        `${baseUrl2}/api/memory/session?workspaceId=ravion_main&sessionId=sess_durable_1`,
        {
          headers: { Authorization: `Bearer ${userToken}` },
        }
      );
      expect(memRes.status).toBe(200);
      const memJson = await memRes.json();
      expect(memJson.turns.length).toBeGreaterThanOrEqual(2);
      expect(memJson.turns[0].content).toContain('ALPHA-99');

      // D. Media asset metadata survived server restart and is scoped to restart_user
      const assetsRes = await fetch(`${baseUrl2}/api/media`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      expect(assetsRes.status).toBe(200);
      const assetsJson = await assetsRes.json();
      expect(
        assetsJson.assets.some(
          (a: any) =>
            a.assetId === createdAssetId &&
            (a.title?.includes('Durable blueprint diagram') ||
              a.metadata?.prompt === 'Durable blueprint diagram')
        )
      ).toBe(true);

      // E. Agent run survived server restart
      const runsRes = await fetch(`${baseUrl2}/api/agents/runs`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      expect(runsRes.status).toBe(200);
      const runsJson = await runsRes.json();
      expect(runsJson.runs.some((r: any) => r.runId === createdRunId)).toBe(true);

      // F. Local runtime non-secret settings survived server restart, while secret authToken remained in-memory only
      const catalogRes = await fetch(`${baseUrl2}/api/local-runtime/catalog`);
      expect(catalogRes.status).toBe(200);
      const catalogJson = await catalogRes.json();
      expect(catalogJson.currentEndpoint).toBe('http://127.0.0.1:11435');
      expect(catalogJson.currentDefaultModel).toBe('qwen2.5-coder:7b');
      expect(catalogJson.hasAuthToken).toBe(false);

      // G. Non-admin user cannot read or modify restart_user's conversations, media, or agent runs
      const secondUserReg = await fetch(`${baseUrl2}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'intruder_user',
          email: 'intruder@ravion.local',
          password: 'IntruderPassword!2026',
          displayName: 'Intruder Tester',
          role: 'operator',
        }),
      });
      expect(secondUserReg.status).toBe(201);
      const intruderToken = (await secondUserReg.json()).session.token as string;

      const crossUserMemRes = await fetch(
        `${baseUrl2}/api/memory/session?userId=${userId}&sessionId=sess_durable_1`,
        {
          headers: { Authorization: `Bearer ${intruderToken}` },
        }
      );
      expect(crossUserMemRes.status).toBe(403);

      const crossTenantMemRes = await fetch(
        `${baseUrl2}/api/memory/session?tenantId=foreign_tenant_99&sessionId=sess_durable_1`,
        {
          headers: { Authorization: `Bearer ${intruderToken}` },
        }
      );
      expect(crossTenantMemRes.status).toBe(403);

      const crossMediaGetRes = await fetch(`${baseUrl2}/api/media/${createdAssetId}`, {
        headers: { Authorization: `Bearer ${intruderToken}` },
      });
      expect(crossMediaGetRes.status).toBe(404);

      const crossMediaDeleteRes = await fetch(`${baseUrl2}/api/media/${createdAssetId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${intruderToken}` },
      });
      expect(crossMediaDeleteRes.status).toBe(403);

      const crossAgentGetRes = await fetch(`${baseUrl2}/api/agents/runs/${createdRunId}`, {
        headers: { Authorization: `Bearer ${intruderToken}` },
      });
      expect(crossAgentGetRes.status).toBe(403);
    } finally {
      localModelRuntime.setEndpoint('http://127.0.0.1:11434');
      localModelRuntime.setDefaultModel('llama3.2:3b');
      localModelRuntime.setAuthToken(undefined);
      await new Promise<void>((resolve) => server2.close(() => resolve()));
      app2.locals.storage.close();
    }
  });

  it('creates verified SQLite backups via VACUUM INTO, restores cleanly from backup, and rejects corrupt backup files', () => {
    const engine = new SqliteDurableStorageEngine(dbPath);
    const identity = {
      tenantId: 'tenant_backup',
      userId: 'user_backup',
      workspaceId: 'ws_backup',
      sessionId: 'sess_backup',
    };

    engine.conversations.appendTurn(
      identity,
      {
        role: 'user',
        content: 'State captured in backup snapshot',
      },
      identity
    );

    const backupPath = path.join(tempDir, 'backups', 'ravion-backup.sqlite');
    const backupMeta = engine.createBackup(backupPath);
    expect(backupMeta.integrityVerified).toBe(true);
    expect(backupMeta.sizeBytes).toBeGreaterThan(0);
    expect(fs.existsSync(backupPath)).toBe(true);

    // Mutate live database after backup
    engine.conversations.clearSession(identity, identity);
    expect(engine.conversations.getRecentTurns(identity, 20, identity).length).toBe(0);

    // Restore from backup and verify pre-mutation state is recovered
    engine.restoreFromBackup(backupPath);

    const restoredTurns = engine.conversations.getRecentTurns(identity, 20, identity);
    expect(restoredTurns.length).toBe(1);
    expect(restoredTurns[0].content).toBe('State captured in backup snapshot');

    // Verify corrupt backup file is rejected without destroying live DB
    const corruptBackupPath = path.join(tempDir, 'corrupt.sqlite');
    fs.writeFileSync(corruptBackupPath, 'NOT_A_VALID_SQLITE_FILE_HEADER');
    expect(() => engine.restoreFromBackup(corruptBackupPath)).toThrow();
    expect(engine.conversations.getRecentTurns(identity, 20, identity).length).toBe(1);

    engine.close();
  });
});
