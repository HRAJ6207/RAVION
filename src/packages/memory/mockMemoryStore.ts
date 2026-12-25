/**
 * REVION Unified Memory System — In-Memory Demonstration Store
 * 
 * NOTE: Explicitly marked as SIMULATED / PROTOTYPE DATA for Phase 1.
 * Provides the visual foundation for inspecting the 8-tier memory fabric.
 */
import {
  AnyMemoryEntry,
  IMemoryStore,
  KnowledgeGraphTriple,
  MemoryTier,
} from './types.ts';
import { getLocalTimeGreeting } from '../core-runtime/timeGreeting.ts';

const MOCK_GRAPH_TRIPLES: KnowledgeGraphTriple[] = [
  { id: 'trp_1', subject: 'User (Himanshu)', predicate: 'architects', object: 'RAVION Platform', confidence: 0.99, sourceTier: 'USER', updatedAt: Date.now() - 3600000 },
  { id: 'trp_2', subject: 'RAVION Platform', predicate: 'orchestrates', object: 'VION Companion', confidence: 0.98, sourceTier: 'PROJECT', updatedAt: Date.now() - 3600000 },
  { id: 'trp_3', subject: 'RAVION Platform', predicate: 'enforces', object: 'Provider Neutrality', confidence: 0.99, sourceTier: 'PROJECT', updatedAt: Date.now() - 7200000 },
  { id: 'trp_4', subject: 'VION Companion', predicate: 'supports_personas', object: 'Female & Male VION', confidence: 0.95, sourceTier: 'PROJECT', updatedAt: Date.now() - 7200000 },
  { id: 'trp_5', subject: 'Capability Runtime', predicate: 'executes_in', object: 'Safety Gatekeeper Sandbox', confidence: 0.97, sourceTier: 'PROJECT', updatedAt: Date.now() - 10800000 },
  { id: 'trp_6', subject: 'User (Himanshu)', predicate: 'prefers', object: 'Concise Technical Tone', confidence: 0.92, sourceTier: 'USER', updatedAt: Date.now() - 86400000 },
  { id: 'trp_7', subject: 'RAVION Intelligence', predicate: 'prohibits', object: 'Raw Chain-of-Thought Logging', confidence: 1.0, sourceTier: 'PROJECT', updatedAt: Date.now() - 86400000 },
  { id: 'trp_8', subject: 'Memory Fabric', predicate: 'partitions', object: '8 Distinct Tiers', confidence: 0.99, sourceTier: 'SEMANTIC', updatedAt: Date.now() - 86400000 },
];

