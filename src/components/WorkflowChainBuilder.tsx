/**
 * RAVION Multi-Step Workflow Chaining Builder (2–4 Steps)
 *
 * Allows users in Saved Prompt Workflows to chain 2–4 steps (e.g., Note lookup ->
 * Summarize -> Draft Note / Schedule Reminder / Generate Image) where each step
 * passes its sanitized output to the next.
 *
 * Safeguards:
 * - Enforces explicit human-in-the-loop (HITL) confirmation before any step that
 *   writes to Workspace Notes, schedules an Automation, or consumes media quota.
 * - Instant Abort / Kill Switch cancels active requests and marks remaining steps ABORTED.
 * - Sanitizes all intermediate outputs via BoundaryGuard & white-label sanitizer.
 */
import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Play,
  StopCircle,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  ArrowDown,
  SkipForward,
  Check,
  Loader2,
  Link2,
} from 'lucide-react';
import {
  buildChainedStepPrompt,
  CHAIN_PRESET_TEMPLATES,
  ChainStepStatus,
  MAX_CHAIN_STEPS,
  MIN_CHAIN_STEPS,
  sanitizeChainStepOutput,
  stepRequiresHitlConfirmation,
  validateWorkflowChainSteps,
  WORKFLOW_STEP_META,
  WorkflowChainStep,
  WorkflowChainStepKind,
} from '../packages/automations/workflowChain.ts';
import { ProviderId } from '../packages/providers/types.ts';
import {
  ClientAutomationWorkflow,
  intelligenceClient,
} from '../services/intelligenceClient.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import { MediaAsset } from '../packages/capabilities/types.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { getOfflineActionGuardMessage } from '../packages/pwa/offlinePolicy.ts';

export interface WorkflowChainBuilderProps {
  selectedProvider: ProviderId;
  isCloudVerified: boolean;
  onAutomationCreated?: (wf: ClientAutomationWorkflow) => void;
  onSendToChat?: (prompt: string) => void;
}

interface PendingHitlState {
  stepIndex: number;
  step: WorkflowChainStep;
  draftText: string;
}

function makeDefaultSteps(): WorkflowChainStep[] {
  return CHAIN_PRESET_TEMPLATES[0].steps.map((s) => ({ ...s }));
}

