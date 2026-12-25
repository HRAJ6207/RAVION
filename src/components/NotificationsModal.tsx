/**
 * RAVION System Notifications & Alerts Modal
 *
 * Triggered from the top-bar Notifications Bell button.
 * Displays live system alerts:
 * - Recent Async Job statuses (Completed, Processing, Tier Upgrade Required, Failed)
 * - Active Provider & Fallback health (RAVION Cloud Engine, RAVION High-Speed Engine, RAVION Local)
 * - Quick actions to open Multimodal Studio, Settings, or Upgrade info
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Bell,
  CheckCircle2,
  AlertTriangle,
  Info,
  RefreshCw,
  Crown,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import { intelligenceClient, HealthStatusResponse } from '../services/intelligenceClient.ts';
import { AsyncJob, MediaAsset } from '../packages/capabilities/types.ts';
import { ProviderId } from '../packages/providers/types.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';

export interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
  selectedProvider: ProviderId;
  geminiConfigured: boolean;
  localStatus?: string;
  onOpenSettings: () => void;
  onOpenStudio: () => void;
  onOpenUpgrade: () => void;
}

interface SystemAlertItem {
  id: string;
  severity: 'info' | 'success' | 'warning';
  title: string;
  detail: string;
  timestamp?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  userId,
  selectedProvider,
  geminiConfigured,
  localStatus,
  onOpenSettings,
  onOpenStudio,
  onOpenUpgrade,
}) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });
  const [jobs, setJobs] = useState<AsyncJob<MediaAsset>[]>([]);
  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const loadAlerts = useCallback(async () => {
    setIsLoading(true);
    try {
      const [jobList, healthRes] = await Promise.all([
        capabilityClient.getJobs({
          tenantId: 'default_tenant',
          userId: userId || 'operator',
          workspaceId: 'ravion_main',
          sessionId: 'session_studio_01',
        }),
        intelligenceClient.checkHealth(),
      ]);
      setJobs(jobList.slice(0, 8));
      setHealth(healthRes);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;
    void loadAlerts();
  }, [isOpen, loadAlerts]);

  if (!isOpen) return null;

  const alerts: SystemAlertItem[] = [];

  if (geminiConfigured) {
    alerts.push({
      id: 'gemini_ready',
      severity: 'success',
      title: 'RAVION Cloud Connected',
      detail: 'Chat, RIVO/RIVA Live Voice, Audio Transcription, and Live Web Search are operational.',
      actionLabel: 'Open Studio',
      onAction: () => {
        onClose();
        onOpenStudio();
      },
    });
  } else {
    alerts.push({
      id: 'gemini_missing',
      severity: 'warning',
      title: 'RAVION Cloud Engine Standby',
      detail: 'Configure server cloud credentials to enable RAVION Cloud chat, live voice, and studio tools.',
      actionLabel: 'Settings',
      onAction: () => {
        onClose();
        onOpenSettings();
      },
    });
  }

  const cfConfigured = Boolean(health?.providers?.cloudflareFallback?.configured);
  alerts.push({
    id: 'cf_fallback',
    severity: cfConfigured ? 'info' : 'warning',
    title: cfConfigured
      ? 'RAVION High-Speed Engine Active'
      : 'RAVION High-Speed Fallback Unconfigured',
    detail: cfConfigured
      ? 'High-speed RAVION Vision fallback automatically activates when primary cloud visual capacity is busy (resets 00:00 UTC).'
      : 'Configure server high-speed fallback credentials for automatic image generation & editing resilience.',
    actionLabel: cfConfigured ? 'View Limits' : 'Settings',
    onAction: () => {
      onClose();
      if (cfConfigured) {
        onOpenUpgrade();
      } else {
        onOpenSettings();
      }
    },
  });

  if (selectedProvider === 'ollama' && localStatus !== 'LOCAL_MODEL_READY' && localStatus !== 'LOCAL_MODEL_AVAILABLE') {
    alerts.push({
      id: 'ollama_offline',
      severity: 'warning',
      title: 'RAVION Local Engine Offline',
      detail: 'Your selected engine is RAVION Local, but the local node is currently offline.',
      actionLabel: 'Configure Endpoint',
      onAction: () => {
        onClose();
        onOpenSettings();
      },
    });
  }

  for (const job of jobs) {
    if (job.status === 'TIER_UPGRADE_REQUIRED') {
      alerts.push({
        id: `job_${job.jobId}`,
        severity: 'warning',
        title: `Tier Upgrade Required · ${job.capabilityId}`,
        detail: sanitizeUserFacingModelText(
          job.error?.message ||
            'Daily free allowance reached for this studio tool. Upgrade to RAVION Pro to unlock unlimited generation.'
        ),
        timestamp: job.updatedAt,
        actionLabel: 'Upgrade Info',
        onAction: () => {
          onClose();
          onOpenUpgrade();
        },
      });
    } else if (job.status === 'COMPLETED') {
      alerts.push({
        id: `job_${job.jobId}`,
        severity: 'success',
        title: `Async Job Completed · ${job.capabilityId}`,
        detail: `${job.resultAsset?.title || job.jobId} is ready in Multimodal Studio & Media Vault.`,
        timestamp: job.completedAt || job.updatedAt,
        actionLabel: 'Open Studio',
        onAction: () => {
          onClose();
          onOpenStudio();
        },
      });
    } else if (job.status === 'FAILED') {
      alerts.push({
        id: `job_${job.jobId}`,
        severity: 'warning',
        title: `Async Job Failed · ${job.capabilityId}`,
        detail: sanitizeUserFacingModelText(job.error?.message || job.currentStage),
        timestamp: job.updatedAt,
        actionLabel: 'Inspect Jobs',
        onAction: () => {
          onClose();
          onOpenStudio();
        },
      });
    } else if (job.status === 'QUEUED' || job.status === 'PROCESSING') {
      alerts.push({
        id: `job_${job.jobId}`,
        severity: 'info',
        title: `In Progress (${job.progressPercent}%) · ${job.capabilityId}`,
        detail: job.currentStage,
        timestamp: job.updatedAt,
        actionLabel: 'Track Job',
        onAction: () => {
          onClose();
          onOpenStudio();
        },
      });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ravion-notifications-title"
        tabIndex={-1}
        className="w-full max-w-[95vw] sm:max-w-xl revion-glass-card rounded-2xl border border-cyan-400/35 shadow-[0_24px_80px_rgba(0,0,0,0.82)] overflow-hidden max-h-[88vh] flex flex-col focus:outline-none"
      >
        <div className="px-5 py-4 border-b border-white/10 bg-black/45 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <h2 id="ravion-notifications-title" className="text-base font-bold text-white">
                System Alerts &amp; Job Activity
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Live provider health, Free-tier limits &amp; async studio jobs
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadAlerts()}
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-cyan-300 cursor-pointer"
              aria-label="Refresh alerts"
              title="Refresh alerts"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-2.5">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`p-3.5 rounded-xl border flex items-start gap-3 ${
                alert.severity === 'success'
                  ? 'bg-emerald-950/25 border-emerald-400/30'
                  : alert.severity === 'warning'
                  ? 'bg-amber-950/25 border-amber-400/35'
                  : 'bg-cyan-950/20 border-cyan-400/25'
              }`}
            >
              <div className="shrink-0 mt-0.5">
                {alert.severity === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : alert.severity === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-300" />
                ) : (
                  <Info className="w-4 h-4 text-cyan-300" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-bold text-white">{alert.title}</span>
                  {alert.timestamp && (
                    <span className="text-[10px] font-mono text-slate-400">
                      {new Date(alert.timestamp).toLocaleTimeString()}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed break-words">
                  {alert.detail}
                </p>
                {alert.actionLabel && alert.onAction && (
                  <button
                    type="button"
                    onClick={alert.onAction}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    {alert.actionLabel} →
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-white/10 bg-black/45 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-cyan-300" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenStudio();
              }}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-violet-300" />
              <span>Multimodal Studio</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenUpgrade();
            }}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-100 font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Crown className="w-3.5 h-3.5 text-cyan-300" />
            <span>Tier Limits</span>
          </button>
        </div>
      </div>
    </div>
  );
};
