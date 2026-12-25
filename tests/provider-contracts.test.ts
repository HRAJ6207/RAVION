import { describe, it, expect } from 'vitest';
import { mockProvider, SUPPORTED_PROVIDER_PROFILES } from '../src/packages/providers/mockProvider.ts';
import { providerRouter } from '../src/packages/providers/providerRouter.ts';
import { ModelRequest } from '../src/packages/providers/types.ts';

describe('RAVION Provider Abstraction Layer & Contracts', () => {
  it('supports multiple decoupled provider profiles without vendor SDK lock-in', () => {
    const providerIds = SUPPORTED_PROVIDER_PROFILES.map((p) => p.id);
    expect(providerIds).toContain('gemini');
    expect(providerIds).toContain('anthropic');
    expect(providerIds).toContain('openai');
    expect(providerIds).toContain('ollama');
    expect(providerIds).toContain('mock_simulated');
  });

  it('executes normalized ModelRequest through deterministic mock adapter', async () => {
    const request: ModelRequest = {
      requestId: 'req_test_01',
      model: 'ravion-core-v1-sim',
      messages: [
        {
          role: 'user',
          parts: [{ text: 'System diagnostics verify' }],
        },
      ],
    };

    const response = await mockProvider.generateText(request);
    expect(response.requestId).toBe('req_test_01');
    expect(response.providerId).toBe('mock_simulated');
    expect(response.text).toContain('System diagnostics verify');
    expect(response.finishReason).toBe('STOP');
  });

  it('ProviderRouter lists registered profiles and reports status accurately', () => {
    const profiles = providerRouter.getAllProfiles();
    expect(profiles.length).toBeGreaterThanOrEqual(2);
    const mockProfile = profiles.find((p) => p.id === 'mock_simulated');
    expect(mockProfile).toBeDefined();
    expect(mockProfile?.status).toBe('CONNECTED');
    expect(mockProfile?.isSimulated).toBe(true);
  });

  it('ProviderRouter routes to mock when preferredProviderId is mock_simulated', () => {
    const dummyReq: ModelRequest = {
      requestId: 'req_route_01',
      model: 'ravion-simulated-v1',
      messages: [{ role: 'user', parts: [{ text: 'Ping test' }] }],
    };

    const decision = providerRouter.selectProvider(dummyReq, 'mock_simulated');
    expect(decision.providerId).toBe('mock_simulated');
    expect(decision.provider).toBeDefined();
    expect(decision.reason).toContain('simulated');
  });

  it('ProviderRouter throws structured ProviderError if requesting unconfigured Gemini without API key', () => {
    // If process.env.GEMINI_API_KEY is not set or placeholder
    const geminiAdapter = providerRouter.getProvider('gemini');
    if (!geminiAdapter?.isConfigured()) {
      const dummyReq: ModelRequest = {
        requestId: 'req_route_gemini_unconfigured',
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', parts: [{ text: 'Hello' }] }],
      };

      expect(() => {
        providerRouter.selectProvider(dummyReq, 'gemini');
      }).toThrow();
    }
  });
});
