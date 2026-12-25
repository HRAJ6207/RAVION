/**
 * Unified Firebase Auth, Email Verification Gate, Role Hierarchy,
 * Stateless Server Token Verification, /api/voice/live 4403 Blocking,
 * and SQLite WAL/busy_timeout Concurrency Test Suite
 */
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import WebSocket from 'ws';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRavionApp, attachVoiceLiveWebSocket } from '../server.ts';
import {
  FOUNDER_MASTER_EMAIL,
  isEmailIdentifier,
  mapFirebaseAuthError,
  normalizeUsername,
  resolveRavionRoleFromClaims,
  validateUsername,
} from '../src/packages/auth/firebaseAuthHelpers.ts';
import {
  DecodedFirebaseIdentity,
  isLikelyJwtToken,
  setCustomFirebaseTokenVerifier,
} from '../src/packages/auth/firebaseAdminVerifier.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';
import {
  LiveSessionConnectParams,
  VOICE_LIVE_WS_PATH,
} from '../src/packages/voice/geminiLiveProxy.ts';

const FAKE_JWT_VERIFIED_USER = 'eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJ1c2VyX3ZlcmlmaWVkIn0.sig_verified_user';
const FAKE_JWT_UNVERIFIED_USER = 'eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJ1c2VyX3VudmVyaWZpZWQifQ.sig_unverified';
const FAKE_JWT_FOUNDER_MASTER = 'eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJmb3VuZGVyX21hc3RlciJ9.sig_founder';
const FAKE_JWT_OTHER_USER = 'eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJ1c2VyX290aGVyIn0.sig_other_user';

const MOCK_TOKENS: Record<string, DecodedFirebaseIdentity> = {
  [FAKE_JWT_VERIFIED_USER]: {
    uid: 'firebase_uid_alice_001',
    email: 'alice@example.com',
    email_verified: true,
    name: 'Alice Operator',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000) - 10,
  },
  [FAKE_JWT_UNVERIFIED_USER]: {
    uid: 'firebase_uid_unverified_002',
    email: 'unverified@example.com',
    email_verified: false,
    name: 'Pending User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  },
  [FAKE_JWT_FOUNDER_MASTER]: {
    uid: 'firebase_uid_founder_000',
    email: FOUNDER_MASTER_EMAIL,
    email_verified: true,
    name: 'Himanshu Raj',
    exp: Math.floor(Date.now() / 1000) + 3600,
  },
  [FAKE_JWT_OTHER_USER]: {
    uid: 'firebase_uid_bob_003',
    email: 'bob@example.com',
    email_verified: true,
    name: 'Bob Operator',
    exp: Math.floor(Date.now() / 1000) + 3600,
  },
};

describe('Unified Firebase Auth Helpers, Role Enforcement & Error Mapping', () => {
  it('maps all critical Firebase Auth error codes and custom username errors to clear user messages', () => {
    expect(mapFirebaseAuthError({ code: 'auth/invalid-credential' })).toContain('Invalid email');
    expect(mapFirebaseAuthError({ code: 'auth/user-not-found' })).toContain('No RAVION account found');
    expect(mapFirebaseAuthError({ code: 'auth/wrong-password' })).toContain('Incorrect password');
    expect(mapFirebaseAuthError({ code: 'auth/email-already-in-use' })).toContain('already exists');
    expect(mapFirebaseAuthError({ code: 'auth/too-many-requests' })).toContain('Too many');
    expect(mapFirebaseAuthError({ code: 'auth/network-request-failed' })).toContain('Network error');
    expect(mapFirebaseAuthError({ code: 'USERNAME_TAKEN' })).toContain('already taken');
    expect(mapFirebaseAuthError({ code: 'USERNAME_NOT_FOUND' })).toContain('No RAVION account');
  });

  it('validates and normalizes usernames strictly while distinguishing email identifiers', () => {
    expect(normalizeUsername('  Rivo_Master-01  ')).toBe('rivo_master-01');
    expect(validateUsername('ab').valid).toBe(false);
    expect(validateUsername('bad user!').valid).toBe(false);
    expect(validateUsername('operator_99').valid).toBe(true);
    expect(isEmailIdentifier('alice@example.com')).toBe(true);
    expect(isEmailIdentifier('operator_99')).toBe(false);
    expect(isLikelyJwtToken(FAKE_JWT_VERIFIED_USER)).toBe(true);
    expect(isLikelyJwtToken('rvn_srv_123456')).toBe(false);
  });

  it('enforces server-authoritative role hierarchy without allowing client self-escalation', () => {
    // Verified founder gets master + admin
    const founder = resolveRavionRoleFromClaims({
      email: FOUNDER_MASTER_EMAIL,
      emailVerified: true,
      developerEmails: [],
    });
    expect(founder.ravionRole).toBe('master');
    expect(founder.rbacRole).toBe('admin');

    // Unverified spoofed founder email NEVER gets master or admin
    const unverifiedFounder = resolveRavionRoleFromClaims({
      email: FOUNDER_MASTER_EMAIL,
      emailVerified: false,
      developerEmails: [],
    });
    expect(unverifiedFounder.ravionRole).toBe('user');
    expect(unverifiedFounder.rbacRole).toBe('operator');

    // Server-configured developer list gets developer role
    const dev = resolveRavionRoleFromClaims({
      email: 'dev@ravion.ai',
      emailVerified: true,
      developerEmails: ['dev@ravion.ai'],
    });
    expect(dev.ravionRole).toBe('developer');
    expect(dev.rbacRole).toBe('operator');

    // Standard verified user gets default user role
    const regular = resolveRavionRoleFromClaims({
      email: 'someone@example.com',
      emailVerified: true,
      developerEmails: [],
    });
    expect(regular.ravionRole).toBe('user');
    expect(regular.rbacRole).toBe('operator');
  });
});

