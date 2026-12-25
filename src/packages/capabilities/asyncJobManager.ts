/**
 * REVION Asynchronous Job Manager
 * 
 * Manages long-running media generation lifecycles (Video, Image Animation, Music).
 * Provides non-blocking job creation, progressive updates, honest failure handling,
 * and cancellation tokens.
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import { AsyncJob, AsyncJobStatus, ClientVideoRenderRecipe, MediaAsset } from './types.ts';
import type { IAsyncJobRepository } from '../storage/types.ts';

export class AsyncJobManager {
  private jobs: Map<string, AsyncJob<MediaAsset>> = new Map();
  private cancellationTokens: Set<string> = new Set();
  private repository?: IAsyncJobRepository;

  setRepository(repo?: IAsyncJobRepository): void {
    this.repository = repo;
  }

  private persistJob(job: AsyncJob<MediaAsset>): void {
    this.jobs.set(job.jobId, job);
    if (this.repository) {
      this.repository.saveJob(job);
    }
  }

  private loadJob(jobId: string): AsyncJob<MediaAsset> | undefined {
    const cached = this.jobs.get(jobId);
    if (cached) return cached;
    if (this.repository) {
      const fromDb = this.repository.getJob(jobId);
      if (fromDb) {
        this.jobs.set(jobId, fromDb);
        return fromDb;
      }
    }
    return undefined;
  }

  createJob(params: {
    capabilityId: string;
    tenantId: string;
    userId: string;
    workspaceId: string;
    providerId: string;
    modelOrService: string;
    inputPayload: Record<string, unknown>;
    isSimulated: boolean;
  }): AsyncJob<MediaAsset> {
    const jobId = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();

    const job: AsyncJob<MediaAsset> = {
      jobId,
      capabilityId: params.capabilityId,
      status: 'QUEUED',
      progressPercent: 0,
      currentStage: 'Job queued for scheduler',
      createdAt: now,
      updatedAt: now,
      tenantId: params.tenantId,
      userId: params.userId,
      workspaceId: params.workspaceId,
      providerId: params.providerId,
      modelOrService: params.modelOrService,
      inputPayload: params.inputPayload,
      isSimulated: params.isSimulated,
    };

    this.persistJob(job);

    platformEventBus.publish('capability.job.created', {
      jobId,
      capabilityId: params.capabilityId,
      status: 'QUEUED',
    });

    return job;
  }

  updateProgress(
    jobId: string,
    progressPercent: number,
    currentStage: string,
    status: AsyncJobStatus = 'PROCESSING'
  ): AsyncJob<MediaAsset> | undefined {
    const job = this.loadJob(jobId);
    if (!job) return undefined;

    if (this.cancellationTokens.has(jobId) || job.status === 'CANCELLED') {
      job.status = 'CANCELLED';
      job.currentStage = 'Job cancelled by user request';
      job.updatedAt = Date.now();
      this.persistJob(job);
      platformEventBus.publish('capability.job.cancelled', { jobId });
      return job;
    }

    if (
      job.status === 'COMPLETED' ||
      job.status === 'FAILED' ||
      job.status === 'TIER_UPGRADE_REQUIRED'
    ) {
      return job;
    }

    job.status = status;
    job.progressPercent = Math.min(100, Math.max(0, progressPercent));
    job.currentStage = currentStage;
    job.updatedAt = Date.now();
    this.persistJob(job);

    platformEventBus.publish('capability.job.progress', {
      jobId,
      progressPercent: job.progressPercent,
      currentStage,
      status,
    });

    return job;
  }

  completeJob(jobId: string, resultAsset: MediaAsset): AsyncJob<MediaAsset> | undefined {
    const job = this.loadJob(jobId);
    if (!job) return undefined;

    job.status = 'COMPLETED';
    job.progressPercent = 100;
    job.currentStage = 'Asset generated and verified';
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
    job.resultAsset = resultAsset;
    job.requiresClientRender = false;
    job.clientRenderRecipe = undefined;
    job.error = undefined;
    this.persistJob(job);

    platformEventBus.publish('capability.job.completed', {
      jobId,
      assetId: resultAsset.assetId,
    });

    return job;
  }

  markClientRenderRequired(
    jobId: string,
    recipe: ClientVideoRenderRecipe,
    reason = 'Server ffmpeg unavailable; rendering WebM directly in browser via Canvas + MediaRecorder.',
    errorCode = 'FFMPEG_UNAVAILABLE'
  ): AsyncJob<MediaAsset> | undefined {
    const job = this.loadJob(jobId);
    if (!job) return undefined;
    if (this.cancellationTokens.has(jobId) || job.status === 'CANCELLED') {
      return job;
    }

    job.status = 'CLIENT_RENDER_REQUIRED';
    job.progressPercent = 82;
    job.currentStage = reason;
    job.providerId = 'ravion_free_studio';
    job.modelOrService = recipe.modelOrService;
    job.requiresClientRender = true;
    job.clientRenderRecipe = recipe;
    job.error = {
      code: errorCode,
      message: reason,
      retryable: true,
    };
    job.updatedAt = Date.now();
    this.persistJob(job);

    platformEventBus.publish('capability.job.client_render_required', {
      jobId,
      engine: recipe.engine,
      keyframeCount: recipe.keyframes.length,
      requiresClientRender: true,
      errorCode,
    });

    return job;
  }

  failJob(
    jobId: string,
    error: { code: string; message: string; retryable: boolean }
  ): AsyncJob<MediaAsset> | undefined {
    const job = this.loadJob(jobId);
    if (!job) return undefined;
    if (this.cancellationTokens.has(jobId) || job.status === 'CANCELLED') {
      return job;
    }

    const cleanMessage = (error.message || 'Async generation failed').trim();
    const normalizedError = {
      code: (error.code || 'MULTIMODAL_ERROR').trim(),
      message: cleanMessage,
      retryable: Boolean(error.retryable),
    };

    job.status = 'FAILED';
    job.error = normalizedError;
    job.currentStage = `Generation halted: ${cleanMessage}`;
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
    this.persistJob(job);

    platformEventBus.publish('capability.job.failed', {
      jobId,
      error: normalizedError,
    });

    return job;
  }

  markTierUpgradeRequired(
    jobId: string,
    error: { code: string; message: string; retryable: boolean }
  ): AsyncJob<MediaAsset> | undefined {
    const job = this.loadJob(jobId);
    if (!job) return undefined;
    if (this.cancellationTokens.has(jobId) || job.status === 'CANCELLED') {
      return job;
    }

    const cleanMessage = (
      error.message ||
      'Free-tier quota is 0 for this model. Enable pay-as-you-go billing or upgrade your plan to run this capability.'
    ).trim();
    const normalizedError = {
      code: (error.code || 'TIER_UPGRADE_REQUIRED').trim(),
      message: cleanMessage,
      retryable: false,
    };

    job.status = 'TIER_UPGRADE_REQUIRED';
    job.error = normalizedError;
    job.currentStage = 'Tier Upgrade Required — Free-tier quota is 0 for this model';
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
    this.persistJob(job);

    platformEventBus.publish('capability.job.tier_upgrade_required', {
      jobId,
      error: normalizedError,
    });

    return job;
  }

  cancelJob(jobId: string): boolean {
    const job = this.loadJob(jobId);
    if (!job) return false;

    if (
      job.status === 'COMPLETED' ||
      job.status === 'FAILED' ||
      job.status === 'TIER_UPGRADE_REQUIRED'
    ) {
      return false; // Cannot cancel finished job
    }

    this.cancellationTokens.add(jobId);
    job.status = 'CANCELLED';
    job.currentStage = 'Cancelled by user request';
    job.updatedAt = Date.now();
    this.persistJob(job);

    platformEventBus.publish('capability.job.cancelled', { jobId });
    return true;
  }

  isCancelled(jobId: string): boolean {
    if (this.cancellationTokens.has(jobId)) return true;
    const job = this.loadJob(jobId);
    return job?.status === 'CANCELLED';
  }

  getJob(jobId: string): AsyncJob<MediaAsset> | undefined {
    if (this.repository) {
      return this.repository.getJob(jobId);
    }
    return this.jobs.get(jobId);
  }

  listJobs(filter: { tenantId?: string; workspaceId?: string; userId?: string }): AsyncJob<MediaAsset>[] {
    if (this.repository) {
      return this.repository.listJobs(filter);
    }
    return Array.from(this.jobs.values())
      .filter((j) => {
        if (filter.tenantId && j.tenantId !== filter.tenantId) return false;
        if (filter.workspaceId && j.workspaceId !== filter.workspaceId) return false;
        if (filter.userId && j.userId !== filter.userId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }
}

export const asyncJobManager = new AsyncJobManager();