export const WorkflowChainBuilder: React.FC<WorkflowChainBuilderProps> = ({
  selectedProvider,
  isCloudVerified,
  onAutomationCreated,
  onSendToChat,
}) => {
  const { syncedNotes, addNote, syncAutomation } = useFirebase();
  const { isOnline } = usePWAInstall();
  const [steps, setSteps] = useState<WorkflowChainStep[]>(makeDefaultSteps);
  const [statuses, setStatuses] = useState<Record<string, ChainStepStatus>>({});
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [chainError, setChainError] = useState<string | null>(null);
  const [pendingHitl, setPendingHitl] = useState<PendingHitlState | null>(null);

  const abortedRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const stepsRef = useRef<WorkflowChainStep[]>(steps);
  stepsRef.current = steps;
  const hitlResolverRef = useRef<
    ((decision: { action: 'confirm' | 'skip' | 'abort'; draftText: string }) => void) | null
  >(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortedRef.current = true;
      intelligenceClient.cancelActiveStream();
      if (hitlResolverRef.current) {
        const resolve = hitlResolverRef.current;
        hitlResolverRef.current = null;
        resolve({ action: 'abort', draftText: '' });
      }
    };
  }, []);

  const handleAbortChain = () => {
    abortedRef.current = true;
    intelligenceClient.cancelActiveStream();
    if (hitlResolverRef.current) {
      const resolve = hitlResolverRef.current;
      hitlResolverRef.current = null;
      resolve({ action: 'abort', draftText: '' });
    }
    if (!mountedRef.current) return;
    setPendingHitl(null);
    setStatuses((prev) => {
      const next = { ...prev };
      for (const s of stepsRef.current) {
        if (
          next[s.id] === 'PENDING' ||
          next[s.id] === 'RUNNING' ||
          next[s.id] === 'AWAITING_CONFIRMATION'
        ) {
          next[s.id] = 'ABORTED';
        }
      }
      return next;
    });
    setIsRunning(false);
    setChainError('Workflow chain aborted by user kill switch.');
  };

  const waitForHitlDecision = (
    stepIndex: number,
    step: WorkflowChainStep,
    draftText: string
  ): Promise<{ action: 'confirm' | 'skip' | 'abort'; draftText: string }> => {
    setPendingHitl({ stepIndex, step, draftText });
    setStatuses((prev) => ({ ...prev, [step.id]: 'AWAITING_CONFIRMATION' }));
    return new Promise((resolve) => {
      hitlResolverRef.current = resolve;
    });
  };

  const resolveActiveHitl = (action: 'confirm' | 'skip' | 'abort') => {
    if (!hitlResolverRef.current || !pendingHitl) return;
    const resolve = hitlResolverRef.current;
    const currentDraft = pendingHitl.draftText;
    hitlResolverRef.current = null;
    setPendingHitl(null);
    resolve({ action, draftText: currentDraft });
  };

  const handleAddStep = () => {
    if (steps.length >= MAX_CHAIN_STEPS) return;
    setSteps((prev) => [
      ...prev,
      {
        id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'prompt',
        title: `Step ${prev.length + 1}`,
        instruction: 'Refine the previous step output into clear action items.',
      },
    ]);
  };

  const handleRemoveStep = (id: string) => {
    if (steps.length <= MIN_CHAIN_STEPS) return;
    setSteps((prev) => prev.filter((s) => s.id !== id));
  };

  const updateStep = (id: string, patch: Partial<WorkflowChainStep>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const runPromptStep = (
    stepPrompt: string,
    stepId: string
  ): Promise<string> => {
    const activeUser = authProvider.getCurrentUser();
    const userId = activeUser?.id || 'unauthenticated';
    const identity = {
      tenantId: 'default_tenant',
      userId,
      workspaceId: 'ravion_main',
      sessionId: `chain_${stepId}_${Date.now()}`,
    };
    return new Promise((resolve, reject) => {
      intelligenceClient
        .sendStreamRequest(
          stepPrompt,
          identity,
          selectedProvider,
          {
            onDone: (fullText) => resolve(fullText),
            onError: (err) => reject(new Error(sanitizeUserFacingModelText(err.message))),
          },
          undefined,
          35000
        )
        .catch((err) => reject(err));
    });
  };

  const handleRunChain = async () => {
    if (!isOnline) {
      setChainError(getOfflineActionGuardMessage('workflow'));
      return;
    }
    const validation = validateWorkflowChainSteps(steps);
    if (!validation.valid) {
      setChainError(validation.error || 'Invalid workflow chain.');
      return;
    }

    abortedRef.current = false;
    setChainError(null);
    setOutputs({});
    setErrors({});
    const initialStatuses: Record<string, ChainStepStatus> = {};
    for (const s of steps) initialStatuses[s.id] = 'PENDING';
    setStatuses(initialStatuses);
    setIsRunning(true);

    let previousOutput = '';
    const activeUser = authProvider.getCurrentUser();

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (abortedRef.current) {
        setStatuses((prev) => ({ ...prev, [step.id]: 'ABORTED' }));
        continue;
      }

      try {
        let preparedInput = buildChainedStepPrompt(step, previousOutput);

        // Enforce human-in-the-loop confirmation before ANY write or quota step
        if (stepRequiresHitlConfirmation(step.kind)) {
          const decision = await waitForHitlDecision(i, step, preparedInput);
          if (decision.action === 'abort' || abortedRef.current) {
            abortedRef.current = true;
            setStatuses((prev) => {
              const next = { ...prev };
              for (let j = i; j < steps.length; j++) next[steps[j].id] = 'ABORTED';
              return next;
            });
            break;
          }
          if (decision.action === 'skip') {
            setStatuses((prev) => ({ ...prev, [step.id]: 'SKIPPED' }));
            continue;
          }
          preparedInput = sanitizeChainStepOutput(decision.draftText, 1800);
        }

        if (abortedRef.current) {
          setStatuses((prev) => ({ ...prev, [step.id]: 'ABORTED' }));
          break;
        }

        setStatuses((prev) => ({ ...prev, [step.id]: 'RUNNING' }));
        let rawResult = '';

        if (step.kind === 'note_lookup') {
          const query = step.instruction.trim().toLowerCase();
          const matches = syncedNotes.filter((n) => {
            if (!query || query === '*') return true;
            const haystack = `${n.title || ''} ${n.content || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
            return haystack.includes(query);
          });
          if (matches.length === 0) {
            rawResult = `No matching Workspace Notes found for "${step.instruction.trim()}".`;
          } else {
            rawResult = matches
              .slice(0, 5)
              .map((n) => `- ${n.title}: ${(n.content || '').slice(0, 220)}`)
              .join('\n');
          }
        } else if (step.kind === 'prompt') {
          rawResult = await runPromptStep(preparedInput, step.id);
        } else if (step.kind === 'draft_note') {
          if (!isCloudVerified) {
            throw new Error('Verify your email and sign in to save notes from a workflow chain.');
          }
          const createdNote = await addNote({
            title: step.title.trim().slice(0, 120),
            content: preparedInput.slice(0, 2000),
            tags: ['workflow-chain'],
          });
          if (!createdNote) {
            throw new Error('Could not save note to Workspace Notes.');
          }
          rawResult = `Saved Workspace Note: "${step.title.trim()}"\n\n${preparedInput.slice(0, 300)}`;
        } else if (step.kind === 'schedule_automation') {
          let resolvedTz = 'UTC';
          try {
            resolvedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
          } catch {
            resolvedTz = 'UTC';
          }
          const res = await intelligenceClient.createAutomation({
            name: step.title.trim().slice(0, 120),
            prompt: preparedInput.slice(0, 4000),
            schedule: step.schedule || 'daily',
            scheduleTime: step.scheduleTime,
            timezone: resolvedTz,
            enabled: true,
          });
          if (!res.automation) {
            throw new Error(res.error || 'Could not create scheduled automation.');
          }
          if (isCloudVerified) {
            void syncAutomation(res.automation);
          }
          onAutomationCreated?.(res.automation);
          rawResult = `Scheduled automation "${res.automation.name}" (${res.automation.schedule}).`;
        } else if (step.kind === 'media_generate') {
          const identity = {
            tenantId: 'default_tenant',
            userId: activeUser?.id || 'unauthenticated',
            workspaceId: 'ravion_main',
            sessionId: `chain_media_${Date.now()}`,
          };
          const res = await capabilityClient.invokeCapability<MediaAsset>(
            'media.image.generate',
            {
              prompt: preparedInput,
              aspectRatio: step.aspectRatio || '1:1',
            },
            identity,
            true
          );
          if (!res.success || !res.result) {
            throw new Error(res.error || 'Media generation failed.');
          }
          rawResult = `Generated image asset "${res.result.title || res.result.assetId}" (saved to Media Vault).`;
        }

        if (abortedRef.current || !mountedRef.current) {
          if (mountedRef.current) {
            setStatuses((prev) => ({ ...prev, [step.id]: 'ABORTED' }));
          }
          break;
        }

        const sanitizedOut = sanitizeChainStepOutput(rawResult, 1500);
        previousOutput = sanitizedOut;
        setOutputs((prev) => ({ ...prev, [step.id]: sanitizedOut }));
        setStatuses((prev) => ({ ...prev, [step.id]: 'COMPLETED' }));
      } catch (err) {
        if (abortedRef.current || !mountedRef.current) {
          if (mountedRef.current) {
            setStatuses((prev) => ({ ...prev, [step.id]: 'ABORTED' }));
          }
          break;
        }
        const msg = sanitizeUserFacingModelText(
          err instanceof Error ? err.message : 'Step execution failed.'
        );
        setErrors((prev) => ({ ...prev, [step.id]: msg }));
        setStatuses((prev) => ({ ...prev, [step.id]: 'FAILED' }));
        setChainError(`Stopped at Step ${i + 1} (${step.title}): ${msg}`);
        break;
      }
    }

    if (mountedRef.current) {
      setPendingHitl(null);
      setIsRunning(false);
    }
  };

  return (
    <div
      data-testid="workflow-chain-builder"
      className="revion-glass-card p-4 sm:p-5 space-y-4 overflow-y-auto"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Link2 className="w-4 h-4 text-cyan-400" />
            <span>Multi-Step Workflow Chain ({steps.length}/{MAX_CHAIN_STEPS} steps)</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Chain 2–4 steps passing sanitized outputs forward. Notes writes, scheduled automations,
            and media generation always pause for confirmation.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isRunning ? (
            <button
              type="button"
              data-testid="workflow-chain-abort-btn"
              onClick={handleAbortChain}
              className="px-3 py-1.5 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/60 text-xs font-semibold text-rose-100 flex items-center gap-1.5 cursor-pointer"
            >
              <StopCircle className="w-3.5 h-3.5" />
              <span>Abort Chain</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="workflow-chain-run-btn"
              disabled={!isOnline}
              title={!isOnline ? getOfflineActionGuardMessage('workflow') : 'Run workflow chain'}
              onClick={() => void handleRunChain()}
              className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-violet-500 hover:from-cyan-300 hover:to-violet-400 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isOnline ? 'Run Chain' : 'Offline'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Preset Chips */}
      <div className="flex flex-wrap gap-1.5">
        {CHAIN_PRESET_TEMPLATES.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={isRunning}
            onClick={() => {
              setSteps(preset.steps.map((s) => ({ ...s })));
              setStatuses({});
              setOutputs({});
              setErrors({});
              setChainError(null);
            }}
            className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-cyan-500/15 disabled:opacity-50 border border-white/10 hover:border-cyan-400/40 text-[11px] text-slate-300 hover:text-cyan-200 cursor-pointer"
          >
            + {preset.label}
          </button>
        ))}
      </div>

      {/* Inline HITL Confirmation Pause Card */}
      {pendingHitl && (
        <div
          data-testid="workflow-chain-hitl-card"
          className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-400/50 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-100">
              <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Confirm Step {pendingHitl.stepIndex + 1}: {pendingHitl.step.title} (
                {WORKFLOW_STEP_META[pendingHitl.step.kind].label})
              </span>
            </div>
            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-mono text-amber-200">
              HITL GATE
            </span>
          </div>
          <textarea
            rows={3}
            data-testid="workflow-chain-hitl-input"
            value={pendingHitl.draftText}
            onChange={(e) =>
              setPendingHitl((prev) => (prev ? { ...prev, draftText: e.target.value } : null))
            }
            className="w-full px-2.5 py-2 rounded-lg bg-black/50 border border-white/15 focus:border-amber-400/60 text-xs text-slate-100 focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => resolveActiveHitl('skip')}
              className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <SkipForward className="w-3 h-3" />
              <span>Skip Step</span>
            </button>
            <button
              type="button"
              onClick={handleAbortChain}
              className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-[11px] text-rose-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <StopCircle className="w-3 h-3" />
              <span>Abort Chain</span>
            </button>
            <button
              type="button"
              data-testid="workflow-chain-hitl-confirm"
              onClick={() => resolveActiveHitl('confirm')}
              className="px-3 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 border border-amber-400/60 text-[11px] font-semibold text-amber-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" />
              <span>Confirm &amp; Execute</span>
            </button>
          </div>
        </div>
      )}

      {chainError && (
        <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-400/35 text-xs text-rose-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{chainError}</span>
        </div>
      )}

      {/* Step Cards */}
      <div className="space-y-2">
        {steps.map((step, idx) => {
          const meta = WORKFLOW_STEP_META[step.kind];
          const status = statuses[step.id];
          const stepOutput = outputs[step.id];
          const stepErr = errors[step.id];

          return (
            <React.Fragment key={step.id}>
              <div className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-200">
                      STEP {idx + 1}
                    </span>
                    <select
                      value={step.kind}
                      disabled={isRunning}
                      onChange={(e) =>
                        updateStep(step.id, { kind: e.target.value as WorkflowChainStepKind })
                      }
                      className="px-2 py-1 rounded-lg bg-black/60 border border-white/15 text-[11px] text-slate-100 focus:outline-none"
                    >
                      {(Object.keys(WORKFLOW_STEP_META) as WorkflowChainStepKind[]).map((k) => (
                        <option key={k} value={k}>
                          {WORKFLOW_STEP_META[k].label}
                        </option>
                      ))}
                    </select>
                    {meta.requiresConfirmation && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-[9px] font-mono text-amber-200">
                        CONFIRM REQUIRED
                      </span>
                    )}
                    {status && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono border inline-flex items-center gap-1 ${
                          status === 'COMPLETED'
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                            : status === 'FAILED' || status === 'ABORTED'
                            ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                            : status === 'AWAITING_CONFIRMATION'
                            ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                            : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
                        }`}
                      >
                        {status === 'RUNNING' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                        {status === 'COMPLETED' && <CheckCircle2 className="w-2.5 h-2.5" />}
                        <span>{status}</span>
                      </span>
                    )}
                  </div>

                  {steps.length > MIN_CHAIN_STEPS && !isRunning && (
                    <button
                      type="button"
                      onClick={() => handleRemoveStep(step.id)}
                      aria-label={`Remove Step ${idx + 1}`}
                      className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={step.title}
                    disabled={isRunning}
                    onChange={(e) => updateStep(step.id, { title: e.target.value })}
                    placeholder="Step title"
                    className="px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400/60"
                  />
                  <input
                    type="text"
                    value={step.instruction}
                    disabled={isRunning}
                    onChange={(e) => updateStep(step.id, { instruction: e.target.value })}
                    placeholder={
                      step.kind === 'note_lookup'
                        ? 'Search keyword (or * for recent)'
                        : 'Instruction (use {{prev}} to place previous output)'
                    }
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400/60"
                  />
                </div>

                {stepErr && (
                  <div className="text-[11px] text-rose-200 bg-rose-950/30 border border-rose-400/30 rounded-lg px-2.5 py-1.5">
                    {stepErr}
                  </div>
                )}

                {stepOutput && (
                  <div className="p-2.5 rounded-lg bg-black/50 border border-cyan-400/20 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-cyan-300">
                      <span>Sanitized Step Output</span>
                      {onSendToChat && idx === steps.length - 1 && (
                        <button
                          type="button"
                          onClick={() => onSendToChat(stepOutput)}
                          className="text-cyan-200 hover:text-white cursor-pointer"
                        >
                          Open in Chat
                        </button>
                      )}
                    </div>
                    <pre className="text-[11px] text-slate-200 whitespace-pre-wrap break-words font-sans max-h-36 overflow-y-auto">
                      {stepOutput}
                    </pre>
                  </div>
                )}
              </div>

              {idx < steps.length - 1 && (
                <div className="flex justify-center">
                  <ArrowDown className="w-3.5 h-3.5 text-cyan-400/60" />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {steps.length < MAX_CHAIN_STEPS && !isRunning && (
        <button
          type="button"
          data-testid="workflow-chain-add-step"
          onClick={handleAddStep}
          className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-dashed border-white/20 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Step ({steps.length}/{MAX_CHAIN_STEPS})</span>
        </button>
      )}
    </div>
  );
};
