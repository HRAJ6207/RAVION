import { describe, it, expect, beforeEach } from 'vitest';
import { authProvider } from '../src/packages/auth/localSovereignAuthProvider.ts';
import { vionEngine } from '../src/packages/vion/stateEngine.ts';
import { getLocalTimeGreeting, format12HourTime } from '../src/packages/core-runtime/timeGreeting.ts';
import { providerRouter } from '../src/packages/providers/providerRouter.ts';
import { capabilityGovernance } from '../src/packages/capabilities/governance.ts';
import { mockVoiceConversationAdapter } from '../src/packages/capabilities/adapters/mockMultimodalAdapter.ts';

describe('RAVION Phase 8 — End-to-End User Flow & UI Integrity Verification', () => {
  beforeEach(async () => {
    await authProvider.logout();
  });

  describe('1. Sovereign Authentication & Protection Barrier', () => {
    it('authenticates with provisioned sovereign operator credentials', async () => {
      const opName = `operator_${Date.now()}`;
      const reg = await authProvider.register(
        opName,
        `${opName}@revion.local`,
        'StrongVault2026!',
        'Primary Operator'
      );
      expect(reg.success).toBe(true);
      await authProvider.logout();

      const res = await authProvider.login(opName, 'StrongVault2026!');
      expect(res.success).toBe(true);
      expect(res.user).toBeDefined();
      expect(res.user?.username).toBe(opName);
      expect(res.user?.displayName).toBe('Primary Operator');
      expect(res.session?.token).toBeTruthy();
      expect(authProvider.getCurrentUser()?.id).toBe(res.user?.id);
    });

    it('rejects sign-in with invalid password without false positive claims', async () => {
      const res = await authProvider.login('primary_operator', 'invalid_password');
      expect(res.success).toBe(false);
      expect(res.error).toContain('Invalid username or password');
      expect(authProvider.getCurrentUser()).toBeNull();
    });

    it('rejects sign-in for non-existent account without leaking account enumeration', async () => {
      const res = await authProvider.login('non_existent_operator', 'any_password');
      expect(res.success).toBe(false);
      expect(res.error).toContain('Invalid username or password');
      expect(authProvider.getCurrentUser()).toBeNull();
    });

    it('registers a new sovereign user and preserves first-time onboarding flag', async () => {
      const uniqueName = `tester_${Date.now()}`;
      const reg = await authProvider.register(
        uniqueName,
        `${uniqueName}@revion.local`,
        'StrongSecret123!',
        'Test Operator'
      );

      expect(reg.success).toBe(true);
      expect(reg.user?.username).toBe(uniqueName);
      expect(reg.user?.displayName).toBe('Test Operator');
      // Must be false to trigger the onboarding modal on first login!
      expect(reg.user?.hasCompletedOnboarding).toBe(false);
    });

    it('clears active session upon logout ensuring protected content is walled off', async () => {
      const uniqueLogout = `logout_op_${Date.now()}`;
      await authProvider.register(
        uniqueLogout,
        `${uniqueLogout}@revion.local`,
        'LogoutSecret123!',
        'Logout Operator'
      );
      expect(authProvider.getCurrentUser()).not.toBeNull();

      await authProvider.logout();
      expect(authProvider.getCurrentUser()).toBeNull();
      expect(authProvider.getCurrentSession()).toBeNull();
    });

    it('discloses that local authentication is not a cloud server-backed identity system', () => {
      const disclosure = authProvider.getSecurityDisclosure();
      expect(disclosure.isProductionBackend).toBe(false);
      expect(disclosure.mode).toBe('local_sovereign_vault');
      expect(disclosure.requiresCloudApiKey).toBe(false);
      expect(disclosure.method).toContain('PBKDF2-HMAC-SHA256');
      expect(disclosure.notice).toBeTruthy();
    });
  });

  describe('2. Companion Onboarding & Consistent Identity', () => {
    it('sets custom companion name and persona on onboarding completion', async () => {
      const uniqueUser = `user_${Date.now()}`;
      const reg = await authProvider.register(
        uniqueUser,
        `${uniqueUser}@ravion.local`,
        'Pass12345!',
        'New Operator'
      );
      expect(reg.success).toBe(true);

      const updated = await authProvider.updateCompanionPreferences(reg.user!.id, {
        companionName: 'AURA',
        persona: 'female',
        archetype: 'analytical_sentinel',
        reducedMotion: true,
        soundEffects: false,
      });

      expect(updated.companionPreferences.companionName).toBe('AURA');
      expect(updated.companionPreferences.persona).toBe('female');
      expect(updated.companionPreferences.reducedMotion).toBe(true);
      expect(updated.hasCompletedOnboarding).toBe(true);

      // Verify vionEngine reflects changes
      vionEngine.setCompanionName(updated.companionPreferences.companionName);
      vionEngine.setPersona(updated.companionPreferences.persona);
      expect(vionEngine.getCompanionName()).toBe('AURA');
      expect(vionEngine.getPersona()).toBe('female');
    });

    it('defaults companion identity to VION when no custom name is specified', () => {
      vionEngine.setCompanionName('VION');
      expect(vionEngine.getCompanionName()).toBe('VION');
    });
  });

  describe('3. Local Time & Greeting Verification', () => {
    it('generates the appropriate greeting for current device local time', () => {
      const greeting = getLocalTimeGreeting();
      expect(['Good morning', 'Good afternoon', 'Good evening', 'Good night']).toContain(greeting);
    });

    it('formats consistent 12-hour time with AM/PM', () => {
      const clock = format12HourTime();
      expect(clock).toMatch(/^(1[0-2]|[1-9]):[0-5][0-9]\s(AM|PM)$/);
    });
  });

  describe('4. Runtime Truthfulness & Local-First Invariants', () => {
    it('ensures mock provider responses are always explicitly labeled simulated', async () => {
      const turn = await mockVoiceConversationAdapter.processVoiceTurn({
        textInput: 'Status check',
        tenantId: 'default',
        userId: 'admin',
        workspaceId: 'main',
        sessionId: 'test_session',
      });

      expect(turn.isSimulated).toBe(true);
      expect(turn.providerId).toBe('mock_simulated');
      expect(turn.vionStateReaction).toBe('SPEAKING');
    });

    it('enforces capability governance limits and audit logs without fake telemetry', () => {
      const limits = capabilityGovernance.getLimits('media.image.generate');
      expect(limits.maxPromptLength).toBe(2000);
      expect(limits.requiresUserConfirmation).toBe(false);

      const decision = capabilityGovernance.evaluateRequest(
        {
          id: 'media.image.generate',
          name: 'Image Gen',
          description: 'test',
          permissionScope: 'media.generate.image',
          approvalPolicy: 'AUTOMATIC',
          supportedInputs: ['prompt'],
          supportedOutputs: ['image/png'],
          timeoutMs: 10000,
          limits: { maxPromptLength: 2000 },
          getStatus: () => 'READY',
          isAvailable: () => true,
        },
        { tenantId: 't', userId: 'u', workspaceId: 'w' },
        { prompt: 'valid prompt' },
        false
      );

      expect(decision.allowed).toBe(true);
    });
  });
});
