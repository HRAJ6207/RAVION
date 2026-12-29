/**
 * RAVION Unified Settings Control Panel
 *
 * Clean, user-friendly Settings tabs:
 * 1. Account & Profile (identity, active RAVION engines, backup & cache controls)
 * 2. Appearance & Companion (theme accent, density, RIVO / RIVA customization)
 * 3. Local Engine (compact private hardware endpoint toggle & connection test)
 * 4. About (RAVION platform overview)
 */
import React, { useState, useEffect } from 'react';
import {
  User,
  ShieldCheck,
  Cloud,
  Cpu,
  Database,
  Trash2,
  CheckCircle2,
  Sparkles,
  Download,
  Palette,
  Info,
  Wrench,
  Activity,
  RefreshCw,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { UserProfile } from '../packages/auth/types.ts';
import { ProviderId, ProviderProfile } from '../packages/providers/types.ts';
import { intelligenceClient, HealthStatusResponse } from '../services/intelligenceClient.ts';
import type { ProductReadinessReport } from '../packages/core-runtime/capabilityReadiness.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import { LocalRuntimeModal } from './LocalRuntimeModal.tsx';
import { AppearancePanel } from './AppearancePanel.tsx';
import { RavionLogo } from './RavionLogo.tsx';
import {
  AppearancePreferences,
  DEFAULT_APPEARANCE_PREFERENCES,
} from '../shared/appearancePreferences.ts';
import {
  loadDeveloperMode,
  saveDeveloperMode,
  subscribeDeveloperMode,
} from '../shared/developerMode.ts';
import {
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';

export type SettingsTabKey = 'overview' | 'local_runtime' | 'appearance' | 'diagnostics' | 'about';

export interface SettingsControlPanelProps {
  user?: UserProfile | null;
  selectedProvider: ProviderId;
  onSelectProvider?: (id: ProviderId) => void;
  geminiConfigured: boolean;
  localStatus?: string;
  storagePersistence?: string;
  onOpenMemoryModal: () => void;
  onEndpointUpdated?: () => void;
  onClose: () => void;
  initialTab?: SettingsTabKey;
  appearancePreferences?: AppearancePreferences;
  onUpdateAppearancePreferences?: (next: AppearancePreferences) => void;
  companionName?: string;
  persona?: 'male' | 'female';
  onTogglePersona?: () => void;
  onOpenCompanionModal?: () => void;
  onChatHistoryCleared?: () => void;
}

export const SettingsControlPanel: React.FC<SettingsControlPanelProps> = ({
  user,
  selectedProvider,
  onSelectProvider,
  geminiConfigured,
  localStatus = 'LOCAL_RUNTIME_UNAVAILABLE',
  storagePersistence = 'SQLITE_DURABLE',
  onOpenMemoryModal,
  onEndpointUpdated,
  onClose,
  initialTab = 'overview',
  appearancePreferences = DEFAULT_APPEARANCE_PREFERENCES,
  onUpdateAppearancePreferences,
  companionName = 'RIVA',
  persona = 'female',
  onTogglePersona,
  onOpenCompanionModal,
  onChatHistoryCleared,
}) => {
  const { firebaseUser, clearAllCloudConversations } = useFirebase();
  const { isOnline } = usePWAInstall();
  const [subTab, setSubTab] = useState<SettingsTabKey>(initialTab);
  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [readiness, setReadiness] = useState<ProductReadinessReport | null>(null);
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [isLoadingDiagnostics, setIsLoadingDiagnostics] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [isPrivacyBusy, setIsPrivacyBusy] = useState(false);
  const [showClearHistoryConfirm, setShowClearHistoryConfirm] = useState(false);
  const [showDeleteAccountConfirm, setShowDeleteAccountConfirm] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const devUserId = firebaseUser?.uid || user?.id;
  const [developerMode, setDeveloperMode] = useState<boolean>(() => loadDeveloperMode(devUserId));

  useEffect(() => {
    setDeveloperMode(loadDeveloperMode(devUserId));
    return subscribeDeveloperMode(devUserId, setDeveloperMode);
  }, [devUserId]);

  useEffect(() => {
    if (!developerMode && subTab === 'diagnostics') {
      setSubTab('overview');
    }
  }, [developerMode, subTab]);

  const handleToggleDeveloperMode = () => {
    const next = !developerMode;
    saveDeveloperMode(next, devUserId);
    setDeveloperMode(next);
    setActionStatus(
      next
        ? 'Developer Controls enabled. Governed Agent Studio, MCP Inspector, and System Diagnostics are now visible.'
        : 'Developer Controls hidden for a clean workspace.'
    );
  };

  const handleExportMyData = async () => {
    if (!isOnline) {
      setActionStatus('You are offline. Reconnect to export your account data.');
      return;
    }
    setIsPrivacyBusy(true);
    setActionStatus(null);
    const res = await intelligenceClient.exportMyDataJson();
    setIsPrivacyBusy(false);
    if (!res.ok || !res.data) {
      setActionStatus(res.error || 'Could not export account data right now.');
      return;
    }
    try {
      const jsonBlob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(jsonBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ravion-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setActionStatus('Account data exported as JSON (excluding hashes and binary blobs).');
    } catch {
      setActionStatus('Export ready, but your browser blocked the download.');
    }
  };

  const handleConfirmClearChatHistory = async () => {
    if (!isOnline) {
      setActionStatus('You are offline. Reconnect to clear chat history.');
      return;
    }
    setIsPrivacyBusy(true);
    const res = await intelligenceClient.clearAllChatHistory();
    setIsPrivacyBusy(false);
    setShowClearHistoryConfirm(false);
    if (!res.ok) {
      setActionStatus(res.error || 'Could not clear chat history right now.');
      return;
    }
    void clearAllCloudConversations();
    onChatHistoryCleared?.();
    setActionStatus(
      `Cleared ${res.deletedSessions ?? 0} conversation thread(s) and ${res.deletedTurns ?? 0} message(s).`
    );
  };

  const handleConfirmDeleteAccountData = async () => {
    if (!isOnline) {
      setActionStatus('You are offline. Reconnect to delete account data.');
      return;
    }
    if (deleteConfirmInput.trim().toUpperCase() !== 'DELETE MY ACCOUNT DATA') {
      setActionStatus('Type "DELETE MY ACCOUNT DATA" exactly to confirm.');
      return;
    }
    setIsPrivacyBusy(true);
    const res = await intelligenceClient.deleteMyAccountData(deleteConfirmInput.trim());
    setIsPrivacyBusy(false);
    setShowDeleteAccountConfirm(false);
    setDeleteConfirmInput('');
    if (!res.ok) {
      setActionStatus(res.error || 'Could not delete account data right now.');
      return;
    }
    void clearAllCloudConversations();
    onChatHistoryCleared?.();
    setActionStatus(
      res.pairingRevoked
        ? 'Account data permanently deleted and paired Desktop Companion tokens revoked.'
        : 'Account data permanently deleted from this server.'
    );
  };

  useEffect(() => {
    if (initialTab) {
      setSubTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    let active = true;
    intelligenceClient
      .checkHealth()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadDiagnostics = React.useCallback(async () => {
    setIsLoadingDiagnostics(true);
    try {
      const [h, r, p] = await Promise.all([
        intelligenceClient.checkHealth(),
        intelligenceClient.getReadiness(),
        intelligenceClient.getProviders(),
      ]);
      setHealth(h);
      setReadiness(r);
      setProviders(p);
    } finally {
      setIsLoadingDiagnostics(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'diagnostics' && developerMode) {
      void loadDiagnostics();
    }
  }, [subTab, developerMode, loadDiagnostics]);

  const handleClearLocalCache = () => {
    try {
      const keysToClear: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith('ravion_weather') ||
            key.startsWith('ravion_location') ||
            key.startsWith('ravion_active_section') ||
            key.startsWith('revion_opt_in_') ||
            key.startsWith('revion_active_section'))
        ) {
          keysToClear.push(key);
        }
      }
      keysToClear.forEach((k) => localStorage.removeItem(k));
      setActionStatus(`Cleared ${keysToClear.length} local cache item(s). Your saved conversations remain safe.`);
    } catch {
      setActionStatus('Unable to access local browser storage.');
    }
  };

  const handleDownloadBackup = async () => {
    setActionStatus(null);
    try {
      const { blob, filename, sizeBytes } = await intelligenceClient.downloadStorageBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setActionStatus(`Exported backup (${filename}, ${Math.max(1, Math.round(sizeBytes / 1024))} KB).`);
    } catch (err) {
      setActionStatus((err as Error)?.message || 'Failed to export backup.');
    }
  };

  const emailVerified = Boolean(firebaseUser?.emailVerified || user?.email);
  const cfFallback = health?.providers?.cloudflareFallback;
  const cfConfigured = Boolean(cfFallback?.configured);
  const isLocalConnected =
    localStatus === 'LOCAL_MODEL_READY' || localStatus === 'LOCAL_MODEL_AVAILABLE';

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Sub-tab Bar */}
      <div className="revion-glass-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('overview')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'overview'
                ? 'bg-cyan-500/20 border border-cyan-400/50 text-cyan-200'
                : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Account &amp; Profile</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('appearance')}
            data-testid="settings-tab-appearance"
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'appearance'
                ? 'bg-violet-500/20 border border-violet-400/50 text-violet-200'
                : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>Appearance &amp; Companion</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('local_runtime')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'local_runtime'
                ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Local Engine</span>
          </button>
          {developerMode && (
            <button
              type="button"
              onClick={() => setSubTab('diagnostics')}
              data-testid="settings-tab-diagnostics"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                subTab === 'diagnostics'
                  ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Diagnostics</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('about')}
            data-testid="settings-tab-about"
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'about'
                ? 'bg-sky-500/20 border border-sky-400/50 text-sky-200'
                : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>About</span>
          </button>
        </div>
      </div>

      {subTab === 'local_runtime' ? (
        <LocalRuntimeModal
          isOpen={true}
          embedded={true}
          isLocalEngineEnabled={selectedProvider === 'ollama'}
          onToggleLocalEngine={(enabled) => {
            if (!onSelectProvider) return;
            onSelectProvider(enabled ? 'ollama' : geminiConfigured ? 'gemini' : 'mock_simulated');
          }}
          onClose={onClose}
          onEndpointUpdated={onEndpointUpdated}
        />
      ) : subTab === 'appearance' ? (
        <AppearancePanel
          preferences={appearancePreferences}
          onUpdatePreferences={(next) => onUpdateAppearancePreferences?.(next)}
          companionName={companionName}
          persona={persona}
          onTogglePersona={() => onTogglePersona?.()}
          onOpenCompanionModal={() => onOpenCompanionModal?.()}
          userId={user?.id}
        />
      ) : subTab === 'diagnostics' && developerMode ? (
        <div
          className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5"
          data-testid="settings-diagnostics-panel"
        >
          <section className="revion-glass-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-display font-bold text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-amber-400" />
                  <span>System Diagnostics &amp; Readiness</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Live snapshot from <code className="text-cyan-300">/api/readiness</code>,{' '}
                  <code className="text-cyan-300">/api/health</code>, and{' '}
                  <code className="text-cyan-300">/api/providers</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDiagnostics()}
                disabled={isLoadingDiagnostics}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-mono text-cyan-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDiagnostics ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {/* Health & Engine Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-black/45 border border-white/10 space-y-1">
                <div className="text-[10px] font-mono text-slate-400 uppercase">Platform Health</div>
                <div className="font-semibold text-emerald-300">
                  {health?.status ? health.status.toUpperCase() : isLoadingDiagnostics ? 'CHECKING...' : 'UNKNOWN'}
                </div>
                <div className="text-[11px] text-slate-400">
                  Version {health?.version || '—'} · Storage {readiness?.databaseEngine?.toUpperCase() || '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-black/45 border border-white/10 space-y-1">
                <div className="text-[10px] font-mono text-slate-400 uppercase">Durable Database</div>
                <div className="font-semibold text-cyan-200">
                  {readiness?.durableDatabaseConfigured ? 'SQLITE ACTIVE' : 'IN-MEMORY / UNCONFIGURED'}
                </div>
                <div className="text-[11px] text-slate-400">
                  Generated {readiness?.generatedAt ? new Date(readiness.generatedAt).toLocaleTimeString() : '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-black/45 border border-white/10 space-y-1">
                <div className="text-[10px] font-mono text-slate-400 uppercase">Providers Reported</div>
                <div className="font-semibold text-violet-200">
                  {providers.length} engine profile(s)
                </div>
                <div className="text-[11px] text-slate-400">
                  Cloud: {geminiConfigured ? 'Ready' : 'Fallback'} · Local: {isLocalConnected ? 'Ready' : 'Standby'}
                </div>
              </div>
            </div>

            {/* Readiness Summary Counts */}
            {readiness?.summaryCounts && (
              <div className="flex flex-wrap gap-2">
                {Object.entries(readiness.summaryCounts).map(([status, count]) => (
                  <span
                    key={status}
                    className={`text-[10px] font-mono px-2.5 py-1 rounded-lg border ${
                      status === 'IMPLEMENTED AND VERIFIED'
                        ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                        : status === 'SIMULATED'
                        ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                        : 'bg-white/5 border-white/10 text-slate-300'
                    }`}
                  >
                    {status}: {count}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Capability Readiness Entries */}
          <section className="revion-glass-card p-4 sm:p-5 space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Subsystem Readiness Matrix ({readiness?.entries?.length || 0})
            </h3>
            {isLoadingDiagnostics && !readiness ? (
              <div className="py-8 text-center text-xs font-mono text-slate-400">
                Loading readiness diagnostics...
              </div>
            ) : !readiness ? (
              <div className="py-6 text-center text-xs text-slate-400">
                Readiness report unavailable. Ensure the server is responding on /api/readiness.
              </div>
            ) : (
              <div className="space-y-2">
                {readiness.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3 rounded-xl bg-black/40 border border-white/5 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold text-slate-100">
                        {sanitizeUserFacingModelText(entry.name)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {sanitizeUserFacingModelText(entry.description)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {entry.category} · {entry.persistence} · Survives restart: {entry.survivesServerRestart ? 'Yes' : 'No'}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                        entry.readinessStatus === 'IMPLEMENTED AND VERIFIED'
                          ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                          : entry.readinessStatus === 'SIMULATED'
                          ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                          : 'bg-slate-800/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {entry.readinessStatus}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Engine Profiles (/api/providers) */}
          <section className="revion-glass-card p-4 sm:p-5 space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Configured Engine Profiles ({providers.length})
            </h3>
            {providers.length === 0 ? (
              <p className="text-xs text-slate-400">No provider profiles returned from /api/providers.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl bg-black/40 border border-white/10 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {formatRavionProviderLabel(p.id)}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                        {sanitizeUserFacingModelText(String(p.status || 'STANDBY'))}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Mode: {sanitizeUserFacingModelText(String(p.executionMode || p.type))} · Route:{' '}
                      {sanitizeUserFacingModelText(p.defaultModel || 'auto')}
                      {p.isSimulated ? ' · Demo Fallback' : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Persistence Durability Inventory */}
          {readiness?.persistenceInventory && readiness.persistenceInventory.length > 0 && (
            <section className="revion-glass-card p-4 sm:p-5 space-y-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Persistence Durability Inventory ({readiness.persistenceInventory.length})
              </h3>
              <div className="space-y-2">
                {readiness.persistenceInventory.map((item) => (
                  <div
                    key={item.subsystem}
                    className="p-2.5 rounded-lg bg-black/35 border border-white/5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-200">
                        {sanitizeUserFacingModelText(item.subsystem)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {sanitizeUserFacingModelText(item.notes)}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-400/30 text-cyan-200 shrink-0">
                      {item.storageMechanism}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : subTab === 'about' ? (
        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
          <section className="revion-glass-card p-5 sm:p-6 max-w-2xl space-y-4">
            <div className="pb-4 border-b border-white/10">
              <RavionLogo size="sm" showWordmark={true} showSubtitle={true} />
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
              <h2 className="text-base font-display font-bold text-white">
                Sovereign Local-First AI Operating Interface
              </h2>
              <p>
                RAVION pairs private-first execution with adaptive dual-persona companions —{' '}
                <strong className="text-cyan-300">RIVO</strong> and{' '}
                <strong className="text-violet-300">RIVA</strong> — featuring unified multimodal creation in Chat, synced conversation history, automated workflows, and real-time voice.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="p-3.5 rounded-xl bg-black/45 border border-cyan-500/20">
                  <div className="flex items-center gap-1.5 text-cyan-300 font-mono text-[10px] uppercase">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Companion</span>
                  </div>
                  <div className="font-bold text-white mt-1">{companionName}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-black/45 border border-cyan-500/20">
                  <div className="flex items-center gap-1.5 text-emerald-300 font-mono text-[10px] uppercase">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>Engine</span>
                  </div>
                  <div className="font-bold text-white mt-1 uppercase">
                    {selectedProvider === 'gemini'
                      ? 'RAVION Cloud'
                      : selectedProvider === 'ollama'
                      ? 'RAVION Local'
                      : 'RAVION Demo'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-black/45 border border-cyan-500/20">
                  <div className="flex items-center gap-1.5 text-violet-300 font-mono text-[10px] uppercase">
                    <Database className="w-3.5 h-3.5" />
                    <span>Storage</span>
                  </div>
                  <div className="font-bold text-white mt-1 truncate">
                    {storagePersistence ? 'Local + Cloud Sync' : 'Local Storage'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2 text-[11px] font-mono text-cyan-200/80">
                <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>Verified session auth • Opt-in camera, mic &amp; location</span>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-3.5 pr-0.5">
          {actionStatus && (
            <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-400/35 text-xs text-cyan-100 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>{actionStatus}</span>
            </div>
          )}

          {/* 1. Account & Profile Card */}
          <section className="revion-glass-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <User className="w-4 h-4 text-cyan-400" />
                <span>Account &amp; Profile</span>
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-md text-[10px] font-mono border flex items-center gap-1 ${
                  emailVerified
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                {emailVerified ? 'EMAIL VERIFIED' : 'VERIFICATION PENDING'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-black/45 border border-white/10">
                <div className="text-[10px] font-mono uppercase text-slate-400">Email</div>
                <div className="text-slate-100 font-semibold mt-1 truncate">
                  {firebaseUser?.email || user?.email || 'Not signed in'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-black/45 border border-white/10">
                <div className="text-[10px] font-mono uppercase text-slate-400">Username</div>
                <div className="text-cyan-300 font-mono font-semibold mt-1 truncate">
                  @{user?.username || 'operator'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-black/45 border border-white/10">
                <div className="text-[10px] font-mono uppercase text-slate-400">Display Name</div>
                <div className="text-slate-100 font-semibold mt-1 truncate">
                  {user?.displayName || firebaseUser?.displayName || 'Operator'}
                </div>
              </div>
            </div>
          </section>

          {/* 2. Active RAVION Engines */}
          <section className="revion-glass-card p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <Cloud className="w-4 h-4 text-cyan-400" />
                <span>RAVION Engines</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {/* RAVION Cloud Engine */}
              <div
                className={`p-3.5 rounded-xl border space-y-2 ${
                  selectedProvider === 'gemini'
                    ? 'bg-cyan-950/25 border-cyan-400/50'
                    : 'bg-black/45 border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                    RAVION Cloud Engine
                  </span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      geminiConfigured
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                    }`}
                  >
                    {geminiConfigured ? 'READY' : 'STANDBY'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Primary engine for Chat, Live Voice ({companionName}), Audio Transcription, and Web Search.
                </p>
                {onSelectProvider && (
                  <button
                    type="button"
                    onClick={() => onSelectProvider('gemini')}
                    className={`w-full py-1.5 rounded-lg text-[11px] font-mono border cursor-pointer ${
                      selectedProvider === 'gemini'
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100 font-bold'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    {selectedProvider === 'gemini' ? 'Active Primary Engine' : 'Use RAVION Cloud'}
                  </button>
                )}
              </div>

              {/* RAVION High-Speed Visual Engine */}
              <div className="p-3.5 rounded-xl bg-black/45 border border-violet-400/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">RAVION High-Speed Engine</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      cfConfigured
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : 'bg-white/5 border-white/15 text-slate-300'
                    }`}
                  >
                    {cfConfigured ? 'READY' : 'OPTIONAL'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Automatic backup engine for <strong>RAVION Vision</strong> image generation and editing.
                </p>
              </div>

              {/* RAVION Local Engine */}
              <div
                className={`p-3.5 rounded-xl border space-y-2 ${
                  selectedProvider === 'ollama'
                    ? 'bg-emerald-950/25 border-emerald-400/50'
                    : 'bg-black/45 border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">RAVION Local Engine</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      isLocalConnected
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : 'bg-white/5 border-white/15 text-slate-300'
                    }`}
                  >
                    {isLocalConnected ? 'CONNECTED' : 'STANDBY'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Optional private inference running on your own hardware endpoint.
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab('local_runtime')}
                  className="w-full py-1.5 rounded-lg text-[11px] font-mono bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                >
                  Configure Local Engine →
                </button>
              </div>
            </div>
          </section>

          {/* 3. Local Memory & Storage Controls */}
          <section className="revion-glass-card p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-violet-400" />
                <span>Local Memory &amp; Storage Controls</span>
              </h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-violet-200">
                Local + Cloud Sync
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Your conversations, Media Vault items, and automations are saved locally and synced to your verified account.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  title="Download an atomic SQLite snapshot (Admin only)"
                  className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-semibold text-cyan-100 flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Backup</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleClearLocalCache}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-rose-500/15 border border-white/15 hover:border-rose-400/40 text-xs font-semibold text-slate-200 hover:text-rose-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Local Cache</span>
              </button>

              <button
                type="button"
                onClick={onOpenMemoryModal}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-violet-500/15 border border-white/15 hover:border-violet-400/40 text-xs font-semibold text-slate-200 hover:text-violet-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Saved Memory</span>
              </button>
            </div>
          </section>

          {/* 3.5 Privacy & Account Data Controls */}
          <section
            data-testid="settings-privacy-controls"
            className="revion-glass-card p-4 sm:p-5 space-y-3 border border-rose-500/15"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <Lock className="w-4 h-4 text-cyan-300" />
                <span>Privacy &amp; Account Data Controls</span>
              </h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-400/30 text-cyan-200">
                Verified Owner Only
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Export your saved RAVION data as sanitized JSON, clear all conversation history, or permanently erase your account data (which also revokes Desktop Companion pairing tokens).
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                data-testid="privacy-export-btn"
                disabled={isPrivacyBusy || !isOnline}
                onClick={() => void handleExportMyData()}
                className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-45 border border-cyan-400/40 text-xs font-semibold text-cyan-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export My Data (JSON)</span>
              </button>

              <button
                type="button"
                data-testid="privacy-clear-history-btn"
                disabled={isPrivacyBusy || !isOnline}
                onClick={() => setShowClearHistoryConfirm(true)}
                className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-45 border border-amber-400/35 text-xs font-semibold text-amber-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Chat History</span>
              </button>

              <button
                type="button"
                data-testid="privacy-delete-account-btn"
                disabled={isPrivacyBusy || !isOnline}
                onClick={() => {
                  setDeleteConfirmInput('');
                  setShowDeleteAccountConfirm(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-45 border border-rose-400/40 text-xs font-semibold text-rose-200 flex items-center gap-1.5 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Delete Account Data</span>
              </button>
            </div>
          </section>

          {showClearHistoryConfirm && (
            <div
              role="dialog"
              aria-modal="true"
              data-testid="privacy-clear-history-modal"
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            >
              <div className="w-full max-w-md rounded-2xl bg-[#0B1120] border border-amber-400/40 p-5 space-y-3 shadow-2xl">
                <h4 className="text-sm font-display font-bold text-white flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-amber-300" />
                  <span>Clear all chat history?</span>
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed">
                  This permanently deletes all conversation threads and messages saved for your account on this server. Your notes, Media Vault metadata, and settings remain intact.
                </p>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowClearHistoryConfirm(false)}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="privacy-clear-history-confirm-btn"
                    disabled={isPrivacyBusy || !isOnline}
                    onClick={() => void handleConfirmClearChatHistory()}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs font-semibold text-slate-950 cursor-pointer"
                  >
                    {isPrivacyBusy ? 'Clearing...' : 'Clear History'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showDeleteAccountConfirm && (
            <div
              role="dialog"
              aria-modal="true"
              data-testid="privacy-delete-account-modal"
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            >
              <div className="w-full max-w-md rounded-2xl bg-[#0B1120] border border-rose-500/45 p-5 space-y-3 shadow-2xl">
                <h4 className="text-sm font-display font-bold text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  <span>Permanently delete account data?</span>
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed">
                  This erases your conversations, Media Vault metadata, automations, audit logs, and sessions from this server and revokes any paired Desktop Companion tokens. Type{' '}
                  <strong className="text-rose-200 font-mono">DELETE MY ACCOUNT DATA</strong> to confirm.
                </p>
                <input
                  type="text"
                  value={deleteConfirmInput}
                  onChange={(e) => setDeleteConfirmInput(e.target.value)}
                  data-testid="privacy-delete-confirm-input"
                  placeholder="DELETE MY ACCOUNT DATA"
                  className="w-full px-3 py-2 rounded-xl bg-black/60 border border-white/15 focus:border-rose-400 text-xs font-mono text-white focus:outline-none"
                />
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteAccountConfirm(false);
                      setDeleteConfirmInput('');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="privacy-delete-account-confirm-btn"
                    disabled={
                      isPrivacyBusy ||
                      !isOnline ||
                      deleteConfirmInput.trim().toUpperCase() !== 'DELETE MY ACCOUNT DATA'
                    }
                    onClick={() => void handleConfirmDeleteAccountData()}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                  >
                    {isPrivacyBusy ? 'Deleting...' : 'Permanently Delete'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 4. Optional Advanced & Developer Controls */}
          <section className="revion-glass-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <Wrench className="w-4 h-4 text-cyan-400" />
                <span>Developer Controls</span>
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Optional toggle to show Governed Agent Studio, MCP Tool Inspector, and System Diagnostics (<code className="text-cyan-300">/api/readiness</code>).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {developerMode && (
                <button
                  type="button"
                  onClick={() => setSubTab('diagnostics')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 flex items-center gap-1.5 cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Open Diagnostics</span>
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={developerMode}
                data-testid="settings-developer-mode-toggle"
                onClick={handleToggleDeveloperMode}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                  developerMode
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100'
                    : 'bg-white/5 border-white/15 text-slate-300 hover:text-white'
                }`}
              >
                {developerMode ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
