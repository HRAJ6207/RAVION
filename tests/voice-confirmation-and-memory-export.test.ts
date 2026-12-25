import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { createRavionApp } from '../server.ts';
import { classifyVoiceActionForConfirmation } from '../src/packages/capabilities/voiceActionConfirmation.ts';
import {
  buildSanitizedMemorySnapshot,
  filterMemoryEntriesByQuery,
  formatMemoryExportJson,
  formatMemoryExportMarkdown,
  ExportableMemoryEntry,
} from '../src/packages/memory/memoryExport.ts';
import {
  getSemanticBackendConfig,
  registerSemanticBackend,
  resetSemanticBackendConfig,
} from '../src/packages/memory/semanticBackendConfig.ts';
import type { MemoryTier } from '../src/packages/memory/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeEmptyTierMap(): Record<MemoryTier, ExportableMemoryEntry[]> {
  return {
    WORKING: [],
    CONVERSATION: [],
    EPISODIC: [],
    SEMANTIC: [],
    PROJECT: [],
    USER: [],
    KNOWLEDGE_GRAPH: [],
    LONG_TERM_ARCHIVE: [],
  };
}

describe('Voice-to-Action Confirmation & Memory Search/Export', () => {
  afterEach(() => {
    resetSemanticBackendConfig();
  });

  describe('classifyVoiceActionForConfirmation', () => {
    it('flags dictated note saves (English & Hinglish) for pre-dispatch confirmation', () => {
      const en = classifyVoiceActionForConfirmation({
        prompt: 'Note down call architect tomorrow #build #design',
      });
      expect(en).not.toBeNull();
      expect(en?.kind).toBe('note');
      expect(en?.capabilityId).toBe('workspace.notes.create');
      expect(en?.label).toBe('Save Note');
      expect(en?.requiresConfirmation).toBe(true);
      expect(en?.summary).toContain('#build');

      const hi = classifyVoiceActionForConfirmation({
        prompt: 'Isey note mein save karo',
        previousAssistantText: 'Launch readiness checklist finalized.',
      });
      expect(hi?.kind).toBe('note');
      expect(hi?.summary).toContain('Previous reply');
    });

    it('flags dictated automations/reminders with timezone readout', () => {
      const daily = classifyVoiceActionForConfirmation({
        prompt: 'Remind me every morning at 8 to review priorities',
        timezone: 'Asia/Kolkata',
      });
      expect(daily).not.toBeNull();
      expect(daily?.kind).toBe('automation');
      expect(daily?.capabilityId).toBe('automation.schedule.create');
      expect(daily?.label).toBe('Schedule Automation');
      expect(daily?.summary).toContain('Daily at 08:00 (Asia/Kolkata)');
    });

    it('flags dictated media generation requests with quota notice', () => {
      const img = classifyVoiceActionForConfirmation({
        prompt: 'Create an image of Jaipur palace at sunset 16:9',
      });
      expect(img?.kind).toBe('media');
      expect(img?.capabilityId).toBe('media.image.generate');
      expect(img?.label).toBe('Generate Image');
      expect(img?.summary).toContain('16:9');
      expect(img?.summary).toContain('quota');

      const music = classifyVoiceActionForConfirmation({
        prompt: 'Compose a calm lo-fi music track',
      });
      expect(music?.kind).toBe('media');
      expect(music?.capabilityId).toBe('media.music.generate');
      expect(music?.label).toBe('Compose Music');
    });

    it('skips confirmation for ordinary Q&A and vision analysis bypasses', () => {
      expect(
        classifyVoiceActionForConfirmation({
          prompt: 'What is the distance between Delhi and Jaipur?',
        })
      ).toBeNull();
      expect(
        classifyVoiceActionForConfirmation({
          prompt: 'Describe this photo and note down what you see',
        })
      ).toBeNull();
      expect(classifyVoiceActionForConfirmation({ prompt: '   ' })).toBeNull();
    });
  });

  describe('Memory Visualizer Search & Sanitized Export utilities', () => {
    it('filters memory entries across title, content, tags, id, and tier with multi-term matching', () => {
      const entries: ExportableMemoryEntry[] = [
        {
          id: 'note_1',
          tier: 'SEMANTIC',
          title: 'Topic Concept: architecture',
          content: 'Referenced in Workspace Notes',
          timestamp: 1000,
          privacy: 'USER_PRIVATE',
          tags: ['derived_index', 'refs_3'],
        },
        {
          id: 'auto_1',
          tier: 'PROJECT',
          title: 'Workflow: Morning Briefing',
          content: 'Daily summary at 08:00',
          timestamp: 2000,
          privacy: 'USER_PRIVATE',
          tags: ['automation', 'daily'],
        },
      ];

      expect(filterMemoryEntriesByQuery(entries, '')).toHaveLength(2);
      expect(filterMemoryEntriesByQuery(entries, 'architecture semantic')).toHaveLength(1);
      expect(filterMemoryEntriesByQuery(entries, 'morning daily')).toHaveLength(1);
      expect(filterMemoryEntriesByQuery(entries, 'nonexistent')).toHaveLength(0);
    });

    it('rejects unauthenticated exports without ownerUserId', () => {
      expect(() =>
        buildSanitizedMemorySnapshot({
          ownerUserId: '   ',
          ownerLabel: 'Guest',
          entriesByTier: makeEmptyTierMap(),
          semanticBackend: getSemanticBackendConfig(),
        })
      ).toThrow(/Sign in is required/i);
    });

    it('strips binary blobs, redacts secrets, and keeps white-label & backend labels honest', () => {
      const fakeKey = ['AIzaSy', 'A'.repeat(33)].join('');
      const fakeBearer = `Bearer ${'z'.repeat(40)}`;
      const fakeBlob = `data:image/png;base64,${'QUJD'.repeat(20)}`;
      const fakeLongRawB64 = 'B'.repeat(200);

      const map = makeEmptyTierMap();
      map.CONVERSATION = [
        {
          id: 'sess_1',
          tier: 'CONVERSATION',
          title: `Debug ${fakeKey}`,
          content: `Auth: ${fakeBearer}\nBlob: ${fakeBlob}\nRaw: ${fakeLongRawB64}`,
          timestamp: 1700000000000,
          privacy: 'USER_PRIVATE',
          tags: ['sqlite_durable', fakeKey],
        },
      ];
      map.SEMANTIC = [
        {
          id: 'sem_1',
          tier: 'SEMANTIC',
          title: 'Topic Concept: planning',
          content: 'Derived locally from Workspace Notes.',
          timestamp: 1700000001000,
          privacy: 'USER_PRIVATE',
          tags: ['derived_index'],
        },
      ];

      const snapshot = buildSanitizedMemorySnapshot({
        ownerUserId: 'user_abc_123',
        ownerLabel: 'HR.Himanshu',
        entriesByTier: map,
        semanticBackend: getSemanticBackendConfig(),
        nowMs: 1700000002000,
      });

      const jsonOut = formatMemoryExportJson(snapshot);
      const mdOut = formatMemoryExportMarkdown(snapshot);

      for (const output of [jsonOut, mdOut]) {
        expect(output).not.toContain(fakeKey);
        expect(output).not.toContain('z'.repeat(40));
        expect(output).not.toContain('data:image/png;base64,');
        expect(output).not.toContain(fakeLongRawB64);
        expect(output).toContain('[BINARY_EXCLUDED]');
        expect(output).toContain('LOCAL / DERIVED');
        expect(output).toContain('user_abc_123');
      }

      // Verify custom registered backend label propagates cleanly
      const custom = registerSemanticBackend({
        mode: 'external_vector',
        vectorEnabled: true,
        graphExtractionEnabled: true,
        label: 'EXTERNAL VECTOR',
      });
      const customSnap = buildSanitizedMemorySnapshot({
        ownerUserId: 'user_abc_123',
        ownerLabel: 'HR.Himanshu',
        entriesByTier: map,
        semanticBackend: custom,
      });
      expect(formatMemoryExportMarkdown(customSnap)).toContain('SEMANTIC (EXTERNAL VECTOR)');
      expect(formatMemoryExportMarkdown(customSnap)).toContain('KNOWLEDGE_GRAPH (EXTERNAL VECTOR)');
    });
  });

  describe('UI Contracts & Server Security Regression', () => {
    it('wires pre-dispatch voice confirmation in ChatWorkspace and multi-tier search/export in MemoryVisualizerModal', () => {
      const chatSrc = readProjectFile('src/components/ChatWorkspace.tsx');
      expect(chatSrc).toContain('classifyVoiceActionForConfirmation');
      expect(chatSrc).toContain('voice-action-confirm-card');
      expect(chatSrc).toContain('voice-action-confirm-input');
      expect(chatSrc).toContain('voice-action-cancel-button');
      expect(chatSrc).toContain('voice-action-confirm-button');
      expect(chatSrc).toContain('bypassVoiceConfirm: true');
      expect(chatSrc).toContain('Review voice command before running');

      const memorySrc = readProjectFile('src/components/MemoryVisualizerModal.tsx');
      expect(memorySrc).toContain('filterMemoryEntriesByQuery');
      expect(memorySrc).toContain('buildSanitizedMemorySnapshot');
      expect(memorySrc).toContain('formatMemoryExportJson');
      expect(memorySrc).toContain('formatMemoryExportMarkdown');
      expect(memorySrc).toContain('memory-search-input');
      expect(memorySrc).toContain('memory-scope-all');
      expect(memorySrc).toContain('memory-scope-tier');
      expect(memorySrc).toContain('memory-export-json');
      expect(memorySrc).toContain('memory-export-md');
      expect(memorySrc).toContain('LOCAL / DERIVED');
    });

    it('keeps memory auth, desktop-companion browser_sandbox, and billing activate gates intact', async () => {
      const app = createRavionApp(':memory:');
      const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        expect((await fetch(`${baseUrl}/api/memory/sessions`)).status).toBe(401);
        expect((await fetch(`${baseUrl}/api/memory/search?query=test`)).status).toBe(401);

        const stamp = Date.now();
        const reg = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `ux_polish_${stamp}`,
              email: `ux_polish_${stamp}@ravion.test`,
              password: 'StrongPassword!2026',
            }),
          })
        ).json();
        const token = reg.session.token as string;

        const companion = await (
          await fetch(`${baseUrl}/api/desktop-companion/status`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json();
        expect(companion.capabilityMode).toBe('browser_sandbox');

        const activate = await fetch(`${baseUrl}/api/billing/activate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ licenseKey: 'INVALID-TEST-KEY', pro: true }),
        });
        expect(activate.status).toBeGreaterThanOrEqual(400);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
