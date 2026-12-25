import { describe, it, expect } from 'vitest';
import { capabilityManager } from '../src/packages/capabilities/capabilityManager.ts';
import { capabilityGovernance } from '../src/packages/capabilities/governance.ts';
import { asyncJobManager } from '../src/packages/capabilities/asyncJobManager.ts';
import { mediaAssetStore } from '../src/packages/capabilities/mediaStore.ts';
import { ScopedMemoryIdentity } from '../src/packages/memory/conversationStore.ts';
import { mockImageGenerationAdapter } from '../src/packages/capabilities/adapters/mockMultimodalAdapter.ts';
import { googleMultimodalAdapter } from '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts';

import { getCloudflareWorkersAiCredentials } from '../src/server/config.ts';

describe('RAVION Multimodal Capabilities Layer (Phase 3)', () => {
  const testIdentity: ScopedMemoryIdentity = {
    tenantId: 'tenant_alpha',
    userId: 'user_dev',
    workspaceId: 'ws_multimodal',
    sessionId: 'session_test_01',
  };

  it('registers all 8 required multimodal capability descriptors behind normalized contracts', () => {
    const list = capabilityManager.listCapabilities();
    const ids = list.map((c) => c.id);

    expect(ids).toContain('media.image.generate');
    expect(ids).toContain('media.image.edit');
    expect(ids).toContain('media.video.generate');
    expect(ids).toContain('media.image.animate');
    expect(ids).toContain('media.music.generate');
    expect(ids).toContain('voice.conversation');
    expect(ids).toContain('audio.transcribe');
    expect(ids).toContain('network.search');
    expect(list.length).toBe(8);

    // Ensure deterministic MockMultimodalAdapter is explicitly identified as an Emulator / Dev provider
    expect(mockImageGenerationAdapter.name).toContain('Emulator');

    // Ensure runtime capability state truthfully reflects verified environment state
    const hasCloudflare = Boolean(getCloudflareWorkersAiCredentials());
    if (googleMultimodalAdapter.isAvailable()) {
      expect(list[0].status).toBe('CONFIGURED');
      expect(list[0].activeProvider).toContain('Google Multimodal Adapter');
      expect(list[0].isSimulated).toBe(false);
    } else if (hasCloudflare) {
      expect(list[0].status).toBe('CONFIGURED');
      expect(list[0].activeProvider).toContain('Cloudflare Workers AI');
      expect(list[0].isSimulated).toBe(false);
    } else {
      expect(list[0].status).toBe('EMULATED');
      expect(list[0].activeProvider).toContain('MockMultimodalAdapter');
      expect(list[0].isSimulated).toBe(true);
    }
  });

  // 1. IMAGE GENERATION
  it('executes image generation request and produces normalized media asset', async () => {
    const asset = await capabilityManager.generateImage({
      prompt: 'Cybernetic orbital ring around gas giant',
      aspectRatio: '16:9',
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      preferRealProvider: false, // deterministic emulator for test
    });

    expect(asset.assetId).toBeTruthy();
    expect(asset.type).toBe('IMAGE');
    expect(asset.dimensions?.aspectRatio).toBe('16:9');
    expect(asset.storageLocation).toContain('data:image/');
    expect(asset.permissions).toBe('READ_WRITE');
    expect(asset.ownerId).toBe(testIdentity.userId);

    // Verify persisted into MediaAssetStore
    const retrieved = mediaAssetStore.getAsset(asset.assetId, testIdentity.tenantId, testIdentity.workspaceId);
    expect(retrieved).toBeDefined();
    expect(retrieved?.assetId).toBe(asset.assetId);
  });

  // 2. IMAGE EDITING
  it('executes image editing preserving original asset without destructive mutation', async () => {
    const originalAsset = await capabilityManager.generateImage({
      prompt: 'Original landscape background',
      aspectRatio: '1:1',
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      preferRealProvider: false,
    });

    const derivativeAsset = await capabilityManager.editImage({
      sourceAssetId: originalAsset.assetId,
      instructions: 'Add holographic waypoint marker at center',
      preserveOriginal: true,
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      preferRealProvider: false,
    });

    expect(derivativeAsset.assetId).not.toBe(originalAsset.assetId);
    expect(derivativeAsset.metadata.sourceAssetId).toBe(originalAsset.assetId);
    expect(derivativeAsset.metadata.preservedOriginal).toBe(true);

    // Original must still exist unchanged
    const originalAfter = mediaAssetStore.getAsset(originalAsset.assetId);
    expect(originalAfter).toBeDefined();
    expect(originalAfter?.title).toContain('Original landscape');
  });

  // 3. VIDEO GENERATION
  it('manages video generation through asynchronous job lifecycle (QUEUED -> PROCESSING -> COMPLETED)', async () => {
    const job = await capabilityManager.createVideoJob(
      {
        prompt: 'Fluid gravitational wave propagation across hypercube',
        aspectRatio: '16:9',
        tenantId: testIdentity.tenantId,
        userId: testIdentity.userId,
        workspaceId: testIdentity.workspaceId,
        preferRealProvider: false,
      },
      true // user confirmed
    );

    expect(job.jobId).toBeTruthy();
    expect(['QUEUED', 'PROCESSING']).toContain(job.status);
    expect(job.capabilityId).toBe('media.video.generate');

    // Wait for deterministic emulator to complete
    await new Promise((r) => setTimeout(r, 1800));

    const updatedJob = asyncJobManager.getJob(job.jobId);
    expect(updatedJob?.status).toBe('COMPLETED');
    expect(updatedJob?.progressPercent).toBe(100);
    expect(updatedJob?.resultAsset).toBeDefined();
    expect(updatedJob?.resultAsset?.type).toBe('VIDEO');
  }, 10000);

  // 4. IMAGE ANIMATION
  it('manages image animation job lifecycle from starting frame', async () => {
    const job = await capabilityManager.createAnimationJob(
      {
        animationInstruction: 'Slow camera pan with particle drift',
        sourceImageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        tenantId: testIdentity.tenantId,
        userId: testIdentity.userId,
        workspaceId: testIdentity.workspaceId,
        preferRealProvider: false,
      },
      true
    );

    expect(job.jobId).toBeTruthy();
    expect(job.capabilityId).toBe('media.image.animate');

    await new Promise((r) => setTimeout(r, 1600));

    const updatedJob = asyncJobManager.getJob(job.jobId);
    expect(updatedJob?.status).toBe('COMPLETED');
    expect(updatedJob?.resultAsset?.type).toBe('VIDEO');
  }, 10000);

  // 5. MUSIC GENERATION
  it('creates music generation job producing audio asset', async () => {
    const job = await capabilityManager.createMusicJob(
      {
        description: 'Ambient synthesizer soundscape with crystal overtones',
        genreOrMood: 'Space Ambient',
        durationSeconds: 30,
        tenantId: testIdentity.tenantId,
        userId: testIdentity.userId,
        workspaceId: testIdentity.workspaceId,
        preferRealProvider: false,
      },
      true
    );

    expect(job.capabilityId).toBe('media.music.generate');

    await new Promise((r) => setTimeout(r, 1500));

    const updatedJob = asyncJobManager.getJob(job.jobId);
    expect(updatedJob?.status).toBe('COMPLETED');
    expect(updatedJob?.resultAsset?.type).toBe('MUSIC');
    expect(updatedJob?.resultAsset?.mimeType).toBe('audio/wav');
  }, 10000);

  // 6. VOICE CONVERSATIONS
  it('processes voice turn returning speech output and VION state transition', async () => {
    const response = await capabilityManager.processVoiceTurn({
      textInput: 'Report system telemetry status',
      voiceName: 'Kore',
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      sessionId: testIdentity.sessionId,
      preferRealProvider: false,
    });

    expect(response.responseText).toBeTruthy();
    expect(response.vionStateReaction).toBe('SPEAKING');
    expect(response.audioMimeType).toBe('audio/wav');
  });

  // 7. AUDIO TRANSCRIPTION
  it('transcribes audio input to normalized structured transcript', async () => {
    const transcript = await capabilityManager.transcribeAudio({
      audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
      audioMimeType: 'audio/wav',
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      preferRealProvider: false,
    });

    expect(transcript.transcriptId).toBeTruthy();
    expect(transcript.text).toBeTruthy();
    expect(transcript.detectedLanguage).toBe('en-US');
    expect(transcript.confidenceScore).toBeGreaterThan(0.9);
  });

  // 8. WEB SEARCH / REAL-TIME INFORMATION
  it('retrieves and sanitizes external web search results without overriding core policies', async () => {
    const results = await capabilityManager.searchWeb({
      query: 'Optical quantum computing lattice stability',
      tenantId: testIdentity.tenantId,
      userId: testIdentity.userId,
      workspaceId: testIdentity.workspaceId,
      preferRealProvider: false,
    });

    expect(results.query).toBe('Optical quantum computing lattice stability');
    expect(results.totalFound).toBeGreaterThan(0);
    expect(results.results[0].title).toBeTruthy();
    expect(results.results[0].sourceDomain).toBeTruthy();
    expect(results.sanitizationStatus).toBe('SANITIZED_EXTERNAL_UNTRUSTED');
  });

  // Governance & Cost Control Test
  it('governance layer blocks expensive operations without user authorization', async () => {
    await expect(
      capabilityManager.createVideoJob(
        {
          prompt: 'Costly unapproved video generation',
          tenantId: testIdentity.tenantId,
          userId: testIdentity.userId,
          workspaceId: testIdentity.workspaceId,
          preferRealProvider: false,
        },
        false // user NOT confirmed
      )
    ).rejects.toThrow(/User authorization required/);
  });

  // Asynchronous Job Cancellation Test
  it('cancels active asynchronous job upon user request', async () => {
    const job = await capabilityManager.createVideoJob(
      {
        prompt: 'Video to be cancelled immediately',
        tenantId: testIdentity.tenantId,
        userId: testIdentity.userId,
        workspaceId: testIdentity.workspaceId,
        preferRealProvider: false,
      },
      true
    );

    const cancelled = await capabilityManager.getCapabilityDescriptor('media.video.generate');
    const didCancel = asyncJobManager.cancelJob(job.jobId);
    expect(didCancel).toBe(true);

    const jobAfter = asyncJobManager.getJob(job.jobId);
    expect(jobAfter?.status).toBe('CANCELLED');
  });
});
