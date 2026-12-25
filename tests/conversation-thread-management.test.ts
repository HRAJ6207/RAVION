import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  escapeSqlLikePattern,
  filterThreadsLocally,
  getDisplayThreadTitle,
  normalizeThreadTitle,
  sortThreadsByPinAndRecency,
  type ConversationThreadSummary,
} from '../src/packages/memory/threadManagement.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Conversation Thread Management & Search', () => {
  describe('pure threadManagement helpers', () => {
    it('normalizes titles, resolves display labels, and escapes SQL LIKE wildcards', () => {
      expect(normalizeThreadTitle('  Hello\n\tWorld  ')).toBe('Hello World');
      expect(normalizeThreadTitle('a'.repeat(180)).length).toBe(120);
      expect(normalizeThreadTitle('   ')).toBe('');

      expect(
        getDisplayThreadTitle({ title: 'Sprint Plan', initialPrompt: 'hi there' })
      ).toBe('Sprint Plan');
      expect(
        getDisplayThreadTitle({ title: '', initialPrompt: 'Tell me about space' })
      ).toBe('Tell me about space');
      expect(getDisplayThreadTitle({})).toBe('New conversation');

      expect(escapeSqlLikePattern('100%_done\\now')).toBe('100\\%\\_done\\\\now');
    });

    it('sorts pinned threads first by pinnedAt DESC, then by lastActiveAt DESC', () => {
      const threads: ConversationThreadSummary[] = [
        { sessionId: 's1', workspaceId: 'w', createdAt: 1, lastActiveAt: 500, isPinned: false },
        { sessionId: 's2', workspaceId: 'w', createdAt: 1, lastActiveAt: 100, isPinned: true, pinnedAt: 200 },
        { sessionId: 's3', workspaceId: 'w', createdAt: 1, lastActiveAt: 300, isPinned: true, pinnedAt: 400 },
        { sessionId: 's4', workspaceId: 'w', createdAt: 1, lastActiveAt: 900, isPinned: false },
      ];
      expect(sortThreadsByPinAndRecency(threads).map((t) => t.sessionId)).toEqual([
        's3',
        's2',
        's4',
        's1',
      ]);
    });

    it('filters threads instantly across title, initialPrompt, and lastMessageSnippet', () => {
      const threads: ConversationThreadSummary[] = [
        {
          sessionId: 't1',
          workspaceId: 'w',
          createdAt: 1,
          lastActiveAt: 300,
          title: 'Launch Checklist',
          initialPrompt: 'Create release plan',
          lastMessageSnippet: 'All checks passed',
        },
        {
          sessionId: 't2',
          workspaceId: 'w',
          createdAt: 1,
          lastActiveAt: 200,
          initialPrompt: 'Design ocean poster',
          lastMessageSnippet: 'Blue bioluminescence theme',
          isPinned: true,
          pinnedAt: 500,
        },
        {
          sessionId: 't3',
          workspaceId: 'w',
          createdAt: 1,
          lastActiveAt: 100,
          title: 'Budget Review',
          lastMessageSnippet: 'Quarterly cloud invoice summary',
        },
      ];

      expect(filterThreadsLocally(threads, 'launch plan').map((t) => t.sessionId)).toEqual(['t1']);
      expect(filterThreadsLocally(threads, 'bioluminescence').map((t) => t.sessionId)).toEqual(['t2']);
      expect(filterThreadsLocally(threads, 'invoice').map((t) => t.sessionId)).toEqual(['t3']);
      expect(filterThreadsLocally(threads, '').map((t) => t.sessionId)).toEqual(['t2', 't1', 't3']);
    });
  });

  describe('SQLite thread persistence & cross-user ownership isolation', () => {
    it('supports pin, rename, wildcard-safe search, and strict owner-scoped deletion', () => {
      const storage = new SqliteDurableStorageEngine(':memory:');
      const alice = { tenantId: 'default_tenant', userId: 'alice_1', workspaceId: 'ravion_main', sessionId: 's_a1' };
      const alice2 = { ...alice, sessionId: 's_a2' };
      const bob = { tenantId: 'default_tenant', userId: 'bob_1', workspaceId: 'ravion_main', sessionId: 's_b1' };

      storage.conversations.appendTurn(alice, { role: 'user', content: 'Alpha budget 50%_done' }, alice);
      storage.conversations.appendTurn(alice2, { role: 'user', content: 'Roadmap for Q4' }, alice2);
      storage.conversations.appendTurn(bob, { role: 'user', content: 'Bob secret project alpha' }, bob);

      // Pin & rename Alice's first thread
      const renamed = storage.conversations.updateSessionMetadata?.(
        alice,
        { title: '  Q4 Finance  ', isPinned: true },
        alice
      );
      expect(renamed?.title).toBe('Q4 Finance');
      expect(renamed?.isPinned).toBe(true);

      // Alice sees pinned thread first and never sees Bob's thread
      const aliceList = storage.conversations.listSessions?.('default_tenant', 'alice_1', 'ravion_main') || [];
      expect(aliceList.map((s) => s.sessionId)).toEqual(['s_a1', 's_a2']);
      expect(aliceList[0].title).toBe('Q4 Finance');
      expect(aliceList[0].lastMessageSnippet).toContain('Alpha budget');

      // Wildcard-safe search finds exact literal '50%_' and ignores Bob's 'alpha'
      const pctMatches =
        storage.conversations.listSessions?.('default_tenant', 'alice_1', 'ravion_main', '50%_') || [];
      expect(pctMatches.map((s) => s.sessionId)).toEqual(['s_a1']);

      const alphaMatches =
        storage.conversations.listSessions?.('default_tenant', 'alice_1', 'ravion_main', 'alpha') || [];
      expect(alphaMatches.map((s) => s.sessionId)).toEqual(['s_a1']);

      const titleMatches =
        storage.conversations.listSessions?.('default_tenant', 'alice_1', 'ravion_main', 'finance') || [];
      expect(titleMatches.map((s) => s.sessionId)).toEqual(['s_a1']);

      // Cross-user mutation rejected by ownership guard
      expect(() =>
        storage.conversations.updateSessionMetadata?.(alice, { title: 'Hacked' }, bob)
      ).toThrow(/violation/i);
      expect(() => storage.conversations.deleteSession?.(alice, bob)).toThrow(/violation/i);

      // Clear title & unpin works for owner
      const cleared = storage.conversations.updateSessionMetadata?.(
        alice,
        { title: null, isPinned: false },
        alice
      );
      expect(cleared?.title).toBeUndefined();
      expect(cleared?.isPinned).toBe(false);

      // Delete works strictly for owner
      expect(storage.conversations.deleteSession?.(alice, alice)).toBe(true);
      expect(storage.conversations.deleteSession?.(alice, alice)).toBe(false);

      const remainingBob = storage.conversations.listSessions?.('default_tenant', 'bob_1', 'ravion_main') || [];
      expect(remainingBob.map((s) => s.sessionId)).toEqual(['s_b1']);

      storage.close();
    });
  });

  describe('Server API endpoints & ownership isolation', () => {
    it('protects PATCH/GET/DELETE thread routes with auth, validation, no-store headers, and owner isolation', async () => {
      const app = createRavionApp(':memory:');
      const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        // Unauthenticated requests rejected
        expect(
          (
            await fetch(`${baseUrl}/api/memory/session`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId: 's1', title: 'Nope' }),
            })
          ).status
        ).toBe(401);

        const stamp = Date.now();
        const regA = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `thread_a_${stamp}`,
              email: `thread_a_${stamp}@ravion.test`,
              password: 'StrongPassword!2026',
            }),
          })
        ).json();
        const tokenA = regA.session.token as string;
        const userAId = regA.user.id as string;

        const regB = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `thread_b_${stamp}`,
              email: `thread_b_${stamp}@ravion.test`,
              password: 'StrongPassword!2026',
            }),
          })
        ).json();
        const tokenB = regB.session.token as string;
        const userBId = regB.user.id as string;

        const authA = { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' };
        const authB = { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' };

        // Create threads for Alice & Bob
        await fetch(`${baseUrl}/api/memory/session/turn`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            identity: { tenantId: 'default_tenant', userId: userAId, workspaceId: 'ravion_main', sessionId: 'thr_a1' },
            turn: { role: 'user', content: 'Solar rooftop estimate in Pune' },
          }),
        });
        await fetch(`${baseUrl}/api/memory/session/turn`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            identity: { tenantId: 'default_tenant', userId: userAId, workspaceId: 'ravion_main', sessionId: 'thr_a2' },
            turn: { role: 'user', content: 'Weekly grocery list' },
          }),
        });
        await fetch(`${baseUrl}/api/memory/session/turn`, {
          method: 'POST',
          headers: authB,
          body: JSON.stringify({
            identity: { tenantId: 'default_tenant', userId: userBId, workspaceId: 'ravion_main', sessionId: 'thr_b1' },
            turn: { role: 'user', content: 'Bob private solar draft' },
          }),
        });

        // Validation errors on PATCH
        expect(
          (
            await fetch(`${baseUrl}/api/memory/session`, {
              method: 'PATCH',
              headers: authA,
              body: JSON.stringify({ sessionId: 'bad/id', title: 'Nope' }),
            })
          ).status
        ).toBe(400);

        expect(
          (
            await fetch(`${baseUrl}/api/memory/session`, {
              method: 'PATCH',
              headers: authA,
              body: JSON.stringify({ sessionId: 'thr_a1', title: 'x'.repeat(130) }),
            })
          ).status
        ).toBe(400);

        expect(
          (
            await fetch(`${baseUrl}/api/memory/session`, {
              method: 'PATCH',
              headers: authA,
              body: JSON.stringify({ sessionId: 'thr_a1', isPinned: 'yes' }),
            })
          ).status
        ).toBe(400);

        // Owner renames & pins thread
        const patchRes = await fetch(`${baseUrl}/api/memory/session`, {
          method: 'PATCH',
          headers: authA,
          body: JSON.stringify({
            identity: { tenantId: 'default_tenant', userId: userAId, workspaceId: 'ravion_main', sessionId: 'thr_a1' },
            title: 'Home Solar Plan',
            isPinned: true,
          }),
        });
        expect(patchRes.status).toBe(200);
        expect(patchRes.headers.get('cache-control')).toContain('no-store');
        const patchData = await patchRes.json();
        expect(patchData.session.title).toBe('Home Solar Plan');
        expect(patchData.session.isPinned).toBe(true);

        // Bob cannot rename Alice's thread (403 on mismatched userId, 404 under Bob's own enforced identity)
        const crossUserWithSpoof = await fetch(`${baseUrl}/api/memory/session`, {
          method: 'PATCH',
          headers: authB,
          body: JSON.stringify({
            identity: { tenantId: 'default_tenant', userId: userAId, workspaceId: 'ravion_main', sessionId: 'thr_a1' },
            title: 'Hijacked',
          }),
        });
        expect([403, 404]).toContain(crossUserWithSpoof.status);

        const crossUserOwnScope = await fetch(`${baseUrl}/api/memory/session`, {
          method: 'PATCH',
          headers: authB,
          body: JSON.stringify({
            sessionId: 'thr_a1',
            title: 'Hijacked',
          }),
        });
        expect(crossUserOwnScope.status).toBe(404);

        // Search ?q=solar returns only Alice's thread for Alice
        const searchRes = await fetch(
          `${baseUrl}/api/memory/sessions?workspaceId=ravion_main&q=solar`,
          { headers: { Authorization: `Bearer ${tokenA}` } }
        );
        expect(searchRes.status).toBe(200);
        expect(searchRes.headers.get('cache-control')).toContain('no-store');
        const searchData = await searchRes.json();
        expect(searchData.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual(['thr_a1']);
        expect(searchData.sessions[0].title).toBe('Home Solar Plan');

        // Delete under Bob's token cannot wipe Alice's thread
        const crossDelete = await fetch(
          `${baseUrl}/api/memory/session?workspaceId=ravion_main&sessionId=thr_a1`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${tokenB}` } }
        );
        expect(crossDelete.status).toBe(200);
        expect((await crossDelete.json()).deleted).toBe(false);

        // Owner deletes Alice's thread cleanly
        const ownerDelete = await fetch(
          `${baseUrl}/api/memory/session?workspaceId=ravion_main&sessionId=thr_a1`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${tokenA}` } }
        );
        expect(ownerDelete.status).toBe(200);
        expect((await ownerDelete.json()).deleted).toBe(true);

        const afterDelete = await (
          await fetch(`${baseUrl}/api/memory/sessions?workspaceId=ravion_main`, {
            headers: { Authorization: `Bearer ${tokenA}` },
          })
        ).json();
        expect(afterDelete.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual(['thr_a2']);
      } finally {
        server.close();
      }
    });
  });

  describe('UI, white-label, and security contracts', () => {
    it('wires mobile-safe overflow menu, pin, rename, delete confirmation, and instant search in ChatWorkspace', () => {
      const chat = readProjectFile('src/components/ChatWorkspace.tsx');
      expect(chat).toContain('thread-menu-btn-');
      expect(chat).toContain('thread-action-pin');
      expect(chat).toContain('thread-action-rename');
      expect(chat).toContain('thread-action-delete');
      expect(chat).toContain('thread-delete-confirm-btn');
      expect(chat).toContain('thread-delete-cancel-btn');
      expect(chat).toContain('thread-rename-input');
      expect(chat).toContain('pinned-threads-section');
      expect(chat).toContain('filterThreadsLocally');
      expect(chat).toContain('overflow-x-hidden');
      expect(chat).toContain('sanitizeUserFacingModelText');
      expect(chat).not.toContain('dangerouslySetInnerHTML');
    });

    it('preserves EMAIL_NOT_VERIFIED checks, SW network-only /api/* rule, browser_sandbox, and billing gates', () => {
      const server = readProjectFile('server.ts');
      expect(server).toContain("app.patch('/api/memory/session'");
      expect(server).toContain('EMAIL_NOT_VERIFIED');
      expect(server).toContain('browser_sandbox');
      expect(server).toContain('/api/billing/activate');

      const sw = readProjectFile('public/sw.js');
      expect(sw).toContain('/api/');
    });
  });
});
