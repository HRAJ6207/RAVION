/**
 * RAVION Server Billing Adapters (Razorpay INR & Stripe USD)
 *
 * Zero-dependency payment checkout & cryptographic webhook verification scaffolding:
 * - Razorpay (`INR`, ₹499/mo) via Payment Links API + HMAC-SHA256 `x-razorpay-signature`
 * - Stripe (`USD`, $9/mo) via Checkout Sessions API + `stripe-signature` timestamped HMAC-SHA256
 * - Strict constant-time digest comparison (`crypto.timingSafeEqual`) on raw request bytes
 * - Fail-closed when secrets are unconfigured (never simulates payment success or fake QR codes)
 */

import crypto from 'node:crypto';
import type { BillingCurrency } from '../packages/storage/types.ts';

export type BillingPlanId = 'pro_monthly';
export type BillingProvider = 'razorpay' | 'stripe';

export interface BillingPlanSpec {
  plan: BillingPlanId;
  currency: BillingCurrency;
  provider: BillingProvider;
  amountMinor: number;
  displayPrice: string;
  durationDays: number;
  label: string;
}

export const PRO_MONTHLY_PLANS: Readonly<Record<BillingCurrency, BillingPlanSpec>> = Object.freeze({
  INR: Object.freeze({
    plan: 'pro_monthly',
    currency: 'INR',
    provider: 'razorpay',
    amountMinor: 49900, // ₹499.00 in paise
    displayPrice: '₹499/mo',
    durationDays: 30,
    label: 'RAVION Pro (Monthly)',
  }),
  USD: Object.freeze({
    plan: 'pro_monthly',
    currency: 'USD',
    provider: 'stripe',
    amountMinor: 900, // $9.00 in cents
    displayPrice: '$9/mo',
    durationDays: 30,
    label: 'RAVION Pro (Monthly)',
  }),
});

export interface CheckoutSessionResult {
  provider: BillingProvider;
  sessionId: string;
  checkoutUrl: string;
  currency: BillingCurrency;
  amountMinor: number;
  plan: BillingPlanId;
  displayPrice: string;
}

export interface ParsedWebhookPaymentEvent {
  provider: BillingProvider;
  eventType: string;
  isPaidEvent: boolean;
  providerEventId: string;
  providerPaymentId?: string;
  userId?: string;
  email?: string;
  plan: BillingPlanId;
  currency: BillingCurrency;
  amountMinor: number;
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  const normExpected = expectedHex.trim().toLowerCase();
  const normActual = actualHex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(normExpected) || !/^[0-9a-f]+$/.test(normActual)) {
    return false;
  }
  const bufA = Buffer.from(normExpected, 'hex');
  const bufB = Buffer.from(normActual, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Razorpay `x-razorpay-signature` HMAC-SHA256 digest over raw request bytes.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return timingSafeHexEqual(expected, signatureHeader);
}

/**
 * Verifies Stripe `stripe-signature` header (`t=<ts>,v1=<hex>...`) over raw request bytes
 * with replay-protection timestamp tolerance (default 300s).
 */
export function verifyStripeWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
  toleranceSec: number = 300
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;

  const segments = signatureHeader.split(',');
  let timestamp: string | undefined;
  const v1Signatures: string[] = [];

  for (const segment of segments) {
    const idx = segment.indexOf('=');
    if (idx <= 0) continue;
    const key = segment.slice(0, idx).trim();
    const val = segment.slice(idx + 1).trim();
    if (key === 't') timestamp = val;
    if (key === 'v1' && val) v1Signatures.push(val);
  }

  if (!timestamp || !/^\d+$/.test(timestamp) || v1Signatures.length === 0) {
    return false;
  }

  const parsedTs = Number(timestamp);
  if (!Number.isFinite(parsedTs) || Math.abs(nowUnixSec - parsedTs) > toleranceSec) {
    return false;
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, 'utf8'),
    rawBody,
  ]);
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload)
    .digest('hex');

  return v1Signatures.some((sig) => timingSafeHexEqual(expected, sig));
}

/**
 * Validates optional redirect URLs to prevent open redirects or unsafe schemes.
 */
export function sanitizeReturnUrl(rawUrl: unknown, fallbackOrigin: string): string {
  const safeFallback = (() => {
    try {
      const u = new URL(fallbackOrigin);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
    } catch {
      // ignore
    }
    return 'https://ravion.ai.studio';
  })();

  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return safeFallback;
  }

  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return safeFallback;
    }
    const allowedOrigin = new URL(safeFallback).origin;
    if (parsed.origin !== allowedOrigin) {
      return safeFallback;
    }
    return parsed.toString();
  } catch {
    return safeFallback;
  }
}

