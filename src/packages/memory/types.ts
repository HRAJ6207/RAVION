/**
 * REVION Unified Memory System — Types & Tier Definitions
 * 
 * 8-Tier Memory Fabric:
 * 1. Working Memory (RAM / Active Turn)
 * 2. Conversation Memory (Current Session)
 * 3. Episodic Memory (Past Events & Milestone Logs)
 * 4. Semantic Memory (Domain Vector Embeddings)
 * 5. Project Memory (Active Workspace / Codebase Context)
 * 6. User Memory (User Preferences & Traits)
 * 7. Knowledge Graph (Entity Relationship Triples)
 * 8. Long-Term Archive (Cold Storage Audit Log)
 */

export type MemoryTier =
  | 'WORKING'
  | 'CONVERSATION'
  | 'EPISODIC'
  | 'SEMANTIC'
  | 'PROJECT'
  | 'USER'
  | 'KNOWLEDGE_GRAPH'
  | 'LONG_TERM_ARCHIVE';

export type PrivacyScope = 'PUBLIC' | 'PROJECT_CONFIDENTIAL' | 'USER_PRIVATE';

export interface BaseMemoryEntry {
  id: string;
  tier: MemoryTier;
  title: string;
  content: string;
  timestamp: number;
  privacy: PrivacyScope;
  tags: string[];
  relevanceScore?: number;
  isSimulated: true; // Phase 1 explicit marker
}

export interface WorkingMemoryEntry extends BaseMemoryEntry {
  tier: 'WORKING';
  activeTurnId: string;
  scratchpadNotes: string[];
}

export interface ConversationMemoryEntry extends BaseMemoryEntry {
  tier: 'CONVERSATION';
  sessionId: string;
  sender: 'USER' | 'VION' | 'SYSTEM';
  tokenCount: number;
}

export interface EpisodicMemoryEntry extends BaseMemoryEntry {
  tier: 'EPISODIC';
  outcome: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  importanceScore: number; // 0.0 - 1.0
  decayFactor: number;
  associatedCapability?: string;
}

export interface SemanticMemoryEntry extends BaseMemoryEntry {
  tier: 'SEMANTIC';
  domainTopic: string;
  embeddingVectorDimension: number;
  sourceDocUri: string;
}

export interface ProjectMemoryEntry extends BaseMemoryEntry {
  tier: 'PROJECT';
  projectId: string;
  frameworks: string[];
  architectureNotes: string;
}

export interface UserMemoryEntry extends BaseMemoryEntry {
  tier: 'USER';
  userId: string;
  traitCategory: 'PREFERENCE' | 'COMMUNICATION_STYLE' | 'CONSTRAINT';
  confidence: number;
}

export interface KnowledgeGraphTriple {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  confidence: number;
  sourceTier: MemoryTier;
  updatedAt: number;
}

export interface KnowledgeGraphEntry extends BaseMemoryEntry {
  tier: 'KNOWLEDGE_GRAPH';
  triples: KnowledgeGraphTriple[];
}

export interface ArchiveEntry extends BaseMemoryEntry {
  tier: 'LONG_TERM_ARCHIVE';
  archivedAt: number;
  retentionPolicy: string;
  compressedSizeBytes: number;
}

export type AnyMemoryEntry =
  | WorkingMemoryEntry
  | ConversationMemoryEntry
  | EpisodicMemoryEntry
  | SemanticMemoryEntry
  | ProjectMemoryEntry
  | UserMemoryEntry
  | KnowledgeGraphEntry
  | ArchiveEntry;

export interface IMemoryStore {
  queryByTier(tier: MemoryTier): AnyMemoryEntry[];
  search(query: string): AnyMemoryEntry[];
  getKnowledgeGraphTriples(): KnowledgeGraphTriple[];
  getStats(): Record<MemoryTier, number>;
}
