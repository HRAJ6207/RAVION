import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  shouldServiceWorkerBypassRequest,
  isCacheableStaticAsset,
  resolvePwaShortcutTarget,
  getOfflineActionGuardMessage,
} from '../src/packages/pwa/offlinePolicy.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('PWA Offline Resilience, Mobile Quick-Actions & Warning Cleanup', () => {
  const ORIGIN = 'https://ravion.ai.studio';

  describe('Service Worker network-only /api/* bypass rules', () => {
    it('strictly bypasses ALL /api/* routes, billing, SQLite snapshots, audit logs, SSE, and non-GET requests', () => {
      const mustBypass = [
        { method: 'GET', url: `${ORIGIN}/api/auth/session` },
        { method: 'GET', url: `${ORIGIN}/api/billing/status` },
        { method: 'POST', url: `${ORIGIN}/api/billing/checkout` },
        { method: 'POST', url: `${ORIGIN}/api/billing/activate` },
        { method: 'GET', url: `${ORIGIN}/api/briefing/daily?timezone=Asia/Kolkata` },
        { method: 'GET', url: `${ORIGIN}/api/memory/sessions` },
        { method: 'GET', url: `${ORIGIN}/api/memory/search?query=notes` },
        { method: 'GET', url: `${ORIGIN}/api/desktop-companion/status` },
        { method: 'GET', url: `${ORIGIN}/api/desktop-companion/audit` },
        { method: 'GET', url: `${ORIGIN}/api/automations` },
        { method: 'POST', url: `${ORIGIN}/api/intelligence/stream`, acceptHeader: 'text/event-stream' },
        { method: 'GET', url: `${ORIGIN}/events`, acceptHeader: 'text/event-stream' },
        { method: 'POST', url: `${ORIGIN}/manifest.webmanifest` },
        { method: 'DELETE', url: `${ORIGIN}/api/automations/123` },
        { method: 'GET', url: 'https://other-origin.example/assets/app.js' },
        { method: 'GET', url: `${ORIGIN}/src/main.tsx` },
        { method: 'GET', url: `${ORIGIN}/@vite/client` },
      ];

      for (const req of mustBypass) {
        expect(shouldServiceWorkerBypassRequest({ ...req, origin: ORIGIN })).toBe(true);
        if (req.method === 'GET') {
          expect(isCacheableStaticAsset(req.url, ORIGIN)).toBe(false);
        }
      }
    });

    it('permits caching only static shell assets (index.html, JS/CSS bundles, manifest, icons)', () => {
      const mustCache = [
        `${ORIGIN}/`,
        `${ORIGIN}/index.html`,
        `${ORIGIN}/manifest.webmanifest`,
        `${ORIGIN}/manifest.json`,
        `${ORIGIN}/icon.svg`,
        `${ORIGIN}/pwa-192x192.png`,
        `${ORIGIN}/pwa-512x512.png`,
        `${ORIGIN}/pwa-maskable-512x512.png`,
        `${ORIGIN}/apple-touch-icon.png`,
        `${ORIGIN}/assets/index-abc123.js`,
        `${ORIGIN}/assets/index-def456.css`,
      ];

      for (const url of mustCache) {
        expect(isCacheableStaticAsset(url, ORIGIN)).toBe(true);
      }
    });

    it('keeps public/sw.js aligned with strict /api/* network-only rules and shell precache', () => {
      const sw = readProjectFile('public/sw.js');
      expect(sw).toContain("if (request.method !== 'GET') return;");
      expect(sw).toContain("url.pathname.startsWith('/api/')");
      expect(sw).toContain("acceptHeader.includes('text/event-stream')");
      expect(sw).toContain("'/index.html'");
      expect(sw).toContain("'/manifest.webmanifest'");
      expect(sw).toContain("'/icon.svg'");
      expect(sw).not.toMatch(/cache\.put\([^)]*\/api\//i);
    });
  });

  describe('Manifest validity, minimalist icon, and quick-action shortcuts', () => {
    it('ships valid standalone manifest.webmanifest & manifest.json with matching dark colors and 4 shortcuts', () => {
      const manifestWeb = JSON.parse(readProjectFile('public/manifest.webmanifest'));
      const manifestJson = JSON.parse(readProjectFile('public/manifest.json'));
      expect(manifestWeb).toEqual(manifestJson);

      expect(manifestWeb.display).toBe('standalone');
      expect(manifestWeb.theme_color).toBe('#030712');
      expect(manifestWeb.background_color).toBe('#030712');
      expect(manifestWeb.short_name.length).toBeLessThanOrEqual(12);
      expect(manifestWeb.start_url).toBe('/');
      expect(manifestWeb.scope).toBe('/');

      const purposes = manifestWeb.icons.map((i: { purpose?: string }) => i.purpose);
      expect(purposes).toContain('any');
      expect(purposes).toContain('maskable');
      expect(purposes.every((p: string) => p !== 'any maskable')).toBe(true);

      for (const icon of manifestWeb.icons) {
        const iconPath = path.resolve(process.cwd(), 'public', String(icon.src).replace(/^\//, ''));
        expect(fs.existsSync(iconPath)).toBe(true);
      }

      // Verify minimalist icon has zero embedded text/taglines
      const iconSvg = readProjectFile('public/icon.svg');
      expect(iconSvg).not.toMatch(/<text\b/i);

      // Verify 4 required PWA shortcuts
      const names = (manifestWeb.shortcuts || []).map((s: { name: string }) => s.name);
      expect(names).toEqual(['Ask RIVO', 'Daily Briefing', 'Workspace Notes', 'Media Vault']);
      const urls = (manifestWeb.shortcuts || []).map((s: { url: string }) => s.url);
      expect(urls).toEqual([
        '/?shortcut=chat',
        '/?shortcut=briefing',
        '/?shortcut=notes',
        '/?shortcut=media',
      ]);

      // Verify index.html aligns theme-color & manifest link
      const html = readProjectFile('index.html');
      expect(html).toContain('content="#030712"');
      expect(html).toContain('href="/manifest.webmanifest"');
    });

    it('resolves PWA shortcut targets cleanly and rejects unknown values', () => {
      expect(resolvePwaShortcutTarget('?shortcut=chat')).toBe('chat');
      expect(resolvePwaShortcutTarget('?shortcut=briefing')).toBe('briefing');
      expect(resolvePwaShortcutTarget('?shortcut=notes')).toBe('notes');
      expect(resolvePwaShortcutTarget('?shortcut=media')).toBe('media');
      expect(resolvePwaShortcutTarget('?shortcut=unknown')).toBeNull();
      expect(resolvePwaShortcutTarget('')).toBeNull();

      expect(getOfflineActionGuardMessage('media')).toContain('Offline');
      expect(getOfflineActionGuardMessage('checkout')).toContain('Offline');
      expect(getOfflineActionGuardMessage('workflow')).toContain('Offline');
      expect(getOfflineActionGuardMessage('note_write')).toContain('read-only');
      expect(getOfflineActionGuardMessage('chat_send')).toContain('Offline');
    });
  });

  describe('Offline read-only UI, mobile single + composer & security safeguards', () => {
    it('wires offline banner, read-only guards, and viewport-safe mobile + popover without vendor leaks', () => {
      const pwaBtn = readProjectFile('src/components/PWAInstallButton.tsx');
      expect(pwaBtn).toContain('data-testid="offline-banner"');
      expect(pwaBtn).toContain('Notes');
      expect(pwaBtn).toContain('Daily Briefing');
      expect(pwaBtn).toContain('paused');

      const briefingSrc = readProjectFile('src/components/DailyBriefingCard.tsx');
      expect(briefingSrc).toContain('usePWAInstall');
      expect(briefingSrc).toContain('disabled={!isOnline}');
      expect(briefingSrc).toContain('defaultExpanded');

      const notesSrc = readProjectFile('src/components/NotesWorkspaceModal.tsx');
      expect(notesSrc).toContain('usePWAInstall');
      expect(notesSrc).toContain('Offline (Read-Only)');
      expect(notesSrc).toContain('!isOnline');

      const chainSrc = readProjectFile('src/components/WorkflowChainBuilder.tsx');
      expect(chainSrc).toContain('usePWAInstall');
      expect(chainSrc).toContain('disabled={!isOnline}');

      const upgradeSrc = readProjectFile('src/components/ProUpgradeModal.tsx');
      expect(upgradeSrc).toContain('usePWAInstall');
      expect(upgradeSrc).toContain('Offline · Checkout Paused');

      const chatSrc = readProjectFile('src/components/ChatWorkspace.tsx');
      expect(chatSrc).toContain('flex-nowrap');
      expect(chatSrc).toContain('w-[calc(100vw-2.25rem)]');
      expect(chatSrc).toContain('data-testid="chat-plus-menu-button"');
      expect(chatSrc).toContain('data-testid="chat-plus-popover"');
      expect(chatSrc).toContain('usePWAInstall');

      const appSrc = readProjectFile('src/App.tsx');
      expect(appSrc).toContain('resolvePwaShortcutTarget');
      expect(appSrc).toContain('defaultExpandBriefing');

      // White-label sanity across updated UI files
      for (const content of [pwaBtn, briefingSrc, notesSrc, chainSrc]) {
        expect(content).not.toMatch(/\b(gemini|openai|anthropic|claude|gpt-|veo|lyria)\b/i);
      }

      // Avoidable console warnings removed
      expect(readProjectFile('src/services/agentClient.ts')).not.toContain('console.warn(');
      expect(readProjectFile('src/firebase.ts')).not.toContain('console.warn(');
    });

    it('preserves desktop-companion browser_sandbox, billing activate gating, and unconfigured 503 checkout', async () => {
      const app = createRavionApp(':memory:');
      const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        const stamp = Date.now();
        const reg = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `pwa_guard_${stamp}`,
              email: `pwa_guard_${stamp}@ravion.test`,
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
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ licenseKey: 'FAKE-KEY', pro: true }),
        });
        expect(activate.status).toBeGreaterThanOrEqual(400);

        const checkout = await fetch(`${baseUrl}/api/billing/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ currency: 'INR', plan: 'pro_monthly' }),
        });
        expect([403, 503]).toContain(checkout.status);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