describe('Stateless Express & /api/voice/live Firebase ID Token Verification', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsBaseUrl: string;

  beforeEach(async () => {
    setCustomFirebaseTokenVerifier(async (token) => {
      const match = MOCK_TOKENS[token];
      if (!match) {
        const err = new Error('Invalid Firebase ID token');
        (err as Error & { code?: string }).code = 'auth/argument-error';
        throw err;
      }
      return match;
    });

    const app = createRavionApp();
    server = http.createServer(app);
    attachVoiceLiveWebSocket(server, {
      connector: async (params: LiveSessionConnectParams) => {
        setTimeout(() => {
          params.callbacks.onopen?.();
          params.callbacks.onmessage({ setupComplete: {} } as never);
        }, 10);
        return {
          sendRealtimeInput: () => {},
          sendToolResponse: () => {},
          close: () => {},
        };
      },
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}${VOICE_LIVE_WS_PATH}`;
  });

  afterEach(async () => {
    setCustomFirebaseTokenVerifier(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects unauthenticated and invalid Firebase JWTs with 401 UNAUTHORIZED', async () => {
    const noTokenRes = await fetch(`${baseUrl}/api/hardware/profile`);
    expect(noTokenRes.status).toBe(401);

    const badJwtRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJmYWtlIn0.invalid',
      },
    });
    expect(badJwtRes.status).toBe(401);
  });

  it('blocks unverified email Firebase accounts with 403 EMAIL_NOT_VERIFIED on REST and 4403 on /api/voice/live', async () => {
    const sessionRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${FAKE_JWT_UNVERIFIED_USER}` },
    });
    expect(sessionRes.status).toBe(403);
    const sessionJson = (await sessionRes.json()) as { code?: string };
    expect(sessionJson.code).toBe('EMAIL_NOT_VERIFIED');

    const hwRes = await fetch(`${baseUrl}/api/hardware/profile`, {
      headers: { Authorization: `Bearer ${FAKE_JWT_UNVERIFIED_USER}` },
    });
    expect(hwRes.status).toBe(403);
    const hwJson = (await hwRes.json()) as { code?: string };
    expect(hwJson.code).toBe('EMAIL_NOT_VERIFIED');

    // WebSocket /api/voice/live must close with 4403 when email is unverified
    const closeCode = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(wsBaseUrl, {
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${FAKE_JWT_UNVERIFIED_USER}`,
        },
      });
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for WS close'));
      }, 3000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'setup', persona: 'male', authToken: FAKE_JWT_UNVERIFIED_USER }));
      });
      ws.on('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      ws.on('error', () => {
        // close event still fires
      });
    });
    expect(closeCode).toBe(4403);
  });

  it('authenticates verified Firebase users statelessly, sets HttpOnly cookie, enforces per-user isolation, and protects admin backup routes', async () => {
    // 1. Exchange verified Firebase ID token -> sets HttpOnly cookie & returns stateless session
    const loginRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${FAKE_JWT_VERIFIED_USER}`,
      },
      body: JSON.stringify({ username: 'alice_op' }),
    });
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    expect(setCookieHeader).toContain('ravion_session=');
    expect(setCookieHeader).toContain('HttpOnly');
    const loginJson = (await loginRes.json()) as {
      success: boolean;
      session: { mode: string; user: { id: string; ravionRole: string; emailVerified: boolean } };
    };
    expect(loginJson.success).toBe(true);
    expect(loginJson.session.mode).toBe('firebase_auth');
    expect(loginJson.session.user.id).toBe('firebase_uid_alice_001');
    expect(loginJson.session.user.ravionRole).toBe('user');
    expect(loginJson.session.user.emailVerified).toBe(true);

    // 2. Cookie alone authenticates GET /api/auth/session cleanly
    const cookieOnly = setCookieHeader.split(';')[0];
    const checkSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookieOnly },
    });
    expect(checkSessionRes.status).toBe(200);
    const checkSessionJson = (await checkSessionRes.json()) as {
      authenticated: boolean;
      user: { id: string };
    };
    expect(checkSessionJson.authenticated).toBe(true);
    expect(checkSessionJson.user.id).toBe('firebase_uid_alice_001');

    // 3. Verified non-admin user CANNOT access cross-user memory or admin-only storage backup
    const crossUserRes = await fetch(
      `${baseUrl}/api/memory/sessions?userId=firebase_uid_bob_003`,
      { headers: { Authorization: `Bearer ${FAKE_JWT_VERIFIED_USER}` } }
    );
    expect(crossUserRes.status).toBe(403);

    const userBackupRes = await fetch(`${baseUrl}/api/storage/backup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${FAKE_JWT_VERIFIED_USER}` },
    });
    expect(userBackupRes.status).toBe(403);

    // 4. Verified founder master DOES get master/admin role and can run admin routes
    const founderSessionRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${FAKE_JWT_FOUNDER_MASTER}` },
    });
    expect(founderSessionRes.status).toBe(200);
    const founderJson = (await founderSessionRes.json()) as {
      session: { user: { ravionRole: string; role: string } };
    };
    expect(founderJson.session.user.ravionRole).toBe('master');
    expect(founderJson.session.user.role).toBe('admin');

    // 5. Verified Firebase user CAN connect to /api/voice/live
    const readyReceived = await new Promise<boolean>((resolve, reject) => {
      const ws = new WebSocket(wsBaseUrl, {
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${FAKE_JWT_VERIFIED_USER}`,
        },
      });
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for voice ready'));
      }, 3000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'setup', persona: 'female' }));
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ready') {
          clearTimeout(timer);
          ws.close();
          resolve(true);
        }
      });
    });
    expect(readyReceived).toBe(true);
  });

  it('exposes auth rate-limit headers and SQLite concurrency pragmas in /api/health', async () => {
    const rateRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${FAKE_JWT_VERIFIED_USER}` },
    });
    expect(rateRes.headers.get('ratelimit-limit') || rateRes.headers.get('ratelimit')).toBeTruthy();

    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      auth: { firebaseAuthEnabled: boolean };
      storage: { pragmas: { busyTimeout: number; synchronous: number } };
    };
    expect(healthJson.auth.firebaseAuthEnabled).toBe(true);
    expect(healthJson.storage.pragmas.busyTimeout).toBe(5000);
    expect(healthJson.storage.pragmas.synchronous).toBe(1);
  });
});

describe('SQLite Concurrency Hardening (WAL + busy_timeout + synchronous=NORMAL)', () => {
  it('applies busy_timeout=5000, journal_mode=WAL, and synchronous=NORMAL on file-backed SQLite DBs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ravion-sqlite-pragma-'));
    const dbFile = path.join(tmpDir, 'concurrency-test.db');
    const engine = new SqliteDurableStorageEngine(dbFile);
    try {
      const pragmas = engine.getConcurrencyPragmas();
      expect(pragmas.busyTimeout).toBe(5000);
      expect(pragmas.journalMode.toLowerCase()).toBe('wal');
      expect(pragmas.synchronous).toBe(1); // NORMAL
      expect(pragmas.foreignKeys).toBe(1);
    } finally {
      engine.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
