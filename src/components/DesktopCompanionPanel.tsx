/**
 * RAVION Desktop Companion Control Panel (Developer-Gated)
 *
 * Modular UI paired with the standalone Ravion Desktop Companion sidecar bridge:
 * 1. Opt-in screen/window capture stream with explicit RECORDING indicator & active-app metadata.
 * 2. Governed Action Executor extending HITL approvals (send, delete, purchase, shell, file write).
 * 3. Instant Kill Switch (Double-Esc global abort hotkey + prominent Abort button).
 * 4. SQLite-backed audit log with LIVE / FALLBACK / SIMULATED / BLOCKED badges.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Monitor,
  Video,
  Square,
  ShieldAlert,
  OctagonX,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Lock,
  Play,
  RotateCcw,
  Link2,
  Unlink,
} from 'lucide-react';
import { desktopCompanionClient } from '../services/desktopCompanionClient.ts';
import type {
  DesktopActionAuditRecord,
  DesktopActionType,
  DesktopCompanionStatus,
  DesktopExecutionBadge,
  DesktopPairingInitResponse,
} from '../packages/desktop-companion/types.ts';

const ACTION_OPTIONS: Array<{ value: DesktopActionType; label: string; risk: string }> = [
  { value: 'read_screen', label: 'Read Active Screen', risk: 'LOW' },
  { value: 'focus_window', label: 'Focus App Window', risk: 'LOW' },
  { value: 'click', label: 'Click UI Control', risk: 'MEDIUM' },
  { value: 'type_text', label: 'Type Text Input', risk: 'MEDIUM' },
  { value: 'send_message', label: 'Send Message (HITL Gate)', risk: 'HIGH' },
  { value: 'file_write', label: 'Write Local File (HITL Gate)', risk: 'HIGH' },
  { value: 'delete_item', label: 'Delete Item (HITL Gate)', risk: 'CRITICAL' },
  { value: 'purchase', label: 'Complete Purchase (HITL Gate)', risk: 'CRITICAL' },
  { value: 'shell_exec', label: 'Run Shell Command (HITL Gate)', risk: 'CRITICAL' },
];

function badgeStyle(badge: DesktopExecutionBadge): string {
  switch (badge) {
    case 'LIVE':
      return 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200';
    case 'FALLBACK':
      return 'bg-sky-500/15 border-sky-400/45 text-sky-200';
    case 'BLOCKED':
      return 'bg-rose-500/15 border-rose-400/45 text-rose-200';
    case 'SIMULATED':
    default:
      return 'bg-amber-500/15 border-amber-400/45 text-amber-200';
  }
}

export const DesktopCompanionPanel: React.FC = () => {
  const [status, setStatus] = useState<DesktopCompanionStatus | null>(null);
  const [logs, setLogs] = useState<DesktopActionAuditRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Governed action form state
  const [actionType, setActionType] = useState<DesktopActionType>('read_screen');
  const [targetSummary, setTargetSummary] = useState<string>('Inspect current active window context');
  const [appName, setAppName] = useState<string>('Browser Workspace');
  const [windowTitle, setWindowTitle] = useState<string>('RAVION Console');

  // Loopback pairing state
  const [pairingInfo, setPairingInfo] = useState<DesktopPairingInitResponse | null>(null);
  const [isPairingBusy, setIsPairingBusy] = useState<boolean>(false);

  // Opt-in screen capture preview state
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastEscTimeRef = useRef<number>(0);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [s, l] = await Promise.all([
        desktopCompanionClient.getStatus(),
        desktopCompanionClient.getAuditLogs(40),
      ]);
      setStatus(s);
      setLogs(l);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const stopCapture = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCapturing(false);
  }, []);

  useEffect(() => {
    return () => stopCapture();
  }, [stopCapture]);

  const handleTriggerKillSwitch = useCallback(
    async (reason?: string) => {
      stopCapture();
      const res = await desktopCompanionClient.setKillSwitch(
        true,
        reason || 'Operator activated instant abort (Double-Esc).'
      );
      if (res) {
        const cancelled = typeof res.cancelledCount === 'number' ? res.cancelledCount : 0;
        setFeedback(
          `Instant Kill Switch ENGAGED. Capture stopped, ${cancelled} queued action(s) cancelled, and logged BLOCKED.`
        );
        await loadData();
      }
    },
    [stopCapture, loadData]
  );

  const handleInitPairing = async () => {
    setIsPairingBusy(true);
    try {
      const challenge = await desktopCompanionClient.initPairing();
      if (challenge) {
        setPairingInfo(challenge);
        setFeedback(
          `One-time loopback pairing code issued (valid 5 min). Enter it in Ravion Desktop Companion.`
        );
      } else {
        setFeedback('Could not generate a loopback pairing code.');
      }
    } finally {
      setIsPairingBusy(false);
    }
  };

  const handleDisconnectSidecar = async () => {
    setIsPairingBusy(true);
    try {
      const ok = await desktopCompanionClient.disconnectSidecar();
      if (ok) {
        setPairingInfo(null);
        stopCapture();
        setFeedback('Sidecar disconnected cleanly. Mode reverted to BROWSER SANDBOX PREVIEW.');
        await loadData();
      }
    } finally {
      setIsPairingBusy(false);
    }
  };

  // Global Double-Esc instant kill switch hotkey listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const now = Date.now();
      if (now - lastEscTimeRef.current <= 600) {
        lastEscTimeRef.current = 0;
        void handleTriggerKillSwitch('Double-Esc hotkey triggered instant abort.');
      } else {
        lastEscTimeRef.current = now;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTriggerKillSwitch]);

  const handleResetKillSwitch = async () => {
    const res = await desktopCompanionClient.setKillSwitch(false);
    if (res) {
      setFeedback('Kill Switch cleared. Governed action preview resumed.');
      await loadData();
    }
  };

  const handleStartCapture = async () => {
    setCaptureError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCaptureError('Screen capture API is not available in this browser context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 10, max: 15 } },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        const settings = track.getSettings();
        setWindowTitle(track.label || 'Shared Screen / Window');
        setAppName(settings.displaySurface ? `Display (${settings.displaySurface})` : 'Shared Surface');
        track.onended = () => stopCapture();
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setIsCapturing(true);
    } catch (err) {
      setCaptureError((err as Error)?.message || 'Screen capture permission declined.');
    }
  };

  const handleSubmitAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmed = targetSummary.trim();
    if (!trimmed) {
      setFeedback('Enter a target summary before dispatching a governed action.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await desktopCompanionClient.submitAction({
        actionType,
        targetSummary: trimmed,
        appName: appName.trim() || undefined,
        windowTitle: windowTitle.trim() || undefined,
      });
      if (res.action) {
        if (res.action.approvalStatus === 'PENDING_APPROVAL') {
          setFeedback(
            `Paused for HITL approval (${res.action.riskLevel} risk). Confirm or deny below.`
          );
        } else if (res.action.executionBadge === 'BLOCKED') {
          setFeedback('Action BLOCKED by the active Kill Switch.');
        } else {
          setFeedback(
            `Logged as ${res.action.executionBadge} (${res.action.approvalStatus}) in SQLite audit log.`
          );
        }
        await loadData();
      } else {
        setFeedback(res.error || 'Could not dispatch desktop action.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDecision = async (actionId: string, decision: 'approve' | 'deny') => {
    const res = await desktopCompanionClient.decideAction(actionId, decision);
    if (res.action) {
      setFeedback(
        decision === 'approve'
          ? `Action ${res.action.executionBadge}: ${res.action.approvalStatus}.`
          : 'Action denied and stamped BLOCKED in SQLite.'
      );
      await loadData();
    } else if (res.error) {
      setFeedback(res.error);
    }
  };

  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto space-y-3.5 pr-0.5"
      data-testid="desktop-companion-panel"
    >
      {/* Top Status & Instant Kill Switch Bar */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Monitor className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-display font-bold text-white">
                Ravion Desktop Companion
              </h3>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                  status?.capabilityMode === 'sidecar_live'
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                    : 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                }`}
              >
                {status?.sidecarConnected
                  ? `SIDECAR_LIVE · ${status.pairedDevice?.runtime?.toUpperCase() || 'CONNECTED'}`
                  : 'BROWSER SANDBOX PREVIEW'}
              </span>
              {(isCapturing || status?.captureActive) && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/50 text-rose-200 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                  CAPTURE ACTIVE
                </span>
              )}
              {(status?.pendingActionCount ?? 0) > 0 && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-200">
                  {status?.pendingActionCount} HITL PENDING
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {status?.notice ||
                'Browser tabs are sandboxed from OS input. Pair the standalone Ravion Desktop Companion over loopback for sidecar_live execution; press Escape twice anytime to abort.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {status?.killSwitchActive ? (
              <button
                type="button"
                onClick={() => void handleResetKillSwitch()}
                className="px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-xs font-semibold text-emerald-100 flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Kill Switch</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="desktop-kill-switch-btn"
                onClick={() => void handleTriggerKillSwitch()}
                className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-xs font-semibold text-rose-100 flex items-center gap-1.5 cursor-pointer"
              >
                <OctagonX className="w-3.5 h-3.5" />
                <span>Kill Switch (Esc×2)</span>
              </button>
            )}
            {status?.sidecarConnected ? (
              <button
                type="button"
                disabled={isPairingBusy}
                onClick={() => void handleDisconnectSidecar()}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-slate-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Disconnect Sidecar</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="desktop-pair-init-btn"
                disabled={isPairingBusy}
                onClick={() => void handleInitPairing()}
                className="px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-semibold text-cyan-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Pair Sidecar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-300 cursor-pointer"
              aria-label="Refresh Desktop Companion status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {pairingInfo && !status?.sidecarConnected && (
          <div className="px-3.5 py-2.5 rounded-xl bg-cyan-950/35 border border-cyan-400/35 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                One-Time Loopback Pairing Code ({pairingInfo.loopbackEndpoint})
              </div>
              <div className="font-mono text-base font-bold tracking-[0.18em] text-white">
                {pairingInfo.pairingCode}
              </div>
            </div>
            <div className="text-[11px] text-slate-300 font-mono">
              Expires {new Date(pairingInfo.expiresAt).toLocaleTimeString()} · Bound to your session
            </div>
          </div>
        )}

        {/* Local-first readiness chips (sanitized, zero secrets exposed) */}
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
          <span className="px-2 py-0.5 rounded bg-black/45 border border-white/10 text-slate-300">
            Hotkey: {status?.killSwitchHotkey || 'Double-Esc'}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              status?.cloudKeysReady?.cloudIntelligence
                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}
          >
            RAVION Cloud: {status?.cloudKeysReady?.cloudIntelligence ? 'READY' : 'LOCAL FALLBACK'}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              status?.cloudKeysReady?.highSpeedImages
                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}
          >
            High-Speed Visual: {status?.cloudKeysReady?.highSpeedImages ? 'READY' : 'OPTIONAL'}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY) || status?.cloudKeysReady?.mapsPlatform
                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}
          >
            Maps Context:{' '}
            {Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY) || status?.cloudKeysReady?.mapsPlatform
              ? 'READY'
              : 'OPTIONAL'}
          </span>
        </div>

        {feedback && (
          <div className="px-3 py-2 rounded-lg bg-black/50 border border-cyan-400/30 text-xs text-cyan-100">
            {feedback}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Left: Permissioned Screen & Context Bridge */}
        <section className="lg:col-span-5 revion-glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-mono uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-cyan-400" />
              <span>Permissioned Screen Bridge</span>
            </h4>
            {!isCapturing ? (
              <button
                type="button"
                onClick={() => void handleStartCapture()}
                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-[11px] font-semibold text-cyan-100 cursor-pointer"
              >
                Start Opt-In Capture
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCapture}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/45 text-[11px] font-semibold text-rose-100 flex items-center gap-1 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Stop</span>
              </button>
            )}
          </div>

          <div className="aspect-video rounded-xl bg-black/60 border border-white/10 overflow-hidden flex items-center justify-center relative">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-contain ${isCapturing ? 'block' : 'hidden'}`}
            />
            {!isCapturing && (
              <div className="text-center p-4 space-y-1.5">
                <Lock className="w-6 h-6 text-slate-500 mx-auto" />
                <p className="text-xs text-slate-400">
                  No screen stream active. Capture is strictly opt-in and local to your tab.
                </p>
              </div>
            )}
          </div>

          {captureError && (
            <p className="text-[11px] text-rose-300">{captureError}</p>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="block text-[10px] font-mono text-slate-400 mb-1">
                Active App Metadata
              </label>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono text-slate-400 mb-1">
                Window Title
              </label>
              <input
                type="text"
                value={windowTitle}
                onChange={(e) => setWindowTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>
        </section>

        {/* Right: Governed Action Executor */}
        <section className="lg:col-span-7 revion-glass-card p-4 space-y-3">
          <h4 className="text-xs font-mono uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Governed Action Executor (HITL Gate)</span>
          </h4>

          <form onSubmit={handleSubmitAction} className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-mono text-slate-400 mb-1">
                  Action Type
                </label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as DesktopActionType)}
                  className="w-full px-2.5 py-2 rounded-lg bg-black/60 border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  {ACTION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} [{opt.risk}]
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-400 mb-1">
                  Target Summary
                </label>
                <input
                  type="text"
                  value={targetSummary}
                  onChange={(e) => setTargetSummary(e.target.value)}
                  placeholder="Describe intended desktop action..."
                  className="w-full px-2.5 py-2 rounded-lg bg-black/60 border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                High-risk actions (Send, Delete, Purchase, Shell, File Write) always pause for confirmation.
              </span>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-xs font-semibold text-cyan-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isSubmitting ? 'Dispatching...' : 'Dispatch Governed Action'}</span>
              </button>
            </div>
          </form>

          {/* SQLite Audit Log */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              SQLite Desktop Action Audit Log ({logs.length})
            </div>
            {logs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No desktop companion actions logged yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {logs.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-2.5 rounded-xl bg-black/45 border border-white/10 text-xs flex flex-wrap items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-100">
                          {entry.actionType}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeStyle(
                            entry.executionBadge
                          )}`}
                        >
                          {entry.executionBadge}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                          {entry.riskLevel} · {entry.approvalStatus}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 break-words">
                        {entry.targetSummary}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {entry.appName || 'Unknown App'} · {new Date(entry.createdAt).toLocaleTimeString()}
                      </p>
                    </div>

                    {entry.approvalStatus === 'PENDING_APPROVAL' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDecision(entry.id, 'approve')}
                          className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10px] font-semibold text-emerald-200 flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(entry.id, 'deny')}
                          className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-[10px] font-semibold text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>Deny</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
