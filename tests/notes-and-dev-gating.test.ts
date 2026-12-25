import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getDeveloperModeStorageKey,
  loadDeveloperMode,
  saveDeveloperMode,
} from '../src/shared/developerMode.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function exists(relPath: string): boolean {
  return fs.existsSync(path.resolve(process.cwd(), relPath));
}

describe('Synced Notes UI, Developer Mode Gating, and Orphan Cleanup', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const store = new Map<string, string>();
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const mockWindow = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (event: { type?: string }) => {
        const type = event?.type;
        if (!type) return true;
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
        return true;
      },
    };
    (globalThis as { window: unknown }).window = mockWindow;
  });

  afterEach(() => {
    (globalThis as { window: unknown }).window = originalWindow;
  });

  it('defaults developerMode to false and isolates storage per user', () => {
    expect(loadDeveloperMode('user-a')).toBe(false);
    expect(loadDeveloperMode('user-b')).toBe(false);
    expect(getDeveloperModeStorageKey('user-a')).toBe('ravion_developer_mode_user-a');

    saveDeveloperMode(true, 'user-a');
    expect(loadDeveloperMode('user-a')).toBe(true);
    expect(loadDeveloperMode('user-b')).toBe(false);

    saveDeveloperMode(false, 'user-a');
    expect(loadDeveloperMode('user-a')).toBe(false);
  });

  it('gates Governed Agent Studio and MCP Inspector behind developerMode in Automations and Settings', () => {
    const automationSrc = read('src/components/AutomationWorkflowPanel.tsx');
    expect(automationSrc).toContain('loadDeveloperMode(devUserId)');
    expect(automationSrc).toContain('subscribeDeveloperMode');
    expect(automationSrc).toContain("useState<'workflows' | 'agents' | 'mcp' | 'desktop'>('workflows')");
    expect(automationSrc).toContain('developerMode && (');
    expect(automationSrc).toContain("developerMode && subTab === 'agents'");
    expect(automationSrc).toContain("developerMode && subTab === 'mcp'");
    expect(automationSrc).toContain("developerMode && subTab === 'desktop'");
    expect(automationSrc).toContain('data-testid="automation-developer-toggle"');

    const settingsSrc = read('src/components/SettingsControlPanel.tsx');
    expect(settingsSrc).toContain('Developer Controls');
    expect(settingsSrc).toContain('data-testid="settings-developer-mode-toggle"');
    expect(settingsSrc).toContain('saveDeveloperMode');

    const dashboardSrc = read('src/components/Dashboard.tsx');
    expect(dashboardSrc).toContain("automation: 'Automations'");
    expect(dashboardSrc).not.toContain("'Automations & Agent Studio'");

    const topNavSrc = read('src/components/TopNavigation.tsx');
    expect(topNavSrc).not.toContain('Automations &amp; Agents');
  });

  it('wires McpInspectorPanel to /api/mcp/tools, /api/mcp/tools/invoke, and /api/mcp/audit', () => {
    const clientSrc = read('src/services/intelligenceClient.ts');
    expect(clientSrc).toContain("'/api/mcp/tools'");
    expect(clientSrc).toContain("'/api/mcp/tools/invoke'");
    expect(clientSrc).toContain("'/api/mcp/audit'");

    const mcpSrc = read('src/components/McpInspectorPanel.tsx');
    expect(mcpSrc).toContain('intelligenceClient.listMcpTools()');
    expect(mcpSrc).toContain('intelligenceClient.invokeMcpTool(');
    expect(mcpSrc).toContain('intelligenceClient.getMcpAuditLogs()');
    expect(mcpSrc).toContain('selectedTool.requiresApproval');
    expect(mcpSrc).toContain('userApproved');
  });

  it('exposes Firestore /users/{uid}/notes/{id} CRUD and NotesWorkspaceModal actions cleanly', () => {
    const syncSrc = read('src/services/firebaseSyncService.ts');
    expect(syncSrc).toContain('export async function createCloudNote(');
    expect(syncSrc).toContain('export async function updateCloudNote(');
    expect(syncSrc).toContain('export async function archiveCloudNote(');
    expect(syncSrc).toContain('export async function deleteCloudNote(');

    const ctxSrc = read('src/contexts/FirebaseContext.tsx');
    expect(ctxSrc).toContain('syncedNotes: CloudSyncedNote[]');
    expect(ctxSrc).toContain('addNote:');
    expect(ctxSrc).toContain('updateNote:');
    expect(ctxSrc).toContain('archiveNote:');
    expect(ctxSrc).toContain('deleteNote:');

    const notesModalSrc = read('src/components/NotesWorkspaceModal.tsx');
    expect(notesModalSrc).toContain('Workspace Notes');
    expect(notesModalSrc).toContain('Open in Chat');
    expect(notesModalSrc).toContain('navigator.clipboard.writeText');
    expect(notesModalSrc).toContain('BLUEPRINT_LIMITS.NOTE_TITLE_MAX');
    expect(notesModalSrc).toContain('BLUEPRINT_LIMITS.NOTE_CONTENT_MAX');
    expect(notesModalSrc).toContain('!isArchived');
    expect(notesModalSrc).toContain('data-testid="notes-search-input"');

    const appSrc = read('src/App.tsx');
    expect(appSrc).toContain('NotesWorkspaceModal');
    expect(appSrc).toContain('isNotesModalOpen');
    expect(appSrc).toContain("navigateToInlineSection('chat')");

    const topNavSrc = read('src/components/TopNavigation.tsx');
    expect(topNavSrc).toContain('data-testid="topbar-notes-button"');

    const chatSrc = read('src/components/ChatWorkspace.tsx');
    expect(chatSrc).toContain('onOpenNotesModal');
  });

  it('removes unmounted InlineHistoryPanel.tsx with no dangling imports', () => {
    expect(exists('src/components/InlineHistoryPanel.tsx')).toBe(false);

    const srcRoot = path.resolve(process.cwd(), 'src');
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries.flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    };
    const allSrcFiles = walk(srcRoot).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of allSrcFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      expect(content).not.toContain('InlineHistoryPanel');
    }
  });

  it('keeps newly added UI components strictly white-labeled under RAVION / RIVO / RIVA', () => {
    const newFiles = [
      'src/components/NotesWorkspaceModal.tsx',
      'src/components/McpInspectorPanel.tsx',
      'src/shared/developerMode.ts',
    ];
    const leaks = ['Gemini', 'Google AI Studio', 'Ollama', 'Cloudflare', 'Llama', 'Qwen'];
    for (const file of newFiles) {
      const content = read(file);
      for (const leak of leaks) {
        expect(content).not.toContain(leak);
      }
    }
  });
});
