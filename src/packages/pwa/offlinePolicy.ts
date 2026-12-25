/**
 * RAVION PWA Offline Policy & Shortcut Routing Helpers
 *
 * Pure helpers mirroring the runtime rules in `public/sw.js` and `public/manifest.webmanifest`:
 * - Guarantees ALL `/api/*` routes (auth, billing, SQLite snapshots, memory, audit logs, SSE)
 *   are strictly network-only and never cached by the Service Worker.
 * - Resolves PWA manifest shortcut query params (`?shortcut=chat|briefing|notes|media`).
 * - Provides white-labeled offline guard messaging for mutating actions.
 */

export type PwaShortcutTarget = 'chat' | 'briefing' | 'notes' | 'media';

export interface SwRequestCandidate {
  method: string;
  url: string;
  origin: string;
  acceptHeader?: string;
}

const STATIC_ASSET_FILENAME_REGEX =
  /^\/(?:manifest\.(?:json|webmanifest)|icon\.svg|pwa-\d+x\d+\.png|pwa-maskable-\d+x\d+\.png|apple-touch-icon\.png|favicon\.ico)$/i;

/**
 * Returns `true` when the Service Worker MUST bypass caching and go straight to the network.
 */
export function shouldServiceWorkerBypassRequest(req: SwRequestCandidate): boolean {
  if (!req || req.method.toUpperCase() !== 'GET') return true;

  let parsed: URL;
  try {
    parsed = new URL(req.url, req.origin);
  } catch {
    return true;
  }

  // Only handle same-origin requests
  if (parsed.origin !== req.origin) return true;

  const accept = (req.acceptHeader || '').toLowerCase();
  const path = parsed.pathname;

  if (
    path.startsWith('/api/') ||
    path === '/api' ||
    path.startsWith('/src/') ||
    path.startsWith('/@vite/') ||
    path.startsWith('/@fs/') ||
    path.startsWith('/@id/') ||
    path.startsWith('/@react-refresh') ||
    path.startsWith('/node_modules/') ||
    accept.includes('text/event-stream')
  ) {
    return true;
  }

  return false;
}

/**
 * Returns `true` for static shell assets eligible for Service Worker caching.
 */
export function isCacheableStaticAsset(urlStr: string, origin: string): boolean {
  if (
    shouldServiceWorkerBypassRequest({
      method: 'GET',
      url: urlStr,
      origin,
    })
  ) {
    return false;
  }
  try {
    const parsed = new URL(urlStr, origin);
    return (
      parsed.pathname === '/' ||
      parsed.pathname === '/index.html' ||
      parsed.pathname.startsWith('/assets/') ||
      STATIC_ASSET_FILENAME_REGEX.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Resolves a `?shortcut=...` URL query parameter from PWA manifest shortcuts.
 */
export function resolvePwaShortcutTarget(search: string): PwaShortcutTarget | null {
  try {
    const params = new URLSearchParams(search || '');
    const raw = (params.get('shortcut') || '').trim().toLowerCase();
    if (raw === 'chat' || raw === 'briefing' || raw === 'notes' || raw === 'media') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function getOfflineActionGuardMessage(
  action: 'media' | 'checkout' | 'workflow' | 'note_write' | 'chat_send'
): string {
  switch (action) {
    case 'media':
      return 'Offline — media generation is paused until connectivity returns.';
    case 'checkout':
      return 'Offline — checkout and license activation are paused until connectivity returns.';
    case 'workflow':
      return 'Offline — workflow runs are paused until connectivity returns.';
    case 'note_write':
      return 'Offline — viewing cached Workspace Notes in read-only mode. Editing resumes when online.';
    case 'chat_send':
      return 'Offline — sending new messages is paused until connectivity returns.';
  }
}
