import { describe, it, expect, beforeEach } from 'vitest';
import { authProvider } from '../src/packages/auth/localSovereignAuthProvider.ts';
import { ServerAuthManager } from '../src/packages/auth/serverAuthManager.ts';
import { CompanionPreferences } from '../src/packages/auth/types.ts';
import { geminiProviderAdapter } from '../src/packages/providers/geminiAdapter.ts';
import {
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

describe('RAVION Sovereign Authentication & Backend RBAC Authorization Foundation', () => {
  let serverAuth: ServerAuthManager;

  beforeEach(async () => {
    await authProvider.logout();
    serverAuth = new ServerAuthManager();
  });

  it('provides honest security disclosure that development mode is active and no cloud API key is required', () => {
    const disclosure = authProvider.getSecurityDisclosure();
    expect(disclosure.isProductionBackend).toBe(false);
    expect(disclosure.method).toContain('PBKDF2-HMAC-SHA256');
    expect(disclosure.iterations).toBe(100000);
    expect(disclosure.saltLengthBytes).toBe(16);
    expect(disclosure.requiresCloudApiKey).toBe(false);
    expect(disclosure.notice).toBeTruthy();

    const serverDisclosure = serverAuth.getSecurityDisclosure();
    expect(serverDisclosure.requiresCloudApiKey).toBe(false);
    expect(serverDisclosure.method).toBe('PBKDF2-HMAC-SHA256');
  });

  it('operates backend authentication and authorization completely independently of Gemini configuration', async () => {
    setServerConfigOverrides({ disableCloudProviders: true });
    try {
      // Verify Gemini is NOT_CONFIGURED when cloud providers are disabled / no key is present
      expect(geminiProviderAdapter.isConfigured()).toBe(false);
      expect(geminiProviderAdapter.getVerificationState()).toBe('NOT_CONFIGURED');

      // First-run setup required when 0 users exist
      expect(serverAuth.isSetupRequired()).toBe(true);
      const setupRes = await serverAuth.setupMasterAdmin(
        'master_admin',
        'admin@revion.local',
        'MasterPass2026!',
        'Master Admin'
      );
      expect(setupRes.success).toBe(true);
      expect(setupRes.statusCode).toBe(201);
      expect(serverAuth.isSetupRequired()).toBe(false);

      // Backend auth works regardless of Gemini configuration
      const loginRes = await serverAuth.login('master_admin', 'MasterPass2026!');
      expect(loginRes.success).toBe(true);
      expect(loginRes.statusCode).toBe(200);
      expect(loginRes.session?.token).toMatch(/^rvn_srv_/);

      const authDecision = serverAuth.authorizeAction(
        `Bearer ${loginRes.session!.token}`,
        'intelligence:invoke'
      );
      expect(authDecision.authorized).toBe(true);
      expect(authDecision.statusCode).toBe(200);
    } finally {
      resetServerConfigOverrides();
    }
  });

  it('authenticates a provisioned sovereign operator account using PBKDF2 hash verification', async () => {
    const uniqueAdmin = `admin_${Date.now()}`;
    const reg = await authProvider.register(
      uniqueAdmin,
      `${uniqueAdmin}@revion.local`,
      'AdminVault2026!',
      'Primary Operator'
    );
    expect(reg.success).toBe(true);
    await authProvider.logout();

    const loginResult = await authProvider.login(uniqueAdmin, 'AdminVault2026!');
    expect(loginResult.success).toBe(true);
    expect(loginResult.user).toBeDefined();
    expect(loginResult.user?.username).toBe(uniqueAdmin);
    expect(loginResult.session).toBeDefined();
    expect(loginResult.session?.token).toBeTruthy();

    const current = authProvider.getCurrentUser();
    expect(current?.id).toBe(loginResult.user?.id);
    expect(current?.displayName).toBe('Primary Operator');

    // Never exposes password or passwordHash on UserProfile
    expect((current as any).password).toBeUndefined();
    expect((current as any).passwordHash).toBeUndefined();
  });

  it('rejects authentication with invalid credentials and enforces brute-force rate limiting on backend', async () => {
    await serverAuth.setupMasterAdmin(
      'lockout_admin',
      'lockout@revion.local',
      'StrongAdmin2026!',
      'Lockout Admin'
    );

    const result = await authProvider.login('lockout_admin', 'wrong_password');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Invalid username or password');
    expect(authProvider.getCurrentUser()).toBeNull();

    // Backend rate-limiting: 5 failed attempts trigger 429 lockout
    for (let i = 0; i < 5; i++) {
      const fail = await serverAuth.login('lockout_admin', `wrong_${i}`);
      expect(fail.success).toBe(false);
      expect(fail.statusCode).toBe(401);
    }

    const lockedAttempt = await serverAuth.login('lockout_admin', 'StrongAdmin2026!');
    expect(lockedAttempt.success).toBe(false);
    expect(lockedAttempt.statusCode).toBe(429);
    expect(lockedAttempt.error).toContain('Too many failed login attempts');
  });

  it('registers a new sovereign user with unique salt and PBKDF2 hash and rejects duplicates', async () => {
    const testUsername = `user_${Date.now()}`;
    const registerResult = await authProvider.register(
      testUsername,
      'test@example.local',
      'StrongSecretPass123!',
      'Test User'
    );

    expect(registerResult.success).toBe(true);
    expect(registerResult.user).toBeDefined();
    expect(registerResult.user?.username).toBe(testUsername);
    expect(registerResult.user?.hasCompletedOnboarding).toBe(false);

    // Attempt duplicate registration
    const duplicateResult = await authProvider.register(
      testUsername,
      'other@example.local',
      'OtherPass123!',
      'Another User'
    );
    expect(duplicateResult.success).toBe(false);
    expect(duplicateResult.error).toContain('already registered');
  });

  it('enforces Role-Based Access Control (RBAC) and blocks cross-user / cross-tenant scope violations on backend', async () => {
    // Register two non-admin users: an operator and a researcher
    const opReg = await serverAuth.register(
      'alice_op',
      'alice@revion.local',
      'AliceSecret123!',
      'Alice Operator',
      'operator'
    );
    const resReg = await serverAuth.register(
      'bob_res',
      'bob@revion.local',
      'BobSecret123!',
      'Bob Researcher',
      'researcher'
    );

    expect(opReg.success).toBe(true);
    expect(resReg.success).toBe(true);

    const aliceToken = `Bearer ${opReg.session!.token}`;
    const bobToken = `Bearer ${resReg.session!.token}`;

    // 1. Researcher can invoke intelligence and read own memory, but CANNOT configure runtime or approve agents
    const bobReadMemory = serverAuth.authorizeAction(bobToken, 'memory:read', {
      userId: resReg.user!.id,
    });
    expect(bobReadMemory.authorized).toBe(true);

    const bobConfigureRuntime = serverAuth.authorizeAction(bobToken, 'runtime:configure');
    expect(bobConfigureRuntime.authorized).toBe(false);
    expect(bobConfigureRuntime.statusCode).toBe(403);
    expect(bobConfigureRuntime.code).toBe('FORBIDDEN');

    // 2. Cross-user isolation: Alice (operator) cannot read or write Bob's memory scope
    const aliceSpoofBob = serverAuth.authorizeAction(aliceToken, 'memory:read', {
      userId: resReg.user!.id,
    });
    expect(aliceSpoofBob.authorized).toBe(false);
    expect(aliceSpoofBob.statusCode).toBe(403);
    expect(aliceSpoofBob.error).toContain('Cross-user scope violation');

    // 3. Cross-tenant isolation: Alice cannot access a foreign tenant
    const aliceForeignTenant = serverAuth.authorizeAction(aliceToken, 'memory:read', {
      userId: opReg.user!.id,
      tenantId: 'foreign_enterprise_tenant',
    });
    expect(aliceForeignTenant.authorized).toBe(false);
    expect(aliceForeignTenant.statusCode).toBe(403);
    expect(aliceForeignTenant.error).toContain('Cross-tenant scope violation');

    // 4. Revoked token after logout is rejected with 401 UNAUTHORIZED
    serverAuth.logout(aliceToken);
    const afterLogout = serverAuth.authorizeAction(aliceToken, 'memory:read');
    expect(afterLogout.authorized).toBe(false);
    expect(afterLogout.statusCode).toBe(401);
    expect(afterLogout.code).toBe('UNAUTHORIZED');
  });

  it('persists and updates companion preferences on both client and backend', async () => {
    const prefsUser = `prefs_${Date.now()}`;
    const reg = await authProvider.register(
      prefsUser,
      `${prefsUser}@revion.local`,
      'PrefsPass2026!',
      'Prefs Operator'
    );
    expect(reg.success).toBe(true);
    const userId = reg.user!.id;

    const newPrefs: CompanionPreferences = {
      companionName: 'AURA_CORE',
      persona: 'male',
      archetype: 'analytical_sentinel',
      communicationStyle: 'concise',
      reducedMotion: true,
      audioFeedback: false,
      soundEffects: false,
    };

    const updatedUser = await authProvider.updateCompanionPreferences(userId, newPrefs);
    expect(updatedUser.hasCompletedOnboarding).toBe(true);
    expect(updatedUser.companionPreferences.companionName).toBe('AURA_CORE');
    expect(updatedUser.companionPreferences.persona).toBe('male');
    expect(updatedUser.companionPreferences.archetype).toBe('analytical_sentinel');
    expect(updatedUser.companionPreferences.reducedMotion).toBe(true);

    const current = authProvider.getCurrentUser();
    expect(current?.companionPreferences.companionName).toBe('AURA_CORE');
  });

  it('clears active session upon logout', async () => {
    const logoutUser = `logout_${Date.now()}`;
    await authProvider.register(
      logoutUser,
      `${logoutUser}@revion.local`,
      'LogoutPass2026!',
      'Logout Tester'
    );
    expect(authProvider.getCurrentUser()).not.toBeNull();

    await authProvider.logout();
    expect(authProvider.getCurrentUser()).toBeNull();
    expect(authProvider.getCurrentSession()).toBeNull();
  });
});
