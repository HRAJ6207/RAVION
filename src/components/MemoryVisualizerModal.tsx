/**
 * RAVION Unified Memory Visualizer Modal (8 Tiers)
 *
 * Hydrates all 8 user-scoped memory tiers from real workspace sources:
 * - WORKING: latest turns from the active SQLite session
 * - CONVERSATION: persisted SQLite sessions w/ FTS5 BM25 search
 * - EPISODIC: recent session milestones and automation run history
 * - SEMANTIC: derived tag/topic index from Workspace Notes and sessions (no external vector DB)
 * - PROJECT: active automations and saved places
 * - USER: authenticated operator profile & companion preferences
 * - KNOWLEDGE_GRAPH: derived entity-relation links across live workspace data
 * - LONG_TERM_ARCHIVE: Media Vault asset metadata (no base64 blobs) & archived Workspace Notes
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { MemoryTier } from '../packages/memory/types.ts';
import {
  intelligenceClient,
  ClientAutomationWorkflow,
} from '../services/intelligenceClient.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import { MediaAsset } from '../packages/capabilities/types.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { ConversationTurn } from '../packages/memory/conversationStore.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import {
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';
import { getSemanticBackendConfig } from '../packages/memory/semanticBackendConfig.ts';
import {
  buildSanitizedMemorySnapshot,
  filterMemoryEntriesByQuery,
  formatMemoryExportJson,
  formatMemoryExportMarkdown,
  MEMORY_TIER_ORDER,
} from '../packages/memory/memoryExport.ts';
import {
  Database,
  Cpu,
  MessageSquare,
  Clock,
  Sparkles,
  FolderGit2,
  User,
  Share2,
  Archive,
  Search,
  X,
  ShieldCheck,
  RefreshCw,
  Lock,
  Download,
} from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

interface MemoryVisualizerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface LiveMemoryEntry {
  id: string;
  tier: MemoryTier;
  title: string;
  content: string;
  timestamp: number;
  privacy: 'USER_PRIVATE';
  tags: string[];
}

interface SessionSummary {
  sessionId: string;
  workspaceId: string;
  createdAt: number;
  lastActiveAt: number;
  initialPrompt?: string;
}

interface MemorySearchHit {
  turnId: string;
  sessionId: string;
  workspaceId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  snippet: string;
  rank: number;
  timestamp: number;
}

function toTimestampMs(value: unknown, fallback = Date.now()): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    const ms = (value as { toMillis: () => number }).toMillis();
    if (Number.isFinite(ms)) return ms;
  }
  return fallback;
}

function extractKeywords(text: string): string[] {
  const stopWords = new Set([
    'about', 'after', 'again', 'being', 'could', 'doing', 'every', 'first', 'found',
    'great', 'having', 'hello', 'here', 'just', 'later', 'maybe', 'never', 'other',
    'please', 'ravion', 'right', 'should', 'since', 'still', 'thank', 'their', 'there',
    'these', 'thing', 'think', 'those', 'through', 'today', 'under', 'using', 'where',
    'which', 'while', 'would', 'write', 'your',
  ]);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return Array.from(new Set(words)).slice(0, 6);
}

export const MemoryVisualizerModal: React.FC<MemoryVisualizerModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { syncedNotes, savedPlaces, firebaseUser } = useFirebase();
  const [selectedTier, setSelectedTier] = useState<MemoryTier>('CONVERSATION');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'tier'>('all');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [workingTurns, setWorkingTurns] = useState<ConversationTurn[]>([]);
  const [automations, setAutomations] = useState<ClientAutomationWorkflow[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [searchHits, setSearchHits] = useState<MemorySearchHit[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });

  const currentUser = authProvider.getCurrentUser();
  const isAuthenticated = Boolean(currentUser?.id || firebaseUser?.uid);
  const exportOwnerUserId = currentUser?.id || firebaseUser?.uid || '';

  const loadLiveMemory = useCallback(async () => {
    const activeUser = authProvider.getCurrentUser();
    if (!activeUser?.id) {
      setSessions([]);
      setWorkingTurns([]);
      setAutomations([]);
      setMediaAssets([]);
      return;
    }

    const identity = {
      tenantId: 'default_tenant',
      userId: activeUser.id,
      workspaceId: 'ravion_main',
    };

    setIsLoading(true);
    try {
      const [list, autoList, assets] = await Promise.all([
        intelligenceClient.listSessions(identity),
        intelligenceClient.listAutomations().catch(() => []),
        capabilityClient.getMediaAssets({ ...identity, sessionId: 'memory_visualizer' }).catch(() => []),
      ]);
      setSessions(list);
      setAutomations(autoList);
      setMediaAssets(assets);

      if (list.length > 0) {
        const latest = list[0];
        const turns = await intelligenceClient.getSessionHistory({
          tenantId: 'default_tenant',
          userId: activeUser.id,
          workspaceId: latest.workspaceId || 'ravion_main',
          sessionId: latest.sessionId,
        });
        setWorkingTurns(turns.slice(-12).reverse());
      } else {
        setWorkingTurns([]);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setSearchScope('all');
    setSearchHits([]);
    setExportStatus(null);
    void loadLiveMemory();
  }, [isOpen, loadLiveMemory]);

  useEffect(() => {
    if (!isOpen || !isAuthenticated || !currentUser?.id) {
      setSearchHits([]);
      return;
    }
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchHits([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const hits = await intelligenceClient.searchMemory(
          {
            tenantId: 'default_tenant',
            userId: currentUser.id,
            workspaceId: 'ravion_main',
          },
          trimmed,
          25
        );
        if (!cancelled) {
          setSearchHits(hits);
        }
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, isAuthenticated, currentUser?.id, searchQuery]);

  const entriesByTier = useMemo<Record<MemoryTier, LiveMemoryEntry[]>>(() => {
    const operatorLabel =
      currentUser?.displayName ||
      firebaseUser?.displayName ||
      currentUser?.username ||
      'Operator';

    // Tier 1: WORKING (Live SQLite latest turns)
    const workingEntries: LiveMemoryEntry[] = workingTurns.map((turn) => ({
      id: turn.id,
      tier: 'WORKING',
      title: `${
        turn.role === 'user'
          ? 'User Prompt'
          : turn.role === 'assistant'
          ? 'RAVION Response'
          : 'System Context'
      }`,
      content: sanitizeUserFacingModelText(turn.content),
      timestamp: turn.timestamp,
      privacy: 'USER_PRIVATE',
      tags: [
        'sqlite_live',
        turn.role,
        ...(turn.model ? [sanitizeUserFacingModelText(turn.model).toLowerCase().replace(/\s+/g, '_')] : []),
      ],
    }));

    // Tier 2: CONVERSATION (Live SQLite sessions w/ FTS5)
    const conversationEntries: LiveMemoryEntry[] = sessions.map((sess) => ({
      id: sess.sessionId,
      tier: 'CONVERSATION',
      title: sess.initialPrompt
        ? sess.initialPrompt.slice(0, 72) + (sess.initialPrompt.length > 72 ? '…' : '')
        : `Session ${sess.sessionId}`,
      content: sess.initialPrompt || 'Persisted conversation session in SQLite durable storage.',
      timestamp: sess.lastActiveAt || sess.createdAt,
      privacy: 'USER_PRIVATE',
      tags: ['sqlite_durable', sess.workspaceId || 'ravion_main'],
    }));

    // Tier 3: EPISODIC (Real milestones: automation runs + recent session episodes)
    const automationEpisodes: LiveMemoryEntry[] = automations
      .filter((a) => a.lastRunAt || a.runCount > 0)
      .map((a) => ({
        id: `episode_auto_${a.id}`,
        tier: 'EPISODIC',
        title: `Automation Run · ${a.name}`,
        content: a.lastResultPreview
          ? sanitizeUserFacingModelText(a.lastResultPreview)
          : `Executed ${a.runCount} time(s) on ${a.schedule} schedule.`,
        timestamp: a.lastRunAt || a.updatedAt || a.createdAt,
        privacy: 'USER_PRIVATE',
        tags: ['automation_run', a.schedule, `runs_${a.runCount}`],
      }));

    const sessionEpisodes: LiveMemoryEntry[] = sessions.slice(0, 12).map((sess, idx) => ({
      id: `episode_sess_${sess.sessionId}`,
      tier: 'EPISODIC',
      title: `Session Milestone #${sessions.length - idx}`,
      content: sess.initialPrompt
        ? `Started with: "${sess.initialPrompt.slice(0, 140)}${sess.initialPrompt.length > 140 ? '…' : ''}"`
        : 'Recorded workspace dialogue milestone.',
      timestamp: sess.lastActiveAt || sess.createdAt,
      privacy: 'USER_PRIVATE',
      tags: ['session_episode', sess.workspaceId || 'ravion_main'],
    }));

    const episodicEntries = [...automationEpisodes, ...sessionEpisodes].sort(
      (a, b) => b.timestamp - a.timestamp
    );

    // Tier 4: SEMANTIC (Derived topic/tag index from real notes & sessions — no external vector DB)
    const semanticTopicMap = new Map<
      string,
      { count: number; sources: string[]; latestAt: number }
    >();
    const registerTopic = (rawTag: string, source: string, ts: number) => {
      const key = rawTag.trim().toLowerCase();
      if (!key) return;
      const existing = semanticTopicMap.get(key) || {
        count: 0,
        sources: [],
        latestAt: 0,
      };
      existing.count += 1;
      if (existing.sources.length < 4 && !existing.sources.includes(source)) {
        existing.sources.push(source);
      }
      existing.latestAt = Math.max(existing.latestAt, ts);
      semanticTopicMap.set(key, existing);
    };

    for (const note of syncedNotes) {
      const ts = toTimestampMs(note.updatedAt, toTimestampMs(note.createdAt));
      const label = `Note: ${note.title || 'Untitled'}`;
      for (const tag of note.tags || []) {
        registerTopic(tag, label, ts);
      }
      for (const kw of extractKeywords(`${note.title || ''} ${note.content || ''}`)) {
        registerTopic(kw, label, ts);
      }
    }
    for (const sess of sessions.slice(0, 20)) {
      if (!sess.initialPrompt) continue;
      const ts = sess.lastActiveAt || sess.createdAt;
      const label = `Session ${sess.sessionId.slice(-6)}`;
      for (const kw of extractKeywords(sess.initialPrompt)) {
        registerTopic(kw, label, ts);
      }
    }

    const semanticEntries: LiveMemoryEntry[] = Array.from(semanticTopicMap.entries())
      .sort((a, b) => b[1].count - a[1].count || b[1].latestAt - a[1].latestAt)
      .slice(0, 24)
      .map(([topic, info]) => ({
        id: `semantic_topic_${topic}`,
        tier: 'SEMANTIC',
        title: `Topic Concept: ${topic}`,
        content: `Referenced ${info.count} time(s) across ${info.sources.join(', ')}. Derived locally from synced workspace records (no external vector DB attached).`,
        timestamp: info.latestAt || Date.now(),
        privacy: 'USER_PRIVATE',
        tags: ['derived_index', `refs_${info.count}`],
      }));

    // Tier 5: PROJECT (Real automations + saved places)
    const automationProjects: LiveMemoryEntry[] = automations.map((auto) => ({
      id: `proj_auto_${auto.id}`,
      tier: 'PROJECT',
      title: `Workflow: ${auto.name}`,
      content: `${auto.enabled ? 'Enabled' : 'Paused'} · Schedule: ${auto.schedule} · Runs: ${auto.runCount}\nPrompt: ${sanitizeUserFacingModelText(auto.prompt).slice(0, 180)}`,
      timestamp: auto.updatedAt || auto.createdAt,
      privacy: 'USER_PRIVATE',
      tags: ['automation', auto.enabled ? 'enabled' : 'paused', auto.schedule],
    }));

    const placeProjects: LiveMemoryEntry[] = savedPlaces.map((place) => ({
      id: `proj_place_${place.id}`,
      tier: 'PROJECT',
      title: `Saved Place: ${place.label}`,
      content: `Coordinates: ${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}${place.notes ? ` · ${place.notes}` : ''}`,
      timestamp: toTimestampMs(place.updatedAt, toTimestampMs(place.createdAt)),
      privacy: 'USER_PRIVATE',
      tags: ['saved_place', 'maps_context'],
    }));

    const projectEntries = [...automationProjects, ...placeProjects].sort(
      (a, b) => b.timestamp - a.timestamp
    );

    // Tier 6: USER (Authenticated operator profile)
    const userEntries: LiveMemoryEntry[] = currentUser
      ? [
          {
            id: `profile_${currentUser.id}`,
            tier: 'USER',
            title: `Authenticated Operator: ${currentUser.displayName || currentUser.username}`,
            content: `Role: ${currentUser.role.toUpperCase()} · Companion: ${
              currentUser.companionPreferences?.companionName || 'RIVA'
            } (${currentUser.companionPreferences?.persona || 'female'}) · Style: ${
              currentUser.companionPreferences?.communicationStyle || 'balanced'
            }.`,
            timestamp: currentUser.createdAt || Date.now(),
            privacy: 'USER_PRIVATE',
            tags: ['verified_profile', currentUser.role],
          },
        ]
      : firebaseUser
      ? [
          {
            id: `profile_${firebaseUser.uid}`,
            tier: 'USER',
            title: `Authenticated Operator: ${operatorLabel}`,
            content: `Verified workspace session synced with cloud account (${firebaseUser.email || 'no email'}).`,
            timestamp: Date.now(),
            privacy: 'USER_PRIVATE',
            tags: ['verified_profile', 'cloud_sync'],
          },
        ]
      : [];

    // Tier 7: KNOWLEDGE_GRAPH (Derived entity-relation triples from real data)
    const graphEntries: LiveMemoryEntry[] = [];
    for (const note of syncedNotes.slice(0, 12)) {
      const ts = toTimestampMs(note.updatedAt, toTimestampMs(note.createdAt));
      graphEntries.push({
        id: `kg_note_${note.id}`,
        tier: 'KNOWLEDGE_GRAPH',
        title: `${operatorLabel} → SAVED_NOTE → ${note.title || 'Untitled'}`,
        content: `Status: ${note.status}${note.tags?.length ? ` · Linked tags: ${note.tags.join(', ')}` : ' · No linked tags'}`,
        timestamp: ts,
        privacy: 'USER_PRIVATE',
        tags: ['entity_relation', 'user_note', ...(note.tags || []).slice(0, 2)],
      });
    }
    for (const auto of automations.slice(0, 10)) {
      graphEntries.push({
        id: `kg_auto_${auto.id}`,
        tier: 'KNOWLEDGE_GRAPH',
        title: `${operatorLabel} → OWNS_WORKFLOW → ${auto.name}`,
        content: `Trigger relation: ${auto.schedule} (${auto.enabled ? 'active' : 'paused'}) · Total executions: ${auto.runCount}`,
        timestamp: auto.updatedAt || auto.createdAt,
        privacy: 'USER_PRIVATE',
        tags: ['entity_relation', 'automation', auto.schedule],
      });
    }
    for (const place of savedPlaces.slice(0, 8)) {
      graphEntries.push({
        id: `kg_place_${place.id}`,
        tier: 'KNOWLEDGE_GRAPH',
        title: `${operatorLabel} → PINNED_LOCATION → ${place.label}`,
        content: `Spatial anchor at (${place.lat.toFixed(3)}, ${place.lng.toFixed(3)})`,
        timestamp: toTimestampMs(place.updatedAt, toTimestampMs(place.createdAt)),
        privacy: 'USER_PRIVATE',
        tags: ['entity_relation', 'location'],
      });
    }
    for (const asset of mediaAssets.slice(0, 8)) {
      graphEntries.push({
        id: `kg_media_${asset.assetId}`,
        tier: 'KNOWLEDGE_GRAPH',
        title: `${operatorLabel} → GENERATED_${asset.type.toUpperCase()} → ${asset.title || asset.assetId}`,
        content: `Produced via ${formatRavionProviderLabel(asset.providerId)} (${sanitizeUserFacingModelText(asset.modelOrService) || 'RAVION Engine'})`,
        timestamp: asset.createdAt || Date.now(),
        privacy: 'USER_PRIVATE',
        tags: ['entity_relation', `media_${asset.type}`],
      });
    }
    graphEntries.sort((a, b) => b.timestamp - a.timestamp);

    // Tier 8: LONG_TERM_ARCHIVE (Media Vault metadata — zero base64 blobs — + archived notes)
    const archivedNotes: LiveMemoryEntry[] = syncedNotes
      .filter((n) => n.status === 'archived')
      .map((n) => ({
        id: `archive_note_${n.id}`,
        tier: 'LONG_TERM_ARCHIVE',
        title: `Archived Note: ${n.title || 'Untitled'}`,
        content: n.content ? n.content.slice(0, 220) : 'Archived Workspace Note.',
        timestamp: toTimestampMs(n.updatedAt, toTimestampMs(n.createdAt)),
        privacy: 'USER_PRIVATE',
        tags: ['archived_note', ...(n.tags || []).slice(0, 3)],
      }));

    const mediaArchiveEntries: LiveMemoryEntry[] = mediaAssets.map((asset) => {
      const sizeKb =
        typeof asset.fileSizeBytes === 'number' && asset.fileSizeBytes > 0
          ? `${Math.max(1, Math.round(asset.fileSizeBytes / 1024))} KB`
          : 'metadata only';
      const engineLabel = formatRavionProviderLabel(asset.providerId);
      const modelLabel = sanitizeUserFacingModelText(asset.modelOrService) || engineLabel;
      return {
        id: `archive_media_${asset.assetId}`,
        tier: 'LONG_TERM_ARCHIVE',
        title: `Media Vault · ${asset.title || `${asset.type.toUpperCase()} Asset`}`,
        content: `Type: ${asset.type.toUpperCase()} · Status: ${asset.status} · Engine: ${engineLabel} (${modelLabel}) · Format: ${asset.mimeType} · Size: ${sizeKb}. Binary stored in Media Vault (no inline blob synced).`,
        timestamp: asset.createdAt || Date.now(),
        privacy: 'USER_PRIVATE',
        tags: [
          'media_vault_metadata',
          asset.type,
          asset.isSimulated ? 'demo' : 'live',
        ],
      };
    });

    const longTermArchiveEntries = [...archivedNotes, ...mediaArchiveEntries].sort(
      (a, b) => b.timestamp - a.timestamp
    );

    return {
      WORKING: workingEntries,
      CONVERSATION: conversationEntries,
      EPISODIC: episodicEntries,
      SEMANTIC: semanticEntries,
      PROJECT: projectEntries,
      USER: userEntries,
      KNOWLEDGE_GRAPH: graphEntries,
      LONG_TERM_ARCHIVE: longTermArchiveEntries,
    };
  }, [workingTurns, sessions, automations, mediaAssets, syncedNotes, savedPlaces, currentUser, firebaseUser]);

  if (!isOpen) return null;

  const trimmedQuery = searchQuery.trim();
  const semanticBackend = getSemanticBackendConfig();

  const filteredByTier: Record<MemoryTier, LiveMemoryEntry[]> = {
    WORKING: filterMemoryEntriesByQuery(entriesByTier.WORKING, trimmedQuery),
    CONVERSATION: filterMemoryEntriesByQuery(entriesByTier.CONVERSATION, trimmedQuery),
    EPISODIC: filterMemoryEntriesByQuery(entriesByTier.EPISODIC, trimmedQuery),
    SEMANTIC: filterMemoryEntriesByQuery(entriesByTier.SEMANTIC, trimmedQuery),
    PROJECT: filterMemoryEntriesByQuery(entriesByTier.PROJECT, trimmedQuery),
    USER: filterMemoryEntriesByQuery(entriesByTier.USER, trimmedQuery),
    KNOWLEDGE_GRAPH: filterMemoryEntriesByQuery(entriesByTier.KNOWLEDGE_GRAPH, trimmedQuery),
    LONG_TERM_ARCHIVE: filterMemoryEntriesByQuery(entriesByTier.LONG_TERM_ARCHIVE, trimmedQuery),
  };

  const ftsEntries: LiveMemoryEntry[] = searchHits.map((hit) => ({
    id: hit.turnId,
    tier: 'CONVERSATION',
    title: `${hit.role.toUpperCase()} · Session ${hit.sessionId}`,
    content: sanitizeUserFacingModelText(hit.snippet || hit.content),
    timestamp: hit.timestamp,
    privacy: 'USER_PRIVATE',
    tags: ['fts5_match', hit.role, hit.workspaceId || 'ravion_main'],
  }));

  const visibleEntries: LiveMemoryEntry[] = trimmedQuery
    ? searchScope === 'tier'
      ? filteredByTier[selectedTier]
      : (() => {
          const allMatches: LiveMemoryEntry[] = [...ftsEntries];
          const seenIds = new Set(ftsEntries.map((e) => e.id));
          for (const tierKey of MEMORY_TIER_ORDER) {
            for (const item of filteredByTier[tierKey]) {
              if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                allMatches.push(item);
              }
            }
          }
          return allMatches.sort((a, b) => b.timestamp - a.timestamp);
        })()
    : entriesByTier[selectedTier];

  const handleExportSnapshot = (format: 'json' | 'md') => {
    if (!isAuthenticated || !exportOwnerUserId) return;
    try {
      const ownerLabel =
        currentUser?.displayName ||
        firebaseUser?.displayName ||
        currentUser?.username ||
        'Operator';
      const snapshot = buildSanitizedMemorySnapshot({
        ownerUserId: exportOwnerUserId,
        ownerLabel,
        entriesByTier,
        semanticBackend,
      });
      const content =
        format === 'json'
          ? formatMemoryExportJson(snapshot)
          : formatMemoryExportMarkdown(snapshot);
      const mime = format === 'json' ? 'application/json' : 'text/markdown';
      const safeOwner = exportOwnerUserId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'user';
      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename = `ravion-memory-${safeOwner}-${dateStamp}.${format}`;

      const blob = new Blob([content], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setExportStatus(
        format === 'json'
          ? `Exported ${snapshot.totalEntries} sanitized entries (JSON)`
          : `Exported ${snapshot.totalEntries} sanitized entries (Markdown)`
      );
      setTimeout(() => setExportStatus(null), 3500);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const tierMeta: Record<
    MemoryTier,
    { label: string; icon: React.ReactNode; color: string; desc: string; badge: string }
  > = {
    WORKING: {
      label: 'Working Memory',
      icon: <Cpu className="w-4 h-4 text-cyan-400" />,
      color: 'border-cyan-500/40 text-cyan-400',
      desc: 'Latest turns from your active SQLite conversation session.',
      badge: 'LIVE SQLITE',
    },
    CONVERSATION: {
      label: 'Conversation Memory',
      icon: <MessageSquare className="w-4 h-4 text-blue-400" />,
      color: 'border-blue-500/40 text-blue-400',
      desc: 'Persisted conversation sessions indexed in SQLite FTS5 for instant full-text search.',
      badge: 'LIVE SQLITE',
    },
    EPISODIC: {
      label: 'Episodic Memory',
      icon: <Clock className="w-4 h-4 text-violet-400" />,
      color: 'border-violet-500/40 text-violet-400',
      desc: 'Chronological timeline derived from your real automation runs and session milestones.',
      badge: 'DERIVED',
    },
    SEMANTIC: {
      label: 'Semantic Memory',
      icon: <Sparkles className="w-4 h-4 text-fuchsia-400" />,
      color: 'border-fuchsia-500/40 text-fuchsia-400',
      desc: semanticBackend.vectorEnabled
        ? `Vector embeddings backend active (${semanticBackend.label}).`
        : 'Local derived keyword & tag index from synced Workspace Notes and session prompts (no external vector DB).',
      badge: semanticBackend.vectorEnabled ? semanticBackend.label : 'LOCAL / DERIVED',
    },
    PROJECT: {
      label: 'Project Memory',
      icon: <FolderGit2 className="w-4 h-4 text-emerald-400" />,
      color: 'border-emerald-500/40 text-emerald-400',
      desc: 'Active automation workflows and saved workspace places.',
      badge: 'LIVE SYNC',
    },
    USER: {
      label: 'User Memory',
      icon: <User className="w-4 h-4 text-amber-400" />,
      color: 'border-amber-500/40 text-amber-400',
      desc: 'Live authenticated operator profile and companion preferences.',
      badge: 'LIVE SYNC',
    },
    KNOWLEDGE_GRAPH: {
      label: 'Knowledge Graph',
      icon: <Share2 className="w-4 h-4 text-sky-400" />,
      color: 'border-sky-500/40 text-sky-400',
      desc: semanticBackend.graphExtractionEnabled
        ? `Automated entity-relation graph extractor active (${semanticBackend.label}).`
        : 'Local derived entity-relation links connecting your profile to notes, workflows, places, and media (no external graph DB).',
      badge: semanticBackend.graphExtractionEnabled ? semanticBackend.label : 'LOCAL / DERIVED',
    },
    LONG_TERM_ARCHIVE: {
      label: 'Long-Term Archive',
      icon: <Archive className="w-4 h-4 text-slate-400" />,
      color: 'border-slate-500/40 text-slate-400',
      desc: 'Archived Workspace Notes and Media Vault metadata (binary blobs remain isolated in local storage).',
      badge: 'LIVE SYNC',
    },
  };

  const activeBadge = tierMeta[selectedTier].badge;
  const badgeClass =
    activeBadge === 'LIVE SQLITE' || activeBadge === 'LIVE SYNC'
      ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
      : 'bg-violet-500/10 border-violet-400/35 text-violet-200';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-xl animate-fade-in select-none"
      role="dialog"
      aria-modal="true"
      aria-label="RAVION Unified Memory Fabric"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-5xl h-[85vh] rounded-2xl glass-panel-highlight border border-white/10 flex flex-col overflow-hidden shadow-2xl outline-none"
      >
        {/* Modal Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between bg-black/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-purple-950/60 border border-purple-500/30">
              <Database className="w-5 h-5 text-purple-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-white tracking-wide">
                  RAVION Unified Memory Fabric
                </h2>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-purple-950/50 text-purple-300 border border-purple-500/30">
                  8-Tier Architecture
                </span>
                {isAuthenticated ? (
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-emerald-950/50 text-emerald-300 border border-emerald-500/35">
                    LIVE SQLITE FTS5
                  </span>
                ) : (
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-amber-950/50 text-amber-300 border border-amber-500/35">
                    SIGN IN REQUIRED
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                All 8 tiers hydrated from live SQLite sessions, FTS5 search, automations, Workspace Notes, Media Vault metadata, and saved places.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {isAuthenticated && (
              <>
                <button
                  type="button"
                  data-testid="memory-export-json"
                  onClick={() => handleExportSnapshot('json')}
                  disabled={isLoading}
                  title="Export sanitized memory snapshot as JSON (no blobs or secrets)"
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 text-xs font-mono text-emerald-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  data-testid="memory-export-md"
                  onClick={() => handleExportSnapshot('md')}
                  disabled={isLoading}
                  title="Export sanitized memory snapshot as Markdown (no blobs or secrets)"
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 text-xs font-mono text-purple-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>MD</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadLiveMemory()}
                  disabled={isLoading}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-cyan-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Memory Fabric"
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 transition-all"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Export Feedback Banner */}
        {exportStatus && (
          <div
            data-testid="memory-export-status"
            className="px-5 py-1.5 bg-emerald-950/35 border-b border-emerald-400/25 text-[11px] font-mono text-emerald-200"
          >
            {exportStatus}
          </div>
        )}

        {/* Search Bar */}
        <div className="px-5 py-3 border-b border-white/5 bg-black/20 flex items-center gap-3">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            data-testid="memory-search-input"
            value={searchQuery}
            disabled={!isAuthenticated}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAuthenticated
                ? 'Search across all 8 memory tiers and SQLite FTS5 conversations...'
                : 'Sign in to search your persisted conversation memory...'
            }
            className="w-full bg-transparent text-sm text-slate-200 placeholder-slate-500 focus:outline-none disabled:opacity-50"
          />
          {isAuthenticated && (
            <div className="inline-flex items-center bg-black/45 rounded-lg border border-white/10 p-0.5 text-[10px] font-mono shrink-0">
              <button
                type="button"
                data-testid="memory-scope-all"
                onClick={() => setSearchScope('all')}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  searchScope === 'all'
                    ? 'bg-purple-500/30 text-purple-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All Tiers
              </button>
              <button
                type="button"
                data-testid="memory-scope-tier"
                onClick={() => setSearchScope('tier')}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  searchScope === 'tier'
                    ? 'bg-purple-500/30 text-purple-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                This Tier
              </button>
            </div>
          )}
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs text-slate-400 hover:text-white shrink-0 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {/* Main Body: Sidebar Tiers + Content Viewport */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Tier Selector */}
          <div className="w-64 border-r border-white/10 p-3 space-y-1.5 overflow-y-auto bg-black/30 shrink-0">
            {(Object.keys(tierMeta) as MemoryTier[]).map((tierKey) => {
              const meta = tierMeta[tierKey];
              const count = trimmedQuery
                ? filteredByTier[tierKey].length
                : entriesByTier[tierKey].length;
              const isSelected = selectedTier === tierKey && (!trimmedQuery || searchScope === 'tier');

              return (
                <button
                  key={tierKey}
                  type="button"
                  onClick={() => {
                    setSelectedTier(tierKey);
                    if (trimmedQuery) {
                      setSearchScope('tier');
                    }
                  }}
                  className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left transition-all text-xs cursor-pointer ${
                    isSelected
                      ? 'bg-purple-900/30 text-white border border-purple-500/40 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {meta.icon}
                    <div className="min-w-0">
                      <div className="font-medium truncate">{meta.label}</div>
                      {(tierKey === 'SEMANTIC' || tierKey === 'KNOWLEDGE_GRAPH') && (
                        <div className="text-[9px] font-mono text-violet-300/80 truncate">
                          {meta.badge}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-black/40 text-slate-300 shrink-0">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Right Content Area */}
          <div className="flex-1 p-5 overflow-y-auto bg-black/10">
            {!isAuthenticated ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
                  <Lock className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-semibold text-white">
                  Sign in to inspect your private Memory Fabric
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  RAVION enforces strict user-scoped authentication on all memory endpoints
                  (<code className="text-cyan-300">/api/memory/sessions</code> and{' '}
                  <code className="text-cyan-300">/api/memory/search</code>). Sign in with a
                  verified account to browse and search your live SQLite conversation memory.
                </p>
              </div>
            ) : (
              <>
                {/* Tier Description Banner */}
                {!trimmedQuery ? (
                  <div className="p-3.5 mb-4 rounded-xl bg-black/40 border border-white/5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5">{tierMeta[selectedTier].icon}</div>
                      <div>
                        <h3 className="text-xs font-semibold text-slate-200">
                          {tierMeta[selectedTier].label}
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {tierMeta[selectedTier].desc}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded shrink-0 border ${badgeClass}`}
                    >
                      {activeBadge}
                    </span>
                  </div>
                ) : (
                  <div className="p-3 mb-4 rounded-xl bg-cyan-950/25 border border-cyan-400/30 flex items-center justify-between text-xs gap-2 flex-wrap">
                    <span className="text-cyan-200 font-mono">
                      {searchScope === 'tier'
                        ? `Filtered ${tierMeta[selectedTier].label} for "${trimmedQuery}"`
                        : `All 8 tiers + SQLite FTS5 results for "${trimmedQuery}"`}
                    </span>
                    <span className="text-slate-400 font-mono">
                      {isSearching ? 'Searching...' : `${visibleEntries.length} match(es)`}
                    </span>
                  </div>
                )}

                {isLoading || isSearching ? (
                  <div className="py-16 text-center text-xs font-mono text-slate-400">
                    {isSearching ? 'Querying SQLite FTS5 index...' : 'Hydrating live workspace memory...'}
                  </div>
                ) : visibleEntries.length === 0 ? (
                  <div className="py-14 px-6 rounded-xl bg-black/30 border border-dashed border-white/10 text-center space-y-2">
                    <Database className="w-7 h-7 text-slate-500 mx-auto" />
                    <h4 className="text-sm font-semibold text-slate-200">
                      {trimmedQuery
                        ? 'No matching conversation memory found'
                        : `No records in ${tierMeta[selectedTier].label} yet`}
                    </h4>
                    <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                      {trimmedQuery
                        ? 'Try a different keyword from your past Chat or Voice sessions.'
                        : selectedTier === 'EPISODIC'
                        ? 'Start a chat session or run an automation to populate your chronological timeline.'
                        : selectedTier === 'SEMANTIC'
                        ? 'Add Workspace Notes with tags or start conversations to build your derived topic index.'
                        : selectedTier === 'PROJECT'
                        ? 'Create an automation workflow or save a location in Maps to populate Project Memory.'
                        : selectedTier === 'KNOWLEDGE_GRAPH'
                        ? 'Save notes, workflows, places, or generate media to build entity-relation links.'
                        : selectedTier === 'LONG_TERM_ARCHIVE'
                        ? 'Archive a Workspace Note or generate Media Vault assets to view archive records here.'
                        : 'Start a Chat or Live Voice conversation and RAVION will persist turns to SQLite FTS5 automatically.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {visibleEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-4 rounded-xl glass-panel border border-white/5 hover:border-white/15 transition-all"
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2 flex-wrap">
                              <span className="break-words">{entry.title}</span>
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/40 text-slate-400">
                                {entry.tier}
                              </span>
                              {(entry.tier === 'SEMANTIC' || entry.tier === 'KNOWLEDGE_GRAPH') && (
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/10 border border-violet-400/30 text-violet-200">
                                  {tierMeta[entry.tier].badge}
                                </span>
                              )}
                            </h4>
                            <p className="text-xs text-slate-300 mt-1 whitespace-pre-wrap break-words">
                              {entry.content}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-slate-400">
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                            <span>{entry.privacy}</span>
                          </div>
                        </div>

                        {/* Metadata and Tags */}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5 mt-3 text-[11px] text-slate-500 font-mono">
                          <span>ID: {entry.id}</span>
                          <span>·</span>
                          <span>{new Date(entry.timestamp).toLocaleString()}</span>
                          <span>·</span>
                          <div className="flex items-center gap-1 flex-wrap">
                            {entry.tags.map((tag) => (
                              <span key={tag} className="text-cyan-400/80">
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
