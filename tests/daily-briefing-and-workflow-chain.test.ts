import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  MIN_CHAIN_STEPS,
  MAX_CHAIN_STEPS,
  CHAIN_PRESET_TEMPLATES,
  stepRequiresHitlConfirmation,
  sanitizeChainStepOutput,
  buildChainedStepPrompt,
  validateWorkflowChainSteps,
  type WorkflowChainStep,
} from '../src/packages/automations/workflowChain.ts';
import {
  registerSemanticBackend,
  resetSemanticBackendConfig,
} from '../src/packages/memory/semanticBackendConfig.ts';
import { AutomationScheduleTicker } from '../src/packages/automations/scheduleTicker.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Proactive Daily Briefing Hub & Multi-Step Workflow Chaining', () => {
  afterEach(() => {
    resetSemanticBackendConfig();
  });

  describe('workflowChain pure helpers', () => {
    it('validates 2–4 well-formed steps and rejects out-of-bounds or incomplete chains', () => {
      expect(MIN_CHAIN_STEPS).toBe(2);
      expect(MAX_CHAIN_STEPS).toBe(4);

      const oneStep: WorkflowChainStep[] = [
        { id: 's1', kind: 'note_lookup', title: 'Lookup', instruction: 'project' },
      ];
      expect(validateWorkflowChainSteps(oneStep).valid).toBe(false);

      const fiveSteps: WorkflowChainStep[] = Array.from({ length: 5 }, (_, i) => ({
        id: `s${i}`,
        kind: 'prompt',
        title: `Step ${i + 1}`,
        instruction: `Run step ${i + 1}`,
      }));
      expect(validateWorkflowChainSteps(fiveSteps).valid).toBe(false);

      const invalidKind = [
        { id: 's1', kind: 'unknown_kind' as any, title: 'Bad', instruction: 'Do it' },
        { id: 's2', kind: 'prompt', title: 'OK', instruction: 'Summarize' },
      ];
      expect(validateWorkflowChainSteps(invalidKind).valid).toBe(false);

      const emptyTitle: WorkflowChainStep[] = [
        { id: 's1', kind: 'note_lookup', title: '   ', instruction: 'project' },
        { id: 's2', kind: 'prompt', title: 'Summarize', instruction: 'Summarize notes' },
      ];
      expect(validateWorkflowChainSteps(emptyTitle).valid).toBe(false);

      const emptyInstruction: WorkflowChainStep[] = [
        { id: 's1', kind: 'note_lookup', title: 'Lookup', instruction: '' },
        { id: 's2', kind: 'prompt', title: 'Summarize', instruction: 'Summarize notes' },
      ];
      expect(validateWorkflowChainSteps(emptyInstruction).valid).toBe(false);

      for (const preset of CHAIN_PRESET_TEMPLATES) {
        expect(validateWorkflowChainSteps(preset.steps).valid).toBe(true);
      }
    });

    it('enforces HITL confirmation strictly on note writes, automation scheduling, and media quota', () => {
      expect(stepRequiresHitlConfirmation('note_lookup')).toBe(false);
      expect(stepRequiresHitlConfirmation('prompt')).toBe(false);
      expect(stepRequiresHitlConfirmation('draft_note')).toBe(true);
      expect(stepRequiresHitlConfirmation('schedule_automation')).toBe(true);
      expect(stepRequiresHitlConfirmation('media_generate')).toBe(true);
    });

    it('sanitizes binary blobs, secrets, vendor names, and length caps before passing step output forward', () => {
      const fakeKey = ['AIzaSy', 'B'.repeat(33)].join('');
      const fakeBearer = `Bearer ${'y'.repeat(40)}`;
      const fakeDataUrl = `data:image/png;base64,${'QUJD'.repeat(20)}`;
      const fakeLongBlob = 'C'.repeat(200);
      const raw = `Result via Gemini 2.5 Pro\nKey: ${fakeKey}\nAuth: ${fakeBearer}\nImg: ${fakeDataUrl}\nRaw: ${fakeLongBlob}`;

      const sanitized = sanitizeChainStepOutput(raw);
      expect(sanitized).not.toContain(fakeKey);
      expect(sanitized).not.toContain('y'.repeat(40));
      expect(sanitized).not.toContain('data:image/png;base64,');
      expect(sanitized).not.toContain(fakeLongBlob);
      expect(sanitized).not.toMatch(/gemini|openai|anthropic|claude|gpt-/i);
      expect(sanitized).toContain('[BINARY_EXCLUDED]');

      const capped = sanitizeChainStepOutput('summary item '.repeat(40), 120);
      expect(capped.length).toBeLessThanOrEqual(120);
      expect(capped.endsWith('...')).toBe(true);
    });

    it('substitutes {{prev}} or appends sanitized context block cleanly', () => {
      const inlineStep: WorkflowChainStep = {
        id: 's1',
        kind: 'schedule_automation',
        title: 'Remind me',
        instruction: 'Morning check: {{prev}}',
      };
      expect(buildChainedStepPrompt(inlineStep, 'Ship launch checklist')).toBe(
        'Morning check: Ship launch checklist'
      );

      const appendStep: WorkflowChainStep = {
        id: 's2',
        kind: 'prompt',
        title: 'Summarize',
        instruction: 'List top 3 actions.',
      };
      expect(buildChainedStepPrompt(appendStep, 'Note A and Note B')).toContain(
        'Context from previous step:\nNote A and Note B'
      );

      expect(buildChainedStepPrompt(inlineStep, '')).toBe('Morning check:');
    });
  });

  describe('UI component source contracts & white-label compliance', () => {
    it('wires DailyBriefingCard into Dashboard below RAVION SMART LISTENING with honest labels', () => {
      const cardSrc = readProjectFile('src/components/DailyBriefingCard.tsx');
      expect(cardSrc).toContain('daily-briefing-card');
      expect(cardSrc).toContain('daily-briefing-toggle');
      expect(cardSrc).toContain('daily-briefing-summarize-btn');
      expect(cardSrc).toContain('daily-briefing-notes-btn');
      expect(cardSrc).toContain('daily-briefing-automations-btn');
      expect(cardSrc).toContain('isEmailVerified');
      expect(cardSrc).toContain('getCurrentSession');
      expect(cardSrc).toContain('LOCAL / DERIVED');
      expect(cardSrc).not.toMatch(/\b(gemini|openai|anthropic|claude|gpt-|veo|lyria|razorpay|stripe)\b/i);

      const dashboardSrc = readProjectFile('src/components/Dashboard.tsx');
      const smartListeningIdx = dashboardSrc.indexOf('RAVION SMART LISTENING');
      const briefingIdx = dashboardSrc.indexOf('<DailyBriefingCard');
      expect(smartListeningIdx).toBeGreaterThan(-1);
      expect(briefingIdx).toBeGreaterThan(smartListeningIdx);
    });

    it('deduplicates manual Run Now against the configured non-UTC timezone window', async () => {
      const triggered: string[] = [];
      // 2026-06-15 20:00 UTC == 2026-06-16 01:30 IST (Asia/Kolkata)
      // 2026-06-16 03:00 UTC == 2026-06-16 08:30 IST (same IST day, after 08:00)
      const wf = {
        id: 'wf_ist_dedup',
        userId: 'u1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'IST Daily Check',
        prompt: 'Summarize',
        schedule: 'daily' as const,
        scheduleTime: '08:00',
        timezone: 'Asia/Kolkata',
        enabled: true,
        runCount: 0,
        createdAt: Date.parse('2026-06-15T01:00:00.000Z'),
        updatedAt: Date.parse('2026-06-15T01:00:00.000Z'),
      };
      const ticker = new AutomationScheduleTicker({
        automations: {
          listScheduledEnabledAutomations: () => [wf],
        } as any,
        executeWorkflow: async (w) => {
          triggered.push(w.id);
        },
      });
      ticker.markExecuted(wf.id, 'daily', Date.parse('2026-06-15T20:00:00.000Z'), 'Asia/Kolkata');
      const summary = await ticker.tick(Date.parse('2026-06-16T03:00:00.000Z'));
      expect(triggered).toHaveLength(0);
      expect(summary.skipped).toBe(1);
    });

    it('wires WorkflowChainBuilder into AutomationWorkflowPanel with HITL gate and abort kill switch', () => {
      const panelSrc = readProjectFile('src/components/AutomationWorkflowPanel.tsx');
      expect(panelSrc).toContain('workflow-mode-single');
      expect(panelSrc).toContain('workflow-mode-chain');
      expect(panelSrc).toContain('<WorkflowChainBuilder');

      const chainSrc = readProjectFile('src/components/WorkflowChainBuilder.tsx');
      expect(chainSrc).toContain('workflow-chain-builder');
      expect(chainSrc).toContain('workflow-chain-hitl-card');
      expect(chainSrc).toContain('workflow-chain-abort-btn');
      expect(chainSrc).toContain('HITL GATE');
      expect(chainSrc).toContain('CONFIRM REQUIRED');
      expect(chainSrc).toContain('cancelActiveStream');
      expect(chainSrc).not.toMatch(/\b(gemini|openai|anthropic|claude|gpt-|veo|lyria)\b/i);
    });
  });

  describe('Server API integration (GET /api/briefing/daily & safeguards)', () => {
    it('enforces auth, isolates per-user automations, validates timezone, and preserves security gates', async () => {
      const app = createRavionApp(':memory:');
      const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        // 1. Unauthenticated call rejected
        expect((await fetch(`${baseUrl}/api/briefing/daily`)).status).toBe(401);

        const stamp = Date.now();
        const regA = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `briefing_a_${stamp}`,
              email: `briefing_a_${stamp}@ravion.test`,
              password: 'StrongPassword!2026',
            }),
          })
        ).json();
        const tokenA = regA.session.token as string;

        const regB = await (
          await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: `briefing_b_${stamp}`,
              email: `briefing_b_${stamp}@ravion.test`,
              password: 'StrongPassword!2026',
            }),
          })
        ).json();
        const tokenB = regB.session.token as string;

        // Seed one daily automation for A, one manual for A, and one daily for B
        await fetch(`${baseUrl}/api/automations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({
            name: 'User A Daily Check',
            prompt: 'Summarize priorities',
            schedule: 'daily',
            scheduleTime: '08:00',
            timezone: 'Asia/Kolkata',
          }),
        });
        await fetch(`${baseUrl}/api/automations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({
            name: 'User A Manual Task',
            prompt: 'Run manually',
            schedule: 'manual',
          }),
        });
        await fetch(`${baseUrl}/api/automations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
          body: JSON.stringify({
            name: 'User B Private Check',
            prompt: 'Private B task',
            schedule: 'daily',
            scheduleTime: '09:00',
            timezone: 'UTC',
          }),
        });

        // 2. Valid timezone & user isolation check
        const resA = await fetch(`${baseUrl}/api/briefing/daily?timezone=Asia/Kolkata`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        });
        expect(resA.status).toBe(200);
        const bodyA = await resA.json();
        expect(bodyA.timezone).toBe('Asia/Kolkata');
        expect(bodyA.automations.dueTodayCount).toBe(1);
        expect(bodyA.automations.dueToday[0].name).toBe('User A Daily Check');
        expect(bodyA.automations.dueToday[0].timezone).toBe('Asia/Kolkata');
        expect(bodyA.memoryHighlights.semanticBackendLabel).toBe('LOCAL / DERIVED');
        expect(bodyA.summaryPrompt).toContain('Asia/Kolkata');
        expect(bodyA.summaryPrompt).not.toMatch(/gemini|openai|anthropic|claude|gpt-|veo|lyria/i);

        // 3. Invalid timezone falls back cleanly to UTC & reflects registered backend label
        registerSemanticBackend({
          mode: 'external_vector',
          vectorEnabled: true,
          graphExtractionEnabled: true,
          label: 'EXTERNAL VECTOR',
        });
        const resInvalidTz = await fetch(`${baseUrl}/api/briefing/daily?timezone=Invalid/Zone`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        });
        expect(resInvalidTz.status).toBe(200);
        const bodyInvalid = await resInvalidTz.json();
        expect(bodyInvalid.timezone).toBe('UTC');
        expect(bodyInvalid.memoryHighlights.semanticBackendLabel).toBe('EXTERNAL VECTOR');

        // 4. Existing security gates preserved
        const companion = await (
          await fetch(`${baseUrl}/api/desktop-companion/status`, {
            headers: { Authorization: `Bearer ${tokenA}` },
          })
        ).json();
        expect(companion.capabilityMode).toBe('browser_sandbox');

        const activate = await fetch(`${baseUrl}/api/billing/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ licenseKey: 'INVALID-TEST-KEY', pro: true }),
        });
        expect(activate.status).toBeGreaterThanOrEqual(400);

        const checkout = await fetch(`${baseUrl}/api/billing/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ currency: 'INR', plan: 'pro_monthly' }),
        });
        expect([403, 503]).toContain(checkout.status);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
