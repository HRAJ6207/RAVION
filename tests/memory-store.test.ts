import { describe, it, expect } from 'vitest';
import { memoryStore } from '../src/packages/memory/mockMemoryStore.ts';
import { MemoryTier } from '../src/packages/memory/types.ts';

describe('RAVION Unified Memory Fabric (8 Tiers)', () => {
  const allTiers: MemoryTier[] = [
    'WORKING',
    'CONVERSATION',
    'EPISODIC',
    'SEMANTIC',
    'PROJECT',
    'USER',
    'KNOWLEDGE_GRAPH',
    'LONG_TERM_ARCHIVE',
  ];

  it('contains entries across all 8 distinct memory tiers', () => {
    const stats = memoryStore.getStats();
    allTiers.forEach((tier) => {
      expect(stats[tier]).toBeGreaterThan(0);
      const entries = memoryStore.queryByTier(tier);
      expect(entries.length).toBeGreaterThan(0);
      expect(entries[0].tier).toBe(tier);
      expect(entries[0].isSimulated).toBe(true);
    });
  });

  it('stores and retrieves relational knowledge graph triples', () => {
    const triples = memoryStore.getKnowledgeGraphTriples();
    expect(triples.length).toBeGreaterThanOrEqual(5);

    const platformTriple = triples.find((t) => t.subject.includes('RAVION Platform'));
    expect(platformTriple).toBeDefined();
    expect(platformTriple?.confidence).toBeGreaterThan(0.9);
  });

  it('performs cross-tier keyword search', () => {
    const results = memoryStore.search('quantum');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].content.toLowerCase()).toContain('quantum');
  });
});
