import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Server } from 'http';
import { AddressInfo } from 'net';
import {
  buildGeminiFallbackChain,
  GEMINI_RETRY_BASE_DELAYS_MS,
  GEMINI_RETRY_MAX_JITTER_MS,
  geminiProviderAdapter,
  parseGeminiErrorPayload,
  resolveGeminiFastModel,
  resolveGeminiPlanningModel,
} from '../src/packages/providers/geminiAdapter.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';
import { googleMultimodalAdapter } from '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts';
import { asyncJobManager, AsyncJobManager } from '../src/packages/capabilities/asyncJobManager.ts';
import { CapabilityGovernance } from '../src/packages/capabilities/governance.ts';
import { McpClientManager } from '../src/packages/mcp/mcpClient.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import { taskPlanner } from '../src/packages/agents/taskPlanner.ts';
import { agentRegistry } from '../src/packages/agents/agentRegistry.ts';
import { agentRuntime } from '../src/packages/agents/agentRuntime.ts';
import { agentEventBus } from '../src/packages/agents/agentEventBus.ts';
import { createRevionApp } from '../server.ts';

describe('REVION Production Upgrade — Gemini Models, Multimodal Polling, Dynamic Planner, SQLite Persistence, SSE & PWA', () => {
  let tempDir: string;
  let dbPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revion-upgrade-'));
    dbPath = path.join(tempDir, 'revion-upgrade.sqlite');
  });

  afterEach(() => {
    geminiProviderAdapter.setCustomClient(null);
    googleMultimodalAdapter.setCustomClient(null);
    googleMultimodalAdapter.setPollConfig({ pollIntervalMs: 10000, maxPolls: 36 });
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it('builds ordered Gemini fallback chain starting with configured geminiModel override (if set), then gemini-3.5-flash-lite, then gemini-3.8-flash', () => {
    resetServerConfigOverrides();

    try {
      expect(GEMINI_RETRY_BASE_DELAYS_MS).toEqual([800, 2000]);
      expect(GEMINI_RETRY_MAX_JITTER_MS).toBe(400);

      expect(resolveGeminiFastModel()).toBe('gemini-3.5-flash-lite');
      expect(resolveGeminiPlanningModel()).toBe('gemini-4-neon');
      expect(geminiProviderAdapter.getFastModel()).toBe('gemini-3.5-flash-lite');
      expect(geminiProviderAdapter.getFallbackModel()).toBe('gemini-3.8-flash');
      expect(geminiProviderAdapter.getPlanningModel()).toBe('gemini-4-neon');
      expect(buildGeminiFallbackChain()).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);

      setServerConfigOverrides({
        geminiModel: 'gemini-4-hydrogen',
        geminiProModel: 'gemini-4-carbon',
      });
      expect(resolveGeminiFastModel()).toBe('gemini-4-hydrogen');
      expect(resolveGeminiPlanningModel()).toBe('gemini-4-carbon');
      expect(buildGeminiFallbackChain()).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
      ]);

      setServerConfigOverrides({ geminiModel: 'gemini-3.8-flash' });
      expect(buildGeminiFallbackChain()).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('auto-detects GEMINI_API_KEY for REMOTE_CLOUD when Ollama is offline, while preserving strict zero-fallback for pinned ollama', async () => {
    const { ProviderRouter } = await import('../src/packages/providers/providerRouter.ts');
    const prevGeminiKey = process.env.GEMINI_API_KEY;

    setServerConfigOverrides({ disableCloudProviders: false });
    process.env.GEMINI_API_KEY = 'test-gemini-api-key-detected';

    try {
      const router = new ProviderRouter();
      const req = {
        requestId: 'req_auto_cloud',
        model: '',
        messages: [{ role: 'user' as const, parts: [{ text: 'Hello REVION' }] }],
      };

      expect(geminiProviderAdapter.isConfigured()).toBe(true);
      const autoDecision = router.selectProvider(req);
      expect(autoDecision.providerId).toBe('gemini');
      expect(autoDecision.executionMode).toBe('REMOTE_CLOUD');

      // Explicit LOCAL_MODEL ('ollama') pinning NEVER silently falls back to cloud Gemini
      const pinnedLocalDecision = router.selectProvider(req, 'ollama');
      expect(pinnedLocalDecision.providerId).toBe('ollama');
      expect(pinnedLocalDecision.executionMode).toBe('LOCAL_MODEL');
    } finally {
      resetServerConfigOverrides();
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
    }
  });

  it('falls back from gemini-3.8-flash to gemini-3.5-flash-lite on 404, omits deprecated temperature on gemini-4-neon, and returns actionable errors', async () => {
    const seenCalls: Array<{ model: unknown; config: Record<string, unknown> }> = [];
    geminiProviderAdapter.setCustomClient({
      models: {
        generateContent: async (params: Record<string, unknown>) => {
          seenCalls.push({
            model: params.model,
            config: (params.config || {}) as Record<string, unknown>,
          });
          if (params.model === 'gemini-3.8-flash') {
            throw Object.assign(new Error('404 NOT_FOUND: model gemini-3.8-flash not found'), {
              status: 404,
            });
          }
          return { text: `Reply from ${String(params.model)}` };
        },
        generateContentStream: async function () {
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: Quota exceeded'), {
            status: 429,
          });
        },
      },
    });

    geminiProviderAdapter.setRetryConfig({ sleepFn: async () => {} });

    // 1. 404 fallback from gemini-3.8-flash -> gemini-3.5-flash-lite
    const fallbackRes = await geminiProviderAdapter.generateText({
      requestId: 'req_404_fallback',
      model: 'gemini-3.8-flash',
      temperature: 0.7,
      messages: [{ role: 'user', parts: [{ text: 'Ping' }] }],
    });
    expect(fallbackRes.model).toBe('gemini-3.5-flash-lite');
    expect(fallbackRes.text).toContain('gemini-3.5-flash-lite');
    expect(seenCalls[0].model).toBe('gemini-3.8-flash');
    expect(seenCalls[1].model).toBe('gemini-3.5-flash-lite');

    // 2. gemini-4-neon must NOT pass deprecated temperature sampling param
    const planRes = await geminiProviderAdapter.generateText({
      requestId: 'req_gemini4_plan',
      model: 'gemini-4-neon',
      temperature: 0.2,
      messages: [{ role: 'user', parts: [{ text: 'Plan tasks' }] }],
    });
    expect(planRes.model).toBe('gemini-4-neon');
    const gemini4Call = seenCalls.find((c) => c.model === 'gemini-4-neon');
    expect(gemini4Call).toBeDefined();
    expect(gemini4Call?.config.temperature).toBeUndefined();

    // 3. Actionable 429 rate-limit error message on stream
    await expect(
      geminiProviderAdapter.generateStream(
        {
          requestId: 'req_rate_limit',
          model: 'gemini-3.8-flash',
          messages: [{ role: 'user', parts: [{ text: 'Stream test' }] }],
        },
        () => {}
      )
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
      retryable: true,
    });
  });

  it('retries transient 503 and 429 errors up to 2 times with exponential backoff + jitter (800ms, 2000ms + 0..400ms) and recovers automatically', async () => {
    resetServerConfigOverrides();

    try {
      const recordedDelays: number[] = [];
      let callCount = 0;

      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async (params: Record<string, unknown>) => {
            callCount++;
            if (callCount <= 2) {
              throw new Error(
                '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
              );
            }
            return { text: `Recovered after ${callCount} attempts on ${String(params.model)}` };
          },
          generateContentStream: async () => {
            throw new Error('unused');
          },
        },
      });
      geminiProviderAdapter.setRetryConfig({
        sleepFn: async (ms) => {
          recordedDelays.push(ms);
        },
      });

      const res = await geminiProviderAdapter.generateText({
        requestId: 'req_503_recover',
        model: '',
        messages: [{ role: 'user', parts: [{ text: 'Hello during spike' }] }],
      });

      expect(callCount).toBe(3);
      expect(res.model).toBe('gemini-3.5-flash-lite');
      expect(res.text).toContain('Recovered after 3 attempts');
      expect(recordedDelays).toHaveLength(2);
      expect(recordedDelays[0]).toBeGreaterThanOrEqual(800);
      expect(recordedDelays[0]).toBeLessThanOrEqual(1200);
      expect(recordedDelays[1]).toBeGreaterThanOrEqual(2000);
      expect(recordedDelays[1]).toBeLessThanOrEqual(2400);

      // Verify 429 also retries and recovers
      const delays429: number[] = [];
      let attempts429 = 0;
      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async () => {
            attempts429++;
            if (attempts429 === 1) {
              throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: Temporary burst limit'), {
                status: 429,
              });
            }
            return { text: 'Recovered from 429' };
          },
          generateContentStream: async () => {
            throw new Error('unused');
          },
        },
      });
      geminiProviderAdapter.setRetryConfig({
        sleepFn: async (ms) => {
          delays429.push(ms);
        },
      });

      const res429 = await geminiProviderAdapter.generateText({
        requestId: 'req_429_recover',
        model: '',
        messages: [{ role: 'user', parts: [{ text: 'Burst test' }] }],
      });
      expect(attempts429).toBe(2);
      expect(res429.text).toBe('Recovered from 429');
      expect(delays429).toHaveLength(1);
      expect(delays429[0]).toBeGreaterThanOrEqual(800);
      expect(delays429[0]).toBeLessThanOrEqual(1200);
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('falls back to the next model after 503 retries are exhausted and reports the answering model on StreamChunk and ModelResponse', async () => {
    resetServerConfigOverrides();

    try {
      const attemptedModels: string[] = [];
      const streamedChunkModels: Array<string | undefined> = [];

      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async () => ({ text: 'unused' }),
          generateContentStream: async (params: Record<string, unknown>) => {
            const model = String(params.model);
            attemptedModels.push(model);
            if (model === 'gemini-3.5-flash-lite') {
              throw new Error(
                'ApiError: {"error":{"code":503,"message":"Model overloaded","status":"UNAVAILABLE"}}'
              );
            }
            return (async function* () {
              yield { text: 'Answered by ' };
              yield { text: model };
            })();
          },
        },
      });
      geminiProviderAdapter.setRetryConfig({ sleepFn: async () => {} });

      const streamRes = await geminiProviderAdapter.generateStream(
        {
          requestId: 'req_503_stream_fallback',
          model: '',
          messages: [{ role: 'user', parts: [{ text: 'Stream fallback test' }] }],
        },
        (chunk) => {
          streamedChunkModels.push(chunk.model);
        }
      );

      // Primary model tried 3 times (initial + 2 retries), then fell back to gemini-3.8-flash
      expect(attemptedModels).toEqual([
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
      ]);
      expect(streamRes.model).toBe('gemini-3.8-flash');
      expect(streamRes.text).toBe('Answered by gemini-3.8-flash');
      expect(streamedChunkModels.length).toBeGreaterThanOrEqual(2);
      expect(streamedChunkModels.every((m) => m === 'gemini-3.8-flash')).toBe(true);
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('does NOT retry 400, 401, or 403 client errors and does NOT fall back across models', async () => {
    for (const testCase of [
      { status: 400, message: '{"error":{"code":400,"message":"Invalid argument in contents","status":"INVALID_ARGUMENT"}}', expectedCode: 'INVALID_REQUEST', expectedStatus: 400 },
      { status: 401, message: '{"error":{"code":401,"message":"API key is invalid","status":"UNAUTHENTICATED"}}', expectedCode: 'AUTHENTICATION_FAILED', expectedStatus: 401 },
      { status: 403, message: '{"error":{"code":403,"message":"Permission denied for project","status":"PERMISSION_DENIED"}}', expectedCode: 'AUTHENTICATION_FAILED', expectedStatus: 403 },
    ]) {
      let calls = 0;
      let sleeps = 0;

      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async () => {
            calls++;
            throw Object.assign(new Error(testCase.message), { status: testCase.status });
          },
          generateContentStream: async () => {
            calls++;
            throw Object.assign(new Error(testCase.message), { status: testCase.status });
          },
        },
      });
      geminiProviderAdapter.setRetryConfig({
        sleepFn: async () => {
          sleeps++;
        },
      });

      await expect(
        geminiProviderAdapter.generateText({
          requestId: `req_no_retry_${testCase.status}`,
          model: '',
          messages: [{ role: 'user', parts: [{ text: 'Client error test' }] }],
        })
      ).rejects.toMatchObject({
        code: testCase.expectedCode,
        statusCode: testCase.expectedStatus,
        retryable: false,
      });

      expect(calls).toBe(1);
      expect(sleeps).toBe(0);
    }
  });

  it('parses escaped JSON error payloads into a concise human-readable message (HTTP code + message + models tried) when all fallback models fail', async () => {
    setServerConfigOverrides({ geminiModel: 'gemini-4-hydrogen' });

    try {
      const rawEscapedPayload =
        'ApiError: {\\"error\\":{\\"code\\":503,\\"message\\":\\"This model is currently experiencing high demand. Please try again later.\\",\\"status\\":\\"UNAVAILABLE\\"}}';

      const parsed = parseGeminiErrorPayload(new Error(rawEscapedPayload));
      expect(parsed.statusCode).toBe(503);
      expect(parsed.cleanMessage).toBe(
        'This model is currently experiencing high demand. Please try again later.'
      );

      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async () => {
            throw new Error(rawEscapedPayload);
          },
          generateContentStream: async () => {
            throw new Error(rawEscapedPayload);
          },
        },
      });
      geminiProviderAdapter.setRetryConfig({ sleepFn: async () => {} });

      let caughtError: { code?: string; statusCode?: number; message?: string } | null = null;
      try {
        await geminiProviderAdapter.generateText({
          requestId: 'req_all_503_fail',
          model: '',
          messages: [{ role: 'user', parts: [{ text: 'Exhaust chain' }] }],
        });
      } catch (err) {
        caughtError = err as { code?: string; statusCode?: number; message?: string };
      }

      expect(caughtError).not.toBeNull();
      expect(caughtError?.statusCode).toBe(503);
      expect(caughtError?.message).toContain('HTTP 503');
      expect(caughtError?.message).toContain(
        'This model is currently experiencing high demand. Please try again later.'
      );
      expect(caughtError?.message).toContain('gemini-4-hydrogen');
      expect(caughtError?.message).toContain('gemini-3.5-flash-lite');
      expect(caughtError?.message).toContain('gemini-3.8-flash');
      expect(caughtError?.message).not.toContain('{\\"error\\"');
      expect(caughtError?.message).not.toContain('{"error"');
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('polls animation operations to completion instead of stalling at 45%', async () => {
    let pollCalls = 0;
    const stubClient = {
      models: {
        generateVideos: async () => ({ name: 'ops/anim-test-1', done: false }),
      },
      operations: {
        getVideosOperation: async () => {
          pollCalls += 1;
          if (pollCalls < 3) {
            return { name: 'ops/anim-test-1', done: false };
          }
          return {
            name: 'ops/anim-test-1',
            done: true,
            response: {
              generatedVideos: [{ video: { uri: 'https://storage.example.test/animated.mp4' } }],
            },
          };
        },
      },
    };

    googleMultimodalAdapter.setCustomClient(stubClient);
    googleMultimodalAdapter.setPollConfig({ pollIntervalMs: 15, maxPolls: 10 });

    const job = await googleMultimodalAdapter.createAnimationJob({
      sourceImageBase64: Buffer.from('fake-png-bytes').toString('base64'),
      sourceImageMimeType: 'image/png',
      animationInstruction: 'Gentle orbital camera pan',
      tenantId: 'default_tenant',
      userId: 'user_anim',
      workspaceId: 'ravion_main',
      preferRealProvider: true,
    });

    // Wait for async polling loop to finish
    let finalJob = asyncJobManager.getJob(job.jobId);
    for (let i = 0; i < 30 && finalJob?.status !== 'COMPLETED' && finalJob?.status !== 'FAILED'; i++) {
      await new Promise((r) => setTimeout(r, 20));
      finalJob = asyncJobManager.getJob(job.jobId);
    }

    expect(pollCalls).toBe(3);
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.progressPercent).toBe(100);
    expect(finalJob?.resultAsset?.storageLocation).toBe('https://storage.example.test/animated.mp4');
    expect(finalJob?.resultAsset?.type).toBe('VIDEO');
  });

  it('fails animation polling cleanly on timeout instead of hanging indefinitely', async () => {
    const stubClient = {
      models: {
        generateVideos: async () => ({ name: 'ops/anim-timeout', done: false }),
      },
      operations: {
        getVideosOperation: async () => ({ name: 'ops/anim-timeout', done: false }),
      },
    };

    googleMultimodalAdapter.setCustomClient(stubClient);
    googleMultimodalAdapter.setPollConfig({ pollIntervalMs: 10, maxPolls: 2 });

    const job = await googleMultimodalAdapter.createAnimationJob({
      sourceImageBase64: Buffer.from('fake-png-bytes').toString('base64'),
      sourceImageMimeType: 'image/png',
      animationInstruction: 'Slow zoom',
      tenantId: 'default_tenant',
      userId: 'user_timeout',
      workspaceId: 'ravion_main',
      preferRealProvider: true,
    });

    let finalJob = asyncJobManager.getJob(job.jobId);
    for (let i = 0; i < 25 && finalJob?.status !== 'FAILED'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      finalJob = asyncJobManager.getJob(job.jobId);
    }

    expect(finalJob?.status).toBe('FAILED');
    expect(finalJob?.error?.code).toBe('VEO_POLL_TIMEOUT');
  });

  it('generates validated dynamic JSON DAG plans when Gemini is connected and falls back safely on invalid plans', async () => {
    const agentDef = agentRegistry.getAgent('agent_workspace_analyst')!;
    expect(agentDef).toBeDefined();

    // 1. Valid dynamic JSON plan from connected Gemini
    geminiProviderAdapter.setCustomClient({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            title: 'Dynamic Security Audit Plan',
            steps: [
              {
                stepId: 'step_1',
                description: 'Read workspace metadata',
                requiredCapability: 'workspace.metadata.read',
                validatedInput: {},
                dependencies: [],
              },
              {
                stepId: 'step_2',
                description: 'Summarize findings',
                requiredCapability: 'content.summarize',
                validatedInput: { text: 'Workspace metadata overview', maxWords: 40 },
                dependencies: ['step_1'],
              },
            ],
          }),
        }),
        generateContentStream: async () => ({
          [Symbol.asyncIterator]: async function* () {},
        }),
      },
    });

    const dynamicPlan = await taskPlanner.createPlanDynamic(
      'run_dyn_1',
      agentDef,
      'Audit my workspace quickly',
      {},
      { preferredProviderId: 'gemini' }
    );

    expect(dynamicPlan.validationStatus).toBe('VALID');
    expect(dynamicPlan.planningSource).toBe('LLM_DYNAMIC');
    expect(dynamicPlan.title).toBe('Dynamic Security Audit Plan');
    expect(dynamicPlan.steps).toHaveLength(2);
    expect(dynamicPlan.steps[1].dependencies).toEqual(['step_1']);

    // 2. Invalid cyclic/unauthorized JSON plan -> falls back cleanly to static template
    geminiProviderAdapter.setCustomClient({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            title: 'Broken Cyclic Plan',
            steps: [
              {
                stepId: 'step_a',
                description: 'Unauthorized capability',
                requiredCapability: 'shell.exec.root',
                validatedInput: {},
                dependencies: ['step_b'],
              },
              {
                stepId: 'step_b',
                description: 'Cyclic dependency',
                requiredCapability: 'workspace.metadata.read',
                validatedInput: {},
                dependencies: ['step_a'],
              },
            ],
          }),
        }),
        generateContentStream: async () => ({
          [Symbol.asyncIterator]: async function* () {},
        }),
      },
    });

    const fallbackPlan = await taskPlanner.createPlanDynamic(
      'run_dyn_2',
      agentDef,
      'Audit with bad model output',
      {},
      { preferredProviderId: 'gemini' }
    );

    expect(fallbackPlan.validationStatus).toBe('VALID');
    expect(fallbackPlan.planningSource).toBe('STATIC_FALLBACK');
    expect(fallbackPlan.fallbackReason).toContain('failed validation');
    expect(fallbackPlan.steps.length).toBeGreaterThan(0);
  });

  it('persists async jobs, governance audits, and MCP audit logs in SQLite across engine restarts', async () => {
    const engine1 = new SqliteDurableStorageEngine(dbPath);
    const jobMgr1 = new AsyncJobManager();
    const gov1 = new CapabilityGovernance();
    const mcp1 = new McpClientManager();

    jobMgr1.setRepository(engine1.asyncJobs);
    gov1.setRepository(engine1.governanceAudits);
    mcp1.setRepository(engine1.mcpAudits);

    const createdJob = jobMgr1.createJob({
      capabilityId: 'media.video.generate',
      tenantId: 'tenant_alpha',
      userId: 'user_persist',
      workspaceId: 'ws_main',
      providerId: 'google-multimodal',
      modelOrService: 'veo-3.1-fast-generate-preview',
      inputPayload: { prompt: 'Orbital sunrise' },
      isSimulated: false,
    });
    jobMgr1.updateProgress(createdJob.jobId, 65, 'Rendering frames');

    gov1.recordAudit({
      auditId: 'audit_persist_1',
      timestamp: Date.now(),
      capabilityId: 'media.image.generate',
      callerIdentity: {
        tenantId: 'tenant_alpha',
        userId: 'user_persist',
        workspaceId: 'ws_main',
      },
      action: 'INVOKE',
      status: 'COMPLETED',
      durationMs: 412,
      providerId: 'google-multimodal',
      modelUsed: 'imagen-4.0-generate-001',
      isSimulated: false,
    });

    const mcpResp = await mcp1.invokeTool({
      toolName: 'system_clock',
      parameters: {},
      callerIdentity: {
        tenantId: 'tenant_alpha',
        userId: 'user_persist',
        workspaceId: 'ws_main',
        sessionId: 'sess_1',
      },
    });
    expect(mcpResp.success).toBe(true);
    engine1.close();

    // Reopen fresh SQLite engine and fresh manager instances (simulating server restart)
    const engine2 = new SqliteDurableStorageEngine(dbPath);
    const jobMgr2 = new AsyncJobManager();
    const gov2 = new CapabilityGovernance();
    const mcp2 = new McpClientManager();

    jobMgr2.setRepository(engine2.asyncJobs);
    gov2.setRepository(engine2.governanceAudits);
    mcp2.setRepository(engine2.mcpAudits);

    const restoredJob = jobMgr2.getJob(createdJob.jobId);
    expect(restoredJob).toBeDefined();
    expect(restoredJob?.progressPercent).toBe(65);
    expect(restoredJob?.currentStage).toBe('Rendering frames');

    const restoredGovLogs = gov2.getAuditLog('tenant_alpha');
    expect(restoredGovLogs.some((l) => l.auditId === 'audit_persist_1')).toBe(true);

    const restoredMcpLogs = mcp2.getAuditLogs('tenant_alpha', 'user_persist');
    expect(restoredMcpLogs.length).toBeGreaterThanOrEqual(1);
    expect(restoredMcpLogs[0].toolName).toBe('system_clock');
    expect(restoredMcpLogs[0].success).toBe(true);

    engine2.close();
  });

  it('streams authenticated agent run updates over SSE and enforces run ownership', async () => {
    const app = createRevionApp(dbPath);
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Register primary user (first user becomes admin)
      const regA = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'sse_owner',
          email: 'owner@revion.local',
          password: 'OwnerPassword!2026',
          displayName: 'SSE Owner',
        }),
      });
      const cookieA = (regA.headers.get('set-cookie') || '').split(';')[0];
      const dataA = await regA.json();
      expect(regA.status).toBe(201);

      // Register second user to verify cross-user isolation
      const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'sse_intruder',
          email: 'intruder@revion.local',
          password: 'IntruderPassword!2026',
          displayName: 'SSE Intruder',
        }),
      });
      const cookieB = (regB.headers.get('set-cookie') || '').split(';')[0];
      expect(regB.status).toBe(201);

      // Create an agent run owned by user A
      const createRes = await fetch(`${baseUrl}/api/agents/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieA },
        body: JSON.stringify({
          agentId: 'agent_workspace_analyst',
          userPrompt: 'Stream SSE test run',
          identity: {
            tenantId: 'default_tenant',
            userId: dataA.session.user.id,
            workspaceId: 'ravion_main',
            sessionId: 'sess_sse',
          },
        }),
      });
      const { run } = await createRes.json();
      expect(run.runId).toBeDefined();

      // 1. Unauthenticated SSE request -> 401
      const unauthRes = await fetch(`${baseUrl}/api/agents/runs/${run.runId}/stream`);
      expect(unauthRes.status).toBe(401);

      // 2. Cross-user SSE request -> 403
      const crossUserRes = await fetch(`${baseUrl}/api/agents/runs/${run.runId}/stream`, {
        headers: { Cookie: cookieB },
      });
      expect(crossUserRes.status).toBe(403);

      // 3. Authorized owner SSE stream receives snapshot + live event update
      const sseRes = await fetch(`${baseUrl}/api/agents/runs/${run.runId}/stream`, {
        headers: { Cookie: cookieA },
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let received = '';

      // Emit a live step event and terminal completion event after stream connects
      setTimeout(() => {
        agentEventBus.emit('agent.step.started', run.runId, { stepId: 'step_1' }, run.agentId);
        agentEventBus.emit('agent.run.completed', run.runId, { reflectionId: 'ref_1' }, run.agentId);
      }, 40);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }

      expect(received).toContain('event: snapshot');
      expect(received).toContain('event: update');
      expect(received).toContain('agent.step.started');
      expect(received).toContain('agent.run.completed');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      createRevionApp();
    }
  });

  it('ships valid PWA manifest, PNG icons, and API-bypassing service worker', () => {
    const manifestPath = path.resolve(process.cwd(), 'public/manifest.json');
    const swPath = path.resolve(process.cwd(), 'public/sw.js');

    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(swPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.name).toContain('RAVION');
    expect(manifest.short_name).toBe('RAVION');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(Array.isArray(manifest.icons)).toBe(true);

    const purposes = manifest.icons.map((i: { purpose?: string }) => i.purpose);
    expect(purposes).toContain('any');
    expect(purposes).toContain('maskable');

    for (const icon of manifest.icons) {
      const filePath = path.resolve(process.cwd(), 'public', String(icon.src).replace(/^\//, ''));
      expect(fs.existsSync(filePath)).toBe(true);
      const buf = fs.readFileSync(filePath);
      expect(buf.length).toBeGreaterThan(100);
      if (String(icon.src).endsWith('.png')) {
        // Verify genuine PNG signature
        expect(buf[0]).toBe(0x89);
        expect(buf[1]).toBe(0x50);
        expect(buf[2]).toBe(0x4e);
        expect(buf[3]).toBe(0x47);
      }
    }

    const swContent = fs.readFileSync(swPath, 'utf8');
    expect(swContent).toContain("url.pathname.startsWith('/api/')");
    expect(swContent).toContain('text/event-stream');
  });
});
