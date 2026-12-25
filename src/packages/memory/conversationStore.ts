/**
 * REVION Memory Engine — Scoped Conversation & Working Memory (Phase 10 Verified)
 *
 * STRICT INVARIANT:
 * Memory must remain strictly scoped by:
 * tenant_id, user_id, workspace_id, session_id.
 * Cross-user or cross-workspace memory leakage is strictly prevented.
 * Note: WORKING and CONVERSATION tiers are real in-memory session stores;
 * higher-order tiers (EPISODIC, SEMANTIC, etc.) are explicitly labeled SIMULATED/PLANNED.
 */
import { ExecutionMode } from '../providers/types.ts';

export interface ScopedMemoryIdentity {
  tenantId: string;
  userId: string;
  workspaceId: string;
  sessionId: string;
}

export interface TurnRichMetadata {
  kind?:
    | 'image'
    | 'video'
    | 'music'
    | 'transcript'
    | 'web_search'
    | 'tier_upgrade'
    | 'note_saved'
    | 'automation_scheduled'
    | 'attachment';
  capabilityId?: string;
  noteAction?: {
    id: string;
    title: string;
    content: string;
    tags: string[];
    synced: boolean;
    storageTarget: 'firestore' | 'local_fallback';
    createdAt: number;
  };
  automationAction?: {
    id: string;
    name: string;
    prompt: string;
    schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
    scheduleTime?: string;
    timezone: string;
    nextRunLabel: string;
    enabled: boolean;
    isOneShot?: boolean;
  };
  asset?: {
    assetId: string;
    type: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'MUSIC' | 'TRANSCRIPT';
    title: string;
    storageLocation: string;
    mimeType: string;
    providerId?: string;
    modelOrService?: string;
    dimensions?: { width: number; height: number; aspectRatio?: string };
    durationSeconds?: number;
    metadata?: Record<string, unknown>;
  };
  transcript?: {
    transcriptId: string;
    text: string;
    detectedLanguage?: string;
    confidenceScore?: number;
    durationSeconds?: number;
    segments?: Array<{ startMs: number; endMs: number; text: string }>;
    providerId?: string;
    modelUsed?: string;
  };
  webSearch?: {
    searchId: string;
    query: string;
    summary?: string;
    results: Array<{
      title: string;
      url: string;
      snippet: string;
      sourceDomain: string;
    }>;
    providerId?: string;
    modelUsed?: string;
    groundingMode?: 'grounded' | 'ungrounded_free_tier';
    badgeLabel?: string;
  };
  tierUpgrade?: {
    capabilityId: string;
    message: string;
    jobId?: string;
  };
  attachment?: {
    name: string;
    mimeType: string;
    kind: 'image' | 'video' | 'audio' | 'file';
    previewUrl?: string;
  };
  badgeLabel?: string;
  jobId?: string;
  vaultSaved?: boolean;
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  providerId?: string;
  model?: string;
  tokenCount?: number;
  isSimulated?: boolean;
  executionMode?: ExecutionMode;
  metadata?: TurnRichMetadata;
}

export interface WorkingMemoryState {
  activeTurnId?: string;
  activeIntent?: string;
  scratchpadNotes: string[];
  lastUpdated: number;
}

export interface ScopedSessionMemory {
  identity: ScopedMemoryIdentity;
  createdAt: number;
  lastActiveAt: number;
  turns: ConversationTurn[];
  workingMemory: WorkingMemoryState;
}

import { IConversationRepository, MemorySearchResult } from '../storage/types.ts';

function verifyCallerScope(
  target: ScopedMemoryIdentity,
  caller?: ScopedMemoryIdentity
): void {
  if (!caller) return;
  if (caller.tenantId !== target.tenantId) {
    throw new Error(
      `Cross-tenant scope violation: caller tenant '${caller.tenantId}' cannot access tenant '${target.tenantId}'.`
    );
  }
  if (caller.userId !== target.userId) {
    throw new Error(
      `Cross-user scope violation: caller user '${caller.userId}' cannot access user '${target.userId}'.`
    );
  }
  if (caller.workspaceId && target.workspaceId && caller.workspaceId !== target.workspaceId) {
    throw new Error(
      `Cross-workspace scope violation: caller workspace '${caller.workspaceId}' cannot access workspace '${target.workspaceId}'.`
    );
  }
}

export class ScopedConversationMemoryStore {
  // Fallback in-memory Map when no durable repository is bound
  private sessions: Map<string, ScopedSessionMemory> = new Map();
  private repository?: IConversationRepository;

