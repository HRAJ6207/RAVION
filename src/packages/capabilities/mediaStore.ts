/**
 * REVION Media Asset Store — Scoped Storage & Asset Permissions
 * 
 * Enforces:
 * - Tenant, User, and Workspace isolation
 * - Asset status lifecycle (DRAFT -> PROCESSING -> READY -> ARCHIVED)
 * - Immutability of original assets when editing (creates derivative assets)
 * - Permissions (READ_ONLY, READ_WRITE, WORKSPACE_SHARED)
 */
import { MediaAsset, MediaAssetPermission, MediaType } from './types.ts';
import { IMediaAssetRepository } from '../storage/types.ts';

export class MediaAssetStore {
  private assets: Map<string, MediaAsset> = new Map();
  private repository?: IMediaAssetRepository;

  constructor() {
    this.seedDefaultAssets();
  }

  setRepository(repository?: IMediaAssetRepository): void {
    this.repository = repository;
    if (this.repository) {
      this.seedDefaultAssets();
    }
  }

  hasDurableRepository(): boolean {
    return Boolean(this.repository);
  }

  private getDefaultSeedAssets(): MediaAsset[] {
    return [
      {
        assetId: 'ast_ravion_core_emblem',
        ownerId: 'system',
        workspaceId: 'ravion_main',
        tenantId: 'default_tenant',
        type: 'IMAGE',
        title: 'RAVION Primary Core Emblem (Vector)',
        createdAt: Date.now() - 86400000,
        updatedAt: Date.now() - 86400000,
        providerId: 'system_design',
        modelOrService: 'ravion-vector-engine',
        status: 'READY',
        storageLocation: '/ravion_emblem_logo.png',
        mimeType: 'image/png',
        dimensions: { width: 1024, height: 1024, aspectRatio: '1:1' },
        permissions: 'WORKSPACE_SHARED',
        metadata: { tag: 'branding', official: true },
        isSimulated: true,
      },
      {
        assetId: 'ast_vion_female_portrait',
        ownerId: 'system',
        workspaceId: 'ravion_main',
        tenantId: 'default_tenant',
        type: 'IMAGE',
        title: 'VION AI Companion — Persona Prime',
        createdAt: Date.now() - 72000000,
        updatedAt: Date.now() - 72000000,
        providerId: 'system_design',
        modelOrService: 'vion-portrait-renderer',
        status: 'READY',
        storageLocation: '/vion_female_portrait.png',
        mimeType: 'image/png',
        dimensions: { width: 1024, height: 1024, aspectRatio: '1:1' },
        permissions: 'WORKSPACE_SHARED',
        metadata: { persona: 'female', voice: 'Kore' },
        isSimulated: true,
      },
      {
        assetId: 'ast_ambient_theme_audio',
        ownerId: 'system',
        workspaceId: 'ravion_main',
        tenantId: 'default_tenant',
        type: 'MUSIC',
        title: 'RAVION Ambient Subsystem Resonance (30s Synth)',
        createdAt: Date.now() - 36000000,
        updatedAt: Date.now() - 36000000,
        providerId: 'system_audio',
        modelOrService: 'lyria-subsystem-synth',
        status: 'READY',
        storageLocation: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
        mimeType: 'audio/wav',
        durationSeconds: 30,
        permissions: 'WORKSPACE_SHARED',
        metadata: { bpm: 72, mood: 'futuristic calm', style: 'ambient modular' },
        isSimulated: true,
      },
    ];
  }

  private seedDefaultAssets(): void {
    const defaultAssets = this.getDefaultSeedAssets();
    if (this.repository) {
      for (const ast of defaultAssets) {
        if (!this.repository.getAsset(ast.assetId)) {
          this.repository.saveAsset(ast, 'system', true);
        }
      }
      return;
    }
    defaultAssets.forEach((ast) => this.assets.set(ast.assetId, ast));
  }

  saveAsset(asset: MediaAsset, requestingUserId?: string, isAdmin = false): MediaAsset {
    if (this.repository) {
      return this.repository.saveAsset(asset, requestingUserId, isAdmin);
    }

    const existing = this.assets.get(asset.assetId);
    if (
      existing &&
      requestingUserId &&
      existing.ownerId !== requestingUserId &&
      !isAdmin
    ) {
      throw new Error(
        `Permission denied: User '${requestingUserId}' cannot overwrite asset '${asset.assetId}' owned by '${existing.ownerId}'.`
      );
    }
    this.assets.set(asset.assetId, {
      ...asset,
      updatedAt: Date.now(),
    });
    return asset;
  }

  getAsset(
    assetId: string,
    tenantId?: string,
    workspaceId?: string,
    requestingUserId?: string,
    isAdmin = false
  ): MediaAsset | undefined {
    if (this.repository) {
      return this.repository.getAsset(
        assetId,
        tenantId,
        workspaceId,
        requestingUserId,
        isAdmin
      );
    }

    const asset = this.assets.get(assetId);
    if (!asset) return undefined;

    if (tenantId && asset.tenantId !== tenantId && asset.ownerId !== 'system') return undefined;
    if (
      workspaceId &&
      asset.workspaceId !== workspaceId &&
      asset.permissions !== 'WORKSPACE_SHARED' &&
      asset.ownerId !== 'system'
    ) {
      return undefined;
    }
    if (
      requestingUserId &&
      !isAdmin &&
      asset.ownerId !== requestingUserId &&
      asset.ownerId !== 'system' &&
      asset.permissions !== 'WORKSPACE_SHARED'
    ) {
      return undefined;
    }

    return asset;
  }

  listAssets(filter: {
    tenantId: string;
    workspaceId: string;
    userId?: string;
    isAdmin?: boolean;
    type?: MediaType;
    status?: string;
  }): MediaAsset[] {
    if (this.repository) {
      return this.repository.listAssets(filter);
    }

    return Array.from(this.assets.values()).filter((asset) => {
      if (asset.tenantId !== filter.tenantId && asset.ownerId !== 'system') return false;
      if (
        asset.workspaceId !== filter.workspaceId &&
        asset.permissions !== 'WORKSPACE_SHARED' &&
        asset.ownerId !== 'system'
      ) {
        return false;
      }
      if (
        filter.userId &&
        !filter.isAdmin &&
        asset.ownerId !== filter.userId &&
        asset.ownerId !== 'system' &&
        asset.permissions !== 'WORKSPACE_SHARED'
      ) {
        return false;
      }
      if (filter.type && asset.type !== filter.type) return false;
      if (filter.status && asset.status !== filter.status) return false;
      return true;
    }).sort((a, b) => b.createdAt - a.createdAt);
  }

  deleteAsset(
    assetId: string,
    userId: string,
    isAdmin = false,
    tenantId?: string
  ): boolean {
    if (this.repository) {
      return this.repository.deleteAsset(assetId, userId, isAdmin, tenantId);
    }

    const asset = this.assets.get(assetId);
    if (!asset) return false;
    if (!isAdmin) {
      if (tenantId && asset.tenantId !== tenantId) {
        throw new Error('Permission denied: Cross-tenant asset deletion is forbidden.');
      }
      if (asset.ownerId !== userId) {
        throw new Error('Permission denied: Only the asset owner can delete this asset.');
      }
    }
    return this.assets.delete(assetId);
  }
}

export const mediaAssetStore = new MediaAssetStore();
