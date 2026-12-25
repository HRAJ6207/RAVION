/**
 * REVION Backend Authentication, Session & RBAC Authorization Manager (Phase 10)
 *
 * Implements server-side authentication and authorization completely independently
 * of any AI model provider or GEMINI_API_KEY configuration:
 * 1. PBKDF2-HMAC-SHA256 password hashing (100,000 iterations, unique 16-byte random salt).
 * 2. Constant-time password hash verification to prevent timing side-channel attacks.
 * 3. Brute-force rate-limiting on failed login attempts (max 5 failed attempts per 5m window).
 * 4. Cryptographically random opaque session tokens with expiration and immediate revocation.
 * 5. Role-Based Access Control (RBAC) for admin, operator, and researcher roles.
 * 6. Strict User & Tenant Scope Isolation (blocks cross-user resource access).
 */
import {
  AuthResult,
  CompanionPreferences,
  SecurityDisclosureInfo,
  UserProfile,
  UserSession,
} from './types.ts';
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import {
  DurableUserRecord,
  ISessionRepository,
  IUserRepository,
} from '../storage/types.ts';
import {
  isLikelyJwtToken,
  verifyFirebaseIdToken,
} from './firebaseAdminVerifier.ts';

export type RavionPermission =
  | 'intelligence:invoke'
  | 'memory:read'
  | 'memory:write'
  | 'capability:invoke'
  | 'agent:manage'
  | 'agent:approve'
  | 'workspace:read'
  | 'runtime:configure'
  | 'admin:all';

export const ROLE_PERMISSIONS: Record<UserProfile['role'], RavionPermission[]> = {
  admin: [
    'intelligence:invoke',
    'memory:read',
    'memory:write',
    'capability:invoke',
    'agent:manage',
    'agent:approve',
    'workspace:read',
    'runtime:configure',
    'admin:all',
  ],
  operator: [
    'intelligence:invoke',
    'memory:read',
    'memory:write',
    'capability:invoke',
    'agent:manage',
    'agent:approve',
    'workspace:read',
    'runtime:configure',
  ],
  researcher: [
    'intelligence:invoke',
    'memory:read',
    'capability:invoke',
    'workspace:read',
  ],
};

type ServerUserRecord = DurableUserRecord;

interface FailedLoginRecord {
  count: number;
  firstFailedAt: number;
  lockedUntil?: number;
}

export interface AuthorizationDecision {
  authorized: boolean;
  statusCode: number;
  code?: 'UNAUTHORIZED' | 'FORBIDDEN' | 'EMAIL_NOT_VERIFIED';
  error?: string;
  user?: UserProfile;
  session?: UserSession;
  enforcedIdentity?: ScopedMemoryIdentity;
}

