/**
 * RAVION Agent Workspace — Governed Task Orchestration & Plan Inspector
 * 
 * Strict Invariants:
 * 1. Displays only observable activity; zero raw model chain-of-thought tokens.
 * 2. Clearly distinguishes simulated/emulated from real runtime state.
 * 3. Supports plan inspection, capability permission review, approval gating (Approve/Deny),
 *    step monitoring, observable execution traces, reflection inspection, and cancellation.
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Bot,
  X,
  Play,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldAlert,
  ArrowRight,
  Database,
  Cpu,
  Layers,
  StopCircle,
  Eye,
  FileText,
  Search,
  Sparkles,
  RefreshCw,
  FileCheck,
  MessageSquare,
  BookmarkPlus,
} from 'lucide-react';
import { agentClient } from '../services/agentClient.ts';
import {
  AgentDefinition,
  AgentRun,
  ExecutionModeTag,
  PlanStep,
} from '../packages/agents/types.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import {
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';

interface AgentWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  embedded?: boolean;
  onSendToChat?: (prompt: string) => void;
  onSaveToNote?: (note: { title: string; content: string; tags?: string[] }) => Promise<boolean>;
}

const getExecutionModeMeta = (mode?: ExecutionModeTag, isSimulated?: boolean) => {
  const effective: ExecutionModeTag | undefined =
    mode || (isSimulated === true ? 'simulated' : isSimulated === false ? 'live' : undefined);
  switch (effective) {
    case 'live':
      return {
        label: 'LIVE',
        className: 'bg-emerald-950/75 text-emerald-300 border-emerald-500/40',
      };
    case 'fallback':
      return {
        label: 'FALLBACK',
        className: 'bg-amber-950/75 text-amber-300 border-amber-500/40',
      };
    case 'simulated':
      return {
        label: 'SIMULATED',
        className: 'bg-violet-950/75 text-violet-300 border-violet-500/40',
      };
    default:
      return null;
  }
};

const formatAgentOutputForShare = (run: AgentRun): { title: string; content: string } => {
  const rawTitle = `Agent Run: ${run.plan?.title || run.agentId}`.trim();
  const title = sanitizeUserFacingModelText(rawTitle).slice(0, 118) || 'RAVION Agent Output';

  const lines: string[] = [
    `Prompt: ${sanitizeUserFacingModelText(run.userPrompt)}`,
    `Status: ${run.status}`,
  ];

  if (run.reflection) {
    lines.push(`Outcome: ${run.reflection.overallOutcome}`);
    if (run.reflection.summary) {
      lines.push(`Summary: ${sanitizeUserFacingModelText(run.reflection.summary)}`);
    }
    if (run.reflection.observableArtifacts.length > 0) {
      lines.push('');
      lines.push('Artifacts:');
      for (const art of run.reflection.observableArtifacts) {
        const snippet = sanitizeUserFacingModelText(art.uriOrContent).slice(0, 260);
        lines.push(`- ${sanitizeUserFacingModelText(art.title)} (${art.type}): ${snippet}`);
      }
    }
  }

  const content = lines.join('\n').trim().slice(0, 1950);
  return { title, content };
};

export const AgentWorkspaceModal: React.FC<AgentWorkspaceModalProps> = ({
  isOpen,
  onClose,
  embedded = false,
  onSendToChat,
  onSaveToNote,
}) => {
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('agent_workspace_analyst');
  const [promptInput, setPromptInput] = useState<string>('Inspect workspace structure and audit security envelopes');
  const [activeRun, setActiveRun] = useState<AgentRun | null>(null);
  const [recentRuns, setRecentRuns] = useState<AgentRun[]>([]);
  const [activeTab, setActiveTab] = useState<'plan' | 'traces' | 'reflection' | 'history'>('plan');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [noteFeedback, setNoteFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isOpen && !embedded,
    onClose,
  });

  useEffect(() => {
    setNoteFeedback(null);
  }, [activeRun?.runId]);

  const loadRecentRuns = useCallback(() => {
    agentClient.listRuns().then((runs) => {
      setRecentRuns(runs);
      if (runs.length > 0) {
        setActiveRun((prev) => prev || runs[0]);
      }
    }).catch(() => {});
  }, []);

  // Load agents and recent runs when modal opens
  useEffect(() => {
    if (!isOpen) return;

    agentClient.listAgents().then((list) => {
      setAgents(list);
      if (list.length > 0) {
        setSelectedAgentId((prev) => prev || list[0].id);
      }
    });

    loadRecentRuns();
  }, [isOpen, loadRecentRuns]);

  // Subscribe to server-sent SSE stream for the active run (replaces client-only event bus)
  useEffect(() => {
    if (!isOpen || !activeRun?.runId) {
      setSseConnected(false);
      return;
    }

    const terminalStatuses = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
    if (terminalStatuses.has(activeRun.status)) {
      setSseConnected(false);
      return;
    }

    const unsubscribe = agentClient.subscribeToRunStream(activeRun.runId, {
      onOpen: () => setSseConnected(true),
      onSnapshot: (run) => {
        setActiveRun(run);
        if (terminalStatuses.has(run.status)) {
          setSseConnected(false);
          loadRecentRuns();
        }
      },
      onUpdate: ({ run }) => {
        if (run) {
          setActiveRun(run);
          setRecentRuns((prev) => {
            const exists = prev.some((r) => r.runId === run.runId);
            return exists ? prev.map((r) => (r.runId === run.runId ? run : r)) : [run, ...prev];
          });
          if (terminalStatuses.has(run.status)) {
            setSseConnected(false);
          }
        }
      },
      onError: () => setSseConnected(false),
    });

    return () => {
      setSseConnected(false);
      unsubscribe();
    };
  }, [isOpen, activeRun?.runId, activeRun?.status]);

  if (!isOpen) return null;

  const selectedAgent = agents.find((a) => a.id === selectedAgentId);

  const handleStartRun = async () => {
    if (!promptInput.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const run = await agentClient.createRun(selectedAgentId, promptInput.trim());
      setActiveRun(run);
      setActiveTab('plan');
      // Automatically trigger plan & execution
      const executed = await agentClient.executeRun(run.runId);
      setActiveRun(executed);
      loadRecentRuns();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (approvalId: string) => {
    if (!activeRun) return;
    setLoading(true);
    try {
      const updated = await agentClient.decideApproval(activeRun.runId, approvalId, 'APPROVE');
      setActiveRun(updated);
      loadRecentRuns();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDeny = async (approvalId: string) => {
    if (!activeRun) return;
    setLoading(true);
    try {
      const updated = await agentClient.decideApproval(activeRun.runId, approvalId, 'DENY', 'User rejected operation.');
      setActiveRun(updated);
      loadRecentRuns();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCancelRun = async () => {
    if (!activeRun) return;
    try {
      const updated = await agentClient.cancelRun(activeRun.runId);
      setActiveRun(updated);
      loadRecentRuns();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  // Helper badge color for step status
  const getStepStatusBadge = (status: PlanStep['executionStatus']) => {
    switch (status) {
      case 'COMPLETED':
        return 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40';
      case 'RUNNING':
        return 'bg-blue-950/70 text-blue-300 border-blue-500/40 animate-pulse';
      case 'AWAITING_APPROVAL':
        return 'bg-amber-950/70 text-amber-300 border-amber-500/40 animate-bounce';
      case 'FAILED':
        return 'bg-rose-950/70 text-rose-300 border-rose-500/40';
      case 'SKIPPED':
        return 'bg-slate-900/70 text-slate-400 border-slate-700/40';
      default:
        return 'bg-slate-900 text-slate-400 border-slate-800';
    }
  };

  return (
    <div
      className={
        embedded
          ? 'w-full flex-1 min-h-[70vh] flex flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/85 backdrop-blur-xl animate-in fade-in duration-200'
      }
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label="RAVION Agent Studio"
    >
      <div
        ref={dialogRef}
        tabIndex={embedded ? undefined : -1}
        className={
          embedded
            ? 'relative w-full flex-1 min-h-[70vh] bg-[#07090E]/95 border border-cyan-500/30 rounded-2xl shadow-xl flex flex-col overflow-hidden overflow-x-hidden text-slate-100 outline-none'
            : 'relative w-full max-w-[95vw] sm:max-w-5xl lg:max-w-6xl h-[92vh] max-h-[880px] bg-[#07090E] border border-cyan-500/30 rounded-2xl shadow-2xl flex flex-col overflow-hidden overflow-x-hidden text-slate-100 outline-none'
        }
      >
        
        {/* Top Header Bar */}
        <div className="min-h-14 px-3.5 sm:px-6 py-2.5 border-b border-cyan-500/20 bg-[#090C12] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-cyan-500/20 to-blue-600/30 border border-cyan-400/40 flex items-center justify-center shadow-inner shrink-0">
              <Bot className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h2 className="text-sm sm:text-base font-bold text-white tracking-wide truncate">
                  RAVION Agent Studio
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/60 text-cyan-300 border border-cyan-500/30 font-semibold whitespace-nowrap">
                  GOVERNED RUNTIME
                </span>
                <span className="hidden sm:inline text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950/40 text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                  {sseConnected ? 'LIVE SSE STREAM' : 'READY (LIVE + FALLBACK)'}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-400 font-mono truncate">
                PLAN → EXECUTE → OBSERVE → EVALUATE → REFLECT • Governed Runtime
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden lg:inline-flex text-[10px] font-mono px-2.5 py-1 rounded bg-slate-900 text-slate-400 border border-white/5 whitespace-nowrap">
              SQLite Run History • Per-User Isolation
            </span>
            <button
              onClick={onClose}
              aria-label="Close Agent Studio"
              className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Primary Content Split View */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
          
          {/* Left Panel: Agent Selection & Task Creation */}
          <div className="w-full md:w-80 max-h-[40vh] md:max-h-none border-b md:border-b-0 md:border-r border-white/10 bg-[#06080D]/70 p-3.5 sm:p-4 flex flex-col gap-3.5 sm:gap-4 overflow-y-auto overflow-x-hidden shrink-0">
            <div>
              <label className="text-xs font-mono text-slate-400 uppercase tracking-wider block mb-2">
                Governed Agent Archetype
              </label>
              <div className="space-y-2">
                {agents.map((agent) => (
                  <div
                    key={agent.id}
                    onClick={() => setSelectedAgentId(agent.id)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedAgentId === agent.id
                        ? 'bg-cyan-950/30 border-cyan-500/50 text-white shadow-sm'
                        : 'bg-black/30 border-white/5 text-slate-400 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">{agent.name}</span>
                      <span className="text-[10px] font-mono text-cyan-400">{agent.role}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                      {agent.description}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {agent.allowedCapabilities.slice(0, 3).map((cap) => (
                        <span
                          key={cap}
                          className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-white/5"
                        >
                          {cap.split('.').pop()}
                        </span>
                      ))}
                      {agent.allowedCapabilities.length > 3 && (
                        <span className="text-[9px] font-mono px-1 text-slate-500">
                          +{agent.allowedCapabilities.length - 3}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Presets */}
            <div>
              <label className="text-xs font-mono text-slate-400 uppercase tracking-wider block mb-1.5">
                Quick Task Templates
              </label>
              <div className="space-y-1.5">
                {[
                  {
                    agent: 'agent_workspace_analyst',
                    label: 'Workspace & Security Audit',
                    prompt: 'Inspect workspace files, read architecture specs, and audit security envelopes',
                  },
                  {
                    agent: 'agent_research_synthesizer',
                    label: 'Grounded Web Research',
                    prompt: 'Search real-time platform grounding sources and synthesize findings',
                  },
                  {
                    agent: 'agent_creative_director',
                    label: 'Generative Visual Pipeline',
                    prompt: 'Coordinate generative concept visual asset with verified prompt rules',
                  },
                ].map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setSelectedAgentId(preset.agent);
                      setPromptInput(preset.prompt);
                    }}
                    className="w-full text-left p-2 rounded-lg bg-black/40 hover:bg-white/5 border border-white/5 text-[11px] text-slate-300 hover:text-white transition-all flex items-center justify-between"
                  >
                    <span>{preset.label}</span>
                    <ArrowRight className="w-3 h-3 text-cyan-400" />
                  </button>
                ))}
              </div>
            </div>

            {/* Prompt Form */}
            <div className="flex-1 flex flex-col justify-end">
              <label className="text-xs font-mono text-slate-400 uppercase tracking-wider block mb-1.5">
                Task Specification
              </label>
              <textarea
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Describe task to coordinate..."
                rows={3}
                className="w-full p-2.5 rounded-xl bg-black/60 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-none font-mono"
              />

              <button
                type="button"
                onClick={handleStartRun}
                disabled={loading || !promptInput.trim()}
                className="mt-3 w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 text-white text-xs font-bold font-mono tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-cyan-900/30 transition-all cursor-pointer"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>ORCHESTRATING...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>PLAN & EXECUTE TASK</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Panel: Plan Visualizer, Traces, Approvals & Reflection */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#05070B]">
            
            {/* Run Sub-Navigation Bar */}
            <div className="px-3 sm:px-6 py-2 border-b border-white/10 bg-black/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto max-w-full no-scrollbar">
                {(['plan', 'traces', 'reflection', 'history'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg capitalize whitespace-nowrap shrink-0 transition-all ${
                      activeTab === tab
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab === 'plan' && 'Task Plan'}
                    {tab === 'traces' && `Execution Traces (${activeRun?.observations?.length || 0})`}
                    {tab === 'reflection' && 'Reflection & Artifacts'}
                    {tab === 'history' && `Past Runs (${recentRuns.length})`}
                  </button>
                ))}
              </div>

              {activeRun && (
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <div className="flex items-center gap-1.5 text-xs font-mono">
                    <span className="text-slate-400">STATUS:</span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        activeRun.status === 'COMPLETED'
                          ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40'
                          : activeRun.status === 'AWAITING_APPROVAL'
                          ? 'bg-amber-950/80 text-amber-300 border border-amber-500/40 animate-pulse'
                          : activeRun.status === 'EXECUTING'
                          ? 'bg-blue-950/80 text-blue-300 border border-blue-500/40 animate-pulse'
                          : activeRun.status === 'CANCELLED'
                          ? 'bg-slate-900 text-slate-400 border border-slate-700'
                          : 'bg-rose-950/80 text-rose-300 border border-rose-500/40'
                      }`}
                    >
                      {activeRun.status}
                    </span>
                  </div>

                  {(activeRun.status === 'EXECUTING' || activeRun.status === 'AWAITING_APPROVAL') && (
                    <button
                      onClick={handleCancelRun}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/40 text-[11px] text-rose-300 transition-all font-mono"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      <span>CANCEL</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Error Message Notice if any */}
            {errorMsg && (
              <div className="px-3.5 sm:px-6 py-2.5 bg-rose-950/40 border-b border-rose-500/30 text-rose-300 text-xs flex flex-wrap items-center justify-between gap-2 font-mono">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span className="break-words">{errorMsg}</span>
                </div>
                <button onClick={() => setErrorMsg(null)} className="text-rose-400 hover:text-white shrink-0">
                  Dismiss
                </button>
              </div>
            )}

            {/* Approval Notification Drawer if Run is AWAITING_APPROVAL */}
            {activeRun?.status === 'AWAITING_APPROVAL' && activeRun.approvals?.length > 0 && (
              <div className="m-3 sm:m-4 p-3 sm:p-4 rounded-xl bg-amber-950/30 border border-amber-500/40 shadow-xl flex flex-col gap-3 animate-in fade-in">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-amber-300 font-mono text-xs font-bold min-w-0">
                    <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="break-words">EXPLICIT OPERATOR APPROVAL REQUIRED (GOVERNED OPERATION)</span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-950/80 text-amber-200 border border-amber-500/40 whitespace-nowrap">
                    High-Impact Capability Gating
                  </span>
                </div>

                {activeRun.approvals
                  .filter((a) => a.status === 'PENDING')
                  .map((approval) => (
                    <div
                      key={approval.approvalId}
                      className="p-3 bg-black/60 rounded-lg border border-amber-500/20 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="text-white font-semibold break-words">
                          {approval.actionDescription}
                        </div>
                        <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 break-all">
                          <span>Capability: <strong className="text-cyan-300">{approval.capabilityId}</strong></span>
                          <span>Hash: <code className="text-purple-300">{approval.validatedInputHash}</code></span>
                          <span>User: <strong className="text-slate-300">{approval.targetIdentity.userId}</strong></span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleDeny(approval.approvalId)}
                          disabled={loading}
                          className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900 border border-rose-500/40 text-rose-300 text-xs font-bold transition-all"
                        >
                          DENY
                        </button>
                        <button
                          onClick={() => handleApprove(approval.approvalId)}
                          disabled={loading}
                          className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-md shadow-emerald-950/50"
                        >
                          APPROVE & PROCEED
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}

            {/* Tab 1: Structured Task Plan */}
            {activeTab === 'plan' && (
              <div className="flex-1 p-3.5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-4">
                {!activeRun?.plan ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 font-mono text-xs text-center py-12">
                    <Layers className="w-10 h-10 mb-3 text-slate-600" />
                    <span>No active task plan in buffer.</span>
                    <span>Select an agent archetype and dispatch a prompt to generate structured plan.</span>
                  </div>
                ) : (
                  <div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-white font-mono break-words">
                          {activeRun.plan.title}
                        </h3>
                        <p className="text-xs text-slate-400 font-mono mt-0.5 break-words">
                          Goal: &quot;{activeRun.plan.goal}&quot;
                        </p>
                      </div>
                      <div className="text-left sm:text-right text-xs font-mono text-slate-400 shrink-0">
                        <span>{activeRun.plan.steps.length} Steps</span> •{' '}
                        <span>~{Math.round(activeRun.plan.estimatedDurationMs / 1000)}s Latency Est.</span>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {activeRun.plan.steps.map((step, idx) => (
                        <div
                          key={step.stepId}
                          className={`p-3.5 sm:p-4 rounded-xl border transition-all ${
                            step.executionStatus === 'RUNNING'
                              ? 'bg-blue-950/20 border-blue-500/40 shadow-lg'
                              : step.executionStatus === 'COMPLETED'
                              ? 'bg-black/40 border-emerald-500/20'
                              : step.executionStatus === 'AWAITING_APPROVAL'
                              ? 'bg-amber-950/20 border-amber-500/40'
                              : 'bg-black/30 border-white/5 text-slate-400'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                              <span className="w-6 h-6 rounded-lg bg-slate-900 border border-white/10 text-cyan-400 font-mono text-xs flex items-center justify-center font-bold shrink-0">
                                {idx + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <h4 className="text-xs font-bold text-slate-200 font-mono break-words">
                                  {step.description}
                                </h4>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-slate-400 break-all">
                                  <span>Capability: <code className="text-cyan-300">{step.requiredCapability}</code></span>
                                  {step.dependencies.length > 0 && (
                                    <span>Depends on: <code className="text-purple-300">{step.dependencies.join(', ')}</code></span>
                                  )}
                                  {step.retryCount > 0 && (
                                    <span className="text-amber-300">Retries: {step.retryCount}</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 self-start shrink-0">
                              {(() => {
                                const modeMeta = getExecutionModeMeta(step.executionMode, step.isSimulated);
                                if (!modeMeta) return null;
                                return (
                                  <span
                                    data-testid={`step-mode-${step.stepId}`}
                                    className={`text-[10px] font-mono px-2 py-1 rounded border font-bold ${modeMeta.className}`}
                                  >
                                    {modeMeta.label}
                                  </span>
                                );
                              })()}
                              <span
                                className={`text-[10px] font-mono px-2.5 py-1 rounded border font-bold ${getStepStatusBadge(
                                  step.executionStatus
                                )}`}
                              >
                                {step.executionStatus}
                              </span>
                            </div>
                          </div>

                          {/* Provider & fallback transparency notice */}
                          {(step.executionProvider || step.fallbackReason) && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-slate-400">
                              {step.executionProvider && (
                                <span>
                                  Engine:{' '}
                                  <strong className="text-slate-200">
                                    {formatRavionProviderLabel(step.executionProvider)}
                                  </strong>
                                </span>
                              )}
                              {step.fallbackReason && (
                                <span className="text-amber-300/90 break-words">
                                  Note: {sanitizeUserFacingModelText(step.fallbackReason)}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Result Reference if completed */}
                          {step.resultReference && (
                            <div className="mt-3 pt-2.5 border-t border-white/5 text-[11px] font-mono text-emerald-300 flex items-start gap-2 min-w-0">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400 mt-0.5" />
                              <span className="break-all">
                                Verified output: {sanitizeUserFacingModelText(JSON.stringify(step.resultReference)).substring(0, 140)}
                              </span>
                            </div>
                          )}

                          {/* Error notice if failed */}
                          {step.errorInfo && (
                            <div className="mt-3 pt-2.5 border-t border-rose-500/20 text-[11px] font-mono text-rose-300 flex items-start gap-2 min-w-0">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400 mt-0.5" />
                              <span className="break-words">
                                [{step.errorInfo.code}] {sanitizeUserFacingModelText(step.errorInfo.message)}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Observable Execution Traces */}
            {activeTab === 'traces' && (
              <div className="flex-1 p-3.5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-3">
                <div className="text-xs font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <span>STRICT OBSERVABLE ACTIVITY (ZERO PRIVATE CHAIN-OF-THOUGHT TOKENS)</span>
                  <span>{activeRun?.observations?.length || 0} Invocations Logged</span>
                </div>

                {(!activeRun?.observations || activeRun.observations.length === 0) ? (
                  <div className="py-12 text-center text-slate-500 font-mono text-xs">
                    No execution observations recorded yet.
                  </div>
                ) : (
                  activeRun.observations.map((obs) => (
                    <div
                      key={obs.observationId}
                      className="p-3.5 sm:p-4 rounded-xl bg-black/50 border border-white/10 font-mono text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                          <span className="text-cyan-400 font-bold break-all">{obs.capabilityId}</span>
                          <span className="text-slate-500">•</span>
                          <span className="text-slate-400">{obs.durationMs}ms</span>
                          <span className="text-slate-500">•</span>
                          <span className="text-slate-400">{obs.outputByteSize} bytes</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {(() => {
                            const modeMeta = getExecutionModeMeta(obs.executionMode, obs.isSimulated);
                            if (!modeMeta) return null;
                            return (
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded border font-bold ${modeMeta.className}`}
                              >
                                {modeMeta.label}
                              </span>
                            );
                          })()}
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded border ${
                              obs.sanitizationStatus === 'VERIFIED_SAFE'
                                ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-950/60 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {obs.sanitizationStatus}
                          </span>
                        </div>
                      </div>

                      {(obs.executionProvider || obs.fallbackReason) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                          {obs.executionProvider && (
                            <span>
                              Engine:{' '}
                              <strong className="text-slate-200">
                                {formatRavionProviderLabel(obs.executionProvider)}
                              </strong>
                            </span>
                          )}
                          {obs.fallbackReason && (
                            <span className="text-amber-300/90 break-words">
                              {sanitizeUserFacingModelText(obs.fallbackReason)}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="p-3 bg-black/60 rounded-lg text-slate-300 text-[11px] overflow-x-auto border border-white/5 max-h-48 max-w-full">
                        <pre className="font-mono whitespace-pre-wrap break-words">
                          {sanitizeUserFacingModelText(JSON.stringify(obs.sanitizedOutput, null, 2))}
                        </pre>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Tab 3: Reflection & Artifacts */}
            {activeTab === 'reflection' && (
              <div className="flex-1 p-3.5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5">
                {!activeRun?.reflection ? (
                  <div className="py-12 text-center text-slate-500 font-mono text-xs">
                    Run has not concluded reflection phase yet.
                  </div>
                ) : (
                  <>
                    <div className="p-4 rounded-xl bg-cyan-950/20 border border-cyan-500/30">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <h4 className="text-xs font-bold text-cyan-300 font-mono">
                          TASK REFLECTION SYNTHESIS
                        </h4>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold border ${
                            activeRun.reflection.overallOutcome === 'SUCCESS'
                              ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40'
                              : 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                          }`}
                        >
                          OUTCOME: {activeRun.reflection.overallOutcome}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 font-mono leading-relaxed break-words">
                        {sanitizeUserFacingModelText(activeRun.reflection.summary)}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400">
                        <span>Steps: {activeRun.reflection.stepsSuccessful}/{activeRun.reflection.stepsPlanned} Completed</span>
                        <span>Audit Events: {activeRun.reflection.auditEventsCount}</span>
                        {typeof activeRun.reflection.liveStepsCount === 'number' && (
                          <span className="text-emerald-300">Live: {activeRun.reflection.liveStepsCount}</span>
                        )}
                        {typeof activeRun.reflection.fallbackStepsCount === 'number' && (
                          <span className="text-amber-300">Fallback: {activeRun.reflection.fallbackStepsCount}</span>
                        )}
                        {typeof activeRun.reflection.simulatedStepsCount === 'number' && (
                          <span className="text-violet-300">Simulated: {activeRun.reflection.simulatedStepsCount}</span>
                        )}
                      </div>

                      {/* Completed output handoff actions */}
                      {(onSendToChat || onSaveToNote) && (
                        <div className="mt-4 pt-3 border-t border-cyan-500/20 flex flex-wrap items-center gap-2">
                          {onSendToChat && (
                            <button
                              type="button"
                              data-testid="agent-open-in-chat"
                              onClick={() => {
                                const payload = formatAgentOutputForShare(activeRun);
                                onSendToChat(
                                  `Continue working from this RAVION Agent Studio run (${payload.title}):\n\n${payload.content}`
                                );
                              }}
                              className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Open in Chat</span>
                            </button>
                          )}
                          {onSaveToNote && (
                            <button
                              type="button"
                              data-testid="agent-save-to-notes"
                              disabled={savingNote}
                              onClick={async () => {
                                setSavingNote(true);
                                setNoteFeedback(null);
                                try {
                                  const payload = formatAgentOutputForShare(activeRun);
                                  const ok = await onSaveToNote({
                                    title: payload.title,
                                    content: payload.content,
                                    tags: ['agent-run', activeRun.agentId.replace(/^agent_/, '')],
                                  });
                                  setNoteFeedback(
                                    ok
                                      ? { type: 'success', message: 'Saved to Workspace Notes.' }
                                      : { type: 'error', message: 'Could not save to Workspace Notes.' }
                                  );
                                } catch {
                                  setNoteFeedback({
                                    type: 'error',
                                    message: 'Could not save to Workspace Notes.',
                                  });
                                } finally {
                                  setSavingNote(false);
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                            >
                              <BookmarkPlus className="w-3.5 h-3.5" />
                              <span>{savingNote ? 'Saving...' : 'Save to Workspace Notes'}</span>
                            </button>
                          )}
                          {noteFeedback && (
                            <span
                              role="status"
                              className={`text-[11px] font-mono ${
                                noteFeedback.type === 'success' ? 'text-emerald-300' : 'text-rose-300'
                              }`}
                            >
                              {noteFeedback.message}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Extracted Artifacts */}
                    <div>
                      <h4 className="text-xs font-mono text-slate-400 uppercase tracking-wider mb-2">
                        Observable Produced Artifacts ({activeRun.reflection.observableArtifacts.length})
                      </h4>
                      {activeRun.reflection.observableArtifacts.length === 0 ? (
                        <div className="p-4 rounded-xl bg-black/30 border border-white/5 text-xs text-slate-500 font-mono text-center">
                          Zero external media artifacts produced in this run.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {activeRun.reflection.observableArtifacts.map((art) => (
                            <div
                              key={art.id}
                              className="p-3.5 rounded-xl bg-black/50 border border-cyan-500/20 flex flex-col justify-between font-mono text-xs min-w-0"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                <span className="font-bold text-slate-200 break-words">{art.title}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300 border border-white/5 shrink-0">
                                  {art.type}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400 break-all line-clamp-3">
                                {art.uriOrContent}
                              </p>
                              <div className="mt-2 text-[10px] text-slate-500 break-all">
                                Capability: {art.sourceCapability}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab 4: Past Runs History */}
            {activeTab === 'history' && (
              <div className="flex-1 p-3.5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-2">
                <div className="text-xs font-mono text-slate-400 pb-2 border-b border-white/10">
                  SCOPED RUN ARCHIVE (TENANT ISOLATED)
                </div>
                {recentRuns.length === 0 ? (
                  <div className="py-12 text-center text-slate-500 font-mono text-xs">
                    No prior runs in workspace history.
                  </div>
                ) : (
                  recentRuns.map((r) => (
                    <div
                      key={r.runId}
                      onClick={() => {
                        setActiveRun(r);
                        setActiveTab('plan');
                      }}
                      className={`p-3 rounded-xl border cursor-pointer font-mono text-xs transition-all flex flex-wrap items-center justify-between gap-2 ${
                        activeRun?.runId === r.runId
                          ? 'bg-cyan-950/30 border-cyan-500/40 text-white'
                          : 'bg-black/30 border-white/5 text-slate-400 hover:border-white/20'
                      }`}
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="font-bold text-slate-200 flex flex-wrap items-center gap-2">
                          <span className="break-all">{r.agentId}</span>
                          <span className="text-[10px] text-slate-500">{new Date(r.createdAt).toLocaleTimeString()}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 line-clamp-1 break-words">
                          &quot;{r.userPrompt}&quot;
                        </p>
                      </div>

                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border shrink-0 ${
                          r.status === 'COMPLETED'
                            ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30'
                            : r.status === 'CANCELLED'
                            ? 'bg-slate-900 text-slate-400 border-slate-700'
                            : 'bg-rose-950/60 text-rose-300 border-rose-500/30'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

          </div>
        </div>

      </div>
    </div>
  );
};
