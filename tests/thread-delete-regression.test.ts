import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  ACTIVE_CHAT_SESSION_STORAGE_KEY,
  filterOutDeletedSessions,
  isSessionTombstoned,
  readDeletedSessionTombstones,
  readStoredActiveSessionId,
  recordDeletedSessionTombstone,
  removeDeletedSessionTombstone,
  resolveNextSessionAfterDelete,
  writeStoredActiveSessionId,
  type KeyValueStorageLike,
} from '../src/packages/memory/threadManagement.ts';

function createMemoryStorage(): KeyValueStorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    dump: () => Object.fromEntries(map.entries()),
  };
}

function readRel(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Deleted Chat Thread Persistence & Reopen Regression Suite', () => {
  it('tombstones deleted threads, clears active storage and drafts, and prevents rehydration', () => {
    const store = createMemoryStorage();
    const userId = 'user_del_1';

    writeStoredActiveSessionId(userId, 'sess_alpha', store);
    store.setItem('ravion_chat_draft_sess_alpha', 'unfinished draft');
    store.setItem('ravion_chat_draft_sess_beta', 'keep this draft');

    expect(readStoredActiveSessionId(userId, store)).toBe('sess_alpha');

    // Delete active thread
    const tombstones = recordDeletedSessionTombstone(userId, 'sess_alpha', store);
    expect(tombstones.has('sess_alpha')).toBe(true);
    expect(isSessionTombstoned(userId, 'sess_alpha', store)).toBe(true);

    // Active session key and matching draft must be cleared immediately
    expect(readStoredActiveSessionId(userId, store)).toBeNull();
    expect(store.getItem(`${ACTIVE_CHAT_SESSION_STORAGE_KEY}:${userId}`)).toBeNull();
    expect(store.getItem('ravion_chat_draft_sess_alpha')).toBeNull();
    expect(store.getItem('ravion_chat_draft_sess_beta')).toBe('keep this draft');

    // Attempting to write back a tombstoned active session must be ignored
    writeStoredActiveSessionId(userId, 'sess_alpha', store);
    expect(readStoredActiveSessionId(userId, store)).toBeNull();

    // Stale list response containing deleted ID must be filtered out
    const filtered = filterOutDeletedSessions(
      [
        { sessionId: 'sess_alpha' },
        { sessionId: 'sess_beta' },
      ],
      readDeletedSessionTombstones(userId, store)
    );
    expect(filtered.map((s) => s.sessionId)).toEqual(['sess_beta']);

    // Next session after deleting active thread picks remaining thread, or a fresh ID if empty
    expect(
      resolveNextSessionAfterDelete(filtered, 'sess_alpha', tombstones)
    ).toBe('sess_beta');

    const fresh = resolveNextSessionAfterDelete([], 'sess_alpha', tombstones);
    expect(fresh).toMatch(/^session_\d+_[a-z0-9]+$/);
    expect(fresh).not.toBe('sess_alpha');

    // Failed server delete rollback clears tombstone cleanly
    removeDeletedSessionTombstone(userId, 'sess_alpha', store);
    expect(isSessionTombstoned(userId, 'sess_alpha', store)).toBe(false);
  });

  it('deletes active threads permanently from SQLite, FTS5 search, and session list with strict per-user isolation', async () => {
    const app = createRavionApp(':memory:');
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const stamp = Date.now();
      const regA = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `del_a_${stamp}`,
            email: `del_a_${stamp}@ravion.test`,
            password: 'StrongPassword!2026',
          }),
        })
      ).json();
      const regB = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `del_b_${stamp}`,
            email: `del_b_${stamp}@ravion.test`,
            password: 'StrongPassword!2026',
          }),
        })
      ).json();

      const authA = {
        Authorization: `Bearer ${regA.session.token}`,
        'Content-Type': 'application/json',
      };
      const authB = {
        Authorization: `Bearer ${regB.session.token}`,
        'Content-Type': 'application/json',
      };

      // Seed 2 threads for User A and 1 thread for User B
      for (const [sid, text] of [
        ['thread_active_delete', 'unique_deleted_phoenix_phrase'],
        ['thread_keep_alive', 'unique_surviving_comet_phrase'],
      ] as const) {
        const res = await fetch(`${baseUrl}/api/memory/session/turn`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            identity: {
              tenantId: 'default_tenant',
              userId: regA.user.id,
              workspaceId: 'ravion_main',
              sessionId: sid,
            },
            turn: { role: 'user', content: text },
          }),
        });
        expect(res.status).toBe(200);
      }

      await fetch(`${baseUrl}/api/memory/session/turn`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          identity: {
            tenantId: 'default_tenant',
            userId: regB.user.id,
            workspaceId: 'ravion_main',
            sessionId: 'thread_active_delete',
          },
          turn: { role: 'user', content: 'bob_private_same_session_id' },
        }),
      });

      // Delete User A's active thread (must enforce no-store and return deleted: true)
      const delRes = await fetch(
        `${baseUrl}/api/memory/session?workspaceId=ravion_main&sessionId=thread_active_delete`,
        {
          method: 'DELETE',
          headers: authA,
        }
      );
      expect(delRes.status).toBe(200);
      expect(delRes.headers.get('cache-control')).toContain('no-store');
      const delBody = await delRes.json();
      expect(delBody.success).toBe(true);
      expect(delBody.deleted).toBe(true);

      // Simulate reload / re-sync for User A
      const listA = await (
        await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, { headers: authA })
      ).json();
      expect(listA.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual([
        'thread_keep_alive',
      ]);

      const turnsDeleted = await (
        await fetch(
          `${baseUrl}/api/memory/session?workspaceId=ravion_main&sessionId=thread_active_delete`,
          { headers: authA }
        )
      ).json();
      expect(turnsDeleted.turns).toEqual([]);

      // FTS5 search must no longer return deleted message
      const searchA = await (
        await fetch(
          `${baseUrl}/api/memory/search?workspaceId=ravion_main&query=unique_deleted_phoenix_phrase`,
          { headers: authA }
        )
      ).json();
      expect(searchA.results || []).toEqual([]);

      // User B's thread with the same sessionId must remain completely untouched
      const listB = await (
        await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, { headers: authB })
      ).json();
      expect(listB.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual([
        'thread_active_delete',
      ]);

      // Clear Chat History for User A clears remaining thread and leaves User B untouched
      const clearRes = await fetch(`${baseUrl}/api/privacy/clear-history`, {
        method: 'POST',
        headers: authA,
      });
      expect(clearRes.status).toBe(200);
      expect(clearRes.headers.get('cache-control')).toContain('no-store');

      const listAAfterClear = await (
        await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, { headers: authA })
      ).json();
      expect(listAAfterClear.sessions).toEqual([]);

      const listBAfterClear = await (
        await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, { headers: authB })
      ).json();
      expect(listBAfterClear.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual([
        'thread_active_delete',
      ]);
    } finally {
      server.close();
    }
  });

  it('wires tombstone guards, cloud deletion, and Clear Chat History reset across ChatWorkspace, Dashboard, and Settings', () => {
    const chat = readRel('src/components/ChatWorkspace.tsx');
    expect(chat).not.toContain("externalSessionId || 'session_prod_01'");
    expect(chat).toContain('recordDeletedSessionTombstone');
    expect(chat).toContain('resolveNextSessionAfterDelete');
    expect(chat).toContain('deleteConversationThread');
    expect(chat).toContain('sessionLoadSeqRef');
    expect(chat).toContain('listLoadSeqRef');
    expect(chat).toContain('clearChatUrlParams');

    const dash = readRel('src/components/Dashboard.tsx');
    expect(dash).not.toContain("useState<string>('session_prod_01')");
    expect(dash).toContain('isSessionTombstoned');
    expect(dash).toContain('onChatHistoryCleared');
    expect(dash).toContain('recordDeletedSessionTombstone');

    const settings = readRel('src/components/SettingsControlPanel.tsx');
    expect(settings).toContain('clearAllCloudConversations');
    expect(settings).toContain('onChatHistoryCleared?.()');

    const sync = readRel('src/services/firebaseSyncService.ts');
    expect(sync).toContain('export async function deleteCloudConversation');
    expect(sync).toContain('export async function clearAllCloudConversations');
  });
});
