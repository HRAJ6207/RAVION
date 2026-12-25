/**
 * REVION Local Sovereign Authentication Provider
 *
 * Implements IAuthProvider using Web Crypto API PBKDF2-HMAC-SHA256 with 100,000 iterations.
 * Strict security rules:
 * - Zero hardcoded default accounts or demo passwords.
 * - Active session tokens are NEVER persisted in browser localStorage; the backend sets
 *   HttpOnly, SameSite=Strict cookies and browser requests send `credentials: 'include'`.
 * - Supports first-run Master Admin setup when the server reports `{ setupRequired: true }`.
 * - Passwords are NEVER stored in plain text.
 * - Zero external cloud AI API keys required to authenticate or operate.
 */
import {
  AuthResult,
  CompanionPreferences,
  IAuthProvider,
  SecurityDisclosureInfo,
  UserProfile,
  UserSession,
} from './types.ts';
import { vionEngine } from '../vion/stateEngine.ts';

interface StoredUserRecord {
  id: string;
  username: string;
  email: string;
  displayName: string;
  saltHex: string;
  hashHex: string;
  createdAt: number;
  lastLoginAt: number;
  role: 'admin' | 'operator' | 'researcher';
  companionPreferences: CompanionPreferences;
  onboardingCompleted: boolean;
}

const LEGACY_VAULT_USERS_KEY = 'ravion_sovereign_users_v1';
const LEGACY_VAULT_SESSION_KEY = 'ravion_active_session_v1';
const PBKDF2_ITERATIONS = 100000;

export class LocalSovereignAuthProvider implements IAuthProvider {
  private currentSession: UserSession | null = null;
  private listeners: Set<(session: UserSession | null) => void> = new Set();
  private isInitialized = false;
  // In-memory store strictly for offline / Node unit-test execution (never writes tokens to localStorage)
  private memoryUsers: StoredUserRecord[] = [];

  constructor() {
    this.purgeLegacyLocalStorageTokens();
  }

