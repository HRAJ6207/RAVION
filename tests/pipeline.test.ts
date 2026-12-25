import { describe, it, expect } from 'vitest';
import { simulatedPipeline } from '../src/packages/intelligence/mockPipeline.ts';
import { realIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';
import { ExecutionTrace, ReasoningActivity } from '../src/packages/intelligence/types.ts';
import { scopedMemoryStore, ScopedMemoryIdentity } from '../src/packages/memory/conversationStore.ts';
import { StreamChunk } from '../src/packages/providers/types.ts';

describe('RAVION Intelligence Pipeline & Reasoning Activity Traces', () => {
  it('executes task generating structured activities without raw model thinking tokens', async () => {
    let lastTrace: ExecutionTrace | null = null;

    const finalTrace = await simulatedPipeline.executeTask(
      'Verify platform subsystems',
      (trace) => {
        lastTrace = trace;
      }
    );

    expect(finalTrace.overallStatus).toBe('SUCCESS');
    expect(finalTrace.activities.length).toBe(6);

    // Assert that every step is structured and explicitly marked simulated
    finalTrace.activities.forEach((act) => {
      expect(act.title).toBeTruthy();
      expect(act.category).toBeTruthy();
      expect(act.status).toBe('COMPLETED');
      expect(act.isSimulated).toBe(true);
      // STRICT INVARIANT: No unformatted scratchpad / thinking tokens
      expect((act as unknown as Record<string, unknown>).thought).toBeUndefined();
      expect((act as unknown as Record<string, unknown>).chainOfThought).toBeUndefined();
    });

    expect(lastTrace).toBeDefined();
    expect(finalTrace.finalResponseText).toBeTruthy();
  }, 10000);

  it('RealIntelligencePipeline resolves intent and categories accurately', () => {
    expect(realIntelligencePipeline.resolveIntent('/status check').category).toBe('SYSTEM_REQUEST');
    expect(realIntelligencePipeline.resolveIntent('Write a typescript function').category).toBe('CODING_REQUEST');
    expect(realIntelligencePipeline.resolveIntent('Recall our previous discussion in tier 3').category).toBe('MEMORY_REQUEST');
    expect(realIntelligencePipeline.resolveIntent('Why does photon scattering occur?').category).toBe('REASONING_REQUEST');
  });

  it('RealIntelligencePipeline streams through mock provider and updates scoped memory', async () => {
    const testIdentity: ScopedMemoryIdentity = {
      tenantId: 'tenant_test',
      userId: 'user_tester',
      workspaceId: 'ws_test',
      sessionId: `sess_${Date.now()}`,
    };

    const emittedActivities: ReasoningActivity[] = [];
    const emittedChunks: StreamChunk[] = [];
    const vionStates: string[] = [];

    const response = await realIntelligencePipeline.executeStream(
      {
        prompt: 'Compute matrix eigenvalues',
        identity: testIdentity,
        preferredProviderId: 'mock_simulated',
      },
      {
        onActivity: (act) => emittedActivities.push(act),
        onChunk: (chunk) => emittedChunks.push(chunk),
        onVionState: (state) => vionStates.push(state),
      }
    );

    expect(response.providerId).toBe('mock_simulated');
    expect(response.text).toBeTruthy();
    expect(emittedActivities.length).toBeGreaterThanOrEqual(4);
    expect(emittedChunks.length).toBeGreaterThan(0);
    expect(vionStates).toContain('LISTENING');
    expect(vionStates).toContain('SPEAKING');

    // Verify turns committed into scoped memory
    const turns = scopedMemoryStore.getRecentTurns(testIdentity, 5);
    expect(turns.length).toBe(2);
    expect(turns[0].role).toBe('user');
    expect(turns[0].content).toBe('Compute matrix eigenvalues');
    expect(turns[1].role).toBe('assistant');
    expect(turns[1].providerId).toBe('mock_simulated');
  }, 10000);
});