/**
 * Creates a hosted Razorpay Payment Link for INR ₹499/mo.
 */
export async function createRazorpayCheckoutSession(params: {
  keyId: string;
  keySecret: string;
  userId: string;
  email: string;
  displayName?: string;
  callbackUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<CheckoutSessionResult> {
  const spec = PRO_MONTHLY_PLANS.INR;
  const doFetch = params.fetchImpl || fetch;
  const authToken = Buffer.from(`${params.keyId}:${params.keySecret}`, 'utf8').toString('base64');

  const response = await doFetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: spec.amountMinor,
      currency: spec.currency,
      accept_partial: false,
      description: spec.label,
      customer: {
        name: (params.displayName || params.email.split('@')[0] || 'RAVION Member').slice(0, 80),
        email: params.email,
      },
      notify: {
        sms: false,
        email: true,
      },
      reminder_enable: false,
      notes: {
        ravion_uid: params.userId,
        ravion_email: params.email,
        ravion_plan: spec.plan,
      },
      callback_url: params.callbackUrl,
      callback_method: 'get',
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || typeof data.short_url !== 'string' || typeof data.id !== 'string') {
    const errMsg =
      typeof data.error?.description === 'string'
        ? data.error.description
        : `Payment gateway returned HTTP ${response.status}.`;
    throw new Error(errMsg);
  }

  return {
    provider: 'razorpay',
    sessionId: data.id,
    checkoutUrl: data.short_url,
    currency: spec.currency,
    amountMinor: spec.amountMinor,
    plan: spec.plan,
    displayPrice: spec.displayPrice,
  };
}

/**
 * Creates a hosted Stripe Checkout Session for USD $9/mo.
 */
export async function createStripeCheckoutSession(params: {
  secretKey: string;
  userId: string;
  email: string;
  successUrl: string;
  cancelUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<CheckoutSessionResult> {
  const spec = PRO_MONTHLY_PLANS.USD;
  const doFetch = params.fetchImpl || fetch;

  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('client_reference_id', params.userId);
  form.set('customer_email', params.email);
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(spec.amountMinor));
  form.set('line_items[0][price_data][recurring][interval]', 'month');
  form.set('line_items[0][price_data][product_data][name]', spec.label);
  form.set('metadata[ravion_uid]', params.userId);
  form.set('metadata[ravion_email]', params.email);
  form.set('metadata[ravion_plan]', spec.plan);
  form.set('subscription_data[metadata][ravion_uid]', params.userId);
  form.set('subscription_data[metadata][ravion_email]', params.email);
  form.set('subscription_data[metadata][ravion_plan]', spec.plan);

  const response = await doFetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || typeof data.url !== 'string' || typeof data.id !== 'string') {
    const errMsg =
      typeof data.error?.message === 'string'
        ? data.error.message
        : `Payment gateway returned HTTP ${response.status}.`;
    throw new Error(errMsg);
  }

  return {
    provider: 'stripe',
    sessionId: data.id,
    checkoutUrl: data.url,
    currency: spec.currency,
    amountMinor: spec.amountMinor,
    plan: spec.plan,
    displayPrice: spec.displayPrice,
  };
}

const RAZORPAY_PAID_EVENTS = new Set([
  'payment.captured',
  'payment_link.paid',
  'order.paid',
  'subscription.charged',
]);

export function parseRazorpayWebhookEvent(
  payload: unknown,
  eventIdHeader?: string
): ParsedWebhookPaymentEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, any>;
  const eventType = typeof root.event === 'string' ? root.event : '';
  if (!eventType) return null;

  const paymentEntity = root.payload?.payment?.entity as Record<string, any> | undefined;
  const paymentLinkEntity = root.payload?.payment_link?.entity as Record<string, any> | undefined;
  const orderEntity = root.payload?.order?.entity as Record<string, any> | undefined;
  const subEntity = root.payload?.subscription?.entity as Record<string, any> | undefined;

  const entity = paymentEntity || paymentLinkEntity || orderEntity || subEntity || {};
  const notes = (paymentEntity?.notes ||
    paymentLinkEntity?.notes ||
    orderEntity?.notes ||
    subEntity?.notes ||
    {}) as Record<string, any>;

  const providerEventId =
    (typeof eventIdHeader === 'string' && eventIdHeader.trim()) ||
    (typeof root.id === 'string' && root.id.trim()) ||
    (typeof paymentEntity?.id === 'string'
      ? `rzp_${eventType}_${paymentEntity.id}`
      : typeof paymentLinkEntity?.id === 'string'
      ? `rzp_${eventType}_${paymentLinkEntity.id}`
      : '');

  if (!providerEventId) return null;

  const rawCurrency = String(entity.currency || 'INR').toUpperCase();
  const currency: BillingCurrency = rawCurrency === 'USD' ? 'USD' : 'INR';
  const amountMinor = Number(entity.amount_paid ?? entity.amount ?? PRO_MONTHLY_PLANS[currency].amountMinor);

  const userId =
    typeof notes.ravion_uid === 'string' && notes.ravion_uid.trim()
      ? notes.ravion_uid.trim()
      : undefined;
  const email =
    (typeof notes.ravion_email === 'string' && notes.ravion_email.trim().toLowerCase()) ||
    (typeof paymentEntity?.email === 'string' && paymentEntity.email.trim().toLowerCase()) ||
    (typeof paymentLinkEntity?.customer?.email === 'string' &&
      paymentLinkEntity.customer.email.trim().toLowerCase()) ||
    undefined;

  return {
    provider: 'razorpay',
    eventType,
    isPaidEvent: RAZORPAY_PAID_EVENTS.has(eventType),
    providerEventId,
    providerPaymentId:
      typeof paymentEntity?.id === 'string'
        ? paymentEntity.id
        : typeof paymentLinkEntity?.id === 'string'
        ? paymentLinkEntity.id
        : typeof orderEntity?.id === 'string'
        ? orderEntity.id
        : undefined,
    userId,
    email,
    plan: 'pro_monthly',
    currency,
    amountMinor: Number.isFinite(amountMinor) && amountMinor > 0 ? Math.round(amountMinor) : PRO_MONTHLY_PLANS[currency].amountMinor,
  };
}