export const INITIAL_MEMORY_ENTRIES: AnyMemoryEntry[] = [
  // 1. Working Memory
  {
    id: 'mem_work_1',
    tier: 'WORKING',
    title: 'Active Session Intent Scratchpad',
    content: 'User requested Phase 1 Platform Shell initialization with reactive VION companion.',
    timestamp: Date.now() - 120000,
    privacy: 'USER_PRIVATE',
    tags: ['active_turn', 'shell_init'],
    activeTurnId: 'turn_current_01',
    scratchpadNotes: ['Verify 12 VION states', 'Render 8 memory tiers', 'Check boot sequence motion'],
    isSimulated: true,
  },
  // 2. Conversation Memory
  {
    id: 'mem_conv_1',
    tier: 'CONVERSATION',
    title: 'Session Turn: Architecture Approval',
    content: 'User confirmed Phase 0 Architectural Blueprint approval with strict chain-of-thought privacy.',
    timestamp: Date.now() - 1800000,
    privacy: 'USER_PRIVATE',
    tags: ['conversation_turn', 'approval'],
    sessionId: 'sess_prod_001',
    sender: 'USER',
    tokenCount: 48,
    isSimulated: true,
  },
  {
    id: 'mem_conv_2',
    tier: 'CONVERSATION',
    title: 'Session Turn: RIVA Companion Greeting',
    content: `${getLocalTimeGreeting()}, Himanshu. I am RIVA. How can I assist you today?`,
    timestamp: Date.now() - 1750000,
    privacy: 'USER_PRIVATE',
    tags: ['conversation_turn', 'greeting'],
    sessionId: 'sess_prod_001',
    sender: 'VION',
    tokenCount: 22,
    isSimulated: true,
  },
  // 3. Episodic Memory
  {
    id: 'mem_epi_1',
    tier: 'EPISODIC',
    title: 'Milestone 0: Foundation Blueprint Finalized',
    content: 'Completed comprehensive 7-layer architecture blueprint with provider-agnostic abstractions and zero vendor SDK leaks.',
    timestamp: Date.now() - 86400000 * 2,
    privacy: 'PROJECT_CONFIDENTIAL',
    tags: ['milestone', 'architecture', 'blueprint'],
    outcome: 'SUCCESS',
    importanceScore: 0.95,
    decayFactor: 0.02,
    associatedCapability: 'workspace.blueprint_gen',
    isSimulated: true,
  },
  {
    id: 'mem_epi_2',
    tier: 'EPISODIC',
    title: 'Task Execution: Quantum Concept Query',
    content: 'Synthesized quantum computing explanation using spinning coin analogy and indexed into Semantic Store.',
    timestamp: Date.now() - 86400000 * 4,
    privacy: 'PUBLIC',
    tags: ['explanation', 'quantum', 'physics'],
    outcome: 'SUCCESS',
    importanceScore: 0.81,
    decayFactor: 0.15,
    isSimulated: true,
  },
  // 4. Semantic Memory
  {
    id: 'mem_sem_1',
    tier: 'SEMANTIC',
    title: 'RAVION Core Design Tokens & Palette',
    content: 'Deep Abyss (#05070A), Dark Titanium (#0D1117), Cyan (#00E5FF), Electric Blue (#5B7CFF), Deep Violet (#8A5CFF).',
    timestamp: Date.now() - 86400000 * 7,
    privacy: 'PUBLIC',
    tags: ['design_tokens', 'palette', 'styling'],
    domainTopic: 'frontend_design_system',
    embeddingVectorDimension: 1536,
    sourceDocUri: 'ravion://design/tokens.json',
    isSimulated: true,
  },
  {
    id: 'mem_sem_2',
    tier: 'SEMANTIC',
    title: 'Pepper’s Ghost Holographic Projection Optics',
    content: 'Optical projection geometry using 45-degree beam splitters, acrylic prisms, and inverted displays for 3D aerial avatars.',
    timestamp: Date.now() - 86400000 * 10,
    privacy: 'PUBLIC',
    tags: ['hologram', 'optics', 'hardware'],
    domainTopic: 'holographic_projection',
    embeddingVectorDimension: 1536,
    sourceDocUri: 'ravion://hardware/hologram_specs.md',
    isSimulated: true,
  },
  // 5. Project Memory
  {
    id: 'mem_proj_1',
    tier: 'PROJECT',
    title: 'Platform Monorepo Architecture Specification',
    content: 'Packages: core-runtime, intelligence, memory, agents, providers, vion. Apps: server, web. Strict boundaries enforced.',
    timestamp: Date.now() - 86400000 * 3,
    privacy: 'PROJECT_CONFIDENTIAL',
    tags: ['monorepo', 'clean_architecture', 'spec'],
    projectId: 'ravion-platform',
    frameworks: ['React 19', 'Tailwind CSS v4', 'TypeScript', 'Vite'],
    architectureNotes: 'All model providers decoupled behind IRavionModelProvider interface.',
    isSimulated: true,
  },
  // 6. User Memory
  {
    id: 'mem_user_1',
    tier: 'USER',
    title: 'User Profile: Himanshu (Administrator)',
    content: 'Principal architect. Prefers dense technical views, crisp futuristic dark aesthetics, and zero mock slop.',
    timestamp: Date.now() - 86400000 * 14,
    privacy: 'USER_PRIVATE',
    tags: ['user_profile', 'preferences'],
    userId: 'usr_himanshu_admin',
    traitCategory: 'PREFERENCE',
    confidence: 0.98,
    isSimulated: true,
  },
  // 7. Knowledge Graph Entry
  {
    id: 'mem_kg_1',
    tier: 'KNOWLEDGE_GRAPH',
    title: 'RAVION Core Ontology Subgraph',
    content: 'Entity network defining platform ownership, VION companion link, and capability safety perimeter.',
    timestamp: Date.now() - 86400000 * 1,
    privacy: 'PROJECT_CONFIDENTIAL',
    tags: ['knowledge_graph', 'triples', 'ontology'],
    triples: MOCK_GRAPH_TRIPLES,
    isSimulated: true,
  },
  // 8. Long-Term Archive
  {
    id: 'mem_arch_1',
    tier: 'LONG_TERM_ARCHIVE',
    title: 'Historical Audit Ledger: Q3 Initialization',
    content: 'Encrypted cold-storage ledger recording platform origin commit, initial identity creation, and security keys.',
    timestamp: Date.now() - 86400000 * 60,
    privacy: 'USER_PRIVATE',
    tags: ['cold_archive', 'audit_ledger', 'genesis'],
    archivedAt: Date.now() - 86400000 * 30,
    retentionPolicy: 'PERMANENT_CRYPTOGRAPHIC_SEAL',
    compressedSizeBytes: 142080,
    isSimulated: true,
  },
];

class MockMemoryStore implements IMemoryStore {
  private entries: AnyMemoryEntry[] = INITIAL_MEMORY_ENTRIES;

  queryByTier(tier: MemoryTier): AnyMemoryEntry[] {
    return this.entries.filter((e) => e.tier === tier);
  }

  search(query: string): AnyMemoryEntry[] {
    const q = query.toLowerCase();
    return this.entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.content.toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  getKnowledgeGraphTriples(): KnowledgeGraphTriple[] {
    return MOCK_GRAPH_TRIPLES;
  }

  getStats(): Record<MemoryTier, number> {
    const stats: Record<MemoryTier, number> = {
      WORKING: 0,
      CONVERSATION: 0,
      EPISODIC: 0,
      SEMANTIC: 0,
      PROJECT: 0,
      USER: 0,
      KNOWLEDGE_GRAPH: 0,
      LONG_TERM_ARCHIVE: 0,
    };
    this.entries.forEach((e) => {
      stats[e.tier] = (stats[e.tier] || 0) + 1;
    });
    return stats;
  }
}

export const memoryStore: IMemoryStore = new MockMemoryStore();
