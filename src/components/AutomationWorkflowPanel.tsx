/**
 * RAVION Prompt Automation Workflows Panel
 *
 * Provides full CRUD for scheduled & saved prompt workflows:
 * - Create workflow (name, prompt, schedule: Manual / Hourly / Daily / Weekly)
 * - Run Now (executes through authenticated /api/automations/:id/run and displays output)
 * - Toggle Active / Paused
 * - Delete workflow
 * - Optionally send workflow output directly into active Chat session
 * Persisted in SQLite via authenticated /api/automations endpoints.
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Play,
  Plus,
  Trash2,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Power,
  MessageSquare,
  Sparkles,
  Bot,
  Wrench,
  Monitor,
  Link2,
} from 'lucide-react';
import {
  intelligenceClient,
  ClientAutomationWorkflow,
} from '../services/intelligenceClient.ts';
import { ProviderId } from '../packages/providers/types.ts';
import { AgentWorkspaceModal } from './AgentWorkspaceModal.tsx';
import { McpInspectorPanel } from './McpInspectorPanel.tsx';
import { DesktopCompanionPanel } from './DesktopCompanionPanel.tsx';
import { WorkflowChainBuilder } from './WorkflowChainBuilder.tsx';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import {
  formatRavionModelBadge,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';
import {
  loadDeveloperMode,
  saveDeveloperMode,
  subscribeDeveloperMode,
} from '../shared/developerMode.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { getOfflineActionGuardMessage } from '../packages/pwa/offlinePolicy.ts';

export interface AutomationWorkflowPanelProps {
  selectedProvider: ProviderId;
  onSendToChat?: (prompt: string) => void;
  onClose?: () => void;
}

const SCHEDULE_LABELS: Record<ClientAutomationWorkflow['schedule'], string> = {
  manual: 'Manual Trigger',
  hourly: 'Every Hour',
  daily: 'Daily Digest',
  weekly: 'Weekly Brief',
};

interface WorkflowRunOutputEntry {
  outputText: string;
  engineLabel: string;
  ranAt: number;
}

export const AutomationWorkflowPanel: React.FC<AutomationWorkflowPanelProps> = ({
  selectedProvider,
  onSendToChat,
  onClose,
}) => {
  const {
    firebaseUser,
    refreshCloudAutomations,
    syncAutomation,
    removeCloudAutomation,
    addNote,
  } = useFirebase();
  const { isOnline } = usePWAInstall();
  const isCloudVerified = Boolean(firebaseUser?.emailVerified);
  const devUserId = firebaseUser?.uid;

  const [developerMode, setDeveloperMode] = useState<boolean>(() => loadDeveloperMode(devUserId));
  const [subTab, setSubTab] = useState<'workflows' | 'agents' | 'mcp' | 'desktop'>('workflows');
  const [workflowMode, setWorkflowMode] = useState<'single' | 'chain'>('single');

  useEffect(() => {
    setDeveloperMode(loadDeveloperMode(devUserId));
    return subscribeDeveloperMode(devUserId, (enabled) => {
      setDeveloperMode(enabled);
      if (!enabled) {
        setSubTab('workflows');
      }
    });
  }, [devUserId]);

  const handleToggleDeveloperMode = () => {
    const next = !developerMode;
    saveDeveloperMode(next, devUserId);
    setDeveloperMode(next);
    if (!next) {
      setSubTab('workflows');
    }
  };
  const [workflows, setWorkflows] = useState<ClientAutomationWorkflow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [name, setName] = useState<string>('');
  const [prompt, setPrompt] = useState<string>('');
  const [schedule, setSchedule] = useState<ClientAutomationWorkflow['schedule']>('daily');
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [runOutputsById, setRunOutputsById] = useState<Record<string, WorkflowRunOutputEntry>>({});
  const [runErrorsById, setRunErrorsById] = useState<Record<string, string>>({});

  const loadWorkflows = useCallback(async () => {
    setIsLoading(true);
    const [localList, cloudList] = await Promise.all([
      intelligenceClient.listAutomations(),
      isCloudVerified ? refreshCloudAutomations() : Promise.resolve([]),
    ]);

    const mergedById = new Map<string, ClientAutomationWorkflow>();
    for (const wf of localList) {
      mergedById.set(wf.id, wf);
    }

    // Rehydrate any Firestore-saved automations missing from local SQLite (e.g., after Cloud Run restart)
    if (isCloudVerified && cloudList.length > 0) {
      for (const cloudWf of cloudList) {
        const wfId = cloudWf.automationId || cloudWf.id;
        if (mergedById.has(wfId)) continue;
        const restored = await intelligenceClient.createAutomation({
          id: wfId,
          name: cloudWf.name,
          prompt: cloudWf.prompt,
          schedule: cloudWf.schedule,
          enabled: cloudWf.enabled,
          runCount: cloudWf.runCount,
          lastRunAt: cloudWf.lastRunAtMs,
          lastResultPreview: cloudWf.lastResultPreview,
        });
        if (restored.automation) {
          mergedById.set(restored.automation.id, restored.automation);
        } else {
          mergedById.set(wfId, {
            id: wfId,
            userId: firebaseUser?.uid || 'cloud_user',
            tenantId: 'default_tenant',
            workspaceId: 'ravion_main',
            name: cloudWf.name,
            prompt: cloudWf.prompt,
            schedule: cloudWf.schedule,
            enabled: cloudWf.enabled,
            runCount: cloudWf.runCount ?? 0,
            lastRunAt: cloudWf.lastRunAtMs,
            lastResultPreview: cloudWf.lastResultPreview,
            createdAt: Date.now(),
            updatedAt: cloudWf.lastRunAtMs || Date.now(),
          });
        }
      }
    }

    // Backfill any local SQLite workflows missing from Firestore
    if (isCloudVerified && localList.length > 0) {
      const cloudIds = new Set(cloudList.map((c) => c.automationId || c.id));
      for (const localWf of localList) {
        if (!cloudIds.has(localWf.id)) {
          void syncAutomation(localWf);
        }
      }
    }

    const sorted = Array.from(mergedById.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    setWorkflows(sorted);
    setIsLoading(false);
  }, [isCloudVerified, refreshCloudAutomations, syncAutomation]);

  useEffect(() => {
    void loadWorkflows();
  }, [loadWorkflows]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!name.trim() || !prompt.trim()) {
      setFeedback({ type: 'error', message: 'Enter both a workflow name and a prompt.' });
      return;
    }

    setIsCreating(true);
    const res = await intelligenceClient.createAutomation({
      name: name.trim(),
      prompt: prompt.trim(),
      schedule,
      enabled: true,
    });
    setIsCreating(false);

    if (res.automation) {
      const created = res.automation;
      setWorkflows((prev) => [created, ...prev]);
      setName('');
      setPrompt('');
      if (isCloudVerified) {
        void syncAutomation(created);
      }
      setFeedback({
        type: 'success',
        message: isCloudVerified
          ? `Saved workflow "${created.name}" to SQLite & Firestore.`
          : `Saved workflow "${created.name}" to SQLite.`,
      });
    } else {
      setFeedback({ type: 'error', message: res.error || 'Could not create workflow.' });
    }
  };

  const handleToggleEnabled = async (wf: ClientAutomationWorkflow) => {
    setFeedback(null);
    const res = await intelligenceClient.updateAutomation(wf.id, { enabled: !wf.enabled });
    if (res.automation) {
      const updated = res.automation;
      setWorkflows((prev) => prev.map((item) => (item.id === wf.id ? updated : item)));
      if (isCloudVerified) {
        void syncAutomation(updated);
      }
    } else {
      setFeedback({ type: 'error', message: res.error || 'Failed to update workflow status.' });
    }
  };

  const handleDelete = async (wf: ClientAutomationWorkflow) => {
    setFeedback(null);
    const ok = await intelligenceClient.deleteAutomation(wf.id);
    if (isCloudVerified) {
      void removeCloudAutomation(wf.id);
    }
    if (ok) {
      setWorkflows((prev) => prev.filter((item) => item.id !== wf.id));
      setFeedback({ type: 'success', message: `Deleted workflow "${wf.name}".` });
    } else {
      setFeedback({ type: 'error', message: 'Failed to delete workflow.' });
    }
  };

  const handleRunNow = async (wf: ClientAutomationWorkflow) => {
    setFeedback(null);
    setRunningId(wf.id);
    setRunErrorsById((prev) => {
      if (!prev[wf.id]) return prev;
      const next = { ...prev };
      delete next[wf.id];
      return next;
    });

    const res = await intelligenceClient.runAutomation(wf.id, selectedProvider);
    setRunningId(null);

    if (res.automation) {
      const updated = res.automation;
      setWorkflows((prev) => prev.map((item) => (item.id === wf.id ? updated : item)));
      if (isCloudVerified) {
        void syncAutomation(updated);
      }
    }

    if (res.success && res.outputText) {
      const engineLabel = formatRavionModelBadge(res.model, res.providerId);
      setRunOutputsById((prev) => ({
        ...prev,
        [wf.id]: {
          outputText: res.outputText!,
          engineLabel,
          ranAt: Date.now(),
        },
      }));
      setFeedback({
        type: 'success',
        message: `Executed "${wf.name}" (${engineLabel}).`,
      });
    } else {
      const cleanError =
        sanitizeUserFacingModelText(res.error) ||
        `RAVION Cloud could not complete "${wf.name}" right now. Please retry.`;
      setRunErrorsById((prev) => ({
        ...prev,
        [wf.id]: cleanError,
      }));
      setFeedback({
        type: 'error',
        message: cleanError,
      });
    }
  };

  const presetTemplates = [
    {
      name: 'Morning AI Briefing',
      schedule: 'daily' as const,
      prompt: 'Give me a concise 3-bullet executive briefing of top priorities, focus principles, and one productivity challenge for today.',
    },
    {
      name: 'Code Review Checklist',
      schedule: 'manual' as const,
      prompt: 'Generate a compact pre-deploy security, TypeScript safety, and performance checklist for a React + Express app.',
    },
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Mode Switcher: Saved Prompt Workflows (default) + optional Developer Tools */}
      <div className="revion-glass-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('workflows')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'workflows'
                ? 'bg-cyan-500/20 border border-cyan-400/50 text-cyan-200'
                : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Saved Prompt Workflows ({workflows.length})</span>
          </button>
          {developerMode && (
            <>
              <button
                type="button"
                onClick={() => setSubTab('agents')}
                data-testid="automation-tab-agents"
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  subTab === 'agents'
                    ? 'bg-violet-500/20 border border-violet-400/50 text-violet-200'
                    : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Governed Agent Studio</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('mcp')}
                data-testid="automation-tab-mcp"
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  subTab === 'mcp'
                    ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>MCP Inspector</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('desktop')}
                data-testid="automation-tab-desktop"
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  subTab === 'desktop'
                    ? 'bg-sky-500/20 border border-sky-400/50 text-sky-200'
                    : 'bg-white/5 border border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Desktop Control</span>
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleToggleDeveloperMode}
            data-testid="automation-developer-toggle"
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
              developerMode
                ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200'
                : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
            }`}
            title="Show or hide Governed Agent Studio and MCP Inspector"
          >
            {developerMode ? 'Hide Developer Tools' : 'Developer Tools'}
          </button>

          <button
            type="button"
            onClick={() => void loadWorkflows()}
            className="text-xs font-mono text-cyan-300 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {developerMode && subTab === 'agents' ? (
        <AgentWorkspaceModal
          isOpen={true}
          embedded={true}
          onClose={() => onClose?.()}
          onSendToChat={onSendToChat}
          onSaveToNote={
            isCloudVerified
              ? async (notePayload) => Boolean(await addNote(notePayload))
              : undefined
          }
        />
      ) : developerMode && subTab === 'mcp' ? (
        <McpInspectorPanel />
      ) : developerMode && subTab === 'desktop' ? (
        <DesktopCompanionPanel />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
          {/* Single vs Chained Workflow Switcher */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="workflow-mode-single"
              onClick={() => setWorkflowMode('single')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                workflowMode === 'single'
                  ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              Single Workflow
            </button>
            <button
              type="button"
              data-testid="workflow-mode-chain"
              onClick={() => setWorkflowMode('chain')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                workflowMode === 'chain'
                  ? 'bg-violet-500/20 border-violet-400/45 text-violet-200'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <Link2 className="w-3 h-3" />
              <span>Chained Workflow (2–4 Steps)</span>
            </button>
          </div>

          {workflowMode === 'chain' ? (
            <WorkflowChainBuilder
              selectedProvider={selectedProvider}
              isCloudVerified={isCloudVerified}
              onAutomationCreated={(created) =>
                setWorkflows((prev) => [created, ...prev.filter((w) => w.id !== created.id)])
              }
              onSendToChat={onSendToChat}
            />
          ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 flex-1 min-h-0">
          {/* Left: Create New Workflow Form */}
          <section className="lg:col-span-5 revion-glass-card p-4 sm:p-5 flex flex-col gap-3.5 h-fit">
            <div>
              <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" />
                <span>Create Saved Prompt Workflow</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Active Hourly, Daily, and Weekly workflows are checked automatically on a 60s
                server interval (deduplicated once per UTC window) alongside manual Run Now.
              </p>
              <p className="text-[11px] text-amber-200/85 mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/25 border border-amber-400/25 leading-relaxed">
                Serverless note: scheduled ticks run only while the server process is awake.
                Stateless/serverless restarts or sleeping instances will not fire schedules until
                awake (use <strong className="text-amber-100">Run Now</strong> anytime).
              </p>
            </div>

            {/* Quick Template Chips */}
            <div className="flex flex-wrap gap-1.5">
              {presetTemplates.map((tpl) => (
                <button
                  key={tpl.name}
                  type="button"
                  onClick={() => {
                    setName(tpl.name);
                    setPrompt(tpl.prompt);
                    setSchedule(tpl.schedule);
                  }}
                  className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-cyan-500/15 border border-white/10 hover:border-cyan-400/40 text-[11px] text-slate-300 hover:text-cyan-200 cursor-pointer transition-colors"
                >
                  + {tpl.name}
                </button>
              ))}
            </div>

            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-300 mb-1">
                  Workflow Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  placeholder="e.g., Daily Research Digest"
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-300 mb-1">
                  Cadence / Schedule
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(['manual', 'hourly', 'daily', 'weekly'] as const).map((sched) => (
                    <button
                      key={sched}
                      type="button"
                      onClick={() => setSchedule(sched)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-mono capitalize border transition-all cursor-pointer ${
                        schedule === sched
                          ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                          : 'bg-black/40 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {sched}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-slate-300 mb-1">
                  Prompt Instruction
                </label>
                <textarea
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  maxLength={4000}
                  placeholder="Describe what RAVION should generate or analyze when this workflow runs..."
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              {feedback && (
                <div
                  role="status"
                  className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  )}
                  <span className="break-words">{feedback.message}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isCreating || !name.trim() || !prompt.trim()}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-500 to-violet-500 hover:from-cyan-300 hover:to-violet-400 disabled:opacity-50 text-slate-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>{isCreating ? 'Saving Workflow...' : 'Save Automation Workflow'}</span>
              </button>
            </form>
          </section>

          {/* Right: Saved Workflows List & Inline Card Outputs */}
          <section className="lg:col-span-7 flex flex-col gap-3.5 min-w-0">
            <div className="revion-glass-card p-4 sm:p-5 space-y-3 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-display font-bold text-white">
                  Active &amp; Saved Automations
                </h3>
                <span className="text-[11px] font-mono text-slate-400">
                  {isCloudVerified ? 'SQLite + Firestore Synced' : 'SQLite Durable • User Scoped'}
                </span>
              </div>

              {isLoading ? (
                <div className="py-10 text-center text-xs font-mono text-slate-400">
                  Loading workflows...
                </div>
              ) : workflows.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-xl bg-black/35 border border-dashed border-white/10 space-y-1.5">
                  <Clock className="w-6 h-6 text-cyan-400/70 mx-auto" />
                  <p className="text-xs font-semibold text-slate-200">
                    No saved prompt workflows yet
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Create a workflow on the left or click a template chip to get started.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {workflows.map((wf) => {
                    const isRunning = runningId === wf.id;
                    return (
                      <div
                        key={wf.id}
                        className={`p-3.5 rounded-xl border transition-all space-y-2.5 ${
                          wf.enabled
                            ? 'bg-black/45 border-cyan-500/25'
                            : 'bg-black/25 border-white/10 opacity-75'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-white truncate">
                                {wf.name}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-mono text-cyan-200">
                                {SCHEDULE_LABELS[wf.schedule]}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-mono border ${
                                  wf.enabled
                                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                                    : 'bg-slate-500/15 border-slate-500/30 text-slate-400'
                                }`}
                              >
                                {wf.enabled ? 'ACTIVE' : 'PAUSED'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-300 mt-1 line-clamp-2 break-words">
                              {wf.prompt}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isRunning || !isOnline}
                              onClick={() => void handleRunNow(wf)}
                              className="px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-cyan-100 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                              title={!isOnline ? getOfflineActionGuardMessage('workflow') : 'Run workflow now'}
                            >
                              {isRunning ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              <span>{!isOnline ? 'Offline' : isRunning ? 'Running...' : 'Run Now'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleToggleEnabled(wf)}
                              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                                wf.enabled
                                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/25'
                                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                              }`}
                              title={wf.enabled ? 'Pause workflow' : 'Activate workflow'}
                              aria-label={wf.enabled ? 'Pause workflow' : 'Activate workflow'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDelete(wf)}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                              title="Delete workflow"
                              aria-label="Delete workflow"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pt-1.5 border-t border-white/5">
                          <span>
                            Runs: <strong className="text-slate-200">{wf.runCount}</strong>
                          </span>
                          <span>
                            {wf.lastRunAt
                              ? `Last run ${new Date(wf.lastRunAt).toLocaleString()}`
                              : 'Never executed'}
                          </span>
                        </div>

                        {(() => {
                          const liveOutput = runOutputsById[wf.id];
                          const liveError = runErrorsById[wf.id];
                          const previewRaw = wf.lastResultPreview?.trim() || '';
                          const isPreviewFailure = /^run failed:/i.test(previewRaw);
                          const sanitizedPreview = previewRaw
                            ? sanitizeUserFacingModelText(previewRaw.replace(/^run failed:\s*/i, ''))
                            : '';

                          if (liveError || (isPreviewFailure && !liveOutput)) {
                            const errDisplay =
                              liveError ||
                              sanitizedPreview ||
                              'RAVION Cloud could not complete this workflow run. Please retry.';
                            return (
                              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-400/30 text-[11px] text-rose-200 flex items-start gap-2">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                                <span className="break-words leading-relaxed">{errDisplay}</span>
                              </div>
                            );
                          }

                          const outputText = liveOutput?.outputText || (!isPreviewFailure ? sanitizedPreview : '');
                          if (!outputText) return null;

                          return (
                            <div className="p-3 rounded-xl bg-black/45 border border-cyan-400/25 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                                  {liveOutput
                                    ? `Latest Output • ${liveOutput.engineLabel}`
                                    : 'Saved Output Preview'}
                                </span>
                                {onSendToChat && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSendToChat(
                                        `Continue working on the output from automation "${wf.name}":\n\n${outputText}`
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-[11px] font-medium text-cyan-100 flex items-center gap-1.5 cursor-pointer transition-colors"
                                  >
                                    <MessageSquare className="w-3 h-3" />
                                    <span>Open in Chat</span>
                                  </button>
                                )}
                              </div>
                              <div className="text-xs text-slate-200 whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed break-words">
                                {outputText}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
          )}
        </div>
      )}
    </div>
  );
};