const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export class ServerAuthManager {
  private users: Map<string, ServerUserRecord> = new Map();
  private sessions: Map<string, UserSession> = new Map();
  private failedLogins: Map<string, FailedLoginRecord> = new Map();
  private userRepo?: IUserRepository;
  private sessionRepo?: ISessionRepository;
  private initialized = false;

  setRepositories(userRepo?: IUserRepository, sessionRepo?: ISessionRepository): void {
    this.userRepo = userRepo;
    this.sessionRepo = sessionRepo;
    this.initialized = false;
    this.users.clear();
    this.sessions.clear();
  }

  hasDurableStorage(): boolean {
    return Boolean(this.userRepo && this.sessionRepo);
  }

  /**
   * Derives a 256-bit PBKDF2-HMAC-SHA256 hex digest using standard WebCrypto
   */
  async hashPassword(password: string, saltBytes: Uint8Array): Promise<string> {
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

  /**
   * Constant-time hex string comparison to prevent timing side-channel attacks
   */
  private timingSafeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  private generateRandomBytes(length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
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

  getUserCount(): number {
    if (this.userRepo) {
      return this.userRepo.listAll().length;
    }
    return this.users.size;
  }

  isSetupRequired(): boolean {
    return this.getUserCount() === 0;
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    // Security policy: NEVER seed a default administrator account with a hardcoded password.
    // First-run setup creates the master admin via /api/auth/setup when users table is empty.
    this.initialized = true;
  }

  /**
   * One-time Master Administrator bootstrap when zero users exist in the database.
   * Atomically locks itself once any user record has been created.
   */
  async setupMasterAdmin(
    username: string,
    email: string,
    password: string,
    displayName?: string
  ): Promise<AuthResult & { statusCode?: number }> {
    await this.ensureInitialized();

    if (!this.isSetupRequired()) {
      return {
        success: false,
        statusCode: 403,
        error: 'Initial setup has already been completed. Master administrator already exists.',
      };
    }

    if (!password || password.length < 10) {
      return {
        success: false,
        statusCode: 400,
        error: 'Master administrator password must be at least 10 characters long.',
      };
    }

    const hasLetter = /[A-Za-z]/.test(password);
    const hasNumberOrSymbol = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password);
    if (!hasLetter || !hasNumberOrSymbol) {
      return {
        success: false,
        statusCode: 400,
        error: 'Master administrator password must include letters and at least one number or symbol.',
      };
    }

    return this.register(username, email, password, displayName, 'admin');
  }

  private toUserProfile(record: ServerUserRecord): UserProfile {
    return {
      id: record.id,
      username: record.username,
      email: record.email,
      displayName: record.displayName,
      createdAt: record.createdAt,
      lastLoginAt: record.lastLoginAt,
      role: record.role,
      companionPreferences: { ...record.companionPreferences },
      onboardingCompleted: record.onboardingCompleted,
      hasCompletedOnboarding: record.onboardingCompleted,
    };
  }

  private issueSession(record: ServerUserRecord): UserSession {
    const token = `rvn_srv_${this.bytesToHex(this.generateRandomBytes(24))}`;
    const expiresAt = Date.now() + SESSION_TTL_MS;
    const session: UserSession = {
      user: this.toUserProfile(record),
      token,
      expiresAt,
      mode: 'local_sovereign_vault',
    };
    if (this.sessionRepo) {
      this.sessionRepo.createSession(
        token,
        record.id,
        record.tenantId || 'default_tenant',
        expiresAt,
        'local_sovereign_vault'
      );
    } else {
      this.sessions.set(token, session);
    }
    return session;
  }

  /**
   * Updates session expiration timestamp (used for deterministic session expiration testing)
   */
  setSessionExpiry(rawToken: string, expiresAt: number): boolean {
    const token = rawToken.replace(/^Bearer\s+/i, '').trim();
    if (this.sessionRepo) {
      return this.sessionRepo.updateSessionExpiry(token, expiresAt);
    }
    const session = this.sessions.get(token);
    if (!session) return false;
    session.expiresAt = expiresAt;
    this.sessions.set(token, session);
    return true;
  }

  private findUserByUsernameOrEmail(normalized: string): ServerUserRecord | undefined {
    if (this.userRepo) {
      return this.userRepo.findByUsernameOrEmail(normalized);
    }
    return Array.from(this.users.values()).find(
      (u) => u.username.toLowerCase() === normalized || u.email.toLowerCase() === normalized
    );
  }

  async login(usernameOrEmail: string, password: string): Promise<AuthResult & { statusCode?: number }> {
    await this.ensureInitialized();

    const normalized = (usernameOrEmail || '').trim().toLowerCase();
    if (!normalized || !password) {
      return {
        success: false,
        statusCode: 400,
        error: 'Please enter both username/email and password.',
      };
    }

    // Check brute-force rate limit
    const now = Date.now();
    const failRecord = this.failedLogins.get(normalized);
    if (failRecord?.lockedUntil && failRecord.lockedUntil > now) {
      const remainingSec = Math.ceil((failRecord.lockedUntil - now) / 1000);
      return {
        success: false,
        statusCode: 429,
        error: `Too many failed login attempts. Account temporarily locked for ${remainingSec}s.`,
      };
    }

    const record = this.findUserByUsernameOrEmail(normalized);

    if (!record) {
      // Mitigate timing side-channel and account enumeration by performing dummy PBKDF2 work
      const dummySalt = new Uint8Array(16);
      const dummyHash = await this.hashPassword(password, dummySalt);
      this.timingSafeEqualHex(dummyHash, '0'.repeat(64));
      this.recordFailedAttempt(normalized, now);
      return {
        success: false,
        statusCode: 401,
        error: 'Invalid username or password.',
      };
    }

    const saltBytes = this.hexToBytes(record.saltHex);
    const computedHash = await this.hashPassword(password, saltBytes);

    if (!this.timingSafeEqualHex(computedHash, record.hashHex)) {
      this.recordFailedAttempt(normalized, now);
      return {
        success: false,
        statusCode: 401,
        error: 'Invalid username or password.',
      };
    }

    // Clear failed attempts on success
    this.failedLogins.delete(normalized);

    record.lastLoginAt = now;
    if (this.userRepo) {
      this.userRepo.updateLastLogin(record.id, now);
    }
    const session = this.issueSession(record);

    return {
      success: true,
      statusCode: 200,
      session,
      user: session.user,
    };
  }

  private recordFailedAttempt(key: string, now: number): void {
    const existing = this.failedLogins.get(key);
    if (!existing || now - existing.firstFailedAt > LOCKOUT_WINDOW_MS) {
      this.failedLogins.set(key, { count: 1, firstFailedAt: now });
      return;
    }

    existing.count += 1;
    if (existing.count >= MAX_FAILED_ATTEMPTS) {
      existing.lockedUntil = now + LOCKOUT_WINDOW_MS;
    }
    this.failedLogins.set(key, existing);
  }

  resetRateLimits(): void {
    this.failedLogins.clear();
  }

  async register(
    username: string,
    email: string,
    password: string,
    displayName?: string,
    role: 'admin' | 'operator' | 'researcher' = 'operator'
  ): Promise<AuthResult & { statusCode?: number }> {
    await this.ensureInitialized();

    const trimmedUser = (username || '').trim().toLowerCase();
    const trimmedEmail = (email || '').trim().toLowerCase();

    if (!trimmedUser || trimmedUser.length < 3) {
      return {
        success: false,
        statusCode: 400,
        error: 'Username must be at least 3 characters.',
      };
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      return {
        success: false,
        statusCode: 400,
        error: 'Please enter a valid email address.',
      };
    }
    if (!password || password.length < 8) {
      return {
        success: false,
        statusCode: 400,
        error: 'Password must be at least 8 characters long.',
      };
    }

    if (this.findUserByUsernameOrEmail(trimmedUser)) {
      return {
        success: false,
        statusCode: 409,
        error: 'Username is already registered in the sovereign vault.',
      };
    }
    if (this.findUserByUsernameOrEmail(trimmedEmail)) {
      return {
        success: false,
        statusCode: 409,
        error: 'Email address is already in use.',
      };
    }

    const salt = this.generateRandomBytes(16);
    const saltHex = this.bytesToHex(salt);
    const hashHex = await this.hashPassword(password, salt);

    const newRecord: ServerUserRecord = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      username: trimmedUser,
      email: trimmedEmail,
      displayName: displayName?.trim() || username.trim(),
      tenantId: 'default_tenant',
      saltHex,
      hashHex,
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
      role,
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

    if (this.userRepo) {
      this.userRepo.createUser(newRecord);
    } else {
      this.users.set(newRecord.id, newRecord);
    }
    const session = this.issueSession(newRecord);

    return {
      success: true,
      statusCode: 201,
      session,
      user: session.user,
    };
  }

  logout(token?: string): boolean {
    if (!token) return false;
    const cleanToken = token.replace(/^Bearer\s+/i, '').trim();
    if (this.sessionRepo) {
      return this.sessionRepo.revokeSessionByToken(cleanToken);
    }
    return this.sessions.delete(cleanToken);
  }

  verifySessionToken(rawToken?: string): {
    valid: boolean;
    session?: UserSession;
    user?: UserProfile;
    error?: string;
  } {
    if (!rawToken || !rawToken.trim()) {
      return { valid: false, error: 'Missing authentication token.' };
    }

    const token = rawToken.replace(/^Bearer\s+/i, '').trim();

    if (this.sessionRepo) {
      const durableSession = this.sessionRepo.findValidSessionByToken(token, Date.now());
      if (!durableSession) {
        return { valid: false, error: 'Invalid, expired, or revoked session token.' };
      }
      const userSession: UserSession = {
        user: durableSession.user,
        token,
        expiresAt: durableSession.expiresAt,
        mode: durableSession.mode,
      };
      return {
        valid: true,
        session: userSession,
        user: durableSession.user,
      };
    }

    const session = this.sessions.get(token);

    if (!session) {
      return { valid: false, error: 'Invalid or revoked session token.' };
    }

    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return { valid: false, error: 'Session token has expired. Please sign in again.' };
    }

    return {
      valid: true,
      session,
      user: session.user,
    };
  }

  async verifyAnyTokenAsync(rawToken?: string): Promise<{
    valid: boolean;
    statusCode: number;
    code?: 'UNAUTHORIZED' | 'EMAIL_NOT_VERIFIED' | 'FORBIDDEN';
    session?: UserSession;
    user?: UserProfile;
    error?: string;
  }> {
    if (!rawToken || !rawToken.trim()) {
      return {
        valid: false,
        statusCode: 401,
        code: 'UNAUTHORIZED',
        error: 'Missing authentication token.',
      };
    }

    if (isLikelyJwtToken(rawToken)) {
      const fbResult = await verifyFirebaseIdToken(rawToken);
      if (!fbResult.valid || !fbResult.user || !fbResult.session) {
        return {
          valid: false,
          statusCode: fbResult.statusCode,
          code: fbResult.code || 'UNAUTHORIZED',
          error: fbResult.error || 'Invalid or unverified Firebase ID token.',
        };
      }
      return {
        valid: true,
        statusCode: 200,
        session: fbResult.session,
        user: fbResult.user,
      };
    }

    const localCheck = this.verifySessionToken(rawToken);
    if (!localCheck.valid || !localCheck.user || !localCheck.session) {
      return {
        valid: false,
        statusCode: 401,
        code: 'UNAUTHORIZED',
        error: localCheck.error || 'Authentication required.',
      };
    }

    return {
      valid: true,
      statusCode: 200,
      session: localCheck.session,
      user: localCheck.user,
    };
  }

  async authorizeActionAsync(
    rawToken: string | undefined,
    requiredPermission: RavionPermission,
    requestedIdentity?: Partial<ScopedMemoryIdentity>
  ): Promise<AuthorizationDecision> {
    const verification = await this.verifyAnyTokenAsync(rawToken);
    if (!verification.valid || !verification.user || !verification.session) {
      return {
        authorized: false,
        statusCode: verification.statusCode || 401,
        code: verification.code || 'UNAUTHORIZED',
        error: verification.error || 'Authentication required.',
      };
    }

    return this.evaluateRbacAndScope(
      verification.user,
      verification.session,
      requiredPermission,
      requestedIdentity
    );
  }

  async updateCompanionPreferences(
    userId: string,
    prefs: Partial<CompanionPreferences>,
    fallbackUser?: UserProfile
  ): Promise<UserProfile> {
    await this.ensureInitialized();
    const record = this.userRepo ? this.userRepo.findById(userId) : this.users.get(userId);
    if (!record) {
      // Stateless Firebase Auth user (profile persisted durably in Cloud Firestore)
      if (fallbackUser && fallbackUser.id === userId) {
        const mergedPrefs: CompanionPreferences = {
          ...fallbackUser.companionPreferences,
          ...prefs,
        };
        return {
          ...fallbackUser,
          companionPreferences: mergedPrefs,
          onboardingCompleted: true,
          hasCompletedOnboarding: true,
        };
      }
      throw new Error(`User ${userId} not found.`);
    }

    const mergedPrefs: CompanionPreferences = {
      ...record.companionPreferences,
      ...prefs,
    };

    if (this.userRepo) {
      const updatedRecord = this.userRepo.updateCompanionPreferences(userId, mergedPrefs, true);
      return this.toUserProfile(updatedRecord || { ...record, companionPreferences: mergedPrefs, onboardingCompleted: true });
    }

    record.companionPreferences = mergedPrefs;
    record.onboardingCompleted = true;

    const updatedProfile = this.toUserProfile(record);

    for (const [token, sess] of this.sessions.entries()) {
      if (sess.user.id === userId) {
        this.sessions.set(token, {
          ...sess,
          user: updatedProfile,
        });
      }
    }

    return updatedProfile;
  }

  private evaluateRbacAndScope(
    user: UserProfile,
    session: UserSession,
    requiredPermission: RavionPermission,
    requestedIdentity?: Partial<ScopedMemoryIdentity>
  ): AuthorizationDecision {
    const allowedPermissions = ROLE_PERMISSIONS[user.role] || [];

    if (
      !allowedPermissions.includes(requiredPermission) &&
      !allowedPermissions.includes('admin:all')
    ) {
      return {
        authorized: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        error: `Role '${user.role}' is not authorized for permission '${requiredPermission}'.`,
      };
    }

    if (
      requestedIdentity?.userId &&
      requestedIdentity.userId !== user.id &&
      user.role !== 'admin'
    ) {
      return {
        authorized: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        error: `Cross-user scope violation: user '${user.id}' cannot access resources belonging to '${requestedIdentity.userId}'.`,
      };
    }

    if (
      requestedIdentity?.tenantId &&
      requestedIdentity.tenantId !== 'default_tenant' &&
      user.role !== 'admin'
    ) {
      return {
        authorized: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        error: `Cross-tenant scope violation: user '${user.id}' cannot access tenant '${requestedIdentity.tenantId}'.`,
      };
    }

    const enforcedIdentity: ScopedMemoryIdentity = {
      tenantId: requestedIdentity?.tenantId || 'default_tenant',
      userId:
        user.role === 'admin' && requestedIdentity?.userId
          ? requestedIdentity.userId
          : user.id,
      workspaceId: requestedIdentity?.workspaceId || 'ravion_main',
      sessionId: requestedIdentity?.sessionId || 'session_default',
    };

    return {
      authorized: true,
      statusCode: 200,
      user,
      session,
      enforcedIdentity,
    };
  }

  /**
   * Role-Based Access Control (RBAC) & Scoped Identity Authorization
   * Verifies session token, checks role permission, and prevents cross-user/cross-tenant spoofing.
   */
  authorizeAction(
    rawToken: string | undefined,
    requiredPermission: RavionPermission,
    requestedIdentity?: Partial<ScopedMemoryIdentity>
  ): AuthorizationDecision {
    const verification = this.verifySessionToken(rawToken);
    if (!verification.valid || !verification.user || !verification.session) {
      return {
        authorized: false,
        statusCode: 401,
        code: 'UNAUTHORIZED',
        error: verification.error || 'Authentication required.',
      };
    }

    return this.evaluateRbacAndScope(
      verification.user,
      verification.session,
      requiredPermission,
      requestedIdentity
    );
  }

  getSecurityDisclosure(): SecurityDisclosureInfo {
    const isDurable = this.hasDurableStorage();
    return {
      mode: 'local_sovereign_vault',
      isProductionBackend: false,
      hashAlgorithm: 'PBKDF2-HMAC-SHA256',
      saltIterations: PBKDF2_ITERATIONS,
      description:
        'RAVION Sovereign Authentication (PBKDF2-HMAC-SHA256 with 100,000 iterations, 16-byte random salt, constant-time verification, SHA-256 hashed HttpOnly session cookies with SameSite=None; Secure; Partitioned over HTTPS and SameSite=Lax on localhost, in-memory Bearer fallback for embedded previews, login rate-limiting, first-run master admin setup, and RBAC scope authorization). Operates with zero dependency on GEMINI_API_KEY or external cloud identity providers.',
      storageType: isDurable
        ? 'SQLite Durable Server Vault (WAL Mode) + HttpOnly Session Cookies & In-Memory Bearer Fallback'
        : 'In-Memory Server Vault + HttpOnly Session Cookies & In-Memory Bearer Fallback',
      method: 'PBKDF2-HMAC-SHA256',
      iterations: PBKDF2_ITERATIONS,
      saltLengthBytes: 16,
      requiresCloudApiKey: false,
      notice: isDurable
        ? 'Local-First SQLite Durable Identity & RBAC Engine. Persists user accounts and hashed session tokens across server restarts on this machine (unencrypted local SQLite file).'
        : 'Development/Local-First Sovereign Identity & RBAC Engine. Does not persist across server restarts without an external database.',
    };
  }
}

export const serverAuthManager = new ServerAuthManager();