const STRIPE_PAID_EVENTS = new Set([
  'checkout.session.completed',
  'invoice.paid',
  'payment_intent.succeeded',
]);

export function parseStripeWebhookEvent(payload: unknown): ParsedWebhookPaymentEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, any>;
  const eventType = typeof root.type === 'string' ? root.type : '';
  const providerEventId = typeof root.id === 'string' ? root.id.trim() : '';
  if (!eventType || !providerEventId) return null;

  const obj = (root.data?.object || {}) as Record<string, any>;
  const metadata = (obj.metadata ||
    obj.subscription_details?.metadata ||
    obj.lines?.data?.[0]?.metadata ||
    {}) as Record<string, any>;

  const rawCurrency = String(obj.currency || 'usd').toUpperCase();
  const currency: BillingCurrency = rawCurrency === 'INR' ? 'INR' : 'USD';
  const amountMinor = Number(
    obj.amount_total ?? obj.amount_paid ?? obj.amount_received ?? obj.amount ?? PRO_MONTHLY_PLANS[currency].amountMinor
  );

  // For checkout.session.completed ensure payment_status is paid/no_payment_required if present
  const paymentStatus = typeof obj.payment_status === 'string' ? obj.payment_status.toLowerCase() : undefined;
  const sessionPaid =
    eventType !== 'checkout.session.completed' ||
    !paymentStatus ||
    paymentStatus === 'paid' ||
    paymentStatus === 'no_payment_required';

  const userId =
    (typeof metadata.ravion_uid === 'string' && metadata.ravion_uid.trim()) ||
    (typeof obj.client_reference_id === 'string' && obj.client_reference_id.trim()) ||
    undefined;
  const email =
    (typeof metadata.ravion_email === 'string' && metadata.ravion_email.trim().toLowerCase()) ||
    (typeof obj.customer_email === 'string' && obj.customer_email.trim().toLowerCase()) ||
    (typeof obj.customer_details?.email === 'string' && obj.customer_details.email.trim().toLowerCase()) ||
    undefined;

  return {
    provider: 'stripe',
    eventType,
    isPaidEvent: STRIPE_PAID_EVENTS.has(eventType) && sessionPaid,
    providerEventId,
    providerPaymentId:
      typeof obj.payment_intent === 'string'
        ? obj.payment_intent
        : typeof obj.subscription === 'string'
        ? obj.subscription
        : typeof obj.id === 'string'
        ? obj.id
        : undefined,
    userId,
    email,
    plan: 'pro_monthly',
    currency,
    amountMinor: Number.isFinite(amountMinor) && amountMinor > 0 ? Math.round(amountMinor) : PRO_MONTHLY_PLANS[currency].amountMinor,
  };
}