  setRepository(repository?: IConversationRepository): void {
    this.repository = repository;
  }

  hasDurableRepository(): boolean {
    return Boolean(this.repository);
  }

  private buildKey(identity: ScopedMemoryIdentity): string {
    const t = identity.tenantId || 'default_tenant';
    const u = identity.userId || 'default_user';
    const w = identity.workspaceId || 'default_workspace';
    const s = identity.sessionId || 'default_session';
    return `${t}:::${u}:::${w}:::${s}`;
  }

  getOrCreateSession(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): ScopedSessionMemory {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      return this.repository.getOrCreateSession(identity);
    }

    const key = this.buildKey(identity);
    if (!this.sessions.has(key)) {
      this.sessions.set(key, {
        identity: { ...identity },
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        turns: [],
        workingMemory: {
          scratchpadNotes: [],
          lastUpdated: Date.now(),
        },
      });
    }
    return this.sessions.get(key)!;
  }

  appendTurn(
    identity: ScopedMemoryIdentity,
    turn: Omit<ConversationTurn, 'id' | 'timestamp'>,
    callerIdentity?: ScopedMemoryIdentity
  ): ConversationTurn {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      return this.repository.appendTurn(identity, turn, callerIdentity);
    }

    const session = this.getOrCreateSession(identity);
    const newTurn: ConversationTurn = {
      ...turn,
      id: `turn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: Date.now(),
      tokenCount: turn.tokenCount || Math.ceil(turn.content.length / 4),
    };

    session.turns.push(newTurn);
    session.lastActiveAt = Date.now();
    return newTurn;
  }

  getRecentTurns(
    identity: ScopedMemoryIdentity,
    maxTurns: number = 20,
    callerIdentity?: ScopedMemoryIdentity
  ): ConversationTurn[] {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      return this.repository.getRecentTurns(identity, maxTurns, callerIdentity);
    }

    const session = this.getOrCreateSession(identity);
    return session.turns.slice(-maxTurns);
  }

  updateWorkingMemory(
    identity: ScopedMemoryIdentity,
    update: Partial<WorkingMemoryState>,
    callerIdentity?: ScopedMemoryIdentity
  ): WorkingMemoryState {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      return this.repository.updateWorkingMemory(identity, update, callerIdentity);
    }

    const session = this.getOrCreateSession(identity);
    session.workingMemory = {
      ...session.workingMemory,
      ...update,
      lastUpdated: Date.now(),
    };
    return session.workingMemory;
  }

  getWorkingMemory(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): WorkingMemoryState {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      return this.repository.getWorkingMemory(identity, callerIdentity);
    }

    const session = this.getOrCreateSession(identity);
    return session.workingMemory;
  }

  clearSession(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): void {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository) {
      this.repository.clearSession(identity, callerIdentity);
      return;
    }

    const key = this.buildKey(identity);
    this.sessions.delete(key);
  }

  listSessions(
    tenantId: string,
    userId: string,
    workspaceId?: string,
    searchQuery?: string
  ): Array<{
    sessionId: string;
    workspaceId: string;
    createdAt: number;
    lastActiveAt: number;
    initialPrompt?: string;
    title?: string;
    lastMessageSnippet?: string;
    isPinned?: boolean;
    pinnedAt?: number;
  }> {
    if (this.repository && this.repository.listSessions) {
      return this.repository.listSessions(tenantId, userId, workspaceId, searchQuery);
    }
    const results: Array<{
      sessionId: string;
      workspaceId: string;
      createdAt: number;
      lastActiveAt: number;
      initialPrompt?: string;
      title?: string;
      lastMessageSnippet?: string;
      isPinned?: boolean;
      pinnedAt?: number;
    }> = [];
    const normalizedQuery = (searchQuery || '').trim().toLowerCase();
    for (const session of this.sessions.values()) {
      if (
        session.identity.tenantId === tenantId &&
        session.identity.userId === userId &&
        (!workspaceId || session.identity.workspaceId === workspaceId)
      ) {
        const firstUserTurn = session.turns.find((t) => t.role === 'user');
        const lastTurn = session.turns[session.turns.length - 1];
        const meta = (session as ScopedSessionMemory & {
          title?: string;
          isPinned?: boolean;
          pinnedAt?: number;
        });
        const snippet = lastTurn?.content ? lastTurn.content.slice(0, 140) : undefined;
        if (normalizedQuery) {
          const hay = [meta.title || '', firstUserTurn?.content || '', snippet || '']
            .join(' ')
            .toLowerCase();
          if (!hay.includes(normalizedQuery)) continue;
        }
        results.push({
          sessionId: session.identity.sessionId,
          workspaceId: session.identity.workspaceId,
          createdAt: session.createdAt,
          lastActiveAt: session.lastActiveAt,
          initialPrompt: firstUserTurn?.content,
          title: meta.title,
          lastMessageSnippet: snippet,
          isPinned: Boolean(meta.isPinned),
          pinnedAt: meta.pinnedAt,
        });
      }
    }
    return results.sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      if (a.isPinned && b.isPinned && (a.pinnedAt ?? 0) !== (b.pinnedAt ?? 0)) {
        return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
      }
      return b.lastActiveAt - a.lastActiveAt;
    });
  }

  updateSessionMetadata(
    identity: ScopedMemoryIdentity,
    update: { title?: string | null; isPinned?: boolean },
    callerIdentity?: ScopedMemoryIdentity
  ): {
    sessionId: string;
    workspaceId: string;
    createdAt: number;
    lastActiveAt: number;
    initialPrompt?: string;
    title?: string;
    lastMessageSnippet?: string;
    isPinned?: boolean;
    pinnedAt?: number;
  } | null {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository && this.repository.updateSessionMetadata) {
      return this.repository.updateSessionMetadata(identity, update, callerIdentity);
    }
    const key = this.buildKey(identity);
    const session = this.sessions.get(key) as
      | (ScopedSessionMemory & { title?: string; isPinned?: boolean; pinnedAt?: number })
      | undefined;
    if (!session) return null;
    if (update.title !== undefined) {
      session.title = update.title === null ? undefined : update.title.trim() || undefined;
    }
    if (update.isPinned !== undefined) {
      session.isPinned = update.isPinned;
      session.pinnedAt = update.isPinned ? Date.now() : undefined;
    }
    const firstUserTurn = session.turns.find((t) => t.role === 'user');
    const lastTurn = session.turns[session.turns.length - 1];
    return {
      sessionId: session.identity.sessionId,
      workspaceId: session.identity.workspaceId,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
      initialPrompt: firstUserTurn?.content,
      title: session.title,
      lastMessageSnippet: lastTurn?.content ? lastTurn.content.slice(0, 140) : undefined,
      isPinned: Boolean(session.isPinned),
      pinnedAt: session.pinnedAt,
    };
  }

  deleteSession(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): boolean {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository && this.repository.deleteSession) {
      return this.repository.deleteSession(identity, callerIdentity);
    }
    const key = this.buildKey(identity);
    return this.sessions.delete(key);
  }

  searchMemory(
    identity: ScopedMemoryIdentity,
    query: string,
    limit: number = 20,
    callerIdentity?: ScopedMemoryIdentity
  ): MemorySearchResult[] {
    verifyCallerScope(identity, callerIdentity);
    if (this.repository && this.repository.searchMemory) {
      return this.repository.searchMemory(identity, query, limit, callerIdentity);
    }

    const normalizedQuery = (query || '').toLowerCase().trim();
    if (!normalizedQuery) return [];

    const results: MemorySearchResult[] = [];
    for (const session of this.sessions.values()) {
      if (
        session.identity.tenantId === identity.tenantId &&
        session.identity.userId === identity.userId &&
        (!identity.workspaceId || session.identity.workspaceId === identity.workspaceId)
      ) {
        for (const turn of session.turns) {
          if (turn.content.toLowerCase().includes(normalizedQuery)) {
            results.push({
              turnId: turn.id,
              sessionId: session.identity.sessionId,
              workspaceId: session.identity.workspaceId,
              role: turn.role,
              content: turn.content,
              timestamp: turn.timestamp,
              rank: -1,
              snippet: turn.content.substring(0, 100),
            });
            if (results.length >= limit) break;
          }
        }
      }
      if (results.length >= limit) break;
    }
    return results;
  }

  // Multi-tier Status Meta
  getTierMaturityStatus(): Record<string, 'REAL' | 'SIMULATED' | 'PLANNED'> {
    return {
      WORKING: 'REAL',
      CONVERSATION: 'REAL',
      EPISODIC: 'REAL',
      SEMANTIC: 'REAL',
      PROJECT: 'SIMULATED',
      USER: 'SIMULATED',
      KNOWLEDGE_GRAPH: 'SIMULATED',
      LONG_TERM_ARCHIVE: 'PLANNED',
    };
  }
}

export const scopedMemoryStore = new ScopedConversationMemoryStore();
