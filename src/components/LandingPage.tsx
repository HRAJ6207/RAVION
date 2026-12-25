import React, { useState } from 'react';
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

  const activeCompanionName = previewPersona === 'male' ? 'RIVO' : 'RIVA';
  const activeWakeWord = previewPersona === 'male' ? 'Hey RIVO' : 'Hey RIVA';

  return (
    <div className="min-h-screen w-full revion-obsidian-bg text-slate-100 overflow-x-hidden selection:bg-cyan-500/30 selection:text-white">
      {/* Subtle obsidian cyan-to-violet ambient light field */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 left-1/4 w-[38rem] h-[38rem] rounded-full bg-cyan-500/10 blur-[140px]" />
        <div className="absolute top-1/3 -right-24 w-[36rem] h-[36rem] rounded-full bg-violet-600/12 blur-[150px]" />
        <div className="absolute bottom-0 left-0 w-[30rem] h-[30rem] rounded-full bg-sky-500/8 blur-[130px]" />
      </div>

      {/* Top Navigation Bar — 3 clean zones */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#060913]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="flex items-center gap-2 shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400 rounded-lg"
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
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#pricing"
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <button
              type="button"
              onClick={() => onOpenLegal('privacy')}
              className="hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
            >
              Privacy
            </button>
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-200 hover:text-white border border-white/10 hover:border-cyan-400/40 bg-white/[0.03] hover:bg-white/[0.07] transition-all whitespace-nowrap shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={onLaunchFree}
              className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_24px_rgba(34,211,238,0.28)] transition-all whitespace-nowrap shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-300"
            >
              Launch RAVION Free
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Copy Column */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-3.5">
                <RavionLogo size="sm" showWordmark={false} />
                <div className="h-6 w-px bg-white/15" aria-hidden="true" />
                <p className="text-xs font-mono tracking-[0.28em] uppercase text-cyan-300">
                  INTELLIGENCE. EVOLVED.
                </p>
              </div>

              <h1
                className="font-bold text-white tracking-[-0.025em] leading-[1.08] text-balance"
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
                  className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl font-semibold text-sm sm:text-base text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_32px_rgba(34,211,238,0.32)] transition-all focus:outline-none focus:ring-2 focus:ring-cyan-300"
                >
                  <span>Launch RAVION Free</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl font-semibold text-sm sm:text-base text-white border border-white/15 hover:border-cyan-400/50 bg-white/[0.04] hover:bg-white/[0.08] transition-all focus:outline-none focus:ring-2 focus:ring-cyan-400"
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
            <div className="lg:col-span-5">
              <div className="revion-glass-card rounded-3xl border border-cyan-500/25 p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.65)] relative overflow-hidden">
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
                    previewPersona === 'male'
                      ? 'bg-gradient-to-br from-cyan-500/12 via-transparent to-sky-500/10'
                      : 'bg-gradient-to-br from-violet-500/14 via-transparent to-cyan-500/10'
                  }`}
                />

                <div className="relative z-10 flex items-center justify-between gap-3 mb-4">
                  <div>
                    <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-slate-400">
                      Live Companion Core
                    </p>
                    <p className="text-base font-semibold text-white mt-0.5">
                      {activeCompanionName} · {previewPersona === 'male' ? 'Cyan Tactical' : 'Violet Synthesizer'}
                    </p>
                  </div>

                  {/* Persona Switcher */}
                  <div
                    role="group"
                    aria-label="Preview companion persona"
                    className="inline-flex rounded-xl bg-black/50 border border-white/10 p-1"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewPersona('male')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        previewPersona === 'male'
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                          : 'text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      RIVO
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewPersona('female')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        previewPersona === 'female'
                          ? 'bg-violet-500/20 text-violet-200 border border-violet-400/40'
                          : 'text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      RIVA
                    </button>
                  </div>
                </div>

                {/* Avatar Stage */}
                <div className="relative z-10 h-64 sm:h-72 rounded-2xl bg-[#050812]/90 border border-white/10 flex items-center justify-center overflow-hidden">
                  <VionAvatar
                    overrideState="IDLE"
                    overridePersona={previewPersona}
                    size="hero"
                    companionName={activeCompanionName}
                    interactive={false}
                  />
                </div>

                {/* Live Capability Telemetry Footer (factual architectural specs, no fake counters) */}
                <div className="relative z-10 mt-4 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5">
                    <p className="text-slate-400">Wake Prompt</p>
                    <p className="font-semibold text-white mt-0.5">&ldquo;{activeWakeWord}&rdquo;</p>
                  </div>
                  <div className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5">
                    <p className="text-slate-400">Memory Engine</p>
                    <p className="font-semibold text-cyan-300 mt-0.5">SQLite FTS5 Local</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3 Feature Cards Section */}
        <section
          id="features"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 border-t border-white/[0.08]"
        >
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-mono uppercase tracking-[0.25em] text-cyan-400">
              Core Architecture
            </p>
            <h2 className="mt-2.5 text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight text-balance">
              Engineered for privacy, local speed, and real daily execution
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.title}
                  className="revion-glass-card rounded-2xl border border-white/10 hover:border-cyan-400/35 p-6 sm:p-7 flex flex-col justify-between transition-colors relative overflow-hidden"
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

                    <h3 className="text-lg font-semibold text-white tracking-tight">
                      {feature.title}
                    </h3>
                    <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                      {feature.description}
                    </p>
                  </div>

                  <p className="relative z-10 mt-6 pt-4 border-t border-white/10 text-xs font-medium text-slate-400">
                    {feature.detail}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Pricing Comparison Section */}
        <section
          id="pricing"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 border-t border-white/[0.08]"
        >
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-mono uppercase tracking-[0.25em] text-violet-300">
              Transparent Pricing
            </p>
            <h2 className="mt-2.5 text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight text-balance">
              Start free locally. Upgrade when you want frontier cloud power.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl">
            {/* RAVION Free */}
            <div className="revion-glass-card rounded-3xl border border-white/12 p-7 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xl font-bold text-white">RAVION Free</h3>
                  <span className="text-xs font-mono uppercase tracking-wider text-cyan-300">
                    Local-First
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-400">
                  Full local sovereignty on your own workstation with zero subscription required.
                </p>

                <div className="mt-6 flex items-baseline gap-2 tabular-nums">
                  <span className="text-4xl font-bold text-white">₹0</span>
                  <span className="text-slate-400 text-sm">/ $0 forever</span>
                </div>

                <ul className="mt-7 space-y-3.5 text-sm text-slate-200">
                  {[
                    'RAVION Local runtime with zero silent cloud fallback',
                    'Owned SQLite FTS5 memory & one-click database backups',
                    'RIVO & RIVA interactive voice companions',
                    'Governed workspace tools & real hardware telemetry',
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
                className="mt-8 w-full py-3.5 px-5 rounded-xl font-semibold text-sm text-white border border-white/15 hover:border-cyan-400/50 bg-white/[0.05] hover:bg-white/[0.1] transition-all focus:outline-none focus:ring-2 focus:ring-cyan-400"
              >
                Launch RAVION Free
              </button>
            </div>

            {/* RAVION Pro */}
            <div className="revion-glass-card rounded-3xl border border-cyan-400/40 p-7 sm:p-8 flex flex-col justify-between relative overflow-hidden shadow-[0_0_50px_rgba(34,211,238,0.12)]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-transparent to-violet-600/14"
              />
              <div className="relative z-10">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xl font-bold text-white inline-flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-cyan-300" />
                    RAVION Pro
                  </h3>
                  <span className="text-xs font-mono uppercase tracking-wider text-violet-300">
                    Frontier Tier
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-300">
                  For power builders combining local privacy with frontier cloud reasoning and full
                  multimodal creation.
                </p>

                <div className="mt-6 flex flex-wrap items-baseline gap-2.5 tabular-nums">
                  <span className="text-4xl font-bold text-white">₹499</span>
                  <span className="text-slate-300 text-sm">/mo</span>
                  <span className="text-slate-500 text-sm">or</span>
                  <span className="text-2xl font-bold text-cyan-300">$9</span>
                  <span className="text-slate-300 text-sm">/mo</span>
                </div>

                <ul className="mt-7 space-y-3.5 text-sm text-slate-100">
                  {[
                    'Everything in RAVION Free',
                    'RAVION Cloud Flagship Reasoning & Live Web Search',
                    'Unlimited human-approved multi-step Agent Runs',
                    'Full Multimodal Studio (Image, Video, Music & Animation)',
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
                  className="flex-1 py-3.5 px-5 rounded-xl font-semibold text-sm text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 shadow-[0_0_24px_rgba(34,211,238,0.28)] transition-all focus:outline-none focus:ring-2 focus:ring-cyan-300"
                >
                  Join Pro Waitlist
                </button>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="sm:w-auto py-3.5 px-4 rounded-xl font-medium text-sm text-slate-200 hover:text-white border border-white/15 hover:border-violet-400/50 bg-black/30 transition-all focus:outline-none focus:ring-2 focus:ring-violet-400"
                >
                  Activate Key
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/[0.08] bg-[#04070f]/90">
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
