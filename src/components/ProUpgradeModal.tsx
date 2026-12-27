import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkles,
  Check,
  KeyRound,
  Mail,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Crown,
  LogIn,
  CreditCard,
  ExternalLink,
} from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { intelligenceClient } from '../services/intelligenceClient.ts';
import { UserProfile } from '../packages/auth/types.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { getOfflineActionGuardMessage } from '../packages/pwa/offlinePolicy.ts';
import { EditorialMoodSwitcher } from './EditorialMoodSwitcher.tsx';
import { SpotlightCard } from './SpotlightCard.tsx';
import { AmbientGridBeam } from './AmbientGridBeam.tsx';

interface ProUpgradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  user?: UserProfile | null;
  onProStatusChange?: (isPro: boolean) => void;
  onRequireSignIn?: () => void;
  defaultTab?: 'waitlist' | 'license';
  source?: string;
}

export const ProUpgradeModal: React.FC<ProUpgradeModalProps> = ({
  isOpen,
  onClose,
  user,
  onProStatusChange,
  onRequireSignIn,
  defaultTab = 'waitlist',
  source = 'upgrade_modal',
}) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });
  const { isOnline } = usePWAInstall();

  const [activeTab, setActiveTab] = useState<'waitlist' | 'license'>(defaultTab);
  const [planTier, setPlanTier] = useState<'FREE' | 'PRO'>('FREE');
  const [licenseActivationEnabled, setLicenseActivationEnabled] = useState<boolean>(false);
  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean>(false);
  const [stripeConfigured, setStripeConfigured] = useState<boolean>(false);
  const [activeLicensePrefix, setActiveLicensePrefix] = useState<string | null>(null);
  const [activatedAt, setActivatedAt] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [isStartingCheckout, setIsStartingCheckout] = useState<'INR' | 'USD' | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Waitlist state
  const [email, setEmail] = useState<string>(user?.email || '');
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [notes, setNotes] = useState<string>('');
  const [isSubmittingWaitlist, setIsSubmittingWaitlist] = useState<boolean>(false);
  const [waitlistResult, setWaitlistResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // License key state
  const [licenseKey, setLicenseKey] = useState<string>('');
  const [isActivating, setIsActivating] = useState<boolean>(false);
  const [licenseResult, setLicenseResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(defaultTab);
    setWaitlistResult(null);
    setLicenseResult(null);
    setCheckoutError(null);
    if (user?.email) {
      setEmail(user.email);
    }

    if (user) {
      let active = true;
      intelligenceClient.getBillingStatus().then((status) => {
        if (!active || !status) return;
        const isPro = Boolean(status.proActive ?? status.planTier === 'PRO');
        setPlanTier(isPro ? 'PRO' : 'FREE');
        setLicenseActivationEnabled(Boolean(status.licenseActivationEnabled));
        setRazorpayConfigured(Boolean(status.razorpayConfigured));
        setStripeConfigured(Boolean(status.stripeConfigured));
        setActiveLicensePrefix(status.license?.keyPrefix || null);
        setActivatedAt(status.license?.activatedAt || null);
        setExpiresAt(status.expiresAt ?? status.license?.expiresAt ?? null);
        onProStatusChange?.(isPro);
        if (status.onWaitlist && status.waitlistEntry) {
          setWaitlistResult({
            ok: true,
            message: `You're on the RAVION Pro waitlist (${status.waitlistEntry.email} · ${status.waitlistEntry.preferredCurrency}).`,
          });
        }
      });
      return () => {
        active = false;
      };
    } else {
      setPlanTier('FREE');
      setLicenseActivationEnabled(false);
      setRazorpayConfigured(false);
      setStripeConfigured(false);
      setActiveLicensePrefix(null);
      setActivatedAt(null);
      setExpiresAt(null);
    }
  }, [isOpen, user, defaultTab]);

  if (!isOpen) return null;

  const handleJoinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaitlistResult(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setWaitlistResult({ ok: false, message: 'Please enter your email address.' });
      return;
    }

    setIsSubmittingWaitlist(true);
    try {
      const res = await intelligenceClient.joinProWaitlist({
        email: trimmedEmail,
        preferredCurrency: currency,
        source,
        notes: notes.trim() || undefined,
      });
      if (res.success) {
        setWaitlistResult({
          ok: true,
          message: res.alreadyJoined
            ? `Your Pro waitlist preference for ${res.entry?.email || trimmedEmail} (${currency}) has been updated in SQLite.`
            : `Reserved! ${res.entry?.email || trimmedEmail} is saved to the RAVION Pro waitlist (${currency}).`,
        });
        setNotes('');
      } else {
        setWaitlistResult({
          ok: false,
          message: res.error || 'Could not save waitlist signup.',
        });
      }
    } finally {
      setIsSubmittingWaitlist(false);
    }
  };

  const handleActivateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setLicenseResult(null);
    if (!isOnline) {
      setLicenseResult({ ok: false, message: getOfflineActionGuardMessage('checkout') });
      return;
    }
    const trimmedKey = licenseKey.trim();
    if (!trimmedKey) {
      setLicenseResult({
        ok: false,
        message: 'Enter your RAVION Pro license key (RAVION-PRO-XXXX-XXXX-XXXX).',
      });
      return;
    }

    setIsActivating(true);
    try {
      const res = await intelligenceClient.activateProLicense(trimmedKey);
      if (res.success && res.license) {
        setPlanTier('PRO');
        setActiveLicensePrefix(res.license.keyPrefix);
        setActivatedAt(res.license.activatedAt);
        setExpiresAt(res.license.expiresAt ?? null);
        setLicenseKey('');
        onProStatusChange?.(true);
        setLicenseResult({
          ok: true,
          message: `RAVION Pro activated (${res.license.keyPrefix}). Saved securely to your local SQLite vault.`,
        });
      } else {
        setLicenseResult({
          ok: false,
          message: sanitizeUserFacingModelText(res.error || 'License activation failed.'),
        });
      }
    } finally {
      setIsActivating(false);
    }
  };

  const handleStartCheckout = async (targetCurrency: 'INR' | 'USD') => {
    setCheckoutError(null);
    if (!isOnline) {
      setCheckoutError(getOfflineActionGuardMessage('checkout'));
      return;
    }
    if (!user) {
      onClose();
      onRequireSignIn?.();
      return;
    }

    setIsStartingCheckout(targetCurrency);
    try {
      const res = await intelligenceClient.createBillingCheckout(targetCurrency, 'pro_monthly');
      if (!res.success || !res.checkoutUrl) {
        setCheckoutError(
          sanitizeUserFacingModelText(
            res.error || 'Checkout Unavailable (Waitlist Open). Reserve early access below.'
          )
        );
        return;
      }

      try {
        const parsed = new URL(res.checkoutUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          setCheckoutError('Invalid checkout redirect address returned by the server.');
          return;
        }
        window.location.assign(parsed.toString());
      } catch {
        setCheckoutError('Invalid checkout redirect address returned by the server.');
      }
    } finally {
      setIsStartingCheckout(null);
    }
  };

  const anyCheckoutConfigured = razorpayConfigured || stripeConfigured;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="revion-pro-modal-title"
        tabIndex={-1}
        className="revion-sheet-enter w-full max-w-[95vw] sm:max-w-3xl bg-[#030712] revion-glass-card rounded-2xl border border-cyan-400/35 shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden my-auto max-h-[92vh] flex flex-col focus:outline-none"
      >
        {/* Top Accent Bar */}
        <div className="h-1 w-full revion-mood-accent-bar shrink-0" />

        {/* Header */}
        <div className="relative overflow-hidden px-4 sm:px-6 py-4 border-b border-white/10 bg-[#030712]/90 flex items-start justify-between gap-3 shrink-0">
          <AmbientGridBeam variant="compact" />
          <div className="relative z-10 flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 to-violet-500/25 border border-cyan-400/40 flex items-center justify-center shrink-0 mt-0.5">
              <Crown className="w-5 h-5 text-cyan-300" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="revion-pro-modal-title"
                  className="text-base sm:text-xl font-bold text-white tracking-tight text-balance"
                >
                  One workspace. Not five subscriptions.
                </h2>
                {planTier === 'PRO' ? (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                    PRO ACTIVE
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider bg-amber-500/15 border border-amber-400/40 text-amber-200">
                    PREVIEW · WAITLIST GATED
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Stop bouncing between separate apps for chat, voice, media, notes, and automation.
                RAVION brings RIVO &amp; RIVA together in one private, white-labeled hub—built to
                create, remember, and act only when you approve.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade dialog"
            className="relative z-10 w-8 h-8 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-slate-400">
              Plan &amp; Atmosphere
            </span>
            <EditorialMoodSwitcher compact userId={user?.id} />
          </div>

          {/* Active License Banner */}
          {planTier === 'PRO' && activeLicensePrefix && (
            <div className="rounded-xl bg-emerald-950/35 border border-emerald-400/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-emerald-200">
                    RAVION Pro License Active
                  </p>
                  <p className="text-xs text-slate-300 font-mono">
                    Key: {activeLicensePrefix}
                    {activatedAt ? ` · Activated ${new Date(activatedAt).toLocaleDateString()}` : ''}
                    {expiresAt ? ` · Renews ${new Date(expiresAt).toLocaleDateString()}` : ''}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Tier Comparison */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <SpotlightCard
              style={{ '--revion-stagger-index': 0 } as React.CSSProperties}
              className="revion-stagger-item rounded-xl bg-[#070d1c] border border-white/10 p-4 flex flex-col justify-between gap-4 overflow-hidden min-w-0"
            >
              <div className="relative z-10">
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <p className="text-sm font-semibold text-white">RAVION Free</p>
                  <span className="text-xs font-mono text-cyan-300 tabular-nums">
                    ₹0 / month
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Private daily workspace powered by RAVION Free Engine &amp; RAVION Local Engine.
                </p>
                <ul className="mt-3 space-y-2 text-xs text-slate-200">
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>
                      RIVO &amp; RIVA chat (pin, rename, deep search &amp; SQLite FTS5 Search)
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>Wake-word Smart Listening (&ldquo;Hey RIVO&rdquo; / &ldquo;Hey RIVA&rdquo;)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span className="text-amber-200/90">
                      Starter multimodal limits: up to 2 video generations, 2 image animations, and
                      2 music generations (reset daily at 00:00 UTC)
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>Workspace Notes, Media Vault &amp; Daily Briefing hub</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>
                      Full privacy controls (JSON export, clear history, permanent delete)
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>
                      RAVION High-Speed Visual Engine &amp; Web Search Grounding included
                    </span>
                  </li>
                </ul>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="relative z-10 revion-spring-btn w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white text-xs font-semibold cursor-pointer"
              >
                Start Free
              </button>
            </SpotlightCard>

            <SpotlightCard
              beam
              style={{ '--revion-stagger-index': 1 } as React.CSSProperties}
              className="revion-stagger-item rounded-xl bg-gradient-to-br from-cyan-950/35 via-[#070d1c] to-violet-950/35 border border-cyan-400/45 p-4 flex flex-col justify-between gap-4 overflow-hidden min-w-0"
            >
              <div className="relative z-10">
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <p className="text-sm font-semibold text-white inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                    RAVION Pro
                  </p>
                  <span className="text-xs font-mono font-semibold text-cyan-300 tabular-nums">
                    ₹499 / month · US $9 / month
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-300">
                  Everything in Free on RAVION Flagship Cloud Models—cancel anytime.
                </p>
                <ul className="mt-3 space-y-2 text-xs text-slate-100">
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>Everything in Free plus higher generation limits in Media Vault</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>Multi-step workflow chaining &amp; scheduled reminders/automations</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>
                      Full Ravion Desktop Companion pairing (localhost auth, audit logging,
                      Double-Esc kill switch)
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>Priority processing across chat, voice, and studio workflows</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>Clear monthly billing (cancel anytime)</span>
                  </li>
                </ul>
              </div>
              <button
                type="button"
                disabled={!isOnline || isStartingCheckout !== null || planTier === 'PRO'}
                title={!isOnline ? getOfflineActionGuardMessage('checkout') : undefined}
                onClick={() => {
                  if (razorpayConfigured) {
                    handleStartCheckout('INR');
                  } else if (stripeConfigured) {
                    handleStartCheckout('USD');
                  } else {
                    setActiveTab('waitlist');
                    document
                      .getElementById('pro-waitlist-email')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }}
                className="relative z-10 revion-spring-btn revion-cta-sheen w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {planTier === 'PRO'
                  ? 'Pro Active'
                  : !isOnline
                  ? 'Offline · Checkout Paused'
                  : 'Upgrade to Pro'}
              </button>
            </SpotlightCard>
          </div>

          {/* Hosted Checkout Controls */}
          <div className="rounded-xl bg-black/45 border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-cyan-300" />
                <p className="text-xs font-semibold text-white">Direct Monthly Checkout</p>
              </div>
              {!anyCheckoutConfigured && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold uppercase tracking-wider bg-amber-500/15 border border-amber-400/35 text-amber-200">
                  Checkout Unavailable (Waitlist Open)
                </span>
              )}
            </div>

            {anyCheckoutConfigured ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {razorpayConfigured ? (
                  <button
                    type="button"
                    disabled={!isOnline || isStartingCheckout !== null || planTier === 'PRO'}
                    title={!isOnline ? getOfflineActionGuardMessage('checkout') : undefined}
                    onClick={() => handleStartCheckout('INR')}
                    className="py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-400 hover:from-cyan-300 hover:to-sky-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all tabular-nums"
                  >
                    <span>
                      {!isOnline
                        ? 'Offline · Checkout Paused'
                        : isStartingCheckout === 'INR'
                        ? 'Starting Checkout...'
                        : 'Upgrade · ₹499/mo'}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCurrency('INR');
                      setActiveTab('waitlist');
                    }}
                    className="py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-2 transition-all"
                  >
                    <span>₹499/mo · Waitlist Open</span>
                  </button>
                )}

                {stripeConfigured ? (
                  <button
                    type="button"
                    disabled={!isOnline || isStartingCheckout !== null || planTier === 'PRO'}
                    title={!isOnline ? getOfflineActionGuardMessage('checkout') : undefined}
                    onClick={() => handleStartCheckout('USD')}
                    className="py-2.5 px-4 rounded-xl bg-gradient-to-r from-violet-400 to-cyan-400 hover:from-violet-300 hover:to-cyan-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all tabular-nums"
                  >
                    <span>
                      {!isOnline
                        ? 'Offline · Checkout Paused'
                        : isStartingCheckout === 'USD'
                        ? 'Starting Checkout...'
                        : 'Upgrade · $9/mo'}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCurrency('USD');
                      setActiveTab('waitlist');
                    }}
                    className="py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-2 transition-all"
                  >
                    <span>$9/mo · Waitlist Open</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Checkout Unavailable (Waitlist Open). No charges or QR codes are generated until live billing credentials are configured on the server.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('waitlist')}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-xs font-semibold transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Join Pro Waitlist</span>
                </button>
              </div>
            )}

            {checkoutError && (
              <div className="flex items-start gap-2 rounded-xl px-3 py-2 text-xs bg-rose-950/40 border border-rose-500/35 text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{checkoutError}</span>
              </div>
            )}
          </div>

          {/* Mode Tabs: Waitlist vs License Key */}
          <div
            role="tablist"
            aria-label="Pro upgrade options"
            className="flex p-1 rounded-xl bg-black/50 border border-white/10 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'waitlist'}
              onClick={() => setActiveTab('waitlist')}
              className={`revion-swatch-pill flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                activeTab === 'waitlist'
                  ? 'bg-gradient-to-r from-cyan-500/25 to-violet-500/25 text-white border border-cyan-400/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Mail className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
              <span>Join Pro Waitlist</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'license'}
              onClick={() => setActiveTab('license')}
              className={`revion-swatch-pill flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                activeTab === 'license'
                  ? 'bg-gradient-to-r from-cyan-500/25 to-violet-500/25 text-white border border-violet-400/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 text-violet-300 shrink-0" aria-hidden="true" />
              <span>Activate License Key</span>
            </button>
          </div>

          {/* Tab 1: Waitlist Capture (Persisted in SQLite) */}
          {activeTab === 'waitlist' && (
            <form onSubmit={handleJoinWaitlist} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="pro-waitlist-email"
                    className="block text-[11px] font-mono text-slate-300 mb-1.5"
                  >
                    WORK OR PERSONAL EMAIL
                  </label>
                  <input
                    id="pro-waitlist-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/60 border border-white/15 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div>
                  <span className="block text-[11px] font-mono text-slate-300 mb-1.5">
                    PREFERRED PLAN
                  </span>
                  <div role="group" aria-label="Preferred billing currency" className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={currency === 'INR'}
                      onClick={() => setCurrency('INR')}
                      className={`revion-swatch-pill py-2.5 rounded-xl text-xs font-semibold border tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        currency === 'INR'
                          ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                          : 'bg-black/40 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      ₹499/mo
                    </button>
                    <button
                      type="button"
                      aria-pressed={currency === 'USD'}
                      onClick={() => setCurrency('USD')}
                      className={`revion-swatch-pill py-2.5 rounded-xl text-xs font-semibold border tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                        currency === 'USD'
                          ? 'bg-violet-500/20 border-violet-400/60 text-violet-200'
                          : 'bg-black/40 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      $9/mo
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="pro-waitlist-notes"
                  className="block text-[11px] font-mono text-slate-400 mb-1.5"
                >
                  PRIMARY USE CASE (OPTIONAL)
                </label>
                <input
                  id="pro-waitlist-notes"
                  type="text"
                  maxLength={240}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g., Multi-step coding agents, voice research, multimodal studio..."
                  className="w-full px-3.5 py-2 rounded-xl bg-black/60 border border-white/10 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              {waitlistResult && (
                <div
                  className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs border ${
                    waitlistResult.ok
                      ? 'bg-emerald-950/40 border-emerald-500/35 text-emerald-200'
                      : 'bg-rose-950/40 border-rose-500/35 text-rose-200'
                  }`}
                >
                  {waitlistResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  )}
                  <span>{waitlistResult.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-slate-400 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                  Stored locally in your RAVION SQLite vault
                </span>
                <button
                  type="submit"
                  disabled={isSubmittingWaitlist}
                  className="revion-spring-btn revion-cta-sheen px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 disabled:opacity-50 text-slate-950 text-xs font-semibold shadow-[0_0_20px_rgba(34,211,238,0.25)] cursor-pointer"
                >
                  {isSubmittingWaitlist ? 'Saving...' : 'Reserve Pro Early Access'}
                </button>
              </div>
            </form>
          )}

          {/* Tab 2: License Key Activation (Preview / Waitlist Gated) */}
          {activeTab === 'license' && (
            <div className="space-y-3.5">
              {!user ? (
                <div className="rounded-xl bg-black/45 border border-white/10 p-5 text-center space-y-3">
                  <KeyRound className="w-6 h-6 text-violet-300 mx-auto" />
                  <p className="text-sm font-medium text-white">
                    Sign in to check RAVION Pro preview activation
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Pro checkout is currently preview/waitlist-gated until verified payment billing
                    is integrated. Only server-verified allowlist keys are accepted.
                  </p>
                  {onRequireSignIn && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequireSignIn();
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-violet-400 text-slate-950 text-xs font-semibold"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Sign In</span>
                    </button>
                  )}
                </div>
              ) : !licenseActivationEnabled && planTier !== 'PRO' ? (
                <div className="rounded-xl bg-amber-950/25 border border-amber-400/35 p-5 space-y-3">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                    <div className="space-y-1.5">
                      <p className="text-sm font-semibold text-amber-100">
                        Pro Activation Is Currently Preview / Waitlist-Gated
                      </p>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Self-serve license key redemption is disabled until verified payment
                        checkout is enabled on this server. Arbitrary license strings are
                        rejected on the server.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setActiveTab('waitlist')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-violet-400 text-slate-950 text-xs font-semibold cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Join Pro Waitlist Instead</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleActivateLicense} className="space-y-3.5">
                  <div className="rounded-xl bg-cyan-950/20 border border-cyan-400/25 px-3.5 py-2.5 text-[11px] text-cyan-200 flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
                    <span>
                      Preview allowlist mode active: keys are verified server-side against issued
                      allowlist digests and stored as SHA-256 hashes.
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="pro-license-key-input"
                      className="block text-[11px] font-mono text-slate-300 mb-1.5"
                    >
                      ISSUED PREVIEW LICENSE KEY
                    </label>
                    <input
                      id="pro-license-key-input"
                      type="text"
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                      placeholder="RAVION-PRO-XXXX-XXXX-XXXX"
                      maxLength={64}
                      autoComplete="off"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/60 border border-white/15 text-sm font-mono tracking-wider text-cyan-200 placeholder:text-slate-500 focus:outline-none focus:border-violet-400"
                    />
                    <p className="text-[11px] text-slate-400 mt-1.5">
                      Keys must match a server-verified allowlist entry and are hashed with SHA-256 before persistence.
                    </p>
                  </div>

                  {licenseResult && (
                    <div
                      className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs border ${
                        licenseResult.ok
                          ? 'bg-emerald-950/40 border-emerald-500/35 text-emerald-200'
                          : 'bg-rose-950/40 border-rose-500/35 text-rose-200'
                      }`}
                    >
                      {licenseResult.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                      )}
                      <span>{licenseResult.message}</span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!isOnline || isActivating || !licenseKey.trim()}
                      title={!isOnline ? getOfflineActionGuardMessage('checkout') : undefined}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold transition-all"
                    >
                      {!isOnline
                        ? 'Offline (Paused)'
                        : isActivating
                        ? 'Verifying Key...'
                        : 'Activate RAVION Pro'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Why RAVION Footer Strip */}
          <div className="rounded-xl bg-[#070d1c] border border-white/10 p-3.5 sm:p-4">
            <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-300 mb-2">
              Why RAVION
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-white">Consolidation</p>
                <p className="text-slate-400 leading-relaxed mt-0.5">
                  One dark-mode PWA replacing five separate tools for chat, voice, media, notes,
                  and automation.
                </p>
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-white">Control</p>
                <p className="text-slate-400 leading-relaxed mt-0.5">
                  HITL approvals before actions run, network-only sensitive routes, and per-user
                  export/delete.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
