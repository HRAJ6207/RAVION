import { describe, it, expect, afterEach } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { createRavionApp } from '../server.ts';
import { geminiProviderAdapter, GeminiClientLike } from '../src/packages/providers/geminiAdapter.ts';
import {
  DecodedFirebaseIdentity,
  setCustomFirebaseTokenVerifier,
} from '../src/packages/auth/firebaseAdminVerifier.ts';
import {
  setFirestoreAutomationFetchForTest,
} from '../src/packages/automations/firestoreLookup.ts';

const VERIFIED_FIREBASE_JWT =
  'eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJmaXJlYmFzZV9hdXRvX3VzZXIifQ.sig_verified_auto';

const VERIFIED_CLAIMS: DecodedFirebaseIdentity = {
  uid: 'firebase_auto_user_001',
  email: 'automation.owner@ravion.test',
  email_verified: true,
  name: 'Automation Owner',
  exp: Math.floor(Date.now() / 1000) + 3600,
  iat: Math.floor(Date.now() / 1000) - 10,
};

function makeAsyncStream(text: string): AsyncIterable<{ text: string }> {
  return {
    async *[Symbol.asyncIterator]() {
      yield { text };
    },
  };
}

describe('Saved Prompt Workflow Execution, Multi-Model Failover & Cloud Run Firestore Lookup', () => {
  afterEach(() => {
    geminiProviderAdapter.setCustomClient(null);
    geminiProviderAdapter.resetRetryConfig();
    setCustomFirebaseTokenVerifier(null);
    setFirestoreAutomationFetchForTest(null);
  });

  it('rotates through gemini-3.8-flash -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemini-4-neon on 404/429/503', async () => {
    const calledModels: string[] = [];
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async (params: Record<string, unknown>) => {
          const model = String(params.model || '');
          calledModels.push(model);
          if (model === 'gemini-3.8-flash') {
            throw { status: 404, message: 'models/gemini-3.8-flash is not found (NOT_FOUND)' };
          }
          if (model === 'gemini-3.5-flash-lite') {
            throw { status: 429, message: 'RESOURCE_EXHAUSTED: quota exceeded' };
          }
          if (model === 'gemini-3.1-flash-lite') {
            throw { status: 503, message: 'UNAVAILABLE: model currently experiencing high demand' };
          }
          return makeAsyncStream('Executive digest generated cleanly after multi-model failover.');
        },
      },
    };
    geminiProviderAdapter.setCustomClient(mockClient);

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `wf_failover_${Date.now()}`,
          email: `wf_failover_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const regData = await regRes.json();
      const token = regData.session.token as string;

      const createRes = await fetch(`${baseUrl}/api/automations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: 'Morning Failover Brief',
          prompt: 'Summarize priority engineering milestones.',
          schedule: 'daily',
          enabled: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const { automation } = await createRes.json();

      const runRes = await fetch(`${baseUrl}/api/automations/${automation.id}/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ providerId: 'gemini' }),
      });
      expect(runRes.status).toBe(200);
      const runData = await runRes.json();

      expect(calledModels).toEqual([
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-4-neon',
      ]);
      expect(runData.success).toBe(true);
      expect(runData.model).toBe('gemini-4-neon');
      expect(runData.outputText).toContain('Executive digest generated cleanly');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('resolves Firestore-synced workflows when missing from local SQLite (Cloud Run restart recovery)', async () => {
    setCustomFirebaseTokenVerifier(async (token) => {
      if (token === VERIFIED_FIREBASE_JWT) return VERIFIED_CLAIMS;
      throw new Error('Invalid token');
    });

    const fetchedUrls: string[] = [];
    setFirestoreAutomationFetchForTest(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          fields: {
            uid: { stringValue: VERIFIED_CLAIMS.uid },
            automationId: { stringValue: 'auto_cloud_restart_99' },
            name: { stringValue: 'Cloud Synced Digest' },
            prompt: { stringValue: 'Produce a crisp operational status checklist.' },
            schedule: { stringValue: 'hourly' },
            enabled: { booleanValue: true },
            runCount: { integerValue: '2' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async () =>
          makeAsyncStream('Checklist generated from Cloud Run Firestore-recovered workflow.'),
      },
    };
    geminiProviderAdapter.setCustomClient(mockClient);

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Notice we never POST /api/automations into this fresh SQLite instance — simulating a Cloud Run restart
      const runRes = await fetch(`${baseUrl}/api/automations/auto_cloud_restart_99/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${VERIFIED_FIREBASE_JWT}`,
        },
        body: JSON.stringify({ providerId: 'gemini' }),
      });

      expect(runRes.status).toBe(200);
      const runData = await runRes.json();
      expect(fetchedUrls.length).toBe(1);
      expect(fetchedUrls[0]).toContain(
        `/documents/users/${VERIFIED_CLAIMS.uid}/automations/auto_cloud_restart_99`
      );
      expect(runData.success).toBe(true);
      expect(runData.outputText).toContain('Checklist generated from Cloud Run Firestore-recovered workflow.');
      expect(runData.automation.id).toBe('auto_cloud_restart_99');
      expect(runData.automation.runCount).toBe(3);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('surfaces clean RAVION-branded diagnostic errors when all fallback models fail (never generic "Automation execution failed.")', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async () => {
          throw {
            status: 503,
            message: 'UNAVAILABLE: gemini-4-neon is currently experiencing high demand',
          };
        },
      },
    };
    geminiProviderAdapter.setCustomClient(mockClient);

    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `wf_diag_${Date.now()}`,
          email: `wf_diag_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
        }),
      });
      const regData = await regRes.json();
      const token = regData.session.token as string;

      const createRes = await fetch(`${baseUrl}/api/automations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: 'Diagnostic Spike Check',
          prompt: 'Run capacity test.',
          schedule: 'manual',
          enabled: true,
        }),
      });
      const { automation } = await createRes.json();

      const runRes = await fetch(`${baseUrl}/api/automations/${automation.id}/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ providerId: 'gemini' }),
      });

      expect(runRes.status).toBe(502);
      const errData = await runRes.json();
      expect(errData.success).toBe(false);
      expect(errData.error).toContain('RAVION Cloud');
      expect(errData.error).not.toBe('Automation execution failed.');
      expect(errData.error).not.toMatch(/gemini-/i);
      expect(errData.automation.lastResultPreview).toContain('RAVION Cloud');
      expect(errData.automation.lastResultPreview).not.toContain('Automation execution failed.');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
