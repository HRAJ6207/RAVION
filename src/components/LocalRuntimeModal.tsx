/**
 * RAVION Local Engine Configuration Panel
 *
 * Compact, user-friendly configuration for running optional private local
 * hardware inference. Defaults calmly to "Not Connected (Using RAVION Cloud)"
 * without throwing startup connection errors, and only probes the endpoint when
 * the user clicks "Test Connection" or enables Local Engine.
 */
import React, { useState, useEffect } from 'react';
import {
  Cpu,
  X,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Server,
  Eye,
  EyeOff,
  Info,
} from 'lucide-react';
import { intelligenceClient } from '../services/intelligenceClient.ts';
import { ConnectionMode } from '../packages/providers/localModelRuntime.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';

interface LocalRuntimeModalProps {
  isOpen: boolean;
  onClose: () => void;
  embedded?: boolean;
  onEndpointUpdated?: () => void;
  isLocalEngineEnabled?: boolean;
  onToggleLocalEngine?: (enabled: boolean) => void;
}

type LocalConnectionState = 'idle' | 'testing' | 'connected' | 'unreachable';

export const LocalRuntimeModal: React.FC<LocalRuntimeModalProps> = ({
  isOpen,
  onClose,
  embedded = false,
  onEndpointUpdated,
  isLocalEngineEnabled = false,
  onToggleLocalEngine,
}) => {
  const [localEnabled, setLocalEnabled] = useState<boolean>(isLocalEngineEnabled);
  const [connectionState, setConnectionState] = useState<LocalConnectionState>('idle');
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isOpen && !embedded,
    onClose,
  });

  const [endpoint, setEndpoint] = useState<string>('http://127.0.0.1:11434');
  const [activeModel, setActiveModel] = useState<string>('local-default');
  const [authToken, setAuthToken] = useState<string>('');
  const [showToken, setShowToken] = useState<boolean>(false);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [lastPingMs, setLastPingMs] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    setLocalEnabled(isLocalEngineEnabled);
    if (!isLocalEngineEnabled) {
      setConnectionState('idle');
      setFeedbackMessage(null);
    }
  }, [isLocalEngineEnabled]);

  // Only check live runtime automatically when Local Engine is explicitly enabled by the user
  useEffect(() => {
    if (!isOpen || !isLocalEngineEnabled) return;
    let active = true;
    setConnectionState('testing');
    intelligenceClient
      .getLocalRuntimeStatus()
      .then((data) => {
        if (!active || !data) return;
        if (data.endpoint) setEndpoint(data.endpoint);
        if (data.activeModel && !data.activeModel.toLowerCase().includes('llama')) {
          setActiveModel(data.activeModel);
        }
        setInstalledModels(data.installedModels || []);
        if (data.durationMs) setLastPingMs(data.durationMs);
        if (data.isHostReachable) {
          setConnectionState('connected');
          setFeedbackMessage(
            data.isAvailable
              ? `Connected (${data.durationMs || 0}ms). Local Engine is active.`
              : `Host reachable (${data.durationMs || 0}ms). Select a model or verify your local endpoint.`
          );
        } else {
          setConnectionState('unreachable');
          setFeedbackMessage(
            'Could not reach your local endpoint. Confirm your local service is running or switch back to RAVION Cloud.'
          );
        }
      })
      .catch(() => {
        if (!active) return;
        setConnectionState('idle');
      });

    return () => {
      active = false;
    };
  }, [isOpen, isLocalEngineEnabled]);

  if (!isOpen) return null;

  const inferConnectionMode = (url: string): ConnectionMode => {
    const trimmed = url.trim().toLowerCase();
    if (trimmed.includes('127.0.0.1') || trimmed.includes('localhost')) {
      return 'LOCAL_LOOPBACK';
    }
    if (trimmed.startsWith('https://')) {
      return 'SECURE_REMOTE_TUNNEL';
    }
    return 'PRIVATE_MESH_VPN';
  };

  const runConnectionProbe = async () => {
    setConnectionState('testing');
    setFeedbackMessage(null);
    try {
      const mode = inferConnectionMode(endpoint);
      const result = await intelligenceClient.testLocalConnection(
        endpoint.trim(),
        authToken,
        activeModel.trim() || 'llama3.2:3b',
        mode,
        true
      );
      if (result?.health?.isHostReachable) {
        const h = result.health;
        setInstalledModels(h.installedModels || []);
        setLastPingMs(h.durationMs || null);
        setConnectionState('connected');
        setFeedbackMessage(
          h.isAvailable
            ? `Connected (${h.durationMs || 0}ms) — Local Engine is ready.`
            : `Host reachable (${h.durationMs || 0}ms). Choose a detected model below or check your model name.`
        );
      } else {
        setConnectionState('unreachable');
        setFeedbackMessage(
          'Local endpoint is not reachable right now. Ensure your local service is running, or keep using RAVION Cloud.'
        );
      }
    } catch (err) {
      setConnectionState('unreachable');
      setFeedbackMessage(
        sanitizeUserFacingModelText((err as Error)?.message) ||
          'Unable to verify endpoint. Using RAVION Cloud.'
      );
    }
  };

  const handleToggleEnabled = async (next: boolean) => {
    setLocalEnabled(next);
    onToggleLocalEngine?.(next);
    if (next) {
      await runConnectionProbe();
    } else {
      setConnectionState('idle');
      setFeedbackMessage(null);
    }
  };

  const handleSaveEndpoint = async () => {
    setIsSaving(true);
    setFeedbackMessage(null);
    try {
      const mode = inferConnectionMode(endpoint);
      await intelligenceClient.configureLocalRuntime(
        endpoint.trim(),
        activeModel.trim() || 'llama3.2:3b',
        authToken,
        mode
      );
      onEndpointUpdated?.();
      if (localEnabled) {
        await runConnectionProbe();
      } else {
        setFeedbackMessage('Local endpoint saved. Enable Local Engine whenever you want to use it.');
      }
    } catch (err) {
      setFeedbackMessage(
        sanitizeUserFacingModelText((err as Error)?.message) || 'Could not save endpoint.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const statusBadge =
    connectionState === 'connected'
      ? {
          text: lastPingMs ? `Connected (${lastPingMs}ms)` : 'Connected',
          cls: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
        }
      : connectionState === 'testing'
      ? {
          text: 'Checking Connection...',
          cls: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200',
          icon: <RefreshCw className="w-3.5 h-3.5 text-cyan-300 animate-spin" />,
        }
      : connectionState === 'unreachable'
      ? {
          text: 'Not Connected (Using RAVION Cloud)',
          cls: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
          icon: <AlertCircle className="w-3.5 h-3.5 text-amber-300" />,
        }
      : {
          text: 'Not Connected (Using RAVION Cloud)',
          cls: 'bg-white/5 border-white/15 text-slate-300',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300" />,
        };

  return (
    <div
      className={
        embedded
          ? 'w-full flex-1 flex flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xl'
      }
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label="RAVION Local Engine Configuration"
    >
      <div
        ref={dialogRef}
        tabIndex={embedded ? undefined : -1}
        className={
          embedded
            ? 'revion-glass-card p-5 sm:p-6 max-w-2xl space-y-5 text-slate-100 outline-none'
            : 'relative w-full max-w-xl revion-glass-card border border-cyan-500/30 rounded-2xl shadow-2xl p-5 sm:p-6 space-y-5 text-slate-100 outline-none'
        }
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-white">RAVION Local Engine</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Optional private inference on your own hardware
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              data-testid="local-engine-status-pill"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${statusBadge.cls}`}
            >
              {statusBadge.icon}
              <span>{statusBadge.text}</span>
            </span>

            {!embedded && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 cursor-pointer"
                aria-label="Close Local Engine settings"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Enable Local Engine Toggle */}
        <div className="p-4 rounded-xl bg-black/40 border border-white/10 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white">Enable Local Engine</div>
            <p className="text-xs text-slate-400 mt-0.5">
              Route chat prompts to your configured private endpoint instead of RAVION Cloud.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={localEnabled}
            data-testid="enable-local-engine-toggle"
            onClick={() => void handleToggleEnabled(!localEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
              localEnabled
                ? 'bg-emerald-500/80 border-emerald-400'
                : 'bg-slate-800 border-white/15'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                localEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Endpoint URL & Test Connection */}
        <div className="space-y-3">
          <div>
            <label
              htmlFor="ravion-local-endpoint"
              className="text-xs font-medium text-slate-300 flex items-center gap-1.5 mb-1.5"
            >
              <Server className="w-3.5 h-3.5 text-cyan-400" />
              <span>Local Endpoint URL</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="ravion-local-endpoint"
                type="url"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                className="flex-1 px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                data-testid="test-local-connection-button"
                onClick={() => void runConnectionProbe()}
                disabled={connectionState === 'testing' || isSaving || !endpoint.trim()}
                className="px-4 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-xs font-semibold text-cyan-100 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${connectionState === 'testing' ? 'animate-spin' : ''}`}
                />
                <span>Test Connection</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-[11px] text-slate-400 hover:text-cyan-300 cursor-pointer"
            >
              {showAdvanced ? 'Hide optional model & auth fields' : 'Optional model name & auth token'}
            </button>

            <button
              type="button"
              onClick={() => void handleSaveEndpoint()}
              disabled={isSaving || connectionState === 'testing' || !endpoint.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Save Endpoint'}
            </button>
          </div>

          {showAdvanced && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/10">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Target Model Tag
                </label>
                <input
                  type="text"
                  value={activeModel}
                  onChange={(e) => setActiveModel(e.target.value)}
                  placeholder="local-default"
                  className="w-full px-3 py-2 rounded-lg bg-black/55 border border-white/15 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Bearer Token (Optional)
                </label>
                <div className="relative">
                  <input
                    type={showToken ? 'text' : 'password'}
                    value={authToken}
                    onChange={(e) => setAuthToken(e.target.value)}
                    placeholder="Optional access token"
                    className="w-full px-3 py-2 pr-9 rounded-lg bg-black/55 border border-white/15 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={showToken ? 'Hide token' : 'Show token'}
                  >
                    {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {installedModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-slate-400 mr-1">Detected:</span>
              {installedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setActiveModel(m)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono cursor-pointer ${
                    activeModel === m
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {feedbackMessage && (
            <div
              className={`p-3 rounded-xl border text-xs leading-relaxed ${
                connectionState === 'connected'
                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                  : connectionState === 'unreachable'
                  ? 'bg-amber-950/30 border-amber-500/35 text-amber-200'
                  : 'bg-white/5 border-white/10 text-slate-300'
              }`}
            >
              {feedbackMessage}
            </div>
          )}
        </div>

        {/* Concise Note */}
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 flex items-start gap-2.5 text-xs text-slate-400 leading-relaxed">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>
            Connects RAVION to a private inference server on your own machine or LAN. While not
            connected, RAVION automatically runs via RAVION Cloud.
          </span>
        </div>
      </div>
    </div>
  );
};