  /**
   * Purges any legacy browser localStorage session tokens or auth vault records left by older builds.
   */
  private purgeLegacyLocalStorageTokens(): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(LEGACY_VAULT_SESSION_KEY);
        window.localStorage.removeItem(LEGACY_VAULT_USERS_KEY);
      }
    } catch {
      // Ignore storage access errors in restricted frames
    }
  }

  /**
   * Helper to derive PBKDF2-HMAC-SHA256 hash using WebCrypto
   */
  public async hashPassword(password: string, saltBytes: Uint8Array): Promise<string> {
    const encoder = new TextEncoder();
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );

    const derivedBits = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes as unknown as BufferSource,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );

    return Array.from(new Uint8Array(derivedBits))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  private generateSalt(): Uint8Array {
    const salt = new Uint8Array(16);
    globalThis.crypto.getRandomValues(salt);
    return salt;
  }

  private bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  private hexToBytes(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }

  private setActiveSession(session: UserSession | null): void {
    this.currentSession = session;
    this.notify();
  }

  /**
   * Synchronizes a verified Firebase Auth session (with fresh Firebase ID token)
   * into RAVION's central auth provider so API requests and `/api/voice/live`
   * authenticate statelessly with `Authorization: Bearer <idToken>`.
   */
  public setExternalFirebaseSession(session: UserSession | null): void {
    this.purgeLegacyLocalStorageTokens();
    if (!session) {
      if (this.currentSession !== null) {
        this.setActiveSession(null);
      }
      return;
    }
    this.setActiveSession(session);
    if (session.user.companionPreferences?.persona) {
      vionEngine.setPersona(session.user.companionPreferences.persona);
    }
    if (session.user.companionPreferences?.companionName) {
      vionEngine.setCompanionName(session.user.companionPreferences.companionName);
    }
  }

  /**
   * Refreshes the active Firebase ID token in memory without disrupting active UI state.
   */
  public updateExternalToken(freshToken: string, expiresAt?: number): void {
    if (!this.currentSession || !freshToken.trim()) return;
    this.currentSession = {
      ...this.currentSession,
      token: freshToken.trim(),
      expiresAt: expiresAt ?? Date.now() + 55 * 60 * 1000,
    };
  }

  /**
   * No-op retained for interface compatibility — never seeds default credentials.
   */
  public async initializeDefaultVault(): Promise<void> {
    this.isInitialized = true;
  }

  private timingSafeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  /**
   * Queries GET /api/auth/setup-status to determine if first-run Master Admin creation is required.
   */
  async checkSetupStatus(): Promise<{ setupRequired: boolean }> {
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/setup-status', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          return { setupRequired: Boolean(data.setupRequired) };
        }
      } catch {
        // Offline / unit-test fallback
      }
    }
    return { setupRequired: this.memoryUsers.length === 0 };
  }

  /**
   * Creates the first-run Master Administrator account when zero users exist.
   */
  async setupMasterAdmin(
    username: string,
    email: string,
    password: string,
    displayName?: string
  ): Promise<AuthResult> {
    const trimmedUser = username.trim().toLowerCase();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedUser || trimmedUser.length < 3) {
      return { success: false, error: 'Username must be at least 3 characters.' };
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    if (!password || password.length < 10) {
      return {
        success: false,
        error: 'Master administrator password must be at least 10 characters long.',
      };
    }

    let serverSession: UserSession | undefined;
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: trimmedUser,
            email: trimmedEmail,
            password,
            displayName: displayName?.trim() || username.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return {
            success: false,
            error: data.error || 'Master administrator setup failed.',
          };
        }
        if (data.session) {
          serverSession = data.session;
        }
      } catch {
        // Offline / unit test environment
      }
    }

    if (serverSession) {
      this.setActiveSession(serverSession);
      if (serverSession.user.companionPreferences?.persona) {
        vionEngine.setPersona(serverSession.user.companionPreferences.persona);
      }
      if (serverSession.user.companionPreferences?.companionName) {
        vionEngine.setCompanionName(serverSession.user.companionPreferences.companionName);
      }
      return { success: true, session: serverSession, user: serverSession.user };
    }

    // Offline unit-test fallback
    if (this.memoryUsers.length > 0) {
      return {
        success: false,
        error: 'Initial setup has already been completed.',
      };
    }

    const salt = this.generateSalt();
    const newRecord: StoredUserRecord = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      username: trimmedUser,
      email: trimmedEmail,
      displayName: displayName?.trim() || username.trim(),
      saltHex: this.bytesToHex(salt),
      hashHex: await this.hashPassword(password, salt),
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
      role: 'admin',
      companionPreferences: {
        companionName: 'RIVA',
        persona: 'female',
        archetype: 'analytical_sentinel',
        reducedMotion: false,
        soundEffects: true,
        communicationStyle: 'balanced',
        audioFeedback: true,
      },
      onboardingCompleted: false,
    };
    this.memoryUsers.push(newRecord);

    const userProfile: UserProfile = {
      id: newRecord.id,
      username: newRecord.username,
      email: newRecord.email,
      displayName: newRecord.displayName,
      createdAt: newRecord.createdAt,
      lastLoginAt: newRecord.lastLoginAt,
      role: 'admin',
      companionPreferences: newRecord.companionPreferences,
      onboardingCompleted: false,
      hasCompletedOnboarding: false,
    };

    const session: UserSession = {
      user: userProfile,
      token: `sovereign_mem_${this.bytesToHex(this.generateSalt())}`,
      expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
      mode: 'local_sovereign_vault',
    };

    this.setActiveSession(session);
    return { success: true, session, user: session.user };
  }

  async login(usernameOrEmail: string, password: string): Promise<AuthResult> {
    const normalized = usernameOrEmail.trim().toLowerCase();
    if (!normalized || !password) {
      return { success: false, error: 'Please enter both username/email and password.' };
    }

    let serverSession: UserSession | undefined;
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: normalized, password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return {
            success: false,
            error: data.error || 'Invalid username or password.',
          };
        }
        if (data.session) {
          serverSession = data.session;
        } else if (data.user) {
          serverSession = {
            user: data.user,
            token: '',
            expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
            mode: 'local_sovereign_vault',
          };
        }
      } catch {
        // Offline or local-only unit test environment without Express server bound
      }
    }

    const record = this.memoryUsers.find(
      (u) => u.username.toLowerCase() === normalized || u.email.toLowerCase() === normalized
    );

    if (!serverSession) {
      if (!record) {
        const dummySalt = new Uint8Array(16);
        const dummyHash = await this.hashPassword(password, dummySalt);
        this.timingSafeEqualHex(dummyHash, '0'.repeat(64));
        return { success: false, error: 'Invalid username or password.' };
      }

      const saltBytes = this.hexToBytes(record.saltHex);
      const computedHash = await this.hashPassword(password, saltBytes);

      if (!this.timingSafeEqualHex(computedHash, record.hashHex)) {
        return { success: false, error: 'Invalid username or password.' };
      }
    }

    if (record) {
      record.lastLoginAt = Date.now();
    }

    const userProfile: UserProfile = serverSession?.user || {
      id: record!.id,
      username: record!.username,
      email: record!.email,
      displayName: record!.displayName,
      createdAt: record!.createdAt,
      lastLoginAt: record!.lastLoginAt,
      role: record!.role,
      companionPreferences: record!.companionPreferences,
      onboardingCompleted: record!.onboardingCompleted,
      hasCompletedOnboarding: record!.onboardingCompleted,
    };

    const session: UserSession = serverSession || {
      user: userProfile,
      token: `sovereign_mem_${this.bytesToHex(this.generateSalt())}`,
      expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
      mode: 'local_sovereign_vault',
    };

    this.setActiveSession(session);
    if (userProfile.companionPreferences?.persona) {
      vionEngine.setPersona(userProfile.companionPreferences.persona);
    }
    if (userProfile.companionPreferences?.companionName) {
      vionEngine.setCompanionName(userProfile.companionPreferences.companionName);
    }

    return { success: true, session, user: session.user };
  }

  async register(
    username: string,
    email: string,
    password: string,
    displayName?: string
  ): Promise<AuthResult> {
    const trimmedUser = username.trim().toLowerCase();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedUser || trimmedUser.length < 3) {
      return { success: false, error: 'Username must be at least 3 characters.' };
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    if (!password || password.length < 8) {
      return { success: false, error: 'Password must be at least 8 characters long.' };
    }

    let serverSession: UserSession | undefined;
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: trimmedUser,
            email: trimmedEmail,
            password,
            displayName: displayName?.trim() || username.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return {
            success: false,
            error: data.error || 'Registration failed.',
          };
        }
        if (data.session) {
          serverSession = data.session;
        } else if (data.user) {
          serverSession = {
            user: data.user,
            token: '',
            expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
            mode: 'local_sovereign_vault',
          };
        }
      } catch {
        // Offline or unit test environment
      }
    }

    if (serverSession) {
      this.setActiveSession(serverSession);
      return { success: true, session: serverSession, user: serverSession.user };
    }

    // Offline unit-test fallback
    if (this.memoryUsers.some((u) => u.username.toLowerCase() === trimmedUser)) {
      return { success: false, error: 'Username is already registered in the sovereign vault.' };
    }
    if (this.memoryUsers.some((u) => u.email.toLowerCase() === trimmedEmail)) {
      return { success: false, error: 'Email address is already in use.' };
    }

    const salt = this.generateSalt();
    const saltHex = this.bytesToHex(salt);
    const hashHex = await this.hashPassword(password, salt);

    const newRecord: StoredUserRecord = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      username: trimmedUser,
      email: trimmedEmail,
      displayName: displayName?.trim() || username.trim(),
      saltHex,
      hashHex,
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
      role: 'operator',
      companionPreferences: {
        companionName: 'RIVA',
        persona: 'female',
        archetype: 'analytical_sentinel',
        reducedMotion: false,
        soundEffects: true,
        communicationStyle: 'balanced',
        audioFeedback: true,
      },
      onboardingCompleted: false,
    };

    this.memoryUsers.push(newRecord);

    const userProfile: UserProfile = {
      id: newRecord.id,
      username: newRecord.username,
      email: newRecord.email,
      displayName: newRecord.displayName,
      createdAt: newRecord.createdAt,
      lastLoginAt: newRecord.lastLoginAt,
      role: newRecord.role,
      companionPreferences: newRecord.companionPreferences,
      onboardingCompleted: false,
      hasCompletedOnboarding: false,
    };

    const session: UserSession = {
      user: userProfile,
      token: `sovereign_mem_${this.bytesToHex(this.generateSalt())}`,
      expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
      mode: 'local_sovereign_vault',
    };

    this.setActiveSession(session);
    return { success: true, session, user: session.user };
  }

  /**
   * Immediately clears any stale client session when a protected API returns HTTP 401.
   * Listeners (e.g. App.tsx) react by resetting cleanly to the public landing page.
   */
  public handleUnauthorizedResponse(): void {
    this.purgeLegacyLocalStorageTokens();
    if (this.currentSession !== null) {
      this.setActiveSession(null);
    }
  }

  /**
   * Verifies/hydrates active session from the backend HttpOnly cookie via GET /api/auth/session.
   * If the backend reports 401 UNAUTHORIZED or unauthenticated, clears any stale frontend session immediately.
   */
  async verifyBackendSession(): Promise<UserSession | null> {
    if (this.currentSession && this.currentSession.expiresAt <= Date.now()) {
      this.setActiveSession(null);
      return null;
    }

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/session', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: this.getAuthHeaders(),
        });
        if (res.status === 401 || res.status === 403 || !res.ok) {
          this.handleUnauthorizedResponse();
          return null;
        }
        const data = await res.json().catch(() => ({}));
        if (data.authenticated && data.session) {
          this.setActiveSession(data.session);
          return data.session;
        }
        this.handleUnauthorizedResponse();
        return null;
      } catch {
        // Network error in browser: never keep an unverified stale session on disk/memory
        if (this.currentSession && !this.currentSession.token.startsWith('sovereign_mem_')) {
          this.handleUnauthorizedResponse();
          return null;
        }
      }
    }

    return this.currentSession;
  }

  async logout(): Promise<void> {
    const activeToken = this.currentSession?.token;
    this.setActiveSession(null);

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Requested-With': 'RAVION-Client',
        };
        if (activeToken) {
          headers['Authorization'] = `Bearer ${activeToken}`;
        }
        await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers,
        });
      } catch {
        // Ignore network error on logout
      }
    }
  }

  getCurrentSession(): UserSession | null {
    return this.currentSession;
  }

  getAuthToken(): string | null {
    const token = this.currentSession?.token;
    return typeof token === 'string' && token.trim().length > 0 ? token.trim() : null;
  }

  getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'RAVION-Client',
      ...extra,
    };
    const token = this.getAuthToken();
    if (token && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  getCurrentUser(): UserProfile | null {
    return this.currentSession?.user || null;
  }

  async updateCompanionPreferences(
    prefsOrUserId: string | Partial<CompanionPreferences>,
    prefs?: Partial<CompanionPreferences>
  ): Promise<UserProfile> {
    const preferencesToApply = (typeof prefsOrUserId === 'string' ? prefs : prefsOrUserId) || {};

    if (!this.currentSession) {
      throw new Error('No active sovereign session to update companion preferences');
    }

    const updatedPreferences: CompanionPreferences = {
      ...this.currentSession.user.companionPreferences,
      ...preferencesToApply,
    };

    const updatedUser: UserProfile = {
      ...this.currentSession.user,
      companionPreferences: updatedPreferences,
      onboardingCompleted: true,
      hasCompletedOnboarding: true,
    };

    const updatedSession: UserSession = {
      ...this.currentSession,
      user: updatedUser,
    };

    const idx = this.memoryUsers.findIndex((u) => u.id === updatedUser.id);
    if (idx >= 0) {
      this.memoryUsers[idx].companionPreferences = updatedPreferences;
      this.memoryUsers[idx].onboardingCompleted = true;
    }

    this.setActiveSession(updatedSession);
    if (updatedPreferences.persona) {
      vionEngine.setPersona(updatedPreferences.persona);
    }
    if (updatedPreferences.companionName) {
      vionEngine.setCompanionName(updatedPreferences.companionName);
    }

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/auth/preferences', {
          method: 'PUT',
          credentials: 'include',
          headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ preferences: updatedPreferences }),
        });
        if (res.status === 401) {
          this.handleUnauthorizedResponse();
        }
      } catch {
        // Offline fallback
      }
    }

    return updatedUser;
  }

  async completeOnboarding(prefs: CompanionPreferences): Promise<UserProfile> {
    return this.updateCompanionPreferences(prefs);
  }

  subscribe(listener: (session: UserSession | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.currentSession);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onAuthStateChanged(listener: (session: UserSession | null) => void): () => void {
    return this.subscribe(listener);
  }

  getSecurityDisclosure(): SecurityDisclosureInfo {
    return {
      mode: 'local_sovereign_vault',
      isProductionBackend: false,
      hashAlgorithm: 'PBKDF2-HMAC-SHA256',
      saltIterations: PBKDF2_ITERATIONS,
      description:
        'RAVION Sovereign Vault — Passwords cryptographically salted with a 16-byte random salt and hashed using PBKDF2-HMAC-SHA256 (100,000 iterations). Sessions use HttpOnly server cookies (SameSite=None; Secure; Partitioned over HTTPS and SameSite=Lax on localhost) plus in-memory Bearer token headers with zero localStorage token persistence.',
      storageType: 'SQLite Durable Server Vault + HttpOnly Cookies & In-Memory Bearer Fallback',
      method: 'PBKDF2-HMAC-SHA256',
      iterations: PBKDF2_ITERATIONS,
      saltLengthBytes: 16,
      requiresCloudApiKey: false,
      notice:
        'Local-first sovereign identity vault with mandatory first-run administrator setup, HttpOnly session cookies, and in-memory Bearer token fallback.',
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener(this.currentSession);
      } catch (e) {
        console.error('[Sovereign Vault] Session listener error:', e);
      }
    });
  }
}

export const authProvider = new LocalSovereignAuthProvider();
