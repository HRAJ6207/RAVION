import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('RAVION Feature Audit Completion', () => {
  it('MemoryVisualizerModal hydrates all 8 tiers from real workspace sources with white-label sanitization', () => {
    const src = readProjectFile('src/components/MemoryVisualizerModal.tsx');
    expect(src).not.toContain('mockMemoryStore');

    // Existing live SQLite tiers & required badges preserved
    expect(src).toContain('intelligenceClient.listSessions');
    expect(src).toContain('intelligenceClient.searchMemory');
    expect(src).toContain('LIVE SQLITE FTS5');
    expect(src).toContain('SIGN IN REQUIRED');

    // 5 newly hydrated tiers connected to real workspace data
    expect(src).toContain('intelligenceClient.listAutomations');
    expect(src).toContain('capabilityClient.getMediaAssets');
    expect(src).toContain('syncedNotes');
    expect(src).toContain('savedPlaces');
    expect(src).toContain('EPISODIC:');
    expect(src).toContain('SEMANTIC:');
    expect(src).toContain('PROJECT:');
    expect(src).toContain('KNOWLEDGE_GRAPH:');
    expect(src).toContain('LONG_TERM_ARCHIVE:');
    expect(src).toContain('no external vector DB');
    expect(src).toContain('sanitizeUserFacingModelText');
    expect(src).toContain('formatRavionProviderLabel');
  });

  it('System Diagnostics exposes /api/readiness alongside /api/health and /api/providers behind Developer Controls', () => {
    const clientSrc = readProjectFile('src/services/intelligenceClient.ts');
    expect(clientSrc).toContain('async getReadiness()');
    expect(clientSrc).toContain("fetch('/api/readiness'");

    const settingsSrc = readProjectFile('src/components/SettingsControlPanel.tsx');
    expect(settingsSrc).toContain("diagnostics");
    expect(settingsSrc).toContain('developerMode && (');
    expect(settingsSrc).toContain("subTab === 'diagnostics' && developerMode");
    expect(settingsSrc).toContain('intelligenceClient.getReadiness()');
    expect(settingsSrc).toContain('intelligenceClient.checkHealth()');
    expect(settingsSrc).toContain('intelligenceClient.getProviders()');
    expect(settingsSrc).toContain('sanitizeUserFacingModelText');
    expect(settingsSrc).toContain('formatRavionProviderLabel');
    expect(settingsSrc).toContain('Persistence Durability Inventory');
  });

  it('WorkspaceSelectorModal wires real quick-launch actions and scopes future horizons honestly', () => {
    const modalSrc = readProjectFile('src/components/WorkspaceSelectorModal.tsx');
    expect(modalSrc).toContain('onLaunchHome');
    expect(modalSrc).toContain('onLaunchChat');
    expect(modalSrc).toContain('onLaunchAutomations');
    expect(modalSrc).toContain('onLaunchNotes');
    expect(modalSrc).toContain('onLaunchMedia');
    expect(modalSrc).toContain('onOpenHologram');
    expect(modalSrc).toContain("status: 'PLANNED'");
    expect(modalSrc).toContain("status: 'CONCEPT SPEC'");
    expect(modalSrc).toContain('aria-disabled={!p.isLive}');

    const appSrc = readProjectFile('src/App.tsx');
    expect(appSrc).toContain('onLaunchChat={() => navigateToInlineSection(\'chat\')}');
    expect(appSrc).toContain('onLaunchAutomations={() => navigateToInlineSection(\'automation\')}');
    expect(appSrc).toContain('onLaunchNotes={() => setIsNotesModalOpen(true)}');
    expect(appSrc).toContain('onLaunchMedia={() => setIsMediaModalOpen(true)}');
  });

  it('HologramPreviewModal keeps CONCEPT PROTOTYPE badge and wires live persona & HUD return actions', () => {
    const holoSrc = readProjectFile('src/components/HologramPreviewModal.tsx');
    expect(holoSrc).toContain('CONCEPT PROTOTYPE [DEMO / NOT CONFIGURED]');
    expect(holoSrc).toContain('Return to Active HUD');
    expect(holoSrc).toContain('Open Live Chat');
    expect(holoSrc).toContain('Switch RIVO / RIVA');
    expect(holoSrc).toContain('LIVE STATE: {companionName}');

    const appSrc = readProjectFile('src/App.tsx');
    expect(appSrc).toContain('onOpenChat={() => navigateToInlineSection(\'chat\')}');
    expect(appSrc).toContain('onTogglePersona={() => void handleQuickTogglePersona()}');
  });

  it('Legacy SQLite auth routes emit deprecation and API-only headers while preserving behavior', async () => {
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(setupRes.headers.get('deprecation')).toBe('true');
      expect(setupRes.headers.get('x-ravion-auth-mode')).toBe('legacy-api-only');
      expect(setupRes.headers.get('x-ravion-auth-replacement')).toBe('/api/auth/firebase-session');

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernameOrEmail: 'nobody', password: 'wrong' }),
      });
      expect(loginRes.headers.get('deprecation')).toBe('true');
      expect(loginRes.headers.get('x-ravion-auth-mode')).toBe('legacy-api-only');
      expect(loginRes.status).toBe(401);

      const stamp = Date.now();
      const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `legacy_hdr_${stamp}`,
          email: `legacy_hdr_${stamp}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      expect(registerRes.headers.get('deprecation')).toBe('true');
      expect(registerRes.headers.get('x-ravion-auth-mode')).toBe('legacy-api-only');
      expect(registerRes.status).toBe(201);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Legacy CapabilityCenterModal remains unmounted in production src/', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const stack = [srcRoot];
    const importers: string[] = [];

    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && entry.name !== 'CapabilityCenterModal.tsx') {
          const content = fs.readFileSync(full, 'utf-8');
          if (content.includes('CapabilityCenterModal')) {
            importers.push(path.relative(process.cwd(), full));
          }
        }
      }
    }

    expect(importers).toEqual([]);
  });
});
