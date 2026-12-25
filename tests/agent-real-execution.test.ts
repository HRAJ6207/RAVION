import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  agentRegistry,
  agentRuntime,
  agentRunStore,
  approvalManager,
  observationManager,
  resultEvaluator,
  governedWorkspaceCapabilities,
  listNotesFromFirestoreWithIdToken,
  searchNotesFromFirestoreWithIdToken,
  createNoteInFirestoreWithIdToken,
  sanitizeNoteTagsForBridge,
  setFirestoreNotesFetchForTest,
  resetFirestoreNotesConfigCacheForTest,
} from '../src/packages/agents/index.ts';
import { scopedMemoryStore } from '../src/packages/memory/conversationStore.ts';
import { ScopedMemoryIdentity } from '../src/packages/memory/conversationStore.ts';
import {
  setServerConfigOverrides,
  resetServerConfigOverrides,
} from '../src/server/config.ts';

// Well-formed synthetic JWT shape (header.payload.signature) for Firestore REST bridge tests only.
const SYNTHETIC_JWT =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJ1c2VyX2FscGhhIiwiZW1haWxfdmVyaWZpZWQiOnRydWV9.c2lnbmF0dXJlX3Rlc3Rfb25seV8xMjM0NTY3ODkw';

describe('Governed Agent Studio — Real Tool Execution & Security Transparency', () => {
  const userAlpha: ScopedMemoryIdentity = {
    tenantId: 'tenant_real_exec',
    userId: 'user_alpha',
    workspaceId: 'ws_alpha',
    sessionId: 'sess_alpha_1',
  };

  const userBeta: ScopedMemoryIdentity = {
    tenantId: 'tenant_real_exec',
    userId: 'user_beta',
    workspaceId: 'ws_beta',
    sessionId: 'sess_beta_1',
  };

  beforeEach(() => {
    setServerConfigOverrides({ disableCloudProviders: true });
    agentRunStore.clear();
    approvalManager.clear();
    observationManager.clear();
    resultEvaluator.clear();
    resetFirestoreNotesConfigCacheForTest();
  });

  afterEach(() => {
    setFirestoreNotesFetchForTest(null);
    resetFirestoreNotesConfigCacheForTest();
    resetServerConfigOverrides();
    vi.restoreAllMocks();
  });

  it('1. enforces owner uid, REQUEST_TIME transforms, and schema bounds in Firestore Notes bridge', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    setFirestoreNotesFetchForTest(async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes(':runQuery')) {
        return new Response(
          JSON.stringify([
            {
              document: {
                name: 'projects/test/databases/(default)/documents/users/user_alpha/notes/note_owned',
                fields: {
                  uid: { stringValue: 'user_alpha' },
                  title: { stringValue: 'Q4 Launch Plan' },
                  content: { stringValue: 'Ship RAVION Agent Studio live execution.' },
                  status: { stringValue: 'active' },
                  tags: { arrayValue: { values: [{ stringValue: 'launch' }] } },
                  updatedAt: { timestampValue: '2026-12-19T00:00:00Z' },
                },
              },
            },
            {
              // Must be discarded because uid does not match caller
              document: {
                name: 'projects/test/databases/(default)/documents/users/user_beta/notes/note_foreign',
                fields: {
                  uid: { stringValue: 'user_beta' },
                  title: { stringValue: 'Private Beta Note' },
                  content: { stringValue: 'Should never leak across users.' },
                  status: { stringValue: 'active' },
                },
              },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (String(url).includes(':commit')) {
        return new Response(JSON.stringify({ writeResults: [{}] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('not found', { status: 404 });
    });

    const listRes = await listNotesFromFirestoreWithIdToken({
      userId: 'user_alpha',
      rawIdToken: SYNTHETIC_JWT,
    });
    expect(listRes.ok).toBe(true);
    expect(listRes.data).toHaveLength(1);
    expect(listRes.data?.[0].id).toBe('note_owned');
    expect(calls[0].init?.headers).toMatchObject({
      Authorization: `Bearer ${SYNTHETIC_JWT}`,
    });

    const searchRes = await searchNotesFromFirestoreWithIdToken({
      userId: 'user_alpha',
      rawIdToken: SYNTHETIC_JWT,
      query: 'launch',
    });
    expect(searchRes.ok).toBe(true);
    expect(searchRes.data).toHaveLength(1);

    const createRes = await createNoteInFirestoreWithIdToken({
      userId: 'user_alpha',
      rawIdToken: SYNTHETIC_JWT,
      title: 'Agent Summary',
      content: 'Verified real tool execution summary.',
      tags: ['Agent', 'agent', 'launch', 't1', 't2', 't3', 't4', 't5', 't6', 'overflow'],
      noteId: 'agent_note_test_1',
    });
    expect(createRes.ok).toBe(true);
    expect(createRes.data?.tags.length).toBeLessThanOrEqual(8);

    const commitCall = calls.find((c) => c.url.includes(':commit'));
    expect(commitCall).toBeDefined();
    const commitBody = JSON.parse(String(commitCall?.init?.body));
    const write = commitBody.writes[0];
    expect(write.currentDocument).toEqual({ exists: false });
    expect(write.updateTransforms).toEqual([
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ]);
    expect(write.update.fields.uid).toEqual({ stringValue: 'user_alpha' });
    expect(write.update.fields.status).toEqual({ stringValue: 'active' });

    // Tag sanitization rejects duplicates and caps length at 32 chars
    const cleanedTags = sanitizeNoteTagsForBridge(['  Alpha ', 'alpha', 'x'.repeat(50)]);
    expect(cleanedTags).toHaveLength(2);
    expect(cleanedTags[1].length).toBe(32);

    // Rejects missing / non-JWT token cleanly
    const noTokRes = await listNotesFromFirestoreWithIdToken({
      userId: 'user_alpha',
      rawIdToken: 'not-a-jwt',
    });
    expect(noTokRes.ok).toBe(false);
    expect(noTokRes.unavailableReason).toMatch(/token/i);
  });

  it('2. tags Workspace Notes capabilities as live with verified token and fallback without token', async () => {
    setFirestoreNotesFetchForTest(async () =>
      new Response(
        JSON.stringify([
          {
            document: {
              name: 'projects/test/databases/(default)/documents/users/user_alpha/notes/note_1',
              fields: {
                uid: { stringValue: 'user_alpha' },
                title: { stringValue: 'Roadmap' },
                content: { stringValue: 'Finish agent studio upgrades.' },
                status: { stringValue: 'active' },
                tags: { arrayValue: { values: [{ stringValue: 'roadmap' }] } },
              },
            },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const liveNotes = await governedWorkspaceCapabilities.readWorkspaceNotes(
      userAlpha,
      {},
      { rawIdToken: SYNTHETIC_JWT }
    );
    expect(liveNotes.executionMode).toBe('live');
    expect(liveNotes.isSimulated).toBe(false);
    expect(liveNotes.notes).toHaveLength(1);
    expect(liveNotes.notes[0].title).toBe('Roadmap');

    const fallbackNotes = await governedWorkspaceCapabilities.readWorkspaceNotes(userAlpha, {}, {});
    expect(fallbackNotes.executionMode).toBe('fallback');
    expect(fallbackNotes.isSimulated).toBe(true);
    expect(fallbackNotes.notes).toEqual([]);
    expect(fallbackNotes.fallbackReason).toBeTruthy();
  });

  it('3. isolates SQLite workspace session listing strictly per tenant/user/workspace', async () => {
    scopedMemoryStore.appendTurn(
      userAlpha,
      {
        role: 'user',
        content: 'Alpha confidential planning thread',
      },
      userAlpha
    );
    scopedMemoryStore.appendTurn(
      userBeta,
      {
        role: 'user',
        content: 'Beta private billing thread',
      },
      userBeta
    );

    const alphaSessions = await governedWorkspaceCapabilities.listWorkspaceSessions(userAlpha, {
      query: 'Alpha',
    });
    expect(alphaSessions.executionMode).toBe('live');
    expect(alphaSessions.isSimulated).toBe(false);
    expect(alphaSessions.sessions.some((s) => s.sessionId === userAlpha.sessionId)).toBe(true);
    expect(alphaSessions.sessions.some((s) => s.sessionId === userBeta.sessionId)).toBe(false);
    expect(alphaSessions.matches.every((m) => !m.snippet.includes('Beta private'))).toBe(true);
  });

  it('4. authorizes workspace note & session capabilities on agents and requires HITL approval for note creation', () => {
    const analyst = agentRegistry.getAgent('agent_workspace_analyst');
    const researcher = agentRegistry.getAgent('agent_research_synthesizer');
    const creative = agentRegistry.getAgent('agent_creative_director');
    const orchestrator = agentRegistry.getAgent('agent_governed_orchestrator');

    expect(analyst?.allowedCapabilities).toContain('workspace.notes.read');
    expect(analyst?.allowedCapabilities).toContain('workspace.sessions.list');
    expect(researcher?.allowedCapabilities).toContain('workspace.notes.search');
    expect(creative?.allowedCapabilities).toContain('workspace.notes.create');
    expect(orchestrator?.allowedCapabilities).toContain('workspace.notes.create');
    expect(orchestrator?.allowedCapabilities).toContain('workspace.sessions.list');

    expect(
      approvalManager.determinePolicy('workspace.notes.create', 'ALLOW_WITHIN_SCOPE')
    ).toBe('REQUIRE_USER_APPROVAL');
    expect(
      approvalManager.determinePolicy('media.image.generate', 'REQUIRE_USER_APPROVAL')
    ).toBe('REQUIRE_USER_APPROVAL');
  });

  it('5. executes agent_research_synthesizer with transparent mode counts and never persists rawIdToken', async () => {
    setFirestoreNotesFetchForTest(async () =>
      new Response(
        JSON.stringify([
          {
            document: {
              name: 'projects/test/databases/(default)/documents/users/user_alpha/notes/n_ctx',
              fields: {
                uid: { stringValue: 'user_alpha' },
                title: { stringValue: 'Agent Context' },
                content: { stringValue: 'Research focus: sovereign agent execution transparency.' },
                status: { stringValue: 'active' },
                tags: { arrayValue: { values: [{ stringValue: 'research' }] } },
              },
            },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const run = agentRuntime.createRun(
      'agent_research_synthesizer',
      userAlpha,
      'Research sovereign agent execution transparency'
    );
    const finished = await agentRuntime.executeRun(run.runId, userAlpha, {
      rawIdToken: SYNTHETIC_JWT,
      preferRealProvider: true,
    });

    expect(finished.status).toBe('COMPLETED');
    expect(finished.reflection).toBeDefined();
    expect(typeof finished.reflection?.liveStepsCount).toBe('number');
    expect(typeof finished.reflection?.fallbackStepsCount).toBe('number');
    expect(typeof finished.reflection?.simulatedStepsCount).toBe('number');

    const totalTagged =
      (finished.reflection?.liveStepsCount || 0) +
      (finished.reflection?.fallbackStepsCount || 0) +
      (finished.reflection?.simulatedStepsCount || 0);
    expect(totalTagged).toBe(finished.observations.length);

    // Every step observation must include explicit executionMode metadata
    for (const obs of finished.observations) {
      expect(['live', 'fallback', 'simulated']).toContain(obs.executionMode);
    }

    // Verify transient rawIdToken was NEVER persisted into AgentRun or serialized run store
    const storedRun = agentRunStore.getRun(run.runId, userAlpha);
    expect(JSON.stringify(storedRun)).not.toContain(SYNTHETIC_JWT);
    expect(JSON.stringify(finished)).not.toContain(SYNTHETIC_JWT);
  });

  it('6. pauses agent_creative_director for HITL approval and resumes cleanly on approval', async () => {
    const run = agentRuntime.createRun(
      'agent_creative_director',
      userAlpha,
      'Generate concept visual for RAVION workspace'
    );
    const paused = await agentRuntime.executeRun(run.runId, userAlpha, {
      rawIdToken: SYNTHETIC_JWT,
      preferRealProvider: true,
    });

    expect(paused.status).toBe('AWAITING_APPROVAL');
    expect(paused.approvals.length).toBeGreaterThanOrEqual(1);
    const pending = paused.approvals.find((a) => a.status === 'PENDING');
    expect(pending).toBeDefined();

    // Ensure token is not stored while paused either
    expect(JSON.stringify(agentRunStore.getRun(run.runId, userAlpha))).not.toContain(SYNTHETIC_JWT);

    const resumed = await agentRuntime.approveStep(
      run.runId,
      pending!.approvalId,
      userAlpha.userId,
      userAlpha,
      { rawIdToken: SYNTHETIC_JWT, preferRealProvider: true }
    );

    expect(['COMPLETED', 'AWAITING_APPROVAL']).toContain(resumed.status);
    expect(JSON.stringify(resumed)).not.toContain(SYNTHETIC_JWT);
  });

  it('7. guards GET /api/agents and threads transient token safely in server.ts', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const getAgentsMatch = serverSrc.match(/app\.get\('\/api\/agents'[\s\S]*?agentRegistry\.listAgents\(\)/);
    expect(getAgentsMatch).not.toBeNull();
    expect(getAgentsMatch![0]).toContain("enforceBackendAuth(req, res, 'workspace:read'");

    expect(serverSrc).toContain('rawIdToken = extractSessionToken(req)');
    expect(serverSrc).toContain('preferRealProvider: preferRealProvider !== false');
  });

  it('8. exposes honest mode badges and handoff actions in AgentWorkspaceModal without vendor leaks', () => {
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AgentWorkspaceModal.tsx'),
      'utf8'
    );
    const panelSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AutomationWorkflowPanel.tsx'),
      'utf8'
    );

    expect(modalSrc).toContain("label: 'LIVE'");
    expect(modalSrc).toContain("label: 'FALLBACK'");
    expect(modalSrc).toContain("label: 'SIMULATED'");
    expect(modalSrc).toContain('Open in Chat');
    expect(modalSrc).toContain('Save to Workspace Notes');
    expect(modalSrc).toContain('sanitizeUserFacingModelText');
    expect(panelSrc).toContain('onSendToChat={onSendToChat}');
    expect(panelSrc).toContain('onSaveToNote=');
    // Still gated behind Developer Controls
    expect(panelSrc).toContain("developerMode && subTab === 'agents'");
    // No external provider brand leaks in visible JSX copy
    expect(modalSrc).not.toMatch(/\b(Gemini|Ollama|Cloudflare|Google AI Studio)\b/);
  });
});
