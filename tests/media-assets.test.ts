import { describe, it, expect } from 'vitest';
import { mediaAssetStore } from '../src/packages/capabilities/mediaStore.ts';
import { MediaAsset } from '../src/packages/capabilities/types.ts';

describe('RAVION Media Asset Vault & Workspace Isolation', () => {
  it('stores and retrieves media assets scoped by workspace and tenant', () => {
    const asset1: MediaAsset = {
      assetId: 'ast_tenant_a_01',
      ownerId: 'user_a',
      workspaceId: 'workspace_alpha',
      tenantId: 'tenant_alpha',
      type: 'IMAGE',
      title: 'Tenant Alpha Diagram',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: 'mock_simulated',
      modelOrService: 'test-model',
      status: 'READY',
      storageLocation: 'data:image/png;base64,sample',
      mimeType: 'image/png',
      permissions: 'READ_ONLY',
      metadata: {},
      isSimulated: true,
    };

    mediaAssetStore.saveAsset(asset1);

    // Retrieve within correct tenant and workspace
    const found = mediaAssetStore.getAsset('ast_tenant_a_01', 'tenant_alpha', 'workspace_alpha');
    expect(found).toBeDefined();
    expect(found?.title).toBe('Tenant Alpha Diagram');

    // Retrieve from different tenant should be blocked
    const foreignTenant = mediaAssetStore.getAsset('ast_tenant_a_01', 'tenant_beta', 'workspace_alpha');
    expect(foreignTenant).toBeUndefined();

    // Listing assets for tenant_alpha includes asset1
    const listAlpha = mediaAssetStore.listAssets({ tenantId: 'tenant_alpha', workspaceId: 'workspace_alpha' });
    expect(listAlpha.some((a) => a.assetId === 'ast_tenant_a_01')).toBe(true);
  });

  it('enforces deletion permissions: non-owners cannot delete assets', () => {
    const asset2: MediaAsset = {
      assetId: 'ast_protected_02',
      ownerId: 'user_alice',
      workspaceId: 'workspace_shared',
      tenantId: 'tenant_alpha',
      type: 'VIDEO',
      title: 'Protected Alice Video',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: 'mock_simulated',
      modelOrService: 'test-model',
      status: 'READY',
      storageLocation: 'data:video/mp4;base64,sample',
      mimeType: 'video/mp4',
      permissions: 'READ_WRITE',
      metadata: {},
      isSimulated: true,
    };

    mediaAssetStore.saveAsset(asset2);

    // Bob trying to delete Alice's asset throws error
    expect(() => {
      mediaAssetStore.deleteAsset('ast_protected_02', 'user_bob');
    }).toThrow(/Permission denied/);

    // Alice deleting her own asset succeeds
    const deleted = mediaAssetStore.deleteAsset('ast_protected_02', 'user_alice');
    expect(deleted).toBe(true);
  });
});
