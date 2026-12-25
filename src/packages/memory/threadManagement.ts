/**
 * Pure conversation thread management helpers for RAVION.
 * Handles title normalization, pin-first sorting, and instant scoped search
 * across thread titles, initial prompts, and recent message snippets.
 */

export const MAX_THREAD_TITLE_LENGTH = 120;

export interface ConversationThreadSummary {
  sessionId: string;
  workspaceId: string;
  createdAt: number;
  lastActiveAt: number;
  initialPrompt?: string;
  title?: string;
  lastMessageSnippet?: string;
  isPinned?: boolean;
  pinnedAt?: number;
}

/**
 * Normalizes a user-provided thread title: strips control characters,
 * collapses consecutive whitespace, trims edges, and caps length.
 */
export function normalizeThreadTitle(raw: string): string {
  const cleaned = (raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > MAX_THREAD_TITLE_LENGTH
    ? cleaned.slice(0, MAX_THREAD_TITLE_LENGTH).trim()
    : cleaned;
}

/**
 * Resolves the display label for a conversation thread, preferring a custom
 * user-assigned title over the initial prompt.
 */
export function getDisplayThreadTitle(
  thread: Pick<ConversationThreadSummary, 'title' | 'initialPrompt'>
): string {
  const custom = typeof thread.title === 'string' ? normalizeThreadTitle(thread.title) : '';
  if (custom) return custom;
  const initial =
    typeof thread.initialPrompt === 'string' ? thread.initialPrompt.trim() : '';
  return initial || 'New conversation';
}

/**
 * Sorts threads with pinned conversations first (most recently pinned first),
 * followed by unpinned threads sorted by lastActiveAt descending.
 */
export function sortThreadsByPinAndRecency<
  T extends Pick<ConversationThreadSummary, 'isPinned' | 'pinnedAt' | 'lastActiveAt'>
>(threads: T[]): T[] {
  return [...threads].sort((a, b) => {
    const aPinned = Boolean(a.isPinned);
    const bPinned = Boolean(b.isPinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (aPinned && bPinned) {
      const aPinTime = a.pinnedAt ?? a.lastActiveAt ?? 0;
      const bPinTime = b.pinnedAt ?? b.lastActiveAt ?? 0;
      if (aPinTime !== bPinTime) return bPinTime - aPinTime;
    }
    return (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0);
  });
}

/**
 * Instant case-insensitive filter across thread title, initial prompt,
 * and recent message snippet, preserving pin-first ordering.
 */
export function filterThreadsLocally<T extends ConversationThreadSummary>(
  threads: T[],
  query: string
): T[] {
  const normalizedQuery = (query || '').trim().toLowerCase();
  if (!normalizedQuery) return sortThreadsByPinAndRecency(threads);

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const matched = threads.filter((thread) => {
    const haystack = [
      thread.title || '',
      thread.initialPrompt || '',
      thread.lastMessageSnippet || '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });

  return sortThreadsByPinAndRecency(matched);
}

/**
 * Escapes LIKE wildcard characters (%, _, \) so user search input is treated
 * strictly as literal text in parameterized SQLite queries.
 */
export function escapeSqlLikePattern(input: string): string {
  return (input || '').replace(/[\\%_]/g, '\\$&');
}

export const ACTIVE_CHAT_SESSION_STORAGE_KEY = 'ravion_active_chat_session_v1';
export const DELETED_CHAT_SESSIONS_STORAGE_KEY = 'ravion_deleted_chat_sessions_v1';
const MAX_TOMBSTONE_COUNT = 100;

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

function getSafeStorage(storage?: KeyValueStorageLike | null): KeyValueStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function scopedKey(base: string, userId?: string | null): string {
  const cleanUser = (userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${base}:${cleanUser}`;
}

export function createFreshSessionId(): string {
  return `session_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}

export function readDeletedSessionTombstones(
  userId?: string | null,
  storage?: KeyValueStorageLike | null
): Set<string> {
  const store = getSafeStorage(storage);
  if (!store) return new Set();
  try {
    const raw = store.getItem(scopedKey(DELETED_CHAT_SESSIONS_STORAGE_KEY, userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0));
  } catch {
    return new Set();
  }
}

export function isSessionTombstoned(
  userId: string | null | undefined,
  sessionId: string | null | undefined,
  storage?: KeyValueStorageLike | null
): boolean {
  const cleanId = (sessionId || '').trim();
  if (!cleanId) return false;
  return readDeletedSessionTombstones(userId, storage).has(cleanId);
}

export function clearDraftKeysForSession(
  sessionId: string,
  storage?: KeyValueStorageLike | null
): void {
  const cleanId = (sessionId || '').trim();
  if (!cleanId) return;
  const targets: KeyValueStorageLike[] = [];
  const primary = getSafeStorage(storage);
  if (primary) targets.push(primary);
  if (storage === undefined && typeof window !== 'undefined' && window.sessionStorage) {
    targets.push(window.sessionStorage);
  }

  for (const store of targets) {
    try {
      if (typeof store.length !== 'number' || typeof store.key !== 'function') continue;
      const toRemove: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key) continue;
        if (
          key.includes(cleanId) &&
          (key.toLowerCase().includes('chat') ||
            key.toLowerCase().includes('draft') ||
            key.toLowerCase().includes('session') ||
            key.toLowerCase().includes('thread'))
        ) {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) {
        store.removeItem(k);
      }
    } catch {
      // Ignore restricted storage environments
    }
  }
}

export function recordDeletedSessionTombstone(
  userId: string | null | undefined,
  sessionId: string,
  storage?: KeyValueStorageLike | null
): Set<string> {
  const cleanId = (sessionId || '').trim();
  const next = readDeletedSessionTombstones(userId, storage);
  if (!cleanId) return next;
  next.delete(cleanId);
  next.add(cleanId);
  const trimmed = Array.from(next).slice(-MAX_TOMBSTONE_COUNT);
  const result = new Set(trimmed);

  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.setItem(scopedKey(DELETED_CHAT_SESSIONS_STORAGE_KEY, userId), JSON.stringify(trimmed));
      const activeKey = scopedKey(ACTIVE_CHAT_SESSION_STORAGE_KEY, userId);
      if (store.getItem(activeKey) === cleanId) {
        store.removeItem(activeKey);
      }
    } catch {
      // Ignore quota / privacy mode errors
    }
  }
  clearDraftKeysForSession(cleanId, storage);
  return result;
}

export function removeDeletedSessionTombstone(
  userId: string | null | undefined,
  sessionId: string,
  storage?: KeyValueStorageLike | null
): Set<string> {
  const cleanId = (sessionId || '').trim();
  const next = readDeletedSessionTombstones(userId, storage);
  if (!cleanId || !next.has(cleanId)) return next;
  next.delete(cleanId);
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.setItem(
        scopedKey(DELETED_CHAT_SESSIONS_STORAGE_KEY, userId),
        JSON.stringify(Array.from(next))
      );
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}

export function readStoredActiveSessionId(
  userId?: string | null,
  storage?: KeyValueStorageLike | null
): string | null {
  const store = getSafeStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(scopedKey(ACTIVE_CHAT_SESSION_STORAGE_KEY, userId))?.trim();
    if (!raw) return null;
    if (readDeletedSessionTombstones(userId, storage).has(raw)) {
      store.removeItem(scopedKey(ACTIVE_CHAT_SESSION_STORAGE_KEY, userId));
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function writeStoredActiveSessionId(
  userId: string | null | undefined,
  sessionId: string | null,
  storage?: KeyValueStorageLike | null
): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  const activeKey = scopedKey(ACTIVE_CHAT_SESSION_STORAGE_KEY, userId);
  try {
    const cleanId = (sessionId || '').trim();
    if (!cleanId || readDeletedSessionTombstones(userId, storage).has(cleanId)) {
      store.removeItem(activeKey);
      return;
    }
    store.setItem(activeKey, cleanId);
  } catch {
    // Ignore storage errors
  }
}

export function clearChatUrlParams(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    let mutated = false;
    for (const param of ['chat', 'session', 'sessionId', 'thread']) {
      if (url.searchParams.has(param)) {
        url.searchParams.delete(param);
        mutated = true;
      }
    }
    if (mutated) {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // Ignore malformed URLs in sandboxed iframes
  }
}

export function readChatUrlSessionParam(userId?: string | null, storage?: KeyValueStorageLike | null): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search || '');
    const candidate = (params.get('chat') || params.get('session') || params.get('sessionId') || '').trim();
    if (!candidate) return null;
    if (isSessionTombstoned(userId, candidate, storage)) {
      clearChatUrlParams();
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

export function filterOutDeletedSessions<T extends { sessionId: string }>(
  sessions: T[],
  deletedIds: ReadonlySet<string>
): T[] {
  if (!deletedIds || deletedIds.size === 0) return sessions;
  return sessions.filter((s) => !deletedIds.has(s.sessionId));
}

export function resolveNextSessionAfterDelete<T extends { sessionId: string }>(
  remainingSessions: T[],
  deletedSessionId: string,
  deletedIds?: ReadonlySet<string>
): string {
  const safeRemaining = remainingSessions.filter(
    (s) => s.sessionId && s.sessionId !== deletedSessionId && !deletedIds?.has(s.sessionId)
  );
  if (safeRemaining.length > 0) {
    return safeRemaining[0].sessionId;
  }
  return createFreshSessionId();
}

