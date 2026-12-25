import React from 'react';
import { X, Shield, FileText, Lock, Database, Cpu } from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

export type LegalModalType = 'privacy' | 'terms' | null;

interface LegalModalsProps {
  activeModal: LegalModalType;
  onClose: () => void;
}

export const LegalModals: React.FC<LegalModalsProps> = ({ activeModal, onClose }) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: activeModal !== null,
    onClose,
  });

  if (!activeModal) return null;

  const isPrivacy = activeModal === 'privacy';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="revion-legal-modal-title"
        tabIndex={-1}
        className="w-full max-w-[95vw] sm:max-w-2xl revion-glass-card rounded-2xl border border-cyan-500/25 shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden my-auto focus:outline-none"
      >
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/10 bg-black/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/20 to-violet-500/20 border border-cyan-400/30 flex items-center justify-center shrink-0">
              {isPrivacy ? (
                <Shield className="w-4 h-4 text-cyan-300" />
              ) : (
                <FileText className="w-4 h-4 text-violet-300" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="revion-legal-modal-title"
                className="text-base sm:text-lg font-semibold text-white tracking-tight truncate"
              >
                {isPrivacy ? 'RAVION Privacy Policy' : 'RAVION Terms of Service'}
              </h2>
              <p className="text-xs text-slate-400">
                Sovereign Local-First Architecture · Effective 2026
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal document"
            className="w-8 h-8 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 sm:px-6 py-5 max-h-[70vh] overflow-y-auto space-y-5 text-sm text-slate-300 leading-relaxed">
          {isPrivacy ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5">
                  <Database className="w-4 h-4 text-cyan-400 mb-2" />
                  <p className="text-xs font-semibold text-white">Local SQLite Storage</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Conversations, FTS5 search indexes, and agent runs live on your own disk.
                  </p>
                </div>
                <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5">
                  <Cpu className="w-4 h-4 text-violet-400 mb-2" />
                  <p className="text-xs font-semibold text-white">Zero Silent Fallback</p>
                  <p className="text-xs text-slate-400 mt-1">
                    RAVION Local prompts are never routed to cloud engines unless you switch modes.
                  </p>
                </div>
                <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5">
                  <Lock className="w-4 h-4 text-cyan-300 mb-2" />
                  <p className="text-xs font-semibold text-white">Hashed Credentials</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Passwords use salted scrypt hashing; sessions and license keys are SHA-256 hashed.
                  </p>
                </div>
              </div>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">1. Data You Own & Control</h3>
                <p>
                  RAVION is built as a sovereign, local-first AI command center. Your account
                  profile, RIVO/RIVA companion preferences, full-text conversation history, media
                  references, and autonomous agent audit logs are persisted inside your local SQLite
                  database (`ravion-local.sqlite`). You may export a verified backup or clear
                  session memory at any time.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">2. AI Engine Routing & Cloud Opt-In</h3>
                <p>
                  When RAVION Local is selected, prompts are sent solely to the local host URL you
                  configure (such as your workstation or private network node). RAVION never
                  silently falls back to remote cloud inference if your local host is unreachable. Remote
                  RAVION Cloud inference occurs only when explicitly enabled by the workspace
                  operator and selected in the engine switcher.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">3. Microphone, Camera & Location Permissions</h3>
                <p>
                  Voice transcription, camera feed previews, and live location weather widgets are
                  disabled by default and activated only when you explicitly grant browser
                  permissions. Audio transcription streams directly into your active selected engine.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">4. Waitlist & Pro Licensing</h3>
                <p>
                  If you join the RAVION Pro waitlist or activate a Pro license key, your email
                  address, preferred billing currency, and a one-way cryptographic hash of your
                  license key are stored in your local SQLite database solely to manage plan status
                  and launch notifications.
                </p>
              </section>
            </>
          ) : (
            <>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">1. Acceptance & Sovereign Deployment</h3>
                <p>
                  By launching or signing in to RAVION, you agree to use the software responsibly
                  within your local or self-hosted environment. You remain the sole administrator of
                  your local database, model runtimes, and any optional third-party API credentials
                  configured on your server.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">2. RAVION Free vs. RAVION Pro</h3>
                <p>
                  RAVION Free provides RAVION Local routing, owned SQLite FTS5 memory, and RIVO &amp;
                  RIVA voice companions at no cost. RAVION Pro (₹499/mo or $9/mo) unlocks RAVION Cloud
                  frontier model workflows, unlimited autonomous agent runs, and the full Multimodal
                  Studio via waitlist access or an active Pro license key.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">3. Human-Approved Agents & Workspace Tools</h3>
                <p>
                  Multi-step autonomous agents and governed Model Context Protocol (MCP) tools
                  require explicit human approval before executing sensitive actions. You are
                  responsible for reviewing each approval step and verifying AI-generated outputs
                  before relying on them in production workflows.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">4. Account Security & License Integrity</h3>
                <p>
                  Master Admin and member accounts must be protected with strong passwords. Pro
                  license keys are bound to a single RAVION account once activated and may not be
                  redistributed or shared across unauthorized deployments.
                </p>
              </section>
            </>
          )}
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-white/10 bg-black/40 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-500 hover:from-cyan-400 hover:to-violet-400 text-slate-950 font-semibold text-xs tracking-wide transition-all focus:outline-none focus:ring-2 focus:ring-cyan-400"
          >
            Understood
          </button>
        </div>
      </div>
    </div>
  );
};
