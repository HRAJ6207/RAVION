/**
 * REVION Reflection Manager — Post-Run Synthesis & Observable Artifact Extraction
 * 
 * Strict Invariants:
 * 1. Do NOT store private model chain-of-thought tokens.
 * 2. Store observable execution steps, capability calls, approval decisions,
 *    result summaries, errors, and verification metadata.
 * 3. Extracts concrete artifacts (e.g., generated media, summarized content, file references).
 * 4. Produces a transparent audit-ready reflection.
 */
import {
  AgentRun,
  ObservableArtifact,
  TaskReflection,
} from './types.ts';

export class ReflectionManager {
  createReflection(run: AgentRun): TaskReflection {
    const reflectionId = `refl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const stepsPlanned = run.plan?.steps.length || 0;

    let stepsExecuted = 0;
    let stepsSuccessful = 0;
    let liveStepsCount = 0;
    let fallbackStepsCount = 0;
    let simulatedStepsCount = 0;
    const artifacts: ObservableArtifact[] = [];

    if (run.plan?.steps) {
      run.plan.steps.forEach((step) => {
        if (step.executionStatus !== 'PENDING' && step.executionStatus !== 'READY') {
          stepsExecuted++;
        }
        if (step.executionStatus === 'COMPLETED') {
          stepsSuccessful++;
          if (step.executionMode === 'live') liveStepsCount++;
          else if (step.executionMode === 'fallback') fallbackStepsCount++;
          else if (step.executionMode === 'simulated') simulatedStepsCount++;
        }

        // Extract observable artifacts from completed steps
        if (step.resultReference) {
          if (step.requiredCapability === 'media.image.generate' && step.resultReference.assetId) {
            artifacts.push({
              id: String(step.resultReference.assetId),
              type: 'MEDIA_ASSET_IMAGE',
              title: `Generated Image (${String(step.resultReference.aspectRatio || (step.resultReference.dimensions as { aspectRatio?: string } | undefined)?.aspectRatio || '1:1')})`,
              uriOrContent: String(step.resultReference.storageLocation || step.resultReference.url || step.resultReference.assetId),
              createdAt: Date.now(),
              sourceCapability: step.requiredCapability,
            });
          } else if (step.requiredCapability === 'content.summarize' && step.resultReference.summary) {
            artifacts.push({
              id: `art_sum_${step.stepId}`,
              type: 'TEXT_SUMMARY',
              title: `Content Summary (${step.resultReference.summaryWordCount || 0} words)`,
              uriOrContent: String(step.resultReference.summary),
              createdAt: Date.now(),
              sourceCapability: step.requiredCapability,
            });
          } else if (step.requiredCapability === 'network.search' && step.resultReference.summary) {
            const sources = Array.isArray(step.resultReference.results)
              ? (step.resultReference.results as Array<{ title?: string; url?: string }>)
                  .slice(0, 4)
                  .map((r) => `- ${r.title || 'Source'}${r.url ? ` (${r.url})` : ''}`)
                  .join('\n')
              : '';
            artifacts.push({
              id: `art_search_${step.stepId}`,
              type: 'RESEARCH_BRIEF',
              title: `Search Findings: ${String(step.resultReference.query || 'Query').slice(0, 48)}`,
              uriOrContent: [String(step.resultReference.summary), sources].filter(Boolean).join('\n\n'),
              createdAt: Date.now(),
              sourceCapability: step.requiredCapability,
            });
          } else if (
            (step.requiredCapability === 'workspace.notes.read' ||
              step.requiredCapability === 'workspace.notes.search') &&
            Array.isArray(step.resultReference.notes)
          ) {
            const notesList = step.resultReference.notes as Array<{ title?: string; content?: string }>;
            if (notesList.length > 0) {
              artifacts.push({
                id: `art_notes_${step.stepId}`,
                type: 'WORKSPACE_NOTES',
                title: `Workspace Notes (${notesList.length} matched)`,
                uriOrContent: notesList
                  .slice(0, 5)
                  .map((n) => `**${n.title || 'Untitled'}**\n${String(n.content || '').slice(0, 220)}`)
                  .join('\n\n'),
                createdAt: Date.now(),
                sourceCapability: step.requiredCapability,
              });
            }
          } else if (
            step.requiredCapability === 'workspace.notes.create' &&
            step.resultReference.created &&
            step.resultReference.note
          ) {
            const createdNote = step.resultReference.note as { id?: string; title?: string; content?: string };
            artifacts.push({
              id: String(createdNote.id || `art_note_${step.stepId}`),
              type: 'WORKSPACE_NOTE_CREATED',
              title: `Saved Note: ${createdNote.title || 'Untitled'}`,
              uriOrContent: String(createdNote.content || ''),
              createdAt: Date.now(),
              sourceCapability: step.requiredCapability,
            });
          } else if (
            step.requiredCapability === 'workspace.sessions.list' &&
            Array.isArray(step.resultReference.sessions)
          ) {
            const sessions = step.resultReference.sessions as Array<{ sessionId?: string; initialPrompt?: string }>;
            if (sessions.length > 0) {
              artifacts.push({
                id: `art_sessions_${step.stepId}`,
                type: 'WORKSPACE_SESSIONS',
                title: `Workspace Sessions (${sessions.length})`,
                uriOrContent: sessions
                  .slice(0, 5)
                  .map((s) => `- ${s.sessionId}: ${s.initialPrompt || 'Active session'}`)
                  .join('\n'),
                createdAt: Date.now(),
                sourceCapability: step.requiredCapability,
              });
            }
          } else if (step.requiredCapability === 'workspace.file.read' && step.resultReference.path) {
            artifacts.push({
              id: `art_file_${step.stepId}`,
              type: 'WORKSPACE_FILE',
              title: `Inspected File: ${step.resultReference.path}`,
              uriOrContent: String(step.resultReference.path),
              createdAt: Date.now(),
              sourceCapability: step.requiredCapability,
            });
          }
        }
      });
    }

    let overallOutcome: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'CANCELLED' = 'SUCCESS';
    if (run.status === 'CANCELLED') {
      overallOutcome = 'CANCELLED';
    } else if (run.status === 'FAILED') {
      overallOutcome = 'FAILED';
    } else if (stepsSuccessful === 0 && stepsPlanned > 0) {
      overallOutcome = 'FAILED';
    } else if (stepsSuccessful < stepsPlanned) {
      overallOutcome = 'PARTIAL';
    }

    // Build structured observable summary (without CoT tokens)
    const summaryLines: string[] = [
      `Run '${run.runId}' executed under agent '${run.agentId}'.`,
      `Outcome: ${overallOutcome} (${stepsSuccessful}/${stepsPlanned} steps satisfied).`,
      `Execution modes: ${liveStepsCount} live, ${fallbackStepsCount} fallback, ${simulatedStepsCount} simulated.`,
      `Verified observations: ${run.observations.length}.`,
      `Approvals recorded: ${run.approvals.length}.`,
    ];

    if (artifacts.length > 0) {
      summaryLines.push(`Extracted ${artifacts.length} observable artifacts.`);
    }

    if (run.error) {
      summaryLines.push(`Final error reported: [${run.error.code}] ${run.error.message}`);
    }

    const reflection: TaskReflection = {
      reflectionId,
      runId: run.runId,
      overallOutcome,
      stepsPlanned,
      stepsExecuted,
      stepsSuccessful,
      summary: summaryLines.join(' '),
      observableArtifacts: artifacts,
      auditEventsCount: run.observations.length + run.approvals.length,
      liveStepsCount,
      fallbackStepsCount,
      simulatedStepsCount,
      completedAt: Date.now(),
      retryHistory: run.plan?.steps
        .filter((s) => s.retryCount > 0)
        .map((s) => ({
          stepId: s.stepId,
          attempt: s.retryCount,
          error: s.errorInfo?.message || 'Transient error',
        })) || [],
    };

    return reflection;
  }
}

export const reflectionManager = new ReflectionManager();
