import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Server } from 'http';
import { AddressInfo } from 'net';
import {
  googleMultimodalAdapter,
  formatMultimodalError,
  FREE_GROUNDED_SEARCH_MODEL,
} from '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts';
import { asyncJobManager } from '../src/packages/capabilities/asyncJobManager.ts';
import { mediaAssetStore } from '../src/packages/capabilities/mediaStore.ts';
import { freeMediaQuotaStore } from '../src/packages/capabilities/freeMediaQuotaStore.ts';
import {
  buildAnimatedImageFfmpegArgs,
  buildCinematicVideoFfmpegArgs,
  resolveAllowedCaptionOverlay,
  resolveFfmpegBinaryPath,
  resolveVideoDimensions,
  setCustomFfmpegPathForTest,
} from '../src/packages/capabilities/freeStudioEngines.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import { createRavionApp } from '../server.ts';

describe('RAVION Multimodal Studio & Google Multimodal Adapter', () => {
  beforeEach(() => {
    googleMultimodalAdapter.setCustomClient(null);
    googleMultimodalAdapter.setCustomFetch(null);
    freeMediaQuotaStore.setRepository(undefined);
    freeMediaQuotaStore.resetMemory();
    setCustomFfmpegPathForTest(undefined);
  });

  afterEach(() => {
    googleMultimodalAdapter.setCustomClient(null);
    googleMultimodalAdapter.setCustomFetch(null);
    freeMediaQuotaStore.setRepository(undefined);
    freeMediaQuotaStore.resetMemory();
    setCustomFfmpegPathForTest(undefined);
  });

  it('routes Image Generation through gemini-nano-banana-2.1 with styleHint and falls back gracefully on 404', async () => {
    const calledModels: string[] = [];
    let capturedPrompt = '';

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          calledModels.push(req.model);
          capturedPrompt = req.contents?.parts?.[0]?.text || '';
          if (req.model === 'gemini-nano-banana-2.1') {
            const err: any = new Error('Model not found');
            err.status = 404;
            throw err;
          }
          return {
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, inlineData: { data: 'SKIP_THOUGHT', mimeType: 'image/png' } },
                    {
                      inlineData: {
                        data: Buffer.from('final-png-bytes').toString('base64'),
                        mimeType: 'image/png',
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    });

    const asset = await googleMultimodalAdapter.generateImage({
      prompt: 'Obsidian alpine observatory under neon auroras',
      styleHint: 'Cinematic Cyberpunk',
      aspectRatio: '16:9',
      tenantId: 'default_tenant',
      userId: 'user_img_1',
      workspaceId: 'ravion_main',
    });

    expect(calledModels[0]).toBe('gemini-nano-banana-2.1');
    expect(calledModels[1]).toBe('gemini-3.1-flash-lite-image');
    expect(calledModels.some((m) => /^imagen-4/i.test(m))).toBe(false);
    expect(capturedPrompt).toContain('Cinematic Cyberpunk');
    expect(asset.modelOrService).toBe('gemini-3.1-flash-lite-image');
    expect(asset.storageLocation).toBe(
      `data:image/png;base64,${Buffer.from('final-png-bytes').toString('base64')}`
    );
  });

  it('supports Image Editing with source image and optional reference image via gemini-nano-banana-2.1', async () => {
    let receivedParts: any[] = [];
    let usedModel = '';

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          usedModel = req.model;
          receivedParts = req.contents?.parts || [];
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        data: Buffer.from('edited-image-bytes').toString('base64'),
                        mimeType: 'image/png',
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    });

    const edited = await googleMultimodalAdapter.editImage({
      sourceImageBase64: Buffer.from('source-bytes').toString('base64'),
      sourceImageMimeType: 'image/png',
      referenceImageBase64: Buffer.from('ref-bytes').toString('base64'),
      referenceImageMimeType: 'image/jpeg',
      instructions: 'Add cyan holographic rim lighting',
      aspectRatio: '1:1',
      tenantId: 'default_tenant',
      userId: 'user_edit_1',
      workspaceId: 'ravion_main',
    });

    expect(usedModel).toBe('gemini-nano-banana-2.1');
    expect(receivedParts.length).toBe(3); // source + reference + text instruction
    expect(edited.metadata.hasReferenceImage).toBe(true);
    expect(edited.storageLocation).toContain('data:image/png;base64,');
  });

  it('routes Video Generation & Image Animation through Omni Flash via Interactions API with fallback', async () => {
    const calledModels: string[] = [];

    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async (req: any) => {
          calledModels.push(req.model);
          if (req.model === 'gemini-omni-1.1-flash') {
            const err: any = new Error('RESOURCE_EXHAUSTED: capacity busy');
            err.status = 429;
            throw err;
          }
          return {
            id: 'int_video_123',
            output_video: {
              data: Buffer.from('fake-mp4-video-stream').toString('base64'),
              mime_type: 'video/mp4',
            },
          };
        },
      },
    });

    const job = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Orbital sweep over luminous cyber city',
      aspectRatio: '16:9',
      durationSeconds: 6,
      tenantId: 'default_tenant',
      userId: 'user_vid_1',
      workspaceId: 'ravion_main',
    });

    let finalJob = asyncJobManager.getJob(job.jobId);
    for (let i = 0; i < 30 && finalJob?.status !== 'COMPLETED' && finalJob?.status !== 'FAILED'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      finalJob = asyncJobManager.getJob(job.jobId);
    }

    expect(calledModels).toEqual(['gemini-omni-1.1-flash', 'gemini-omni-1.2-flash']);
    expect(calledModels.some((m) => /^veo-/i.test(m))).toBe(false);
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.resultAsset?.modelOrService).toBe('gemini-omni-1.2-flash');
    expect(finalJob?.resultAsset?.storageLocation).toContain('data:video/mp4;base64,');
  });

  it('routes Music Generation through lyria-3.5 streaming and safely concatenates binary audio chunks', async () => {
    const chunkA = Buffer.from('ID3-part-one-');
    const chunkB = Buffer.from('audio-part-two');
    let usedModel = '';
    let capturedPrompt = '';

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContentStream: async (req: any) => {
          usedModel = req.model;
          capturedPrompt = req.contents;
          return (async function* () {
            yield {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        inlineData: {
                          data: chunkA.toString('base64'),
                          mimeType: 'audio/mpeg',
                        },
                      },
                    ],
                  },
                },
              ],
            };
            yield {
              candidates: [
                {
                  content: {
                    parts: [
                      { text: '[Instrumental synth intro]' },
                      {
                        inlineData: {
                          data: chunkB.toString('base64'),
                          mimeType: 'audio/mpeg',
                        },
                      },
                    ],
                  },
                },
              ],
            };
          })();
        },
      },
    });

    const job = await googleMultimodalAdapter.createMusicJob({
      description: 'Late night synthwave drift',
      genreOrMood: 'Synthwave, Ambient',
      tags: ['Synthwave', 'Deep Bass'],
      durationSeconds: 30,
      tenantId: 'default_tenant',
      userId: 'user_mus_1',
      workspaceId: 'ravion_main',
    });

    let finalJob = asyncJobManager.getJob(job.jobId);
    for (let i = 0; i < 30 && finalJob?.status !== 'COMPLETED' && finalJob?.status !== 'FAILED'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      finalJob = asyncJobManager.getJob(job.jobId);
    }

    expect(usedModel).toBe('lyria-3.5');
    expect(capturedPrompt).toContain('Deep Bass');
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.resultAsset?.mimeType).toBe('audio/mpeg');
    expect(finalJob?.resultAsset?.metadata.lyrics).toBe('[Instrumental synth intro]');
    const expectedCombined = Buffer.concat([chunkA, chunkB]).toString('base64');
    expect(finalJob?.resultAsset?.storageLocation).toBe(`data:audio/mpeg;base64,${expectedCombined}`);
  });

  it('transcribes audio into structured timestamped segments via gemini-3.5-transcribe', async () => {
    let usedModel = '';

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          usedModel = req.model;
          return {
            text: '[00:00] Welcome to RAVION studio.\n[00:04] All multimodal channels are online.',
          };
        },
      },
    });

    const transcript = await googleMultimodalAdapter.transcribeAudio({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      audioMimeType: 'audio/wav',
      languageHint: 'en-US',
      tenantId: 'default_tenant',
      userId: 'user_trsc_1',
      workspaceId: 'ravion_main',
    });

    expect(usedModel).toBe('gemini-3.5-transcribe');
    expect(transcript.segments?.length).toBe(2);
    expect(transcript.segments?.[0]).toMatchObject({
      startMs: 0,
      endMs: 4000,
      text: 'Welcome to RAVION studio.',
    });
    expect(transcript.segments?.[1]?.text).toBe('All multimodal channels are online.');
  });

  it('executes Web Search Grounding via gemini-3.8-flash returning summary and clickable source citations', async () => {
    let usedModel = '';
    let usedTools: any = null;

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          usedModel = req.model;
          usedTools = req.config?.tools;
          return {
            text: 'Solid-state battery pilots reached 500 Wh/kg in 2026 commercial lines.',
            candidates: [
              {
                groundingMetadata: {
                  webSearchQueries: ['solid state battery 2026'],
                  groundingChunks: [
                    {
                      web: {
                        uri: 'https://energy.example.org/solid-state-2026',
                        title: 'Solid-State Battery 2026 Report',
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    });

    const res = await googleMultimodalAdapter.searchWeb({
      query: 'solid state battery 2026',
      tenantId: 'default_tenant',
      userId: 'user_srch_1',
      workspaceId: 'ravion_main',
    });

    expect(usedModel).toBe('gemini-2.5-flash');
    expect(usedTools).toEqual([{ googleSearch: {} }]);
    expect(res.groundingMode).toBe('grounded');
    expect(res.summary).toContain('500 Wh/kg');
    expect(res.results[0]).toMatchObject({
      title: 'Solid-State Battery 2026 Report',
      url: 'https://energy.example.org/solid-state-2026',
      sourceDomain: 'energy.example.org',
    });
  });

  it('surfaces clear, actionable inline errors for quota (429) and permission (403) failures', () => {
    const quotaErr = formatMultimodalError(
      Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 }),
      'Image Generation',
      ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image']
    );
    expect(quotaErr.statusCode).toBe(429);
    expect(quotaErr.code).toBe('QUOTA_EXCEEDED');
    expect(quotaErr.message).toMatch(/Quota or rate limit reached/i);

    const permErr = formatMultimodalError(
      Object.assign(new Error('PERMISSION_DENIED'), { status: 403 }),
      'Video Generation',
      ['gemini-omni-1.1-flash']
    );
    expect(permErr.statusCode).toBe(403);
    expect(permErr.code).toBe('PERMISSION_DENIED');
    expect(permErr.message).toMatch(/Permission or billing tier/i);
  });

  it('protects /api/capabilities/invoke and /api/media with auth and scopes vaulted media to authenticated user uid', async () => {
    const app = createRavionApp(':memory:');
    let server: Server;
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      // Unauthenticated invocation rejected
      const unauth = await fetch(`${baseUrl}/api/capabilities/invoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capabilityId: 'network.search', payload: { query: 'test' } }),
      });
      expect(unauth.status).toBe(401);

      // Register a user session via /api/auth/register
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `studio_tester_${Date.now()}`,
          email: `studio_tester_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      expect(regRes.status).toBe(201);
      const regData = await regRes.json();
      const token = regData.session.token as string;
      const realUid = regData.user.id as string;

      // Save to Media Vault with a forged ownerId -> server must reject with 403 FORBIDDEN
      const forgedRes = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          assetId: 'ast_scope_forged_1',
          ownerId: 'forged_other_user',
          workspaceId: 'ravion_main',
          tenantId: 'default_tenant',
          type: 'IMAGE',
          title: 'Forged Owner Image',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          providerId: 'gemini',
          modelOrService: 'gemini-nano-banana-2.1',
          status: 'READY',
          storageLocation: 'data:image/png;base64,iVBORw0KGgo=',
          mimeType: 'image/png',
          permissions: 'READ_WRITE',
          metadata: {},
          isSimulated: false,
        }),
      });
      expect(forgedRes.status).toBe(403);

      // Save legitimately as the authenticated user -> server persists strictly scoped to realUid
      const saveRes = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          assetId: 'ast_scope_check_1',
          workspaceId: 'ravion_main',
          tenantId: 'default_tenant',
          type: 'IMAGE',
          title: 'Scoped Studio Image',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          providerId: 'gemini',
          modelOrService: 'gemini-nano-banana-2.1',
          status: 'READY',
          storageLocation: 'data:image/png;base64,iVBORw0KGgo=',
          mimeType: 'image/png',
          permissions: 'READ_WRITE',
          metadata: {},
          isSimulated: false,
        }),
      });

      expect(saveRes.status).toBe(200);
      const saveData = await saveRes.json();
      expect(saveData.asset.ownerId).toBe(realUid);
      const fetched = mediaAssetStore.getAsset('ast_scope_check_1', 'default_tenant', 'ravion_main', realUid);
      expect(fetched?.ownerId).toBe(realUid);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('CapabilityCenterModal implements all 7 dynamic studio panels, Media Vault picker, Before/After toggle, Refine, and live polling', () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CapabilityCenterModal.tsx'),
      'utf-8'
    );

    expect(modalSource).toContain('1. Image Generation');
    expect(modalSource).toContain('2. Image Editing');
    expect(modalSource).toContain('3. Video Generation');
    expect(modalSource).toContain('4. Image Animation');
    expect(modalSource).toContain('5. Music Generation');
    expect(modalSource).toContain('6. Audio Transcription');
    expect(modalSource).toContain('7. Web Search Grounding');
    expect(modalSource).toContain('Pick from Media Vault');
    expect(modalSource).toContain('Optional Reference Image');
    expect(modalSource).toContain('Refine this result');
    expect(modalSource).toContain('Before');
    expect(modalSource).toContain('After');
    expect(modalSource).toContain('Save to Media Vault');
    expect(modalSource).toContain('Open in Chat');
    expect(modalSource).toContain('Send to Chat');
    expect(modalSource).toContain('hasInFlightJobs');
    expect(modalSource).toContain('RAVION High-Speed');
    expect(modalSource).toContain('00:00 UTC');
    expect(modalSource).toContain('Add subject idea');
    expect(modalSource).toContain('image-subject-guard-tip');
    expect(modalSource).not.toContain('cinematic video (Veo)');
  });

  it('falls back to Cloudflare Workers AI (@cf/black-forest-labs/flux-1-schnell) on Gemini 429 RESOURCE_EXHAUSTED (JSON base64 result.image)', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_acct_test_123';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_token_secret_456';

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody: Record<string, unknown> | null = null;
    const jpegHeaderBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED: Quota exceeded for generate_content');
          err.status = 429;
          throw err;
        },
      },
    });

    googleMultimodalAdapter.setCustomFetch((async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedAuth = headers.Authorization || headers.authorization || '';
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          success: true,
          result: { image: jpegHeaderBytes.toString('base64') },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch);

    try {
      const asset = await googleMultimodalAdapter.generateImage({
        prompt: 'Cybernetic raven perched on neon obsidian spire',
        aspectRatio: '1:1',
        tenantId: 'default_tenant',
        userId: 'user_cf_json_1',
        workspaceId: 'ravion_main',
      });

      expect(capturedUrl).toBe(
        'https://api.cloudflare.com/client/v4/accounts/cf_acct_test_123/ai/run/@cf/black-forest-labs/flux-1-schnell'
      );
      expect(capturedAuth).toBe('Bearer cf_token_secret_456');
      expect(capturedBody).toEqual({
        prompt: 'Cybernetic raven perched on neon obsidian spire',
        steps: 4,
      });
      expect(capturedBody).not.toHaveProperty('width');
      expect(capturedBody).not.toHaveProperty('height');
      expect(asset.provider).toBe('cloudflare-workers-ai');
      expect(asset.providerId).toBe('cloudflare-workers-ai');
      expect(asset.model).toBe('@cf/black-forest-labs/flux-1-schnell');
      expect(asset.modelOrService).toBe('@cf/black-forest-labs/flux-1-schnell');
      expect(asset.mimeType).toBe('image/jpeg');
      expect(asset.storageLocation).toBe(
        `data:image/jpeg;base64,${jpegHeaderBytes.toString('base64')}`
      );
      expect(asset.isSimulated).toBe(false);
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('handles binary image responses from Cloudflare Workers AI on Gemini 0 free-tier quota errors', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_acct_bin_789';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_token_bin_000';

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error(
            'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0'
          );
          err.status = 429;
          throw err;
        },
      },
    });

    googleMultimodalAdapter.setCustomFetch((async () => {
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }) as typeof fetch);

    try {
      const asset = await googleMultimodalAdapter.generateImage({
        prompt: 'Holographic lotus floating above glass water',
        aspectRatio: '16:9',
        tenantId: 'default_tenant',
        userId: 'user_cf_bin_1',
        workspaceId: 'ravion_main',
      });

      expect(asset.provider).toBe('cloudflare-workers-ai');
      expect(asset.model).toBe('@cf/black-forest-labs/flux-1-schnell');
      expect(asset.mimeType).toBe('image/png');
      expect(asset.storageLocation).toBe(`data:image/png;base64,${pngBytes.toString('base64')}`);
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('surfaces a clear 00:00 UTC reset notice when Cloudflare Workers AI daily Neuron limit is reached', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_acct_limit';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_token_limit';

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    });

    googleMultimodalAdapter.setCustomFetch((async () => {
      return new Response(
        JSON.stringify({
          success: false,
          errors: [
            {
              code: 3036,
              message: 'Daily free allocation of 10,000 Neurons exceeded for Workers AI.',
            },
          ],
        }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch);

    try {
      await expect(
        googleMultimodalAdapter.generateImage({
          prompt: 'Solar sail drifting past Saturn rings',
          aspectRatio: '1:1',
          tenantId: 'default_tenant',
          userId: 'user_cf_limit_1',
          workspaceId: 'ravion_main',
        })
      ).rejects.toMatchObject({
        code: 'CLOUDFLARE_NEURON_LIMIT',
        statusCode: 429,
      });

      try {
        await googleMultimodalAdapter.generateImage({
          prompt: 'Solar sail drifting past Saturn rings',
          aspectRatio: '1:1',
          tenantId: 'default_tenant',
          userId: 'user_cf_limit_1',
          workspaceId: 'ravion_main',
        });
      } catch (err) {
        const msg = (err as Error).message;
        expect(msg).toContain('10,000 Neurons/day');
        expect(msg).toContain('00:00 UTC');
      }
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('enforces verified Firebase ID token auth on POST /api/capabilities/invoke and returns Cloudflare fallback metadata cleanly', async () => {
    const { setCustomFirebaseTokenVerifier } = await import(
      '../src/packages/auth/firebaseAdminVerifier.ts'
    );
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_acct_e2e';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_token_e2e';

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03]);
    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    });
    googleMultimodalAdapter.setCustomFetch((async () => {
      return new Response(
        JSON.stringify({ success: true, result: { image: fakeJpeg.toString('base64') } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);

    const unverifiedJwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJmYl91bnZlcmlmaWVkX2ltZyJ9.sig_unverified_token_123456';
    const verifiedJwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJmYl92ZXJpZmllZF9pbWcifQ.sig_verified_token_123456';

    setCustomFirebaseTokenVerifier(async (token: string) => {
      if (token === unverifiedJwt) {
        return {
          uid: 'fb_unverified_img',
          email: 'unverified@example.com',
          email_verified: false,
        };
      }
      if (token === verifiedJwt) {
        return {
          uid: 'fb_verified_img',
          email: 'verified@example.com',
          email_verified: true,
          name: 'Verified Creator',
        };
      }
      throw new Error('Invalid Firebase ID token');
    });

    const app = createRavionApp();
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Unverified Firebase user is blocked with 403
      const blockedRes = await fetch(`${baseUrl}/api/capabilities/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${unverifiedJwt}`,
        },
        body: JSON.stringify({
          capabilityId: 'media.image.generate',
          payload: { prompt: 'Test prompt' },
        }),
      });
      expect(blockedRes.status).toBe(403);

      // Verified Firebase user receives normalized Cloudflare fallback asset
      const okRes = await fetch(`${baseUrl}/api/capabilities/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${verifiedJwt}`,
        },
        body: JSON.stringify({
          capabilityId: 'media.image.generate',
          payload: { prompt: 'Aurora cyber skyline', aspectRatio: '16:9' },
        }),
      });
      expect(okRes.status).toBe(200);
      const data = await okRes.json();
      expect(data.success).toBe(true);
      expect(data.result.provider).toBe('cloudflare-workers-ai');
      expect(data.result.model).toBe('@cf/black-forest-labs/flux-1-schnell');
      expect(data.result.storageLocation).toBe(
        `data:image/jpeg;base64,${fakeJpeg.toString('base64')}`
      );
      expect(data.result.ownerId).toBe('fb_verified_img');
    } finally {
      setCustomFirebaseTokenVerifier(null);
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('sends only { prompt, steps: 4 } (no width/height) to Cloudflare FLUX.1 Schnell and appends clean framing hints for 16:9 and 9:16', async () => {
    const { applyCloudflareFluxFramingHint, resolveCloudflareFluxDimensions } = await import(
      '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts'
    );

    // Helper for FLUX.2 Klein multipart form dimensions remains accurate
    expect(resolveCloudflareFluxDimensions('1:1')).toEqual({ width: 1024, height: 1024 });
    expect(resolveCloudflareFluxDimensions('16:9')).toEqual({ width: 1024, height: 576 });
    expect(resolveCloudflareFluxDimensions('9:16')).toEqual({ width: 576, height: 1024 });
    expect(resolveCloudflareFluxDimensions(undefined)).toEqual({ width: 1024, height: 1024 });

    // Framing hint helper preserves original prompt cleanly
    expect(applyCloudflareFluxFramingHint('Obsidian lighthouse at dawn', '1:1')).toBe(
      'Obsidian lighthouse at dawn'
    );
    expect(applyCloudflareFluxFramingHint('Obsidian lighthouse at dawn', '16:9')).toBe(
      'Obsidian lighthouse at dawn, wide 16:9 landscape framing'
    );
    expect(applyCloudflareFluxFramingHint('Obsidian lighthouse at dawn', '9:16')).toBe(
      'Obsidian lighthouse at dawn, vertical 9:16 portrait framing'
    );

    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_acct_dims';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_token_dims';

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03]);

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    });
    googleMultimodalAdapter.setCustomFetch((async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({ success: true, result: { image: fakeJpeg.toString('base64') } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);

    try {
      const wideAsset = await googleMultimodalAdapter.generateImage({
        prompt: 'Neon bullet train crossing Tokyo bay bridge at dusk',
        aspectRatio: '16:9',
        tenantId: 'default_tenant',
        userId: 'user_dims_1',
        workspaceId: 'ravion_main',
      });
      const tallAsset = await googleMultimodalAdapter.generateImage({
        prompt: 'Vertical glass waterfall inside a glowing botanical spire',
        aspectRatio: '9:16',
        tenantId: 'default_tenant',
        userId: 'user_dims_1',
        workspaceId: 'ravion_main',
      });

      expect(capturedBodies[0]).toEqual({
        prompt: 'Neon bullet train crossing Tokyo bay bridge at dusk, wide 16:9 landscape framing',
        steps: 4,
      });
      expect(capturedBodies[0]).not.toHaveProperty('width');
      expect(capturedBodies[0]).not.toHaveProperty('height');
      expect(wideAsset.dimensions?.aspectRatio).toBe('16:9');

      expect(capturedBodies[1]).toEqual({
        prompt: 'Vertical glass waterfall inside a glowing botanical spire, vertical 9:16 portrait framing',
        steps: 4,
      });
      expect(capturedBodies[1]).not.toHaveProperty('width');
      expect(capturedBodies[1]).not.toHaveProperty('height');
      expect(tallAsset.dimensions?.aspectRatio).toBe('9:16');
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('flags adjective-only image prompts in subject-first prompt guard and resolves cleanly via prependSubjectIdea', async () => {
    const { analyzeImagePromptSubject, prependSubjectIdea } = await import(
      '../src/shared/imagePromptGuard.ts'
    );

    const adjectiveOnly1 = analyzeImagePromptSubject(
      'ultra-realistic, 8K, cinematic lighting, masterpiece'
    );
    expect(adjectiveOnly1.needsSubject).toBe(true);
    expect(adjectiveOnly1.reason).toContain('subject');
    expect(adjectiveOnly1.suggestedSubject.length).toBeGreaterThan(10);

    const adjectiveOnly2 = analyzeImagePromptSubject(
      'hyper detailed photorealistic 4K dramatic volumetric lighting octane render'
    );
    expect(adjectiveOnly2.needsSubject).toBe(true);

    const withSubject = analyzeImagePromptSubject(
      'A silver fox sitting in fresh snow, ultra-realistic, 8K, cinematic lighting'
    );
    expect(withSubject.needsSubject).toBe(false);

    const upgradedPrompt = prependSubjectIdea(
      'ultra-realistic, 8K, cinematic lighting, masterpiece',
      adjectiveOnly1.suggestedSubject
    );
    expect(analyzeImagePromptSubject(upgradedPrompt).needsSubject).toBe(false);
    expect(upgradedPrompt).toContain('ultra-realistic, 8K, cinematic lighting, masterpiece');
  });

  it('omits unsupported response_format from Omni Video & Animation Interactions API request payloads', async () => {
    const capturedRequests: Array<Record<string, unknown>> = [];

    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async (req: Record<string, unknown>) => {
          capturedRequests.push(req);
          if ('response_format' in req) {
            const err: any = new Error("400 Invalid input at 'response_format'");
            err.status = 400;
            throw err;
          }
          return {
            id: 'int_clean_video_1',
            output_video: {
              data: Buffer.from('clean-mp4-bytes').toString('base64'),
              mime_type: 'video/mp4',
            },
          };
        },
      },
    });

    const waitForDone = async (jobId: string) => {
      let current = asyncJobManager.getJob(jobId);
      for (
        let i = 0;
        i < 40 &&
        current &&
        !['COMPLETED', 'FAILED', 'CANCELLED', 'TIER_UPGRADE_REQUIRED'].includes(current.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 15));
        current = asyncJobManager.getJob(jobId);
      }
      return current;
    };

    const videoJob = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Drone pan over misty basalt coastline at sunrise',
      aspectRatio: '16:9',
      durationSeconds: 6,
      resolution: '720p',
      tenantId: 'default_tenant',
      userId: 'user_vid_clean',
      workspaceId: 'ravion_main',
    });
    const finalVideo = await waitForDone(videoJob.jobId);
    expect(finalVideo?.status).toBe('COMPLETED');

    const animJob = await googleMultimodalAdapter.createAnimationJob({
      sourceImageBase64: Buffer.from('source-png').toString('base64'),
      sourceImageMimeType: 'image/png',
      animationInstruction: 'Subtle wind ripple across water',
      aspectRatio: '9:16',
      durationSeconds: 5,
      tenantId: 'default_tenant',
      userId: 'user_vid_clean',
      workspaceId: 'ravion_main',
    });
    const finalAnim = await waitForDone(animJob.jobId);
    expect(finalAnim?.status).toBe('COMPLETED');

    expect(capturedRequests.length).toBe(2);
    for (const req of capturedRequests) {
      expect(req).not.toHaveProperty('response_format');
      expect(req.background).toBe(false);
      expect(req.store).toBe(false);
      expect(req.stream).toBe(false);
    }
  });

  it('transitions Video Generation to TIER_UPGRADE_REQUIRED once daily 2/2 free allowance is spent and marks real 400/403/500 errors FAILED with exact messages', async () => {
    const waitForTerminal = async (jobId: string) => {
      let current = asyncJobManager.getJob(jobId);
      for (
        let i = 0;
        i < 160 &&
        current &&
        !['COMPLETED', 'FAILED', 'CANCELLED', 'TIER_UPGRADE_REQUIRED'].includes(current.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 40));
        current = asyncJobManager.getJob(jobId);
      }
      return current;
    };

    const quotaUserId = 'user_vid_err_cases_exhausted';
    // Exhaust daily 2/2 video free quota first so 429 transitions directly to TIER_UPGRADE_REQUIRED
    freeMediaQuotaStore.consumeDailyCredit(quotaUserId, 'video', false);
    freeMediaQuotaStore.consumeDailyCredit(quotaUserId, 'video', false);

    // 1. Free-tier 0 quota / 429 RESOURCE_EXHAUSTED after daily 2/2 used -> TIER_UPGRADE_REQUIRED
    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error(
            '{"error":{"code":429,"message":"Quota exceeded for metric free_tier_requests, limit: 0","status":"RESOURCE_EXHAUSTED"}}'
          );
          err.status = 429;
          throw err;
        },
      },
    });
    const quotaJob = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Solar sails deploying in low orbit',
      aspectRatio: '16:9',
      durationSeconds: 6,
      tenantId: 'default_tenant',
      userId: quotaUserId,
      workspaceId: 'ravion_main',
    });
    const finalQuota = await waitForTerminal(quotaJob.jobId);
    expect(finalQuota?.status).toBe('TIER_UPGRADE_REQUIRED');
    expect(finalQuota?.error?.code).toBe('TIER_UPGRADE_REQUIRED');
    expect(finalQuota?.error?.message).toMatch(/2\/2/);
    expect(finalQuota?.error?.message).toContain('00:00 UTC');

    // Late progress updates must not overwrite a terminal TIER_UPGRADE_REQUIRED job
    asyncJobManager.updateProgress(quotaJob.jobId, 50, 'Late progress tick', 'PROCESSING');
    expect(asyncJobManager.getJob(quotaJob.jobId)?.status).toBe('TIER_UPGRADE_REQUIRED');

    // 2. Real 400 error -> FAILED with exact message preserved
    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error(
            '{"error":{"code":400,"message":"Prompt blocked by safety policy: restricted content","status":"INVALID_ARGUMENT"}}'
          );
          err.status = 400;
          throw err;
        },
      },
    });
    const badReqJob = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Test safety policy rejection',
      aspectRatio: '16:9',
      tenantId: 'default_tenant',
      userId: 'user_vid_err_cases',
      workspaceId: 'ravion_main',
    });
    const final400 = await waitForTerminal(badReqJob.jobId);
    expect(final400?.status).toBe('FAILED');
    expect(final400?.error?.code).toBe('INVALID_INPUT');
    expect(final400?.error?.message).toContain('Prompt blocked by safety policy: restricted content');

    // 3. Real non-billing 403 error -> FAILED (not TIER_UPGRADE_REQUIRED) with exact message preserved
    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error(
            '{"error":{"code":403,"message":"API key restricted by IP allowlist","status":"PERMISSION_DENIED"}}'
          );
          err.status = 403;
          throw err;
        },
      },
    });
    const forbiddenJob = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Snowfall over cedar pagoda',
      aspectRatio: '16:9',
      tenantId: 'default_tenant',
      userId: 'user_vid_err_cases',
      workspaceId: 'ravion_main',
    });
    const final403 = await waitForTerminal(forbiddenJob.jobId);
    expect(final403?.status).toBe('FAILED');
    expect(final403?.error?.code).toBe('PERMISSION_DENIED');
    expect(final403?.error?.message).toContain('API key restricted by IP allowlist');

    // 4. Real 500 error -> FAILED with exact message preserved
    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error(
            '{"error":{"code":500,"message":"Upstream video renderer encountered an internal error","status":"INTERNAL"}}'
          );
          err.status = 500;
          throw err;
        },
      },
    });
    const serverErrJob = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Ocean waves under aurora sky',
      aspectRatio: '16:9',
      tenantId: 'default_tenant',
      userId: 'user_vid_err_cases',
      workspaceId: 'ravion_main',
    });
    const final500 = await waitForTerminal(serverErrJob.jobId);
    expect(final500?.status).toBe('FAILED');
    expect(final500?.error?.code).toBe('UPSTREAM_SERVER_ERROR');
    expect(final500?.error?.message).toContain('Upstream video renderer encountered an internal error');
  });

  it('removes dead Cloudflare video routes and produces real playable WebM/WAV Free Studio assets with SQLite 2/day quota & unlimited Pro/master access', async () => {
    const adapterSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/packages/capabilities/adapters/googleMultimodalAdapter.ts'),
      'utf-8'
    );
    expect(adapterSrc).not.toContain('@cf/lightricks/ltx-2-3-fast');
    expect(adapterSrc).not.toContain('@cf/alibaba/happywan');

    const storage = new SqliteDurableStorageEngine(':memory:');
    freeMediaQuotaStore.setRepository(storage.freeMediaUsage);

    const waitForTerminal = async (jobId: string) => {
      let current = asyncJobManager.getJob(jobId);
      for (
        let i = 0;
        i < 160 &&
        current &&
        !['COMPLETED', 'FAILED', 'CANCELLED', 'TIER_UPGRADE_REQUIRED'].includes(current.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 50));
        current = asyncJobManager.getJob(jobId);
      }
      return current;
    };

    try {
      // Simulate 404/429 on Gemini Omni & Lyria so Free Studio engines execute
      googleMultimodalAdapter.setCustomClient({
        interactions: {
          create: async () => {
            const err: any = new Error('404 NOT_FOUND: Model gemini-omni-1.2-flash is not found');
            err.status = 404;
            throw err;
          },
        },
        models: {
          generateContentStream: async () => {
            const err: any = new Error('429 RESOURCE_EXHAUSTED: free_tier limit: 0');
            err.status = 429;
            throw err;
          },
        },
      });

      const freeUser = 'user_sqlite_free_1';

      // Video Generation -> real WebM (EBML magic header 1a 45 df a3) + Free Studio · Cinematic Motion badge
      const vJob = await googleMultimodalAdapter.createVideoJob({
        prompt: 'Golden light over terraced mountain rice fields at dawn',
        aspectRatio: '16:9',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId: freeUser,
        workspaceId: 'ravion_main',
      });
      const vDone = await waitForTerminal(vJob.jobId);
      expect(vDone?.status).toBe('COMPLETED');
      expect(vDone?.resultAsset?.mimeType).toBe('video/webm');
      expect(vDone?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Cinematic Motion');
      const vBytes = Buffer.from(
        vDone!.resultAsset!.storageLocation.replace('data:video/webm;base64,', ''),
        'base64'
      );
      // WebM/Matroska EBML header bytes
      expect(vBytes[0]).toBe(0x1a);
      expect(vBytes[1]).toBe(0x45);
      expect(vBytes[2]).toBe(0xdf);
      expect(vBytes[3]).toBe(0xa3);

      // Image Animation -> real WebM + Free Studio · Motion Synth badge
      const aJob = await googleMultimodalAdapter.createAnimationJob({
        sourceImageBase64: Buffer.from('source-frame-bytes').toString('base64'),
        sourceImageMimeType: 'image/png',
        animationInstruction: 'Slow cinematic zoom forward with luminous haze',
        aspectRatio: '16:9',
        tenantId: 'default_tenant',
        userId: freeUser,
        workspaceId: 'ravion_main',
      });
      const aDone = await waitForTerminal(aJob.jobId);
      expect(aDone?.status).toBe('COMPLETED');
      expect(aDone?.resultAsset?.mimeType).toBe('video/webm');
      expect(aDone?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Motion Synth');

      // Music Generation -> real stereo RIFF/WAVE + Free Studio · Harmonic Synth badge
      const mJob = await googleMultimodalAdapter.createMusicJob({
        description: 'Uplifting cinematic synthwave soundtrack at 112 BPM',
        genreOrMood: 'Synthwave, Cinematic',
        tags: ['Synthwave', 'Cinematic'],
        durationSeconds: 12,
        tenantId: 'default_tenant',
        userId: freeUser,
        workspaceId: 'ravion_main',
      });
      const mDone = await waitForTerminal(mJob.jobId);
      expect(mDone?.status).toBe('COMPLETED');
      expect(mDone?.resultAsset?.mimeType).toBe('audio/wav');
      expect(mDone?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Harmonic Synth');
      const mBytes = Buffer.from(
        mDone!.resultAsset!.storageLocation.replace('data:audio/wav;base64,', ''),
        'base64'
      );
      expect(mBytes.toString('ascii', 0, 4)).toBe('RIFF');
      expect(mBytes.toString('ascii', 8, 12)).toBe('WAVE');
      // 2 channels (stereo) at offset 22
      expect(mBytes.readUInt16LE(22)).toBe(2);

      // Verify SQLite free_media_usage counters persisted 1 used / 1 remaining for each capability
      const summary = freeMediaQuotaStore.getQuotaSummary(freeUser, false);
      expect(summary.video).toEqual({ used: 1, limit: 2, remaining: 1, unlimited: false });
      expect(summary.animation).toEqual({ used: 1, limit: 2, remaining: 1, unlimited: false });
      expect(summary.music).toEqual({ used: 1, limit: 2, remaining: 1, unlimited: false });

      // Pro / master role gets unlimited access even after 3+ music generations
      const proUser = 'user_master_unlimited';
      for (let i = 0; i < 3; i++) {
        const proMusic = await googleMultimodalAdapter.createMusicJob({
          description: `Unlimited pro track ${i + 1}`,
          genreOrMood: 'Lo-Fi',
          durationSeconds: 8,
          tenantId: 'default_tenant',
          userId: proUser,
          workspaceId: 'ravion_main',
          isProOrMaster: true,
        });
        const proDone = await waitForTerminal(proMusic.jobId);
        expect(proDone?.status).toBe('COMPLETED');
        expect(proDone?.resultAsset?.mimeType).toBe('audio/wav');
      }
      const proSummary = freeMediaQuotaStore.getQuotaSummary(proUser, true);
      expect(proSummary.unlimited).toBe(true);
    } finally {
      freeMediaQuotaStore.setRepository(undefined);
      storage.close();
    }
  }, 30000);

  it('routes Web Search Grounding to gemini-2.5-flash with googleSearch first and exposes auth-protected GET /api/capabilities/free-quota', async () => {
    const calledModels: Array<{ model: string; hasGoogleSearch: boolean }> = [];
    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          calledModels.push({
            model: req.model,
            hasGoogleSearch: Boolean(req.config?.tools?.some((t: any) => 'googleSearch' in t)),
          });
          return {
            text: 'Solid-state batteries reached commercial pilot scale in 2026 with higher energy density.',
            candidates: [
              {
                groundingMetadata: {
                  groundingChunks: [
                    {
                      web: {
                        title: 'Energy Storage Review 2026',
                        uri: 'https://energy.example.org/solid-state-2026',
                      },
                    },
                    {
                      web: {
                        title: 'Global Grid Report',
                        uri: 'https://grid.example.com/report',
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    });

    const searchResult = await googleMultimodalAdapter.searchWeb({
      query: 'solid-state batteries 2026',
      tenantId: 'default_tenant',
      userId: 'user_search_grounded',
      workspaceId: 'ravion_main',
    });

    expect(calledModels).toEqual([
      { model: FREE_GROUNDED_SEARCH_MODEL, hasGoogleSearch: true },
    ]);
    expect(searchResult.modelUsed).toBe('gemini-2.5-flash');
    expect(searchResult.groundingMode).toBe('grounded');
    expect(searchResult.badgeLabel).toBeUndefined();
    expect(searchResult.results).toHaveLength(2);
    expect(searchResult.results[0]).toMatchObject({
      title: 'Energy Storage Review 2026',
      url: 'https://energy.example.org/solid-state-2026',
      sourceDomain: 'energy.example.org',
    });

    // Verify GET /api/capabilities/free-quota requires auth and returns 2/2 free quotas
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const unauth = await fetch(`${baseUrl}/api/capabilities/free-quota`);
      expect(unauth.status).toBe(401);

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `quota_user_${Date.now()}`,
          email: `quota_user_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const regJson = await regRes.json();
      const token = regJson.session.token as string;

      const quotaRes = await fetch(`${baseUrl}/api/capabilities/free-quota`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(quotaRes.status).toBe(200);
      const quotaJson = await quotaRes.json();
      expect(quotaJson.quota.unlimited).toBe(false);
      expect(quotaJson.quota.video).toEqual({ used: 0, limit: 2, remaining: 2, unlimited: false });
      expect(quotaJson.quota.animation).toEqual({ used: 0, limit: 2, remaining: 2, unlimited: false });
      expect(quotaJson.quota.music).toEqual({ used: 0, limit: 2, remaining: 2, unlimited: false });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('resolves bundled ffmpeg-static binary first and enforces strict caption overlay guard (no accidental prompt text or when prompt says no text)', () => {
    const resolvedBin = resolveFfmpegBinaryPath();
    expect(typeof resolvedBin).toBe('string');
    expect(resolvedBin).toContain('ffmpeg-static');
    expect(fs.existsSync(resolvedBin!)).toBe(true);

    // Never draw raw prompt text when no explicit titleOverlay is given
    expect(resolveAllowedCaptionOverlay('Neon rain over Tokyo rooftop at midnight')).toBeNull();
    expect(resolveAllowedCaptionOverlay('Neon rain over Tokyo', '')).toBeNull();
    expect(resolveAllowedCaptionOverlay('Neon rain over Tokyo', '   ')).toBeNull();

    // Never draw ANY caption when the prompt asks for "no text" / "without text" / "textless"
    expect(
      resolveAllowedCaptionOverlay('Cinematic mountain lake, no text, ultra detailed', 'Explicit Title')
    ).toBeNull();
    expect(
      resolveAllowedCaptionOverlay('Glowing nebula without captions or watermarks', 'Nebula Intro')
    ).toBeNull();

    // Only draw sanitized caption when explicitly provided and permitted
    expect(
      resolveAllowedCaptionOverlay('Cinematic mountain sunrise', 'Chapter 1: Alpine Dawn')
    ).toBe('Chapter 1 Alpine Dawn');
  });

  it('hands off keyframes + motion recipe to browser Canvas + MediaRecorder fallback (CLIENT_RENDER_REQUIRED -> /api/jobs/:jobId/complete-client-render) when server ffmpeg is unavailable', async () => {
    setCustomFfmpegPathForTest(null);

    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error('404 NOT_FOUND: Model gemini-omni-1.2-flash is not found');
          err.status = 404;
          throw err;
        },
      },
    });

    const waitForSettledOrClientRender = async (jobId: string) => {
      let current = asyncJobManager.getJob(jobId);
      for (
        let i = 0;
        i < 100 &&
        current &&
        ![
          'COMPLETED',
          'FAILED',
          'CANCELLED',
          'TIER_UPGRADE_REQUIRED',
          'CLIENT_RENDER_REQUIRED',
        ].includes(current.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 25));
        current = asyncJobManager.getJob(jobId);
      }
      return current;
    };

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
          username: `canvas_fb_a_${Date.now()}`,
          email: `canvas_fb_a_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userA = await regA.json();
      const tokenA = userA.session.token as string;
      const userIdA = userA.user.id as string;

      const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `canvas_fb_b_${Date.now()}`,
          email: `canvas_fb_b_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userB = await regB.json();
      const tokenB = userB.session.token as string;

      // 1. Capability 3 (Video Generation) -> CLIENT_RENDER_REQUIRED with keyframes & motion recipe
      const videoJob = await googleMultimodalAdapter.createVideoJob({
        prompt: 'Drone glide over bioluminescent fjord, no text',
        aspectRatio: '16:9',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId: userIdA,
        workspaceId: 'ravion_main',
      });
      const pendingVideo = await waitForSettledOrClientRender(videoJob.jobId);
      expect(pendingVideo?.status).toBe('CLIENT_RENDER_REQUIRED');
      expect(pendingVideo?.error?.code).toBe('FFMPEG_UNAVAILABLE');
      expect(pendingVideo?.clientRenderRecipe?.engine).toBe('cinematic_motion');
      expect(pendingVideo?.clientRenderRecipe?.fallbackLabel).toBe('Free Studio · Cinematic Motion');
      expect(pendingVideo?.clientRenderRecipe?.durationMs).toBe(6000);
      expect(pendingVideo?.clientRenderRecipe?.keyframes.length).toBeGreaterThanOrEqual(1);
      expect(pendingVideo?.clientRenderRecipe?.motion.crossfade).toBe(true);
      expect(pendingVideo?.clientRenderRecipe?.captionOverlay).toBeUndefined();

      // 2. Capability 4 (Image Animation) -> CLIENT_RENDER_REQUIRED with pan/zoom motion recipe
      const animJob = await googleMultimodalAdapter.createAnimationJob({
        sourceImageBase64: Buffer.from('stub-img').toString('base64'),
        sourceImageMimeType: 'image/png',
        animationInstruction: 'Slow pan right across misty canyon',
        aspectRatio: '9:16',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId: userIdA,
        workspaceId: 'ravion_main',
      });
      const pendingAnim = await waitForSettledOrClientRender(animJob.jobId);
      expect(pendingAnim?.status).toBe('CLIENT_RENDER_REQUIRED');
      expect(pendingAnim?.clientRenderRecipe?.engine).toBe('motion_synth');
      expect(pendingAnim?.clientRenderRecipe?.fallbackLabel).toBe('Free Studio · Motion Synth');
      expect(pendingAnim?.clientRenderRecipe?.motion.motionStyle).toBe('pan_right');

      // 3. Auth, cross-user isolation, and payload validation on POST /api/jobs/:jobId/complete-client-render
      const unauthAttach = await fetch(
        `${baseUrl}/api/jobs/${videoJob.jobId}/complete-client-render`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoDataUrl: 'data:video/webm;base64,GkXfoA==' }),
        }
      );
      expect(unauthAttach.status).toBe(401);

      const crossUserAttach = await fetch(
        `${baseUrl}/api/jobs/${videoJob.jobId}/complete-client-render`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenB}`,
          },
          body: JSON.stringify({ videoDataUrl: 'data:video/webm;base64,GkXfoA==' }),
        }
      );
      expect(crossUserAttach.status).toBe(403);

      const invalidPayloadAttach = await fetch(
        `${baseUrl}/api/jobs/${videoJob.jobId}/complete-client-render`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ videoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }),
        }
      );
      expect(invalidPayloadAttach.status).toBe(400);

      // 4. Valid browser-rendered WebM blob completes the job & vaults into Media Vault
      const fakeWebmBase64 = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]).toString(
        'base64'
      );
      const completeRes = await fetch(
        `${baseUrl}/api/jobs/${videoJob.jobId}/complete-client-render`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({
            videoDataUrl: `data:video/webm;base64,${fakeWebmBase64}`,
            mimeType: 'video/webm',
            durationSeconds: 6,
            fileSizeBytes: 8,
          }),
        }
      );
      expect(completeRes.status).toBe(200);
      const completeJson = await completeRes.json();
      expect(completeJson.success).toBe(true);
      expect(completeJson.job.status).toBe('COMPLETED');
      expect(completeJson.job.clientRenderRecipe).toBeUndefined();
      expect(completeJson.asset.mimeType).toBe('video/webm');
      expect(completeJson.asset.metadata.clientRendered).toBe(true);
      expect(completeJson.asset.metadata.fallbackLabel).toBe('Free Studio · Cinematic Motion');

      // Asset is persisted in Media Vault for userA
      const vaultRes = await fetch(
        `${baseUrl}/api/media?tenantId=default_tenant&workspaceId=ravion_main&type=VIDEO`,
        {
          headers: { Authorization: `Bearer ${tokenA}` },
        }
      );
      expect(vaultRes.status).toBe(200);
      const vaultJson = await vaultRes.json();
      expect(
        vaultJson.assets.some((a: any) => a.assetId === completeJson.asset.assetId)
      ).toBe(true);
    } finally {
      setCustomFfmpegPathForTest(undefined);
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('builds memory-light Cloud Run FFmpeg filter graphs (640x360, 360x640, 512x512 pre-scaled before zoompan, -threads 1, no vignette/eq)', () => {
    expect(resolveVideoDimensions('16:9')).toEqual({ width: 640, height: 360 });
    expect(resolveVideoDimensions('9:16')).toEqual({ width: 360, height: 640 });
    expect(resolveVideoDimensions('1:1')).toEqual({ width: 512, height: 512 });

    // Capability 3 — 16:9 multi-keyframe
    const vid16x9 = buildCinematicVideoFfmpegArgs({
      inputPaths: ['/tmp/f0.png', '/tmp/f1.png'],
      outPath: '/tmp/out.webm',
      aspectRatio: '16:9',
      durationSeconds: 6,
      prompt: 'Neon ocean waves at dusk, no text',
      titleOverlay: 'Should Be Ignored',
      hasFont: true,
    });
    const fc16x9 = vid16x9[vid16x9.indexOf('-filter_complex') + 1];
    expect(fc16x9).toContain('scale=640:360:force_original_aspect_ratio=increase,crop=640:360');
    expect(fc16x9).not.toContain('1280:720');
    expect(fc16x9).not.toContain('vignette');
    expect(fc16x9).not.toContain('eq=');
    expect(fc16x9).not.toContain('drawtext');
    expect(vid16x9).toContain('-threads');
    expect(vid16x9[vid16x9.indexOf('-threads') + 1]).toBe('1');
    expect(vid16x9).not.toContain('-loop');

    // Capability 3 — 1:1 square
    const vid1x1 = buildCinematicVideoFfmpegArgs({
      inputPaths: ['/tmp/f0.png'],
      outPath: '/tmp/out_sq.webm',
      aspectRatio: '1:1',
      durationSeconds: 6,
      prompt: 'Geometric crystal floating in obsidian void',
      hasFont: true,
    });
    const vf1x1 = vid1x1[vid1x1.indexOf('-vf') + 1];
    expect(vf1x1).toContain('scale=512:512:force_original_aspect_ratio=increase,crop=512:512');
    expect(vf1x1).not.toContain('1024:1024');
    expect(vf1x1).not.toContain('vignette');
    expect(vf1x1).not.toContain('eq=');
    expect(vf1x1).not.toContain('drawtext');

    // Capability 4 — 9:16 portrait animation
    const anim9x16 = buildAnimatedImageFfmpegArgs({
      inPath: '/tmp/src.png',
      outPath: '/tmp/anim.webm',
      aspectRatio: '9:16',
      durationSeconds: 6,
      animationInstruction: 'Slow push in drift',
    });
    const animVf = anim9x16.args[anim9x16.args.indexOf('-vf') + 1];
    expect(animVf).toContain('scale=360:640:force_original_aspect_ratio=increase,crop=360:640');
    expect(animVf).not.toContain('720:1280');
    expect(animVf).not.toContain('vignette');
    expect(animVf).not.toContain('eq=');
    expect(anim9x16.args).toContain('-threads');
    expect(anim9x16.args[anim9x16.args.indexOf('-threads') + 1]).toBe('1');
  });

  it('triggers browser Canvas + MediaRecorder fallback (requiresClientRender: true) on ANY server FFmpeg non-zero exit error for Capability 3 and Capability 4', async () => {
    // Point ffmpeg to a binary that exits immediately with code 1 (simulating Cloud Run SIGKILL/OOM/codec crash, NOT ENOENT)
    setCustomFfmpegPathForTest('/bin/false');

    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED: free_tier quota limit: 0');
          err.status = 429;
          throw err;
        },
      },
    });

    const waitForClientRender = async (jobId: string) => {
      let current = asyncJobManager.getJob(jobId);
      for (
        let i = 0;
        i < 100 &&
        current &&
        !['COMPLETED', 'FAILED', 'CANCELLED', 'TIER_UPGRADE_REQUIRED', 'CLIENT_RENDER_REQUIRED'].includes(
          current.status
        );
        i++
      ) {
        await new Promise((r) => setTimeout(r, 25));
        current = asyncJobManager.getJob(jobId);
      }
      return current;
    };

    try {
      // Capability 3 (Video Generation) — non-zero ffmpeg exit falls back cleanly to browser Canvas + MediaRecorder
      const videoJob = await googleMultimodalAdapter.createVideoJob({
        prompt: 'Golden hour clouds over alpine peaks, no text',
        aspectRatio: '1:1',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId: 'user_ffmpeg_crash_fallback',
        workspaceId: 'ravion_main',
      });
      const pendingVideo = await waitForClientRender(videoJob.jobId);
      expect(pendingVideo?.status).toBe('CLIENT_RENDER_REQUIRED');
      expect(pendingVideo?.requiresClientRender).toBe(true);
      expect(pendingVideo?.error?.code).toBe('SERVER_FFMPEG_FAILED');
      expect(pendingVideo?.clientRenderRecipe).toMatchObject({
        engine: 'cinematic_motion',
        aspectRatio: '1:1',
        width: 512,
        height: 512,
        durationMs: 6000,
      });
      expect(pendingVideo?.clientRenderRecipe?.keyframes.length).toBeGreaterThanOrEqual(1);
      expect(pendingVideo?.clientRenderRecipe?.motion.zoom).toBeDefined();
      expect(pendingVideo?.clientRenderRecipe?.motion.pan).toBeDefined();
      expect(pendingVideo?.clientRenderRecipe?.motion.crossfade).toBe(true);
      expect(pendingVideo?.clientRenderRecipe?.captionOverlay).toBeUndefined();

      // Capability 4 (Image Animation) — non-zero ffmpeg exit falls back cleanly to browser Canvas + MediaRecorder
      const animJob = await googleMultimodalAdapter.createAnimationJob({
        sourceImageBase64: Buffer.from('stub-img').toString('base64'),
        sourceImageMimeType: 'image/png',
        animationInstruction: 'Gentle zoom out reveal across horizon',
        aspectRatio: '16:9',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId: 'user_ffmpeg_crash_fallback',
        workspaceId: 'ravion_main',
      });
      const pendingAnim = await waitForClientRender(animJob.jobId);
      expect(pendingAnim?.status).toBe('CLIENT_RENDER_REQUIRED');
      expect(pendingAnim?.requiresClientRender).toBe(true);
      expect(pendingAnim?.error?.code).toBe('SERVER_FFMPEG_FAILED');
      expect(pendingAnim?.clientRenderRecipe).toMatchObject({
        engine: 'motion_synth',
        aspectRatio: '16:9',
        width: 640,
        height: 360,
        durationMs: 6000,
      });
      expect(pendingAnim?.clientRenderRecipe?.keyframes.length).toBe(1);
      expect(pendingAnim?.clientRenderRecipe?.motion.motionStyle).toBe('pull_back_reveal');
    } finally {
      setCustomFfmpegPathForTest(undefined);
    }
  });
});
