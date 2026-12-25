import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { googleMultimodalAdapter, FREE_GROUNDED_SEARCH_MODEL } from '../src/packages/capabilities/adapters/googleMultimodalAdapter.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Settings & Home Declutter, Local Engine Calm State, and Error Fixes', () => {
  it('streams LocalRuntimeModal into a calm Not Connected (Using RAVION Cloud) state without startup auto-fetch or third-party model/VPN guides', () => {
    const localSrc = read('src/components/LocalRuntimeModal.tsx');

    expect(localSrc).toContain('Not Connected (Using RAVION Cloud)');
    expect(localSrc).toContain('Enable Local Engine');
    expect(localSrc).toContain('Test Connection');
    expect(localSrc).toContain('if (!isOpen || !isLocalEngineEnabled) return;');

    // No verbose setup tabs or third-party model / VPN names leaked in UI
    for (const forbidden of [
      'Phone-to-Laptop Setup',
      'Tailscale',
      'WireGuard',
      'Llama',
      'Qwen',
      'Mistral',
      'DeepSeek',
      'Phi ',
      'LOCAL_HOST_UNREACHABLE',
      'ssh -N -R',
    ]) {
      expect(localSrc).not.toContain(forbidden);
    }
  });

  it('keeps SettingsControlPanel clean and user-friendly while clearing legacy revion_opt_in_* keys', () => {
    const settingsSrc = read('src/components/SettingsControlPanel.tsx');

    expect(settingsSrc).toContain('Account &amp; Profile');
    expect(settingsSrc).toContain('Appearance &amp; Companion');
    expect(settingsSrc).toContain('Local Engine');
    expect(settingsSrc).toContain('About');
    expect(settingsSrc).toContain('Export Backup');
    expect(settingsSrc).toContain('Clear Local Cache');
    expect(settingsSrc).toContain("key.startsWith('revion_opt_in_')");
    expect(settingsSrc).toContain('isLocalEngineEnabled={selectedProvider === \'ollama\'}');

    expect(settingsSrc).not.toContain('Inspect Memory Fabric');
    expect(settingsSrc).not.toContain('Tailscale');
    expect(settingsSrc).not.toContain('Download SQLite Backup');
  });

  it('keeps Landing, Onboarding, Legal, TopNavigation, and Dashboard free of Tailscale/clutter regressions', () => {
    expect(read('src/components/auth/OnboardingModal.tsx')).not.toContain('Tailscale');
    expect(read('src/components/LegalModals.tsx')).not.toContain('Tailscale');
    expect(read('src/components/LandingPage.tsx')).not.toContain('Tailscale');

    const dashboardSrc = read('src/components/Dashboard.tsx');
    expect(dashboardSrc).toContain('Export Backup');
    expect(dashboardSrc).not.toContain('N/A (Browser Mode)');
    expect(dashboardSrc).not.toContain('buildSparklinePath');

    const topNavSrc = read('src/components/TopNavigation.tsx');
    expect(topNavSrc).toContain("selectedProvider === 'gemini' && geminiConfigured");
  });

  it('prevents unauthorized /test/connection Firestore probes and handles WS 4403 cleanly', () => {
    const firebaseSrc = read('src/firebase.ts');
    expect(firebaseSrc).not.toContain("doc(db, 'test', 'connection')");
    expect(firebaseSrc).toContain("doc(db, 'users', activeUid)");

    const liveVoiceSrc = read('src/services/liveVoiceClient.ts');
    expect(liveVoiceSrc).toContain('event.code === 4403');
    expect(liveVoiceSrc).toContain("'EMAIL_NOT_VERIFIED'");
  });

  it('retries grounded googleSearch on active models when FREE_GROUNDED_SEARCH_MODEL returns 404', async () => {
    const calls: Array<{ model: string; hasTools: boolean }> = [];

    googleMultimodalAdapter.setCustomClient({
      models: {
        generateContent: async (params: { model: string; config?: { tools?: unknown[] } }) => {
          const hasTools = Boolean(params.config?.tools?.length);
          calls.push({ model: params.model, hasTools });
          if (params.model === FREE_GROUNDED_SEARCH_MODEL) {
            const err = new Error(`models/${FREE_GROUNDED_SEARCH_MODEL} is no longer available`);
            (err as { status?: number }).status = 404;
            throw err;
          }
          return {
            text: 'Verified live grounded result via fallback search model.',
            candidates: [
              {
                groundingMetadata: {
                  groundingChunks: [
                    {
                      web: {
                        uri: 'https://example.org/verified-update',
                        title: 'Verified Grounded Source',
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

    try {
      const res = await googleMultimodalAdapter.searchWeb({
        query: 'latest renewable battery breakthroughs',
        tenantId: 'default_tenant',
        userId: 'user_search_404',
        workspaceId: 'ravion_main',
      });

      expect(calls[0]).toEqual({ model: FREE_GROUNDED_SEARCH_MODEL, hasTools: true });
      expect(calls.length).toBeGreaterThanOrEqual(2);
      expect(calls[1].hasTools).toBe(true);
      expect(res.groundingMode).toBe('grounded');
      expect(res.results[0]?.url).toBe('https://example.org/verified-update');
    } finally {
      googleMultimodalAdapter.setCustomClient(null);
    }
  });
});
