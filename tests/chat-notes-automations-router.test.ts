import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  routeDirectChatActionIntent,
  routeDirectChatMediaIntent,
  validateIanaTimezone,
} from '../src/packages/capabilities/chatIntentDetector.ts';
import {
  getScheduleWindowKey,
  isWorkflowDueForWindow,
} from '../src/packages/automations/scheduleTicker.ts';
import { sanitizeUserFacingModelText } from '../src/shared/ravionBrandSanitizer.ts';

interface ParsedSseEvent {
  event: string;
  data: Record<string, any>;
}

function parseSsePayload(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  let currentEvent = 'message';
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) continue;
    if (trimmed.startsWith('event:')) {
      currentEvent = trimmed.slice('event:'.length).trim();
      continue;
    }
    if (trimmed.startsWith('data:')) {
      const jsonStr = trimmed.slice('data:'.length).trim();
      try {
        events.push({ event: currentEvent, data: JSON.parse(jsonStr) });
      } catch {
        // ignore non-JSON chunks
      }
      currentEvent = 'message';
    }
  }
  return events;
}

describe('Direct Chat Action Router (Workspace Notes & Scheduled Automations)', () => {
  describe('routeDirectChatActionIntent — unit detection & safeguards', () => {
    it('detects English and Hinglish note-save intents with hashtags and previous-turn fallback', () => {
      const inlineNote = routeDirectChatActionIntent({
        prompt: 'Note down buy milk and eggs #groceries #home',
      });
      expect(inlineNote.shouldInvokeAction).toBe(true);
      expect(inlineNote.action).toBe('workspace.notes.create');
      expect(inlineNote.note?.content).toContain('buy milk and eggs');
      expect(inlineNote.note?.tags).toEqual(['groceries', 'home']);
      expect(inlineNote.note?.usedPreviousTurn).toBe(false);

      const previousTurnNote = routeDirectChatActionIntent({
        prompt: 'Save this as a note',
        previousAssistantText: 'Launch checklist: verify backups, check DNS, announce release.',
      });
      expect(previousTurnNote.shouldInvokeAction).toBe(true);
      expect(previousTurnNote.action).toBe('workspace.notes.create');
      expect(previousTurnNote.note?.usedPreviousTurn).toBe(true);
      expect(previousTurnNote.note?.content).toContain('Launch checklist');
      expect(previousTurnNote.note?.tags).toEqual(['chat']);

      const hinglishNote = routeDirectChatActionIntent({
        prompt: 'Isey note mein save karo',
        previousAssistantText: 'Aaj ki meeting ke key points save ho gaye.',
      });
      expect(hinglishNote.shouldInvokeAction).toBe(true);
      expect(hinglishNote.action).toBe('workspace.notes.create');
      expect(hinglishNote.note?.usedPreviousTurn).toBe(true);

      const hinglishInline = routeDirectChatActionIntent({
        prompt: 'Ek note banao: Call designer tomorrow #work',
      });
      expect(hinglishInline.shouldInvokeAction).toBe(true);
      expect(hinglishInline.action).toBe('workspace.notes.create');
      expect(hinglishInline.note?.tags).toEqual(['work']);
    });

    it('detects recurring and one-shot reminders/automations with timezone validation', () => {
      const morning = routeDirectChatActionIntent({
        prompt: 'Remind me every morning at 8 to review priorities',
        timezone: 'Asia/Kolkata',
      });
      expect(morning.shouldInvokeAction).toBe(true);
      expect(morning.action).toBe('automation.schedule.create');
      expect(morning.automation?.schedule).toBe('daily');
      expect(morning.automation?.scheduleTime).toBe('08:00');
      expect(morning.automation?.timezone).toBe('Asia/Kolkata');
      expect(morning.automation?.nextRunLabel).toBe('Daily at 08:00 (Asia/Kolkata)');

      const invalidTz = routeDirectChatActionIntent({
        prompt: 'Schedule a daily summary at 9 AM',
        timezone: 'Not/A_Real_Zone',
      });
      expect(invalidTz.shouldInvokeAction).toBe(true);
      expect(invalidTz.automation?.scheduleTime).toBe('09:00');
      expect(invalidTz.automation?.timezone).toBe('UTC');
      expect(validateIanaTimezone('Invalid/Zone')).toBe('UTC');
      expect(validateIanaTimezone('Asia/Kolkata')).toBe('Asia/Kolkata');

      const oneShot = routeDirectChatActionIntent({
        prompt: 'Remind me tomorrow at 6:30 pm to send the report',
        timezone: 'UTC',
      });
      expect(oneShot.shouldInvokeAction).toBe(true);
      expect(oneShot.automation?.scheduleTime).toBe('18:30');
      expect(oneShot.automation?.isOneShot).toBe(true);

      const hinglishDaily = routeDirectChatActionIntent({
        prompt: 'Har roz subah 9 baje summary bhejo',
        timezone: 'Asia/Kolkata',
      });
      expect(hinglishDaily.shouldInvokeAction).toBe(true);
      expect(hinglishDaily.action).toBe('automation.schedule.create');
      expect(hinglishDaily.automation?.schedule).toBe('daily');
      expect(hinglishDaily.automation?.scheduleTime).toBe('09:00');
    });

    it('never intercepts normal Q&A, media intents, vision analysis, or explicit tool pills', () => {
      expect(
        routeDirectChatActionIntent({ prompt: 'What is the capital of India?' }).shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({ prompt: 'Create an image of a neon mountain' })
          .shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({ prompt: 'Generate a video of ocean waves' })
          .shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({ prompt: 'Compose a calm lo-fi song' }).shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({
          prompt: 'Describe this photo and note down what you see',
        }).shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({
          prompt: 'Note down test item',
          hasImageAttachment: true,
        }).shouldInvokeAction
      ).toBe(false);
      expect(
        routeDirectChatActionIntent({
          prompt: 'Schedule a daily summary at 9 AM',
          selectedTool: 'web_search',
        }).shouldInvokeAction
      ).toBe(false);

      // Confirm media route still detects image prompt cleanly
      const mediaCheck = routeDirectChatMediaIntent({
        prompt: 'Create an image of a golden sunset over Jaipur',
      });
      expect(mediaCheck.shouldInvokeMedia).toBe(true);
      expect(mediaCheck.action).toBe('media.image.generate');
    });
  });

  describe('Timezone-aware schedule ticker windowing', () => {
    it('computes distinct window keys for non-UTC timezones and enforces scheduleTime', () => {
      // 2026-06-15 20:00 UTC == 2026-06-16 01:30 IST (Asia/Kolkata)
      const ts = Date.parse('2026-06-15T20:00:00.000Z');
      expect(getScheduleWindowKey('daily', ts, 'UTC')).toBe('2026-06-15');
      expect(getScheduleWindowKey('daily', ts, 'Asia/Kolkata')).toBe('Asia/Kolkata:2026-06-16');

      const wf = {
        id: 'auto_tz_1',
        userId: 'user_1',
        tenantId: 'default_tenant',
        workspaceId: 'ravion_main',
        name: 'Morning IST Summary',
        prompt: 'Summarize tasks',
        schedule: 'daily' as const,
        scheduleTime: '08:00',
        timezone: 'Asia/Kolkata',
        enabled: true,
        runCount: 0,
        createdAt: Date.parse('2026-06-15T05:00:00.000Z'),
        updatedAt: Date.parse('2026-06-15T05:00:00.000Z'),
      };

      // 2026-06-16 01:30 IST — before 08:00 IST -> not due yet
      expect(isWorkflowDueForWindow(wf, Date.parse('2026-06-15T20:00:00.000Z'))).toBe(false);
      // 2026-06-16 08:05 IST (02:35 UTC) -> due!
      expect(isWorkflowDueForWindow(wf, Date.parse('2026-06-16T02:35:00.000Z'))).toBe(true);
    });
  });

  describe('Server SSE & API integration', () => {
    let server: Server;
    let baseUrl: string;
    let authToken: string;
    let userId: string;

    beforeEach(async () => {
      const app = createRavionApp(':memory:');
      server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;

      const stamp = Date.now();
      const reg = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `chat_action_${stamp}`,
            email: `chat_action_${stamp}@ravion.test`,
            password: 'ActionStrongPassword!2026',
          }),
        })
      ).json();
      authToken = reg.session.token;
      userId = reg.user.id;
    });

    afterEach(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('rejects unauthenticated requests to stream and automations endpoints', async () => {
      const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Save this as a note' }),
      });
      expect(streamRes.status).toBe(401);

      const autoRes = await fetch(`${baseUrl}/api/automations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Test', prompt: 'Hello' }),
      });
      expect(autoRes.status).toBe(401);
    });

    it('routes note-save chat prompts to SSE action + note_saved metadata with tag/length caps', async () => {
      const overlongTags = Array.from({ length: 12 }, (_, i) => `#tag${i}_${'x'.repeat(40)}`).join(' ');
      const prompt = `Note down: ${'A'.repeat(2300)} ${overlongTags}`;

      const res = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          prompt,
          preferredProviderId: 'mock_simulated',
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: 'sess_note_test',
          },
        }),
      });
      expect(res.status).toBe(200);
      const events = parseSsePayload(await res.text());

      const actionEvt = events.find((e) => e.event === 'action');
      expect(actionEvt).toBeDefined();
      expect(actionEvt?.data.action).toBe('workspace.notes.create');
      expect(actionEvt?.data.noteAction.title.length).toBeLessThanOrEqual(120);
      expect(actionEvt?.data.noteAction.content.length).toBeLessThanOrEqual(2000);
      expect(actionEvt?.data.noteAction.tags.length).toBeLessThanOrEqual(8);
      for (const tag of actionEvt?.data.noteAction.tags || []) {
        expect(tag.length).toBeLessThanOrEqual(32);
      }

      const doneEvt = events.find((e) => e.event === 'done');
      expect(doneEvt?.data.response.metadata.kind).toBe('note_saved');
      expect(doneEvt?.data.response.text).toBe(
        sanitizeUserFacingModelText(doneEvt?.data.response.text)
      );
      expect(doneEvt?.data.response.text).not.toMatch(/gemini|openai|anthropic|claude|gpt-|veo|lyria/i);
    });

    it('creates, lists, and runs scheduled automations via chat SSE with timezone validation', async () => {
      const res = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          prompt: 'Schedule a daily summary at 9 AM',
          timezone: 'Bad/Timezone',
          preferredProviderId: 'mock_simulated',
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: 'sess_auto_test',
          },
        }),
      });
      expect(res.status).toBe(200);
      const events = parseSsePayload(await res.text());

      const actionEvt = events.find((e) => e.event === 'action');
      expect(actionEvt?.data.action).toBe('automation.schedule.create');
      const createdId = actionEvt?.data.automationAction?.id as string;
      expect(createdId).toBeTruthy();
      expect(actionEvt?.data.automationAction?.timezone).toBe('UTC');
      expect(actionEvt?.data.automationAction?.scheduleTime).toBe('09:00');

      const listRes = await (
        await fetch(`${baseUrl}/api/automations`, {
          headers: { Authorization: `Bearer ${authToken}` },
        })
      ).json();
      const found = listRes.automations.find((a: any) => a.id === createdId);
      expect(found).toBeDefined();
      expect(found.timezone).toBe('UTC');
      expect(found.scheduleTime).toBe('09:00');

      const runRes = await fetch(`${baseUrl}/api/automations/${createdId}/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ providerId: 'mock_simulated' }),
      });
      expect(runRes.status).toBe(200);
      const runJson = await runRes.json();
      expect(runJson.success).toBe(true);

      // Update timezone via PATCH
      const patchRes = await (
        await fetch(`${baseUrl}/api/automations/${createdId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ timezone: 'Asia/Kolkata', scheduleTime: '08:15' }),
        })
      ).json();
      expect(patchRes.automation.timezone).toBe('Asia/Kolkata');
      expect(patchRes.automation.scheduleTime).toBe('08:15');
    });

    it('keeps media routing, desktop-companion browser_sandbox, and billing activate gates intact', async () => {
      const mediaRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          prompt: 'Create an image of a golden sunset over Jaipur',
          preferredProviderId: 'mock_simulated',
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: 'sess_media_non_interfere',
          },
        }),
      });
      expect(mediaRes.status).toBe(200);
      const mediaEvents = parseSsePayload(await mediaRes.text());
      expect(mediaEvents.find((e) => e.event === 'action')).toBeUndefined();
      const doneEvt = mediaEvents.find((e) => e.event === 'done');
      expect(doneEvt?.data.response.metadata.capabilityId).toBe('media.image.generate');

      const companionStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${authToken}` },
        })
      ).json();
      expect(companionStatus.capabilityMode).toBe('browser_sandbox');

      const billingActivate = await fetch(`${baseUrl}/api/billing/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ licenseKey: 'FAKE-INVALID-KEY', pro: true }),
      });
      expect(billingActivate.status).toBeGreaterThanOrEqual(400);
    });
  });
});
