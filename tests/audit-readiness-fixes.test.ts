import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import { evaluateProductReadiness } from '../src/packages/core-runtime/capabilityReadiness.ts';
import { capabilityManager } from '../src/packages/capabilities/capabilityManager.ts';
import { mediaAssetStore } from '../src/packages/capabilities/mediaStore.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import {
  AutomationScheduleTicker,
  getScheduleWindowKey,
  isWorkflowDueForWindow,
} from '../src/packages/automations/scheduleTicker.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';
import type { LocalHealthCheckResult } from '../src/packages/providers/localModelRuntime.ts';

const OFFLINE_LOCAL_HEALTH: LocalHealthCheckResult = {
  status: 'LOCAL_HOST_UNREACHABLE',
  hostStatus: 'LOCAL_HOST_UNREACHABLE',
  modelStatus: 'NOT_CHECKED',
  endpoint: 'http://127.0.0.1:11434',
  installedModels: [],
  activeModel: 'llama3.2:3b',
  isAvailable: false,
  isHostReachable: false,
  connectionMode: 'LOCAL_LOOPBACK',
  isRemote: false,
  hasAuthToken: false,
  appAvailability: 'ONLINE',
  inferenceAvailability: 'UNAVAILABLE',
  setupInstructions: [],
  message: 'Unreachable',
};

