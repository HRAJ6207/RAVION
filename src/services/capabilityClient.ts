/**
 * REVION Client Capability & Media Service
 * 
 * Provides client interfaces to invoke governed capabilities,
 * poll asynchronous jobs, retrieve vaulted media assets, and
 * initiate bidirectional voice sessions.
 */
import { CapabilityRegistryInfo } from '../packages/capabilities/capabilityManager.ts';
import { AsyncJob, MediaAsset, MediaType } from '../packages/capabilities/types.ts';
import { FreeMediaQuotaSummary } from '../packages/storage/types.ts';
import { ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';

export class CapabilityClient {
  private getRequestHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return authProvider.getAuthHeaders(extra);
  }

  private resolveIdentity(identity: ScopedMemoryIdentity): ScopedMemoryIdentity {
    const activeUser = authProvider.getCurrentUser();
    return {
      ...identity,
      userId: activeUser?.id || identity.userId,
    };
  }

  async getCapabilities(): Promise<CapabilityRegistryInfo[]> {
    try {
      const res = await fetch('/api/capabilities', {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return data.capabilities || [];
    } catch {
      return [];
    }
  }

  async getFreeMediaQuota(): Promise<FreeMediaQuotaSummary | null> {
    try {
      const res = await fetch('/api/capabilities/free-quota', {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) {
        authProvider.handleUnauthorizedResponse();
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json();
      return (data.quota as FreeMediaQuotaSummary) || null;
    } catch {
      return null;
    }
  }

  async invokeCapability<TResult = unknown>(
    capabilityId: string,
    payload: Record<string, unknown>,
    identity: ScopedMemoryIdentity,
    userConfirmed = false
  ): Promise<{ success: boolean; result?: TResult; error?: string; code?: string }> {
    const scopedIdentity = this.resolveIdentity(identity);
    try {
      const res = await fetch('/api/capabilities/invoke', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          capabilityId,
          payload,
          identity: scopedIdentity,
          userConfirmed,
        }),
      });

      if (res.status === 401) {
        authProvider.handleUnauthorizedResponse();
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data.error || `Request failed (HTTP ${res.status})`,
          code: data.code,
        };
      }
      return { success: true, result: data.result as TResult };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  async getJobs(identity: ScopedMemoryIdentity): Promise<AsyncJob<MediaAsset>[]> {
    const scopedIdentity = this.resolveIdentity(identity);
    try {
      const params = new URLSearchParams({
        tenantId: scopedIdentity.tenantId,
        workspaceId: scopedIdentity.workspaceId,
      });
      const res = await fetch(`/api/jobs?${params.toString()}`, {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      if (!res.ok) return [];
      const data = await res.json();
      return data.jobs || [];
    } catch {
      return [];
    }
  }

  async getJob(jobId: string): Promise<AsyncJob<MediaAsset> | null> {
    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      if (!res.ok) return null;
      const data = await res.json();
      return data.job || null;
    } catch {
      return null;
    }
  }

  async cancelJob(jobId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      return res.ok;
    } catch {
      return false;
    }
  }

  async completeClientRenderJob(
    jobId: string,
    payload: {
      videoDataUrl: string;
      mimeType: string;
      durationSeconds?: number;
      fileSizeBytes?: number;
    }
  ): Promise<{ success: boolean; job?: AsyncJob<MediaAsset>; asset?: MediaAsset; error?: string }> {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/complete-client-render`, {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data.error || `Could not attach browser-rendered video (HTTP ${res.status}).`,
        };
      }
      return {
        success: true,
        job: data.job as AsyncJob<MediaAsset>,
        asset: data.asset as MediaAsset,
      };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  async getMediaAssets(
    identity: ScopedMemoryIdentity,
    type?: MediaType
  ): Promise<MediaAsset[]> {
    const scopedIdentity = this.resolveIdentity(identity);
    try {
      const params = new URLSearchParams({
        tenantId: scopedIdentity.tenantId,
        workspaceId: scopedIdentity.workspaceId,
      });
      if (type) params.set('type', type);
      const res = await fetch(`/api/media?${params.toString()}`, {
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      if (!res.ok) return [];
      const data = await res.json();
      return data.assets || [];
    } catch {
      return [];
    }
  }

  async saveMediaAsset(
    asset: MediaAsset,
    identity: ScopedMemoryIdentity
  ): Promise<{ success: boolean; asset?: MediaAsset; error?: string }> {
    const scopedIdentity = this.resolveIdentity(identity);
    try {
      const res = await fetch('/api/media', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...asset,
          ownerId: scopedIdentity.userId,
          tenantId: scopedIdentity.tenantId,
          workspaceId: scopedIdentity.workspaceId,
        }),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: data.error || `HTTP ${res.status}` };
      }
      return { success: true, asset: data.asset as MediaAsset };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  async deleteMediaAsset(
    assetId: string
  ): Promise<{ success: boolean; error?: string }> {
    const trimmedId = (assetId || '').trim();
    if (!trimmedId) {
      return { success: false, error: 'Asset ID is required.' };
    }
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(trimmedId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: this.getRequestHeaders(),
      });
      if (res.status === 401) authProvider.handleUnauthorizedResponse();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data.error || `Failed to delete asset (HTTP ${res.status}).`,
        };
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}

export const capabilityClient = new CapabilityClient();
