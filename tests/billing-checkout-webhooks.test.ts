import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  verifyRazorpayWebhookSignature,
  verifyStripeWebhookSignature,
  sanitizeReturnUrl,
} from '../src/server/billingAdapters.ts';

const BILLING_ENV_KEYS = [
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
] as const;

function snapshotBillingEnv(): Record<string, string | undefined> {
  const snap: Record<string, string | undefined> = {};
  for (const key of BILLING_ENV_KEYS) {
    snap[key] = process.env[key];
  }
  return snap;
}

function restoreBillingEnv(snap: Record<string, string | undefined>): void {
  for (const key of BILLING_ENV_KEYS) {
    if (snap[key] === undefined) delete process.env[key];
    else process.env[key] = snap[key];
  }
}

function clearBillingEnv(): void {
  for (const key of BILLING_ENV_KEYS) {
    delete process.env[key];
  }
}

function signRazorpay(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex');
}

function signStripe(rawBody: string, secret: string, ts: number = Math.floor(Date.now() / 1000)): string {
  const sig = crypto
    .createHmac('sha256', secret)
    .update(Buffer.from(`${ts}.${rawBody}`, 'utf8'))
    .digest('hex');
  return `t=${ts},v1=${sig}`;
}

describe('RAVION Pro Billing Checkout, Webhook Verification & Entitlements', () => {
  let savedEnv: Record<string, string | undefined>;
  let server: Server;
  let baseUrl: string;
  let userAToken: string;
  let userAId: string;
  let userAEmail: string;
  let userBToken: string;

  beforeEach(async () => {
    savedEnv = snapshotBillingEnv();
    clearBillingEnv();

    const app = createRavionApp(':memory:');
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const stamp = Date.now();
    userAEmail = `billing_a_${stamp}@ravion.test`;
    const regA = await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `billing_a_${stamp}`,
          email: userAEmail,
          password: 'BillingStrongPassword!2026',
        }),
      })
    ).json();
    userAToken = regA.session.token;
    userAId = regA.user.id;

    const regB = await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `billing_b_${stamp}`,
          email: `billing_b_${stamp}@ravion.test`,
          password: 'BillingStrongPassword!2026',
        }),
      })
    ).json();
    userBToken = regB.session.token;
  });

  afterEach(async () => {
    restoreBillingEnv(savedEnv);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('verifies HMAC-SHA256 signatures with constant-time comparison and replay tolerance', () => {
    const body = Buffer.from('{"event":"payment.captured","id":"evt_1"}', 'utf8');
    const secret = 'whsec_test_secret_123';

    const validRzp = signRazorpay(body.toString('utf8'), secret);
    expect(verifyRazorpayWebhookSignature(body, validRzp, secret)).toBe(true);
    expect(verifyRazorpayWebhookSignature(body, 'deadbeef', secret)).toBe(false);
    expect(verifyRazorpayWebhookSignature(body, undefined, secret)).toBe(false);

    const nowTs = 1_700_000_000;
    const validStripe = signStripe(body.toString('utf8'), secret, nowTs);
    expect(verifyStripeWebhookSignature(body, validStripe, secret, nowTs)).toBe(true);
    // Stale timestamp (> 5 min) rejected
    expect(verifyStripeWebhookSignature(body, validStripe, secret, nowTs + 600)).toBe(false);
    // Tampered payload rejected
    expect(
      verifyStripeWebhookSignature(Buffer.from('{"tampered":true}'), validStripe, secret, nowTs)
    ).toBe(false);

    // Return URL sanitizer blocks open redirects and javascript: URIs
    expect(sanitizeReturnUrl('https://evil.example/steal', 'https://ravion.ai.studio')).toBe(
      'https://ravion.ai.studio'
    );
    expect(sanitizeReturnUrl('javascript:alert(1)', 'https://ravion.ai.studio')).toBe(
      'https://ravion.ai.studio'
    );
    expect(sanitizeReturnUrl('https://ravion.ai.studio/?billing=success', 'https://ravion.ai.studio')).toBe(
      'https://ravion.ai.studio/?billing=success'
    );
  });

  it('returns 503 BILLING_PROVIDER_UNCONFIGURED with zero fake QR codes when keys are unset, and surfaces readiness flags', async () => {
    // Unauthenticated checkout is rejected
    const unauth = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currency: 'INR', plan: 'pro_monthly' }),
    });
    expect(unauth.status).toBe(401);

    // INR checkout returns 503 BILLING_PROVIDER_UNCONFIGURED
    const inrRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ currency: 'INR', plan: 'pro_monthly' }),
    });
    expect(inrRes.status).toBe(503);
    const inrJson = await inrRes.json();
    expect(inrJson.code).toBe('BILLING_PROVIDER_UNCONFIGURED');
    expect(inrJson.qrCode).toBeUndefined();
    expect(inrJson.checkoutUrl).toBeUndefined();

    // USD checkout returns 503 BILLING_PROVIDER_UNCONFIGURED
    const usdRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ currency: 'USD', plan: 'pro_monthly' }),
    });
    expect(usdRes.status).toBe(503);
    const usdJson = await usdRes.json();
    expect(usdJson.code).toBe('BILLING_PROVIDER_UNCONFIGURED');

    // Invalid currency rejected with 400
    const badCurr = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ currency: 'EUR', plan: 'pro_monthly' }),
    });
    expect(badCurr.status).toBe(400);

    // Status & readiness expose accurate unconfigured flags
    const statusJson = await (
      await fetch(`${baseUrl}/api/billing/status`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      })
    ).json();
    expect(statusJson.razorpayConfigured).toBe(false);
    expect(statusJson.stripeConfigured).toBe(false);
    expect(statusJson.proActive).toBe(false);
    expect(statusJson.expiresAt).toBeNull();

    const readinessJson = await (await fetch(`${baseUrl}/api/readiness`)).json();
    expect(readinessJson.billing).toEqual({
      razorpayConfigured: false,
      stripeConfigured: false,
      checkoutEnabled: false,
    });
  });

  it('rejects invalid webhook signatures with 401 and processes valid signed Razorpay & Stripe webhooks idempotently', async () => {
    const rzpSecret = 'rzp_whsec_unit_test_secret';
    const stripeSecret = 'whsec_stripe_unit_test_secret';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key_id';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_key_secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = rzpSecret;
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_value';
    process.env.STRIPE_WEBHOOK_SECRET = stripeSecret;

    // Status & readiness now reflect configured adapters
    const readinessJson = await (await fetch(`${baseUrl}/api/readiness`)).json();
    expect(readinessJson.billing).toEqual({
      razorpayConfigured: true,
      stripeConfigured: true,
      checkoutEnabled: true,
    });

    const rzpPayload = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_rzp_1001',
      payload: {
        payment: {
          entity: {
            id: 'pay_rzp_9001',
            amount: 49900,
            currency: 'INR',
            email: userAEmail,
            notes: {
              ravion_uid: userAId,
              ravion_email: userAEmail,
              ravion_plan: 'pro_monthly',
            },
          },
        },
      },
    });

    // Invalid Razorpay signature -> 401
    const badRzp = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': '0000invalid',
      },
      body: rzpPayload,
    });
    expect(badRzp.status).toBe(401);

    // Valid Razorpay signature -> 200, creates transaction & grants Pro
    const goodRzpSig = signRazorpay(rzpPayload, rzpSecret);
    const firstRzp = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': goodRzpSig,
        'x-razorpay-event-id': 'evt_rzp_1001',
      },
      body: rzpPayload,
    });
    expect(firstRzp.status).toBe(200);
    const firstRzpJson = await firstRzp.json();
    expect(firstRzpJson.received).toBe(true);
    expect(firstRzpJson.duplicate).toBe(false);
    expect(firstRzpJson.proActive).toBe(true);
    expect(typeof firstRzpJson.expiresAt).toBe('number');
    const txId = firstRzpJson.transactionId as string;

    // Replayed identical Razorpay event -> 200 duplicate: true without extending expiresAt
    const replayRzp = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': goodRzpSig,
        'x-razorpay-event-id': 'evt_rzp_1001',
      },
      body: rzpPayload,
    });
    expect(replayRzp.status).toBe(200);
    const replayRzpJson = await replayRzp.json();
    expect(replayRzpJson.duplicate).toBe(true);
    expect(replayRzpJson.transactionId).toBe(txId);
    expect(replayRzpJson.expiresAt).toBe(firstRzpJson.expiresAt);

    // GET /api/billing/status shows active Pro with expiresAt & configured flags
    const statusA = await (
      await fetch(`${baseUrl}/api/billing/status`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      })
    ).json();
    expect(statusA.planTier).toBe('PRO');
    expect(statusA.proActive).toBe(true);
    expect(statusA.expiresAt).toBe(firstRzpJson.expiresAt);
    expect(statusA.razorpayConfigured).toBe(true);
    expect(statusA.stripeConfigured).toBe(true);
    expect(statusA.license?.source).toBe('CHECKOUT_WEBHOOK');

    // User B cannot claim User A's verified transaction via /api/billing/activate
    const hijackRes = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userBToken}`,
      },
      body: JSON.stringify({ transactionId: txId }),
    });
    expect(hijackRes.status).toBe(403);

    // Raw client booleans (isPro: true) MUST never grant Pro
    const spoofRes = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userBToken}`,
      },
      body: JSON.stringify({ isPro: true, paid: true }),
    });
    expect(spoofRes.status).toBe(403);

    // User A CAN re-activate/sync using their own verified transactionId
    const selfActivate = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ transactionId: txId }),
    });
    expect(selfActivate.status).toBe(200);
    const selfActivateJson = await selfActivate.json();
    expect(selfActivateJson.proActive).toBe(true);
    expect(selfActivateJson.source).toBe('CHECKOUT_WEBHOOK');

    // Stripe webhook works seamlessly for a Firebase-style UID not in SQLite users table
    const firebaseUid = 'fb_uid_unregistered_local_42';
    const stripePayload = JSON.stringify({
      id: 'evt_stripe_2002',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_999',
          currency: 'usd',
          amount_total: 900,
          payment_status: 'paid',
          client_reference_id: firebaseUid,
          customer_email: 'fb_member@ravion.test',
          metadata: {
            ravion_uid: firebaseUid,
            ravion_email: 'fb_member@ravion.test',
            ravion_plan: 'pro_monthly',
          },
        },
      },
    });

    // Bad Stripe signature -> 401
    const badStripe = await fetch(`${baseUrl}/api/billing/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': 't=123,v1=bad',
      },
      body: stripePayload,
    });
    expect(badStripe.status).toBe(401);

    // Good Stripe signature -> 200 & grants Pro without FK failure
    const goodStripe = await fetch(`${baseUrl}/api/billing/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripe(stripePayload, stripeSecret),
      },
      body: stripePayload,
    });
    expect(goodStripe.status).toBe(200);
    const goodStripeJson = await goodStripe.json();
    expect(goodStripeJson.proActive).toBe(true);
    expect(goodStripeJson.duplicate).toBe(false);
  });

  it('keeps ProUpgradeModal white-labeled with Checkout Unavailable (Waitlist Open) fallback', () => {
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ProUpgradeModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain('Checkout Unavailable (Waitlist Open)');
    expect(modalSrc).toContain('Upgrade · ₹499/mo');
    expect(modalSrc).toContain('Upgrade · $9/mo');
    expect(modalSrc).toContain('createBillingCheckout');
    expect(modalSrc).not.toMatch(/Stripe\s*\/\s*Razorpay/i);
    expect(modalSrc).not.toMatch(/\bRazorpay\b|\bStripe\b/);
  });
});