describe('RAVION Audit Readiness Targeted Fixes', () => {
  it('Fix 1: capabilityReadiness & capabilityManager report configured Gemini/Cloudflare and durable SQLite/Firestore accurately', () => {
    // 1a. Gemini key present (unverified) + durable SQLite + Firestore sync
    const geminiReport = evaluateProductReadiness({
      localHealth: OFFLINE_LOCAL_HEALTH,
      geminiConfigured: true,
      geminiVerificationState: 'KEY_PRESENT_UNVERIFIED',
      cloudflareFallbackConfigured: false,
      firestoreSyncConfigured: true,
      durableStorageActive: true,
    });
    const geminiById = Object.fromEntries(geminiReport.entries.map((e) => [e.id, e]));
    expect(geminiById['capability.multimodal_suite'].readinessStatus).toBe(
      'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
    );
    expect(geminiById['capability.multimodal_suite'].isSimulated).toBe(false);
    expect(geminiById['capability.multimodal_suite'].verificationNotes).not.toContain(
      'GEMINI_API_KEY is not configured'
    );
    expect(geminiById['capability.multimodal_suite'].persistence).toBe('SQLITE_DURABLE');
    expect(geminiById['memory.working_conversation'].persistence).toBe('SQLITE_AND_FIRESTORE');
    expect(
      geminiReport.persistenceInventory.some((p) => p.storageMechanism === 'SQLITE_AND_FIRESTORE')
    ).toBe(true);

    // 1b. Cloudflare Workers AI fallback configured even without GEMINI_API_KEY
    const cfReport = evaluateProductReadiness({
      localHealth: OFFLINE_LOCAL_HEALTH,
      geminiConfigured: false,
      geminiVerificationState: 'NOT_CONFIGURED',
      cloudflareFallbackConfigured: true,
      durableStorageActive: true,
    });
    const cfById = Object.fromEntries(cfReport.entries.map((e) => [e.id, e]));
    expect(cfById['capability.multimodal_suite'].readinessStatus).toBe(
      'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
    );
    expect(cfById['capability.multimodal_suite'].isSimulated).toBe(false);
    expect(cfById['capability.multimodal_suite'].verificationNotes).toContain(
      'Cloudflare Workers AI fallback'
    );

    // 1c. CapabilityManager reflects SQLITE_DURABLE when repository is attached and Cloudflare image fallback
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevCfAcct = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevCfTok = process.env.CLOUDFLARE_API_TOKEN;
    const engine = new SqliteDurableStorageEngine(':memory:');
    mediaAssetStore.setRepository(engine.mediaAssets);
    try {
      delete process.env.GEMINI_API_KEY;
      process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_test_acct_123';
      process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token_456';
      setServerConfigOverrides({ disableCloudProviders: false });

      const caps = capabilityManager.listCapabilities();
      const imageGen = caps.find((c) => c.id === 'media.image.generate')!;
      const imageEdit = caps.find((c) => c.id === 'media.image.edit')!;
      const webSearch = caps.find((c) => c.id === 'network.search')!;

      expect(imageGen.persistence).toBe('SQLITE_DURABLE');
      expect(imageGen.status).toBe('CONFIGURED');
      expect(imageGen.isSimulated).toBe(false);
      expect(imageGen.activeProvider).toContain('Cloudflare Workers AI');

      expect(imageEdit.persistence).toBe('SQLITE_DURABLE');
      expect(imageEdit.status).toBe('CONFIGURED');
      expect(imageEdit.isSimulated).toBe(false);

      expect(webSearch.persistence).toBe('SQLITE_DURABLE');
      expect(webSearch.status).toBe('EMULATED');
    } finally {
      resetServerConfigOverrides();
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevCfAcct === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevCfAcct;
      if (prevCfTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevCfTok;
      engine.close();
      mediaAssetStore.setRepository(undefined);
    }
  });

  it('Fix 2 & Fix 3: Media Vault supports Download, Delete, and <video controls>, and Memory Visualizer hydrates live SQLite endpoints', async () => {
    // Source verification for MediaWorkspaceModal & MemoryVisualizerModal UI wiring
    const mediaModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MediaWorkspaceModal.tsx'),
      'utf-8'
    );
    expect(mediaModalSrc).toContain('handleDownloadAsset');
    expect(mediaModalSrc).toContain('handleDeleteAsset');
    expect(mediaModalSrc).toContain('capabilityClient.deleteMediaAsset');
    expect(mediaModalSrc).toContain('<video');
    expect(mediaModalSrc).toContain('controls');

    const memoryModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MemoryVisualizerModal.tsx'),
      'utf-8'
    );
    expect(memoryModalSrc).not.toContain('mockMemoryStore');
    expect(memoryModalSrc).toContain('intelligenceClient.listSessions');
    expect(memoryModalSrc).toContain('intelligenceClient.searchMemory');
    expect(memoryModalSrc).toContain('LIVE SQLITE FTS5');
    expect(memoryModalSrc).toContain('SIGN IN REQUIRED');

    // End-to-end API verification for Media Vault DELETE & Memory sessions/search
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const regA = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `vault_owner_${Date.now()}`,
          email: `vault_owner_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userA = await regA.json();
      const tokenA = userA.session.token as string;

      const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `vault_other_${Date.now()}`,
          email: `vault_other_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userB = await regB.json();
      const tokenB = userB.session.token as string;

      // Save a VIDEO asset for User A
      const saveRes = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          assetId: 'ast_video_audit_01',
          type: 'VIDEO',
          title: 'Orbital Flythrough Demo',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          providerId: 'google',
          modelOrService: 'gemini-omni-1.1-flash',
          status: 'READY',
          storageLocation: 'https://example.com/orbital.mp4',
          mimeType: 'video/mp4',
          permissions: 'READ_WRITE',
          metadata: {},
          isSimulated: false,
        }),
      });
      expect(saveRes.status).toBe(200);

      // User B cannot delete User A's asset (403)
      const crossDelete = await fetch(`${baseUrl}/api/media/ast_video_audit_01`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(crossDelete.status).toBe(403);

      // User A deletes their own asset (200)
      const ownerDelete = await fetch(`${baseUrl}/api/media/ast_video_audit_01`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(ownerDelete.status).toBe(200);

      // Confirm deleted asset is gone (404)
      const afterDelete = await fetch(`${baseUrl}/api/media/ast_video_audit_01`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(afterDelete.status).toBe(404);

      // Append a real turn and verify /api/memory/sessions & /api/memory/search hydrate it
      const turnRes = await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          identity: {
            tenantId: 'default_tenant',
            workspaceId: 'ravion_main',
            sessionId: 'session_visualizer_live',
          },
          turn: {
            role: 'user',
            content: 'Quantum telemetry calibration verified for RAVION orbital node.',
          },
        }),
      });
      expect(turnRes.status).toBe(200);

      const sessionsRes = await fetch(
        `${baseUrl}/api/memory/sessions?tenantId=default_tenant&workspaceId=ravion_main`,
        { headers: { Authorization: `Bearer ${tokenA}` } }
      );
      expect(sessionsRes.status).toBe(200);
      const sessionsJson = await sessionsRes.json();
      expect(
        sessionsJson.sessions.some((s: any) => s.sessionId === 'session_visualizer_live')
      ).toBe(true);

      const searchRes = await fetch(
        `${baseUrl}/api/memory/search?query=calibration&tenantId=default_tenant&workspaceId=ravion_main`,
        { headers: { Authorization: `Bearer ${tokenA}` } }
      );
      expect(searchRes.status).toBe(200);
      const searchJson = await searchRes.json();
      expect(searchJson.count).toBeGreaterThanOrEqual(1);
      expect(searchJson.results[0].sessionId).toBe('session_visualizer_live');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('Fix 5: AutomationScheduleTicker deduplicates per UTC window and skips manual/paused workflows', async () => {
    expect(getScheduleWindowKey('hourly', Date.UTC(2026, 11, 15, 6, 45))).toBe('2026-12-15T06');
    expect(getScheduleWindowKey('daily', Date.UTC(2026, 11, 15, 6, 45))).toBe('2026-12-15');
    expect(getScheduleWindowKey('weekly', Date.UTC(2026, 11, 15, 6, 45))).toBe('2026-W51');

    const engine = new SqliteDurableStorageEngine(':memory:');
    try {
      const hourlyWf = engine.automations.createAutomation({
        userId: 'user_sched_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Hourly Digest',
        prompt: 'Summarize recent updates',
        schedule: 'hourly',
        enabled: true,
      });
      const pausedDailyWf = engine.automations.createAutomation({
        userId: 'user_sched_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Paused Daily',
        prompt: 'Should not run while paused',
        schedule: 'daily',
        enabled: false,
      });
      const manualWf = engine.automations.createAutomation({
        userId: 'user_sched_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Manual Only',
        prompt: 'Run manually only',
        schedule: 'manual',
        enabled: true,
      });

      const candidates = engine.automations.listScheduledEnabledAutomations();
      expect(candidates.map((w) => w.id)).toEqual([hourlyWf.id]);
      expect(isWorkflowDueForWindow(pausedDailyWf, Date.now() + 86_400_000)).toBe(false);
      expect(isWorkflowDueForWindow(manualWf, Date.now() + 86_400_000)).toBe(false);

      const executedIds: string[] = [];
      const ticker = new AutomationScheduleTicker({
        automations: engine.automations,
        intervalMs: 60_000,
        executeWorkflow: async (wf) => {
          executedIds.push(wf.id);
          engine.automations.recordRun(wf.id, wf.userId, 'Automated run completed');
        },
      });

      // Same hour as creation -> not yet due
      const sameHourSummary = await ticker.tick(hourlyWf.createdAt + 10_000);
      expect(sameHourSummary.triggered).toEqual([]);

      // Next UTC hour window -> triggers exactly once
      const nextHourMs = hourlyWf.createdAt + 3_600_000 + 60_000;
      const nextHourRun1 = await ticker.tick(nextHourMs);
      expect(nextHourRun1.triggered).toEqual([hourlyWf.id]);

      // Second tick in the exact same UTC hour window -> deduplicated (skipped)
      const nextHourRun2 = await ticker.tick(nextHourMs + 30_000);
      expect(nextHourRun2.triggered).toEqual([]);
      expect(executedIds.length).toBe(1);

      // Following UTC hour window -> triggers again
      const twoHoursLaterMs = nextHourMs + 3_600_000;
      const twoHoursRun = await ticker.tick(twoHoursLaterMs);
      expect(twoHoursRun.triggered).toEqual([hourlyWf.id]);
      expect(executedIds.length).toBe(2);

      // Verify scheduler telemetry & manual-run window deduplication (`markExecuted`)
      const status = ticker.getStatus();
      expect(status.totalTriggered).toBe(2);
      expect(status.lastTickAt).toBe(twoHoursLaterMs);

      const thirdHourMs = twoHoursLaterMs + 3_600_000;
      ticker.markExecuted(hourlyWf.id, 'hourly', thirdHourMs);
      const afterManualMark = await ticker.tick(thirdHourMs + 15_000);
      expect(afterManualMark.triggered).toEqual([]);
      expect(executedIds.length).toBe(2);

      // Verify idempotent restoration from Firestore after container restart preserves ID & history
      const restoredFirst = engine.automations.createAutomation({
        id: 'auto_cloud_restored_weekly',
        userId: 'user_sched_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Weekly Strategy Brief',
        prompt: 'Compile weekly strategic priorities.',
        schedule: 'weekly',
        enabled: true,
        runCount: 4,
        lastRunAt: Date.UTC(2026, 11, 1, 9, 0),
        lastResultPreview: 'Last week strategic brief completed.',
        createdAt: Date.UTC(2026, 10, 1, 9, 0),
      });
      const restoredAgain = engine.automations.createAutomation({
        id: 'auto_cloud_restored_weekly',
        userId: 'user_sched_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Weekly Strategy Brief',
        prompt: 'Compile weekly strategic priorities.',
        schedule: 'weekly',
        enabled: true,
        runCount: 4,
      });
      expect(restoredFirst.id).toBe('auto_cloud_restored_weekly');
      expect(restoredAgain.id).toBe('auto_cloud_restored_weekly');
      expect(restoredFirst.runCount).toBe(4);
      expect(restoredFirst.lastResultPreview).toBe('Last week strategic brief completed.');

      // Weekly workflow restored from prior week is due in the next ISO week
      const nextWeekTick = await ticker.tick(Date.UTC(2026, 11, 15, 10, 0));
      expect(nextWeekTick.triggered).toContain('auto_cloud_restored_weekly');
    } finally {
      engine.close();
    }
  });
});
