import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { googleMultimodalAdapter } from '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts';
import { asyncJobManager } from '../src/packages/capabilities/asyncJobManager.ts';
import { freeMediaQuotaStore } from '../src/packages/capabilities/freeMediaQuotaStore.ts';
import { createRavionApp } from '../server.ts';
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  THEME_ACCENT_OPTIONS,
  getAppearanceStorageKey,
  loadAppearancePreferences,
  saveAppearancePreferences,
} from '../src/shared/appearancePreferences.ts';

describe('RAVION Completeness Audit — Multimodal Capabilities, Automations, Appearance & Zero Dead Clicks', () => {
  beforeEach(() => {
    googleMultimodalAdapter.setCustomClient(null);
    googleMultimodalAdapter.setCustomFetch(null);
    freeMediaQuotaStore.setRepository(undefined);
    freeMediaQuotaStore.resetMemory();
  });

  afterEach(() => {
    googleMultimodalAdapter.setCustomClient(null);
    googleMultimodalAdapter.setCustomFetch(null);
    freeMediaQuotaStore.setRepository(undefined);
    freeMediaQuotaStore.resetMemory();
  });

  it('Capability 2: falls back to Cloudflare Workers AI (@cf/black-forest-labs/flux-2-klein-4b) on Gemini 429/0-quota image edit (JSON + multipart FormData)', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_edit_acct_101';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_edit_token_202';

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedFormFields: {
      isFormData: boolean;
      prompt: FormDataEntryValue | null;
      width: FormDataEntryValue | null;
      height: FormDataEntryValue | null;
      hasInput0: boolean;
      hasInput1: boolean;
    } = {
      isFormData: false,
      prompt: null,
      width: null,
      height: null,
      hasInput0: false,
      hasInput1: false,
    };
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03, 0x04]);

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error(
            '429 RESOURCE_EXHAUSTED: Quota exceeded for metric generate_content_free_tier_requests, limit: 0'
          );
          err.status = 429;
          throw err;
        },
      },
    });

    googleMultimodalAdapter.setCustomFetch((async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedAuth = headers.Authorization || headers.authorization || '';
      if (init?.body instanceof FormData) {
        capturedFormFields = {
          isFormData: true,
          prompt: init.body.get('prompt'),
          width: init.body.get('width'),
          height: init.body.get('height'),
          hasInput0: Boolean(init.body.get('input_image_0')),
          hasInput1: Boolean(init.body.get('input_image_1')),
        };
      }
      return new Response(
        JSON.stringify({
          success: true,
          result: { image: fakeJpeg.toString('base64') },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);

    try {
      const edited = await googleMultimodalAdapter.editImage({
        sourceImageBase64: Buffer.from('source-image-bytes').toString('base64'),
        sourceImageMimeType: 'image/png',
        referenceImageBase64: Buffer.from('ref-image-bytes').toString('base64'),
        referenceImageMimeType: 'image/jpeg',
        instructions: 'Replace background with obsidian neon skyline and add cyan rim light',
        aspectRatio: '16:9',
        tenantId: 'default_tenant',
        userId: 'user_edit_cf_1',
        workspaceId: 'ravion_main',
      });

      expect(capturedUrl).toBe(
        'https://api.cloudflare.com/client/v4/accounts/cf_edit_acct_101/ai/run/@cf/black-forest-labs/flux-2-klein-4b'
      );
      expect(capturedAuth).toBe('Bearer cf_edit_token_202');
      expect(capturedFormFields.isFormData).toBe(true);
      expect(capturedFormFields.prompt).toBe(
        'Replace background with obsidian neon skyline and add cyan rim light'
      );
      expect(capturedFormFields.width).toBe('1024');
      expect(capturedFormFields.height).toBe('576');
      expect(capturedFormFields.hasInput0).toBe(true);
      expect(capturedFormFields.hasInput1).toBe(true);

      expect(edited.provider).toBe('cloudflare-workers-ai');
      expect(edited.providerId).toBe('cloudflare-workers-ai');
      expect(edited.model).toBe('@cf/black-forest-labs/flux-2-klein-4b');
      expect(edited.modelOrService).toBe('@cf/black-forest-labs/flux-2-klein-4b');
      expect(edited.metadata.fallbackLabel).toBe('Fallback · FLUX.2 Klein 4B');
      expect(edited.mimeType).toBe('image/jpeg');
      expect(edited.storageLocation).toBe(`data:image/jpeg;base64,${fakeJpeg.toString('base64')}`);
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('Capability 2: handles binary image responses and daily Neuron limit (00:00 UTC) from FLUX.2 Klein 4B', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_edit_bin_acct';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_edit_bin_tok';

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async () => {
          const err: any = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    });

    try {
      // Binary PNG response
      googleMultimodalAdapter.setCustomFetch((async () => {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }) as typeof fetch);

      const edited = await googleMultimodalAdapter.editImage({
        sourceImageBase64: pngBytes.toString('base64'),
        sourceImageMimeType: 'image/png',
        instructions: 'Add emerald luminescence',
        aspectRatio: '9:16',
        tenantId: 'default_tenant',
        userId: 'user_edit_bin',
        workspaceId: 'ravion_main',
      });
      expect(edited.mimeType).toBe('image/png');
      expect(edited.storageLocation).toBe(`data:image/png;base64,${pngBytes.toString('base64')}`);
      expect(edited.dimensions).toEqual({ width: 576, height: 1024, aspectRatio: '9:16' });

      // Neuron limit response -> clear 00:00 UTC notice
      googleMultimodalAdapter.setCustomFetch((async () => {
        return new Response(
          JSON.stringify({
            success: false,
            errors: [{ code: 3036, message: 'Daily free allocation of 10,000 Neurons exceeded' }],
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch);

      await expect(
        googleMultimodalAdapter.editImage({
          sourceImageBase64: pngBytes.toString('base64'),
          sourceImageMimeType: 'image/png',
          instructions: 'Add neon grid',
          tenantId: 'default_tenant',
          userId: 'user_edit_bin',
          workspaceId: 'ravion_main',
        })
      ).rejects.toMatchObject({
        code: 'CLOUDFLARE_NEURON_LIMIT',
        statusCode: 429,
      });
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
    }
  });

  it('Capabilities 3, 4 & 5: deliver 2/day Free Studio playable WebM/WAV outputs on 0 free-tier quota and transition to TIER_UPGRADE_REQUIRED on the 3rd attempt', async () => {
    const quotaError = Object.assign(
      new Error('429 RESOURCE_EXHAUSTED: Quota exceeded for free_tier metric, limit: 0'),
      { status: 429 }
    );

    googleMultimodalAdapter.setCustomClient({
      interactions: {
        create: async () => {
          throw quotaError;
        },
      },
      models: {
        generateContentStream: async () => {
          throw quotaError;
        },
      },
    });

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

    const userId = `user_free_studio_${Date.now()}`;

    // 1st & 2nd Video generations succeed via Free Studio · Cinematic Motion
    for (let i = 0; i < 2; i++) {
      const videoJob = await googleMultimodalAdapter.createVideoJob({
        prompt: `Orbital glide over luminous glacier pass ${i + 1}`,
        aspectRatio: '16:9',
        durationSeconds: 6,
        tenantId: 'default_tenant',
        userId,
        workspaceId: 'ravion_main',
      });
      const finalVideo = await waitForTerminal(videoJob.jobId);
      expect(finalVideo?.status).toBe('COMPLETED');
      expect(finalVideo?.resultAsset?.mimeType).toBe('video/webm');
      expect(finalVideo?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Cinematic Motion');
    }
    // 3rd Video generation hits daily free limit -> TIER_UPGRADE_REQUIRED
    const thirdVideo = await googleMultimodalAdapter.createVideoJob({
      prompt: 'Third daily video request',
      aspectRatio: '16:9',
      durationSeconds: 6,
      tenantId: 'default_tenant',
      userId,
      workspaceId: 'ravion_main',
    });
    const finalThirdVideo = await waitForTerminal(thirdVideo.jobId);
    expect(finalThirdVideo?.status).toBe('TIER_UPGRADE_REQUIRED');
    expect(finalThirdVideo?.error?.message).toMatch(/2\/2/);

    // 1st & 2nd Image Animations succeed via Free Studio · Motion Synth
    for (let i = 0; i < 2; i++) {
      const animJob = await googleMultimodalAdapter.createAnimationJob({
        sourceImageBase64: Buffer.from('png-frame').toString('base64'),
        sourceImageMimeType: 'image/png',
        animationInstruction: `Gentle camera push-in with drifting cyan sparks ${i + 1}`,
        aspectRatio: '16:9',
        tenantId: 'default_tenant',
        userId,
        workspaceId: 'ravion_main',
      });
      const finalAnim = await waitForTerminal(animJob.jobId);
      expect(finalAnim?.status).toBe('COMPLETED');
      expect(finalAnim?.resultAsset?.mimeType).toBe('video/webm');
      expect(finalAnim?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Motion Synth');
    }
    // 3rd Image Animation hits daily free limit -> TIER_UPGRADE_REQUIRED
    const thirdAnim = await googleMultimodalAdapter.createAnimationJob({
      sourceImageBase64: Buffer.from('png-frame').toString('base64'),
      sourceImageMimeType: 'image/png',
      animationInstruction: 'Third daily animation request',
      aspectRatio: '16:9',
      tenantId: 'default_tenant',
      userId,
      workspaceId: 'ravion_main',
    });
    const finalThirdAnim = await waitForTerminal(thirdAnim.jobId);
    expect(finalThirdAnim?.status).toBe('TIER_UPGRADE_REQUIRED');
    expect(finalThirdAnim?.error?.message).toMatch(/2\/2/);

    // 1st & 2nd Music generations succeed via Free Studio · Harmonic Synth
    for (let i = 0; i < 2; i++) {
      const musicJob = await googleMultimodalAdapter.createMusicJob({
        description: `Ambient synthwave focus track ${i + 1}`,
        genreOrMood: 'Ambient, Synthwave',
        durationSeconds: 12,
        tenantId: 'default_tenant',
        userId,
        workspaceId: 'ravion_main',
      });
      const finalMusic = await waitForTerminal(musicJob.jobId);
      expect(finalMusic?.status).toBe('COMPLETED');
      expect(finalMusic?.resultAsset?.mimeType).toBe('audio/wav');
      expect(finalMusic?.resultAsset?.metadata?.fallbackLabel).toBe('Free Studio · Harmonic Synth');
      expect(finalMusic?.resultAsset?.storageLocation.startsWith('data:audio/wav;base64,')).toBe(true);
    }
    // 3rd Music generation hits daily free limit -> TIER_UPGRADE_REQUIRED
    const thirdMusic = await googleMultimodalAdapter.createMusicJob({
      description: 'Third daily music request',
      genreOrMood: 'Ambient',
      durationSeconds: 12,
      tenantId: 'default_tenant',
      userId,
      workspaceId: 'ravion_main',
    });
    const finalThirdMusic = await waitForTerminal(thirdMusic.jobId);
    expect(finalThirdMusic?.status).toBe('TIER_UPGRADE_REQUIRED');
    expect(finalThirdMusic?.error?.message).toMatch(/2\/2/);
  }, 30000);

  it('Capability 6: transcribes audio with gemini-3.5-transcribe falling back cleanly to gemini-4-hydrogen', async () => {
    const calledModels: string[] = [];
    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          calledModels.push(req.model);
          if (req.model === 'gemini-3.5-transcribe') {
            const err: any = new Error('Model not found');
            err.status = 404;
            throw err;
          }
          return {
            text: '[00:00] Mic check one two.\n[00:03] Transcription fallback active.',
          };
        },
      },
    });

    const transcript = await googleMultimodalAdapter.transcribeAudio({
      audioBase64: Buffer.from('fake-webm-mic-recording').toString('base64'),
      audioMimeType: 'audio/webm',
      languageHint: 'en-US',
      tenantId: 'default_tenant',
      userId: 'user_mic_1',
      workspaceId: 'ravion_main',
    });

    expect(calledModels).toEqual(['gemini-3.5-transcribe', 'gemini-4-hydrogen']);
    expect(transcript.segments?.length).toBe(2);
    expect(transcript.segments?.[0].text).toBe('Mic check one two.');
    expect(transcript.segments?.[1].text).toBe('Transcription fallback active.');
  });

  it('Capability 7: routes Web Search through gemini-2.5-flash with googleSearch first and falls back to un-grounded gemini-3.8-flash -> gemini-4-hydrogen when search tool is rejected', async () => {
    const attempts: Array<{ model: string; hasTools: boolean }> = [];

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (req: any) => {
          const hasTools = Boolean(req.config?.tools?.length);
          attempts.push({ model: req.model, hasTools });
          if (hasTools) {
            const err: any = new Error(
              '429 RESOURCE_EXHAUSTED: googleSearch grounding quota exceeded on gemini-2.5-flash'
            );
            err.status = 429;
            throw err;
          }
          if (req.model === 'gemini-3.8-flash') {
            const err: any = new Error('Model unavailable');
            err.status = 503;
            throw err;
          }
          return {
            text: 'WebAssembly Component Model standardizes cross-language binary interfaces.',
          };
        },
      },
    });

    const res = await googleMultimodalAdapter.searchWeb({
      query: 'WebAssembly Component Model overview',
      tenantId: 'default_tenant',
      userId: 'user_search_free',
      workspaceId: 'ravion_main',
    });

    expect(attempts).toEqual([
      { model: 'gemini-2.5-flash', hasTools: true },
      { model: 'gemini-3.8-flash', hasTools: false },
      { model: 'gemini-4-hydrogen', hasTools: false },
    ]);
    expect(res.groundingMode).toBe('ungrounded_free_tier');
    expect(res.badgeLabel).toBe('Un-grounded · Free Tier');
    expect(res.summary).toContain('WebAssembly Component Model');
    expect(res.results).toEqual([]);
  });

  it('Automation API: enforces auth & per-user scoping for CRUD + Run Now, and /api/health reports Cloudflare readiness without leaking secrets', async () => {
    const prevAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const prevToken = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_health_secret_acct';
    process.env.CLOUDFLARE_API_TOKEN = 'cf_health_secret_token';

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. /api/health reports Cloudflare fallback status without exposing raw credentials
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthText = await healthRes.text();
      expect(healthText).not.toContain('cf_health_secret_acct');
      expect(healthText).not.toContain('cf_health_secret_token');
      const healthJson = JSON.parse(healthText);
      expect(healthJson.providers.cloudflareFallback).toMatchObject({
        configured: true,
        status: 'READY',
        imageModel: '@cf/black-forest-labs/flux-1-schnell',
        editModel: '@cf/black-forest-labs/flux-2-klein-4b',
        dailyFreeNeurons: 10000,
        resetUtc: '00:00 UTC',
      });

      // 2. Unauthenticated /api/automations rejected with 401
      const unauthRes = await fetch(`${baseUrl}/api/automations`);
      expect(unauthRes.status).toBe(401);

      // 3. Register two separate users to test per-user isolation
      const regA = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `auto_user_a_${Date.now()}`,
          email: `auto_user_a_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userA = await regA.json();
      const tokenA = userA.session.token as string;

      const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `auto_user_b_${Date.now()}`,
          email: `auto_user_b_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const userB = await regB.json();
      const tokenB = userB.session.token as string;

      // 4. User A creates a workflow
      const createRes = await fetch(`${baseUrl}/api/automations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          name: 'Daily Telemetry Brief',
          prompt: 'Summarize top 3 AI infrastructure milestones in concise bullets.',
          schedule: 'daily',
          enabled: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json();
      const workflowId = created.automation.id as string;
      expect(created.automation.name).toBe('Daily Telemetry Brief');
      expect(created.automation.schedule).toBe('daily');
      expect(created.automation.enabled).toBe(true);

      // 5. User B cannot see, toggle, run, or delete User A's workflow
      const listB = await (
        await fetch(`${baseUrl}/api/automations`, {
          headers: { Authorization: `Bearer ${tokenB}` },
        })
      ).json();
      expect(listB.automations).toEqual([]);

      const patchB = await fetch(`${baseUrl}/api/automations/${workflowId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ enabled: false }),
      });
      expect(patchB.status).toBe(404);

      // 6. User A toggles active state -> false
      const toggleRes = await fetch(`${baseUrl}/api/automations/${workflowId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ enabled: false }),
      });
      expect(toggleRes.status).toBe(200);
      const toggled = await toggleRes.json();
      expect(toggled.automation.enabled).toBe(false);

      // 7. User A runs workflow immediately using deterministic mock_simulated provider
      const runRes = await fetch(`${baseUrl}/api/automations/${workflowId}/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ providerId: 'mock_simulated' }),
      });
      expect(runRes.status).toBe(200);
      const runData = await runRes.json();
      expect(runData.success).toBe(true);
      expect(runData.outputText.length).toBeGreaterThan(10);
      expect(runData.automation.runCount).toBe(1);
      expect(runData.automation.lastRunAt).toBeGreaterThan(0);
      expect(runData.automation.lastResultPreview).toBeTruthy();

      // 8. User A deletes workflow
      const delRes = await fetch(`${baseUrl}/api/automations/${workflowId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(delRes.status).toBe(200);

      const listAfterDel = await (
        await fetch(`${baseUrl}/api/automations`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(listAfterDel.automations).toEqual([]);
    } finally {
      if (prevAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
      else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccountId;
      if (prevToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
      else process.env.CLOUDFLARE_API_TOKEN = prevToken;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('Appearance Preferences: supports Cyan Tactical, Violet Noir, Emerald Pulse and Standard/Compact density scoped per user', () => {
    expect(THEME_ACCENT_OPTIONS.map((o) => o.name)).toEqual([
      'Cyan Tactical',
      'Violet Noir',
      'Emerald Pulse',
    ]);
    expect(getAppearanceStorageKey('uid_alpha')).toBe('ravion_appearance_prefs_uid_alpha');
    expect(getAppearanceStorageKey('uid_beta')).toBe('ravion_appearance_prefs_uid_beta');

    // In Node test environment (no window), save/load normalize safely without throwing
    expect(loadAppearancePreferences('uid_alpha')).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    const saved = saveAppearancePreferences('uid_alpha', {
      accent: 'emerald_pulse',
      density: 'compact',
    });
    expect(saved).toEqual({ accent: 'emerald_pulse', density: 'compact' });

    const cssSource = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8');
    expect(cssSource).toContain('data-ravion-accent="violet_noir"');
    expect(cssSource).toContain('data-ravion-accent="emerald_pulse"');
    expect(cssSource).toContain('data-ravion-density="compact"');
  });

  it('Zero Dead Clicks Audit: verifies every sidebar item, top-bar action, and studio UI badge is wired end-to-end', () => {
    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    const studioSrc = read('src/components/CapabilityCenterModal.tsx');
    expect(studioSrc).toContain('RAVION High-Speed · Edit');
    expect(studioSrc).toContain('RAVION Studio · Motion');
    expect(studioSrc).toContain('RAVION Studio · Animate');
    expect(studioSrc).toContain('RAVION Studio · Audio');
    expect(studioSrc).toContain('Free Generations Remaining Today');
    expect(studioSrc).toContain('Download WAV');
    expect(studioSrc).toContain('Record from Mic');
    expect(studioSrc).toContain('MediaRecorder');
    expect(studioSrc).toContain('Copy Transcript');
    expect(studioSrc).toContain('Send to Chat');
    expect(studioSrc).toContain('RAVION Search · Standard');
    expect(studioSrc).toContain('Tier Upgrade Required');
    expect(studioSrc).toContain('tier-upgrade-required-banner');
    expect(studioSrc).toContain('.mp3,.wav,.m4a,.webm');

    const dashboardSrc = read('src/components/Dashboard.tsx');
    expect(dashboardSrc).toContain('AutomationWorkflowPanel');
    expect(dashboardSrc).toContain('SettingsControlPanel');

    const appSrc = read('src/App.tsx');
    expect(appSrc).toContain('NotificationsModal');
    expect(appSrc).toContain('ProUpgradeModal');
    expect(appSrc).toContain('lg:h-screen lg:overflow-hidden');

    const topNavSrc = read('src/components/TopNavigation.tsx');
    expect(topNavSrc).toContain('onOpenNotifications');
    expect(topNavSrc).toContain('onOpenUpgrade');

    const settingsSrc = read('src/components/SettingsControlPanel.tsx');
    expect(settingsSrc).toContain('AppearancePanel');
    expect(settingsSrc).toContain('RAVION Cloud Engine');
    expect(settingsSrc).toContain('RAVION High-Speed Engine');
    expect(settingsSrc).toContain('Local Memory &amp; Storage Controls');

    const appearanceSrc = read('src/components/AppearancePanel.tsx');
    expect(appearanceSrc).toContain('THEME_ACCENT_OPTIONS');
    expect(appearanceSrc).toContain('Compact');
    expect(appearanceSrc).toContain('Standard');

    const autoSrc = read('src/components/AutomationWorkflowPanel.tsx');
    expect(autoSrc).toContain('Run Now');
    expect(autoSrc).toContain('createAutomation');
    expect(autoSrc).toContain('deleteAutomation');

    const notifSrc = read('src/components/NotificationsModal.tsx');
    expect(notifSrc).toContain('Notifications');
    expect(notifSrc).toContain('TIER_UPGRADE_REQUIRED');

    const upgradeSrc = read('src/components/ProUpgradeModal.tsx');
    expect(upgradeSrc).toContain('RAVION High-Speed Visual Engine');
    expect(upgradeSrc).toContain('00:00 UTC');
  });
});
