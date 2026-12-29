import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Cpu,
  Database,
  Mic,
  ShieldCheck,
  Sparkles,
  LogIn,
} from 'lucide-react';
import { RavionLogo } from './RavionLogo.tsx';
import { VionAvatar } from '../packages/vion/VionAvatar.tsx';
import { VionPersona } from '../packages/vion/types.ts';
import { LegalModalType } from './LegalModals.tsx';
import { EditorialMoodSwitcher } from './EditorialMoodSwitcher.tsx';
import { SpotlightCard } from './SpotlightCard.tsx';
import { AmbientGridBeam } from './AmbientGridBeam.tsx';
import { GlowingTelemetryCard } from './GlowingTelemetryCard.tsx';
import { ParallaxTiltCard } from './ParallaxTiltCard.tsx';
import { ExpressiveCompanionStage } from './stage/ExpressiveCompanionStage.tsx';
import {
  CompanionStageMode,
  CompanionStageState,
  loadCompanionStageMode,
  subscribeCompanionStageMode,
} from '../shared/companionStagePreferences.ts';

interface LandingPageProps {
  onLaunchFree: () => void;
  onSignIn: () => void;
  onOpenProModal: () => void;
  onOpenLegal: (doc: LegalModalType) => void;
}

const FEATURES = [
  {
    index: '01',
    icon: Cpu,
    title: 'Zero Silent Cloud Fallback',
    description:
      'Run private local models on your laptop or private network node, or switch explicitly to RAVION Cloud. If your local runtime is offline, RAVION alerts you transparently—never silently shipping prompts to external servers.',
    detail: 'Explicit Local + Cloud Provider Routing',
    accent: 'text-cyan-300',
    glow: 'from-cyan-500/15 via-transparent to-transparent',
  },
  {
    index: '02',
    icon: Database,
    title: 'Owned SQLite FTS5 Memory',
    description:
      'Every conversation, working note, and agent transcript is indexed with SQLite FTS5 full-text search directly on your disk. Instant semantic recall, strict per-user isolation, and one-click verified database backups.',
    detail: 'ACID WAL Storage · Portable Local Disk File',
    accent: 'text-sky-300',
    glow: 'from-sky-500/15 via-transparent to-transparent',
  },
  {
    index: '03',
    icon: Mic,
    title: 'RIVO & RIVA Companions',
    description:
      'Speak naturally with RIVO or RIVA using real-time voice conversations and launch multi-step autonomous agents with mandatory human-in-the-loop approval gates before any sensitive tool executes.',
    detail: 'Real-Time Voice + Governed Multi-Step Agents',
    accent: 'text-violet-300',
    glow: 'from-violet-500/15 via-transparent to-transparent',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onLaunchFree,
  onSignIn,
  onOpenProModal,
  onOpenLegal,
}) => {
  const [previewPersona, setPreviewPersona] = useState<VionPersona>('male');
  const [previewStageState, setPreviewStageState] = useState<CompanionStageState>('STANDBY');
  const [stageMode, setStageMode] = useState<CompanionStageMode>(() => loadCompanionStageMode());

  useEffect(() => {
    setStageMode(loadCompanionStageMode());
    return subscribeCompanionStageMode((next) => setStageMode(next));
  }, []);

  const activeCompanionName = previewPersona === 'male' ? 'RIVO' : 'RIVA';
  const activeWakeWord = previewPersona === 'male' ? 'Hey RIVO' : 'Hey RIVA';

  return (
    <div className="min-h-screen w-full revion-obsidian-bg text-slate-100 overflow-x-clip selection:bg-cyan-500/30 selection:text-white">
      {/* Subtle obsidian cyan-to-violet ambient light field (mood-reactive) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="revion-ambient-backdrop revion-mood-orb-a absolute -top-32 left-1/4 w-[38rem] h-[38rem] rounded-full blur-[140px]" />
        <div className="revion-ambient-backdrop-alt revion-mood-orb-b absolute top-1/3 -right-24 w-[36rem] h-[36rem] rounded-full blur-[150px]" />
        <div className="revion-ambient-backdrop revion-mood-orb-a absolute bottom-0 left-0 w-[30rem] h-[30rem] rounded-full opacity-55 blur-[130px]" />
      </div>

      {/* Top Navigation Bar — 3 clean zones */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] revion-mood-header backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          <a
            href="#top"
            className="flex items-center gap-2 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-lg"
            aria-label="RAVION Home"
          >
            <RavionLogo size="sm" showWordmark={true} showTagline={false} />
          </a>

          <nav
            aria-label="Landing sections"
            className="hidden md:flex items-center gap-7 text-sm text-slate-300"
          >
            <a
              href="#features"
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              Capabilities
            </a>
            <a
              href="#pricing"
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              Pricing
            </a>
            <button
              type="button"
              onClick={() => onOpenLegal('privacy')}
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              Privacy
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              className="revion-spring-btn px-3 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-200 hover:text-white border border-white/10 hover:border-cyan-400/40 bg-white/[0.03] hover:bg-white/[0.07] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={onLaunchFree}
              className="revion-spring-btn revion-cta-sheen px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_24px_rgba(34,211,238,0.28)] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
            >
              Launch RAVION Free
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* Hero Section */}
        <section className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          {/* Editorial architectural grid overlay faded into mood canvas */}
          <div
            aria-hidden="true"
            className="revion-editorial-grid pointer-events-none absolute inset-x-0 -top-6 bottom-0 opacity-75"
          />
          <AmbientGridBeam variant="hero" />
          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Copy Column */}
            <div
              style={{ '--revion-stagger-index': 0 } as React.CSSProperties}
              className="lg:col-span-7 space-y-6 revion-stagger-item min-w-0"
            >
              <div className="inline-flex items-center gap-3.5">
                <RavionLogo size="sm" showWordmark={false} />
                <div className="h-6 w-px bg-white/15" aria-hidden="true" />
                <p className="revion-editorial-eyebrow text-xs font-mono tracking-[0.28em] uppercase">
                  INTELLIGENCE. EVOLVED.
                </p>
              </div>

              <h1
                className="font-display font-bold text-white tracking-[-0.03em] leading-[1.06] text-balance"
                style={{ fontSize: 'clamp(2.15rem, 4.1vw, 3.65rem)' }}
              >
                Your Sovereign, Local-First AI Companion &amp; Command Center
              </h1>

              <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
                Run RAVION Local inference with zero silent cloud fallback, keep searchable SQLite
                FTS5 memory on your own disk, and work side-by-side with RIVO &amp; RIVA voice
                companions and human-approved autonomous agents.
              </p>

              <div className="flex flex-wrap items-center gap-3.5 pt-2">
                <button
                  type="button"
                  onClick={onLaunchFree}
                  className="revion-spring-btn revion-cta-sheen inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl font-semibold text-sm sm:text-base text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_32px_rgba(34,211,238,0.32)] cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-300"
                >
                  <span>Launch RAVION Free</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onSignIn}
                  className="revion-spring-btn inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl font-semibold text-sm sm:text-base text-white border border-white/15 hover:border-cyan-400/50 bg-white/[0.04] hover:bg-white/[0.08] cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-400"
                >
                  <LogIn className="w-4 h-4 text-cyan-300" />
                  <span>Sign In</span>
                </button>
              </div>

              <div className="pt-4 border-t border-white/10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                  RAVION Local + Optional RAVION Cloud
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>Owned SQLite FTS5 Disk Memory</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>Human-Approved Autonomous Agents</span>
              </div>
            </div>

            {/* Right Interactive Companion Showcase */}
            <div
              style={{ '--revion-stagger-index': 2 } as React.CSSProperties}
              className="lg:col-span-5 revion-stagger-item min-w-0"
            >
              <ParallaxTiltCard maxTiltDeg={2.8}>
              <SpotlightCard
                beam
                className="revion-glass-card rounded-3xl border border-cyan-500/25 p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden"
              >
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
                    previewPersona === 'male'
                      ? 'bg-gradient-to-br from-cyan-500/12 via-transparent to-sky-500/10'
                      : 'bg-gradient-to-br from-violet-500/14 via-transparent to-cyan-500/10'
                  }`}
                />

                <div className="relative z-10 flex items-center justify-between gap-3 mb-4">
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-slate-400">
                      Live Companion Core
                    </p>
                    <p className="text-base font-display font-semibold text-white mt-0.5 truncate">
                      {activeCompanionName} · {previewPersona === 'male' ? 'Cyan Tactical' : 'Violet Synthesizer'}
                    </p>
                  </div>

                  {/* Persona Switcher */}
                  <div
                    role="group"
                    aria-label="Preview companion persona"
                    className="inline-flex rounded-xl bg-black/50 border border-white/10 p-1 shrink-0"
                  >
                    <button
                      type="button"
                      aria-pressed={previewPersona === 'male'}
                      onClick={() => setPreviewPersona('male')}
                      className={`revion-swatch-pill px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        previewPersona === 'male'
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                          : 'text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      RIVO
                    </button>
                    <button
                      type="button"
                      aria-pressed={previewPersona === 'female'}
                      onClick={() => setPreviewPersona('female')}
                      className={`revion-swatch-pill px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                        previewPersona === 'female'
                          ? 'bg-violet-500/20 text-violet-200 border border-violet-400/40'
                          : 'text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      RIVA
                    </button>
                  </div>
                </div>

                {/* Avatar Stage (Expressive 3D Rig by default, Classic Portrait fallback accessible) */}
                <div className="relative z-10 rounded-2xl bg-[#050812]/90 border border-white/10 overflow-hidden">
                  {stageMode === 'expressive-3d' ? (
                    <ExpressiveCompanionStage
                      persona={previewPersona}
                      companionName={activeCompanionName}
                      stageState={previewStageState}
                      mode={stageMode}
                      audioLevel={previewStageState === 'SPEAKING' ? 0.68 : previewStageState === 'LISTENING' ? 0.42 : 0}
                      size="hero"
                      showStateBar
                      onSelectState={setPreviewStageState}
                    />
                  ) : (
                    <div className="h-64 sm:h-72 flex items-center justify-center overflow-hidden">
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-6 rounded-full blur-3xl transition-opacity duration-500 ${
                          previewPersona === 'male'
                            ? 'bg-cyan-500/18 opacity-100'
                            : 'bg-violet-500/20 opacity-100'
                        }`}
                      />
                      <VionAvatar
                        overrideState="IDLE"
                        overridePersona={previewPersona}
                        size="hero"
                        companionName={activeCompanionName}
                        interactive={false}
                      />
                    </div>
                  )}
                </div>

                {/* Live Capability Telemetry Footer (factual architectural specs, no fake counters) */}
                <div className="relative z-10 mt-4 grid grid-cols-2 gap-3 text-xs">
                  <GlowingTelemetryCard
                    label="Wake Prompt"
                    value={`“${activeWakeWord}”`}
                  />
                  <GlowingTelemetryCard
                    label="Memory Engine"
                    value="SQLite FTS5 Local"
                    accent="primary"
                    orbitDelay="delayed"
                  />
                </div>

                <div className="relative z-10 mt-3 pt-3 border-t border-white/10 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-400">
                    Backdrop
                  </span>
                  <EditorialMoodSwitcher compact />
                </div>
              </SpotlightCard>
              </ParallaxTiltCard>
            </div>
          </div>
        </section>

        {/* 3 Feature Cards Section */}
        <section
          id="features"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 border-t border-white/[0.08]"
        >
          <div className="max-w-2xl mb-12">
            <div className="inline-flex items-center gap-2.5">
              <span className="h-px w-6 bg-current revion-editorial-eyebrow opacity-70" aria-hidden="true" />
              <p className="revion-editorial-eyebrow text-xs font-mono uppercase tracking-[0.25em]">
                Core Architecture
              </p>
            </div>
            <h2 className="mt-2.5 font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight text-balance">
              Engineered for privacy, local speed, and real daily execution
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {FEATURES.map((feature, idx) => {
              const Icon = feature.icon;
              return (
                <ParallaxTiltCard key={feature.title} maxTiltDeg={3.5} className="h-full">
                <SpotlightCard
                  as="article"
                  style={{ '--revion-stagger-index': idx } as React.CSSProperties}
                  className="revion-glass-card revion-stagger-item h-full rounded-2xl border border-white/10 hover:border-cyan-400/35 p-6 sm:p-7 flex flex-col justify-between transition-colors overflow-hidden min-w-0"
                >
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${feature.glow}`}
                  />
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-6">
                      <div className="w-11 h-11 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center">
                        <Icon className={`w-5 h-5 ${feature.accent}`} />
                      </div>
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {feature.index}
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-semibold text-white tracking-tight">
                      {feature.title}
                    </h3>
                    <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                      {feature.description}
                    </p>
                  </div>

                  <p className="relative z-10 mt-6 pt-4 border-t border-white/10 text-xs font-medium text-slate-400">
                    {feature.detail}
                  </p>
                </SpotlightCard>
                </ParallaxTiltCard>
              );
            })}
          </div>
        </section>

        {/* Pricing Comparison Section */}
        <section
          id="pricing"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 border-t border-white/[0.08] revion-mood-surface"
        >
          <div className="max-w-3xl mb-12">
            <div className="inline-flex items-center gap-2.5">
              <span className="h-px w-6 bg-violet-300/70" aria-hidden="true" />
              <p className="text-xs font-mono uppercase tracking-[0.25em] text-violet-300">
                Transparent Pricing
              </p>
            </div>
            <h2 className="mt-2.5 font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight text-balance">
              One workspace. Not five subscriptions.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Stop bouncing between separate apps for chat, voice, media, notes, and automation.
              RAVION brings RIVO &amp; RIVA together in one private, white-labeled hub—built to
              create, remember, and act only when you approve.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl">
            {/* RAVION Free */}
            <SpotlightCard
              style={{ '--revion-stagger-index': 0 } as React.CSSProperties}
              className="revion-glass-card revion-stagger-item rounded-3xl border border-white/12 bg-[#070d1c]/80 p-6 sm:p-8 flex flex-col justify-between overflow-hidden min-w-0"
            >
              <div className="relative z-10">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-display text-xl font-bold text-white">RAVION Free</h3>
                  <span className="text-xs font-mono uppercase tracking-wider text-cyan-300">
                    RAVION Local Ready
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-400">
                  Everything you need for private chat, voice, notes, and starter media creation.
                </p>

                <div className="mt-6 flex items-baseline gap-2 flex-wrap tabular-nums">
                  <span className="text-4xl font-bold text-white">₹0</span>
                  <span className="text-slate-400 text-sm">/ month</span>
                </div>

                <ul className="mt-7 space-y-3 text-sm text-slate-200">
                  {[
                    'RIVO & RIVA chat (pin, rename, deep search)',
                    'Wake-word Smart Listening ("Hey RIVO" / "Hey RIVA")',
                    'Starter multimodal limits (up to 2 video generations, 2 image animations, 2 music generations)',
                    'Workspace Notes, Media Vault & Daily Briefing hub',
                    'Full privacy controls (JSON export, clear history, permanent delete)',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={onLaunchFree}
                className="relative z-10 revion-spring-btn mt-8 w-full py-3.5 px-5 rounded-xl font-semibold text-sm text-white border border-white/15 hover:border-cyan-400/50 bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-400"
              >
                Start Free
              </button>
            </SpotlightCard>

            {/* RAVION Pro */}
            <SpotlightCard
              beam
              style={{ '--revion-stagger-index': 1 } as React.CSSProperties}
              className="revion-glass-card revion-stagger-item rounded-3xl border border-cyan-400/40 bg-[#070d1c]/90 p-6 sm:p-8 flex flex-col justify-between overflow-hidden shadow-[0_0_50px_rgba(34,211,238,0.12)] min-w-0"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-transparent to-violet-600/14"
              />
              <div className="relative z-10">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-display text-xl font-bold text-white inline-flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-cyan-300" />
                    RAVION Pro
                  </h3>
                  <span className="text-xs font-mono uppercase tracking-wider text-violet-300">
                    RAVION Cloud Tier
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-300">
                  Built for builders who want higher studio limits, governed automation, and full
                  Desktop Companion control.
                </p>

                <div className="mt-6 flex flex-wrap items-baseline gap-2.5 tabular-nums">
                  <span className="text-4xl font-bold text-white">₹499</span>
                  <span className="text-slate-300 text-sm">/ month</span>
                  <span className="text-slate-500 text-sm">or</span>
                  <span className="text-2xl font-bold text-cyan-300">US $9</span>
                  <span className="text-slate-300 text-sm">/ month</span>
                </div>

                <ul className="mt-7 space-y-3 text-sm text-slate-100">
                  {[
                    'Everything in Free plus higher generation limits in Media Vault',
                    'Multi-step workflow chaining & scheduled reminders/automations',
                    'Full Desktop Companion pairing (localhost auth, audit logging, Double-Esc kill switch)',
                    'Priority processing',
                    'Clear monthly billing (cancel anytime)',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="relative z-10 mt-8 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={onOpenProModal}
                  className="revion-spring-btn revion-cta-sheen flex-1 py-3.5 px-5 rounded-xl font-semibold text-sm text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_24px_rgba(34,211,238,0.28)] cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-300"
                >
                  Upgrade to Pro
                </button>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="revion-spring-btn sm:w-auto py-3.5 px-4 rounded-xl font-medium text-sm text-slate-200 hover:text-white border border-white/15 hover:border-violet-400/50 bg-black/30 cursor-pointer focus:outline-none focus:ring-2 focus:ring-violet-400"
                >
                  Activate Key
                </button>
              </div>
            </SpotlightCard>
          </div>

          {/* Why RAVION Footer Strip */}
          <div className="mt-8 max-w-5xl rounded-2xl bg-[#070d1c] border border-white/10 p-5 sm:p-6">
            <div className="inline-flex items-center gap-2 mb-3">
              <span className="h-px w-5 bg-current revion-editorial-eyebrow opacity-70" aria-hidden="true" />
              <p className="revion-editorial-eyebrow text-[11px] font-mono uppercase tracking-[0.22em]">
                Why RAVION
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-white">Consolidation</p>
                <p className="text-slate-400 leading-relaxed mt-1">
                  One dark-mode PWA replacing five separate apps for chat, voice, media, notes, and
                  automation.
                </p>
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-white">Control</p>
                <p className="text-slate-400 leading-relaxed mt-1">
                  HITL approvals before actions run, network-only sensitive routes, and per-user
                  export/delete.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/[0.08] revion-mood-surface">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <RavionLogo size="xs" showWordmark={true} />
            <span className="text-xs text-slate-500">· INTELLIGENCE. EVOLVED.</span>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => onOpenLegal('privacy')}
              className="hover:text-cyan-300 transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 rounded"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onOpenLegal('terms')}
              className="hover:text-cyan-300 transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 rounded"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={onSignIn}
              className="hover:text-white transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 rounded"
            >
              Sign In
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
