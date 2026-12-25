import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { createRavionApp } from '../server.ts';
import {
  resolvePublicViewFromPath,
  resolveUnauthenticatedView,
  getPathForPublicView,
} from '../src/packages/auth/publicRouteResolver.ts';
import { LocalSovereignAuthProvider } from '../src/packages/auth/localSovereignAuthProvider.ts';

describe('RAVION Public Landing-First Routing & Republish Session Safety', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createRavionApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window;
  });

  it('always resolves `/` and any non-auth route to the public landing page across all hostnames and publish states (0 accounts or existing accounts)', () => {
    const hostnames = [
      'ravion.ai.studio',
      'preview-123.ai.studio',
      'ais-pre-abc.asia-east1.run.app',
      'localhost:3000',
    ];
    const nonAuthPaths = ['/', '/dashboard', '/chat', '/agents', '/history', '/unknown/path'];

    for (const hostname of hostnames) {
      for (const pathname of nonAuthPaths) {
        for (const setupRequired of [true, false]) {
          expect(
            resolveUnauthenticatedView({
              pathname,
              setupRequired,
              hostname,
            })
          ).toBe('landing');
        }
      }
    }
  });

  it('only enters Sign-In or Sign-Up when navigating directly to /login or /signup or after an explicit user click', () => {
    expect(resolvePublicViewFromPath('/login')).toBe('login');
    expect(resolvePublicViewFromPath('/LOGIN/')).toBe('login');
    expect(resolvePublicViewFromPath('/signup')).toBe('signup');
    expect(resolvePublicViewFromPath('/signup/?ref=hero')).toBe('signup');
    expect(resolvePublicViewFromPath('/')).toBe('landing');
    expect(resolvePublicViewFromPath('/dashboard')).toBe('landing');

    expect(
      resolveUnauthenticatedView({
        pathname: '/',
        explicitView: 'signup',
        setupRequired: true,
        hostname: 'ravion.ai.studio',
      })
    ).toBe('signup');

    expect(
      resolveUnauthenticatedView({
        pathname: '/',
        explicitView: 'login',
        setupRequired: false,
        hostname: 'ravion.ai.studio',
      })
    ).toBe('login');

    expect(getPathForPublicView('landing')).toBe('/');
    expect(getPathForPublicView('login')).toBe('/login');
    expect(getPathForPublicView('signup')).toBe('/signup');
  });

  it('enforces no-store headers on auth session/setup endpoints and clears stale cookies on 401 after republish', async () => {
    const setupStatusRes = await fetch(`${baseUrl}/api/auth/setup-status`);
    expect(setupStatusRes.status).toBe(200);
    expect(setupStatusRes.headers.get('cache-control')).toContain('no-store');
    expect(await setupStatusRes.json()).toEqual({ setupRequired: true });

    // Anonymous initial page load without cookie/Bearer returns 200 { authenticated: false } (no browser 401 console error)
    const anonSessionRes = await fetch(`${baseUrl}/api/auth/session`);
    expect(anonSessionRes.status).toBe(200);
    expect(anonSessionRes.headers.get('cache-control')).toContain('no-store');
    expect(await anonSessionRes.json()).toEqual({
      authenticated: false,
      code: 'UNAUTHENTICATED',
    });

    // Simulate a returning browser holding a stale cookie from a previous publish
    const staleSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        Cookie: 'ravion_session=rvn_srv_stale_token_from_old_publish',
      },
    });
    expect(staleSessionRes.status).toBe(401);
    expect(staleSessionRes.headers.get('cache-control')).toContain('no-store');

    const setCookie = staleSessionRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain('ravion_session=;');
  });

  it('clears stale client session and notifies auth listeners on 401 unauthorized response', async () => {
    const provider = new LocalSovereignAuthProvider();
    const reg = await provider.register(
      `repub_${Date.now()}`,
      `repub_${Date.now()}@ravion.local`,
      'RepublishSafe!2026',
      'Republish Tester'
    );
    expect(reg.success).toBe(true);
    expect(provider.getCurrentUser()).not.toBeNull();

    const observedStates: Array<string | null> = [];
    const unsubscribe = provider.onAuthStateChanged((session) => {
      observedStates.push(session ? session.user.username : null);
    });

    // Simulate a 401 response from a protected API call
    provider.handleUnauthorizedResponse();
    expect(provider.getCurrentSession()).toBeNull();
    expect(provider.getCurrentUser()).toBeNull();
    expect(observedStates[observedStates.length - 1]).toBeNull();

    // Also test verifyBackendSession clearing stale session when backend returns 401
    const reg2 = await provider.register(
      `repub2_${Date.now()}`,
      `repub2_${Date.now()}@ravion.local`,
      'RepublishSafe2!2026',
      'Republish Tester 2'
    );
    expect(reg2.success).toBe(true);
    expect(provider.getCurrentUser()).not.toBeNull();

    const origFetch = globalThis.fetch;
    (globalThis as Record<string, unknown>).window = {};
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ authenticated: false, code: 'UNAUTHORIZED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const verified = await provider.verifyBackendSession();
      expect(verified).toBeNull();
      expect(provider.getCurrentSession()).toBeNull();
      expect(provider.getCurrentUser()).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      unsubscribe();
    }
  });

  it('guarantees App.tsx and AuthScreen.tsx never auto-bypass LandingPage on setupRequired or mount Dashboard while unauthenticated', () => {
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const authScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/auth/AuthScreen.tsx'),
      'utf8'
    );

    // App.tsx must not gate LandingPage on setupRequired === false
    expect(appSrc).not.toContain('setupRequired === false');
    // App.tsx must resolve initial view from URL pathname and verify session before showing Dashboard
    expect(appSrc).toContain('resolvePublicViewFromPath');
    expect(appSrc).toContain('isSessionChecked');
    expect(appSrc).toContain('!isBooting && (');
    // AuthScreen must always allow returning to LandingPage when onBackToLanding is passed
    expect(authScreenSrc).not.toContain('onBackToLanding && !setupRequired');
  });
});
