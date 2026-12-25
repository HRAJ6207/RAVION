/**
 * RAVION Multi-Step Workflow Chaining (2–4 Steps)
 *
 * Pure helpers shared by AutomationWorkflowPanel and unit tests:
 * - Supports chaining 2 to 4 steps passing sanitized output forward.
 * - Flags any step that writes to Workspace Notes, schedules an Automation,
 *   or consumes media quota as requiring explicit HITL confirmation.
 * - Redacts secrets, strips inline binary blobs, and applies white-label sanitization.
 */
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { sanitizeUserFacingModelText } from '../../shared/ravionBrandSanitizer.ts';

export type WorkflowChainStepKind =
  | 'note_lookup'
  | 'prompt'
  | 'draft_note'
  | 'schedule_automation'
  | 'media_generate';

export interface WorkflowChainStep {
  id: string;
  kind: WorkflowChainStepKind;
  title: string;
  instruction: string;
  schedule?: 'manual' | 'hourly' | 'daily' | 'weekly';
  scheduleTime?: string;
  aspectRatio?: '1:1' | '16:9' | '9:16';
}

export type ChainStepStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'AWAITING_CONFIRMATION'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'ABORTED'
  | 'FAILED';

export const MIN_CHAIN_STEPS = 2;
export const MAX_CHAIN_STEPS = 4;

const VALID_STEP_KINDS: ReadonlySet<WorkflowChainStepKind> = new Set([
  'note_lookup',
  'prompt',
  'draft_note',
  'schedule_automation',
  'media_generate',
]);

export const WORKFLOW_STEP_META: Record<
  WorkflowChainStepKind,
  {
    label: string;
    shortDesc: string;
    requiresConfirmation: boolean;
    confirmLabel: string;
  }
> = {
  note_lookup: {
    label: 'Note Lookup',
    shortDesc: 'Read-only search of your Workspace Notes',
    requiresConfirmation: false,
    confirmLabel: 'Continue',
  },
  prompt: {
    label: 'Summarize / Prompt',
    shortDesc: 'Transform previous output with RAVION',
    requiresConfirmation: false,
    confirmLabel: 'Continue',
  },
  draft_note: {
    label: 'Draft Note',
    shortDesc: 'Save a new Workspace Note (confirmation required)',
    requiresConfirmation: true,
    confirmLabel: 'Save Note',
  },
  schedule_automation: {
    label: 'Schedule Reminder',
    shortDesc: 'Create a recurring or manual workflow (confirmation required)',
    requiresConfirmation: true,
    confirmLabel: 'Create Automation',
  },
  media_generate: {
    label: 'Generate Image',
    shortDesc: 'Uses media studio quota (confirmation required)',
    requiresConfirmation: true,
    confirmLabel: 'Generate Image',
  },
};

const INLINE_DATA_URL_REGEX =
  /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*;base64,[A-Za-z0-9+/=_\-\s]{32,}/gi;
const LONG_BASE64_BLOB_REGEX = /\b[A-Za-z0-9+/]{160,}={0,2}\b/g;

/**
 * Returns true for any step that writes to Notes, schedules an Automation,
 * or consumes media generation quota.
 */
export function stepRequiresHitlConfirmation(kind: WorkflowChainStepKind): boolean {
  return WORKFLOW_STEP_META[kind]?.requiresConfirmation ?? false;
}

/**
 * Sanitizes intermediate step output before passing it to the next step or displaying it.
 */
export function sanitizeChainStepOutput(raw: string, maxChars = 1500): string {
  const clean = String(raw || '')
    .replace(INLINE_DATA_URL_REGEX, '[BINARY_EXCLUDED]')
    .replace(LONG_BASE64_BLOB_REGEX, '[BINARY_EXCLUDED]')
    .trim();
  const redacted = boundaryGuard
    .scanForSecrets(clean)
    .redactedText.replace(/\[REDACTED_(?:GEMINI|OPENAI|ANTHROPIC|CLAUDE|GPT|GOOGLE)_[A-Z0-9_]+\]/gi, '[REDACTED_API_KEY]');
  const whiteLabeled = sanitizeUserFacingModelText(redacted);
  if (whiteLabeled.length <= maxChars) return whiteLabeled;
  return `${whiteLabeled.slice(0, Math.max(0, maxChars - 3))}...`;
}

/**
 * Builds the instruction passed to a chained step using the sanitized output of the previous step.
 */
export function buildChainedStepPrompt(
  step: WorkflowChainStep,
  previousOutput: string
): string {
  const sanitizedPrev = sanitizeChainStepOutput(previousOutput, 1200);
  const baseInstruction = step.instruction.trim();
  if (!sanitizedPrev) {
    return baseInstruction.replace(/\{\{prev\}\}/gi, '').trim();
  }
  if (/\{\{prev\}\}/i.test(baseInstruction)) {
    return baseInstruction.replace(/\{\{prev\}\}/gi, sanitizedPrev);
  }
  return `${baseInstruction}\n\nContext from previous step:\n${sanitizedPrev}`;
}

/**
 * Validates that a workflow chain contains 2–4 well-formed steps.
 */
export function validateWorkflowChainSteps(steps: WorkflowChainStep[]): {
  valid: boolean;
  error?: string;
} {
  if (!Array.isArray(steps) || steps.length < MIN_CHAIN_STEPS) {
    return {
      valid: false,
      error: `A workflow chain must contain at least ${MIN_CHAIN_STEPS} steps.`,
    };
  }
  if (steps.length > MAX_CHAIN_STEPS) {
    return {
      valid: false,
      error: `A workflow chain can contain at most ${MAX_CHAIN_STEPS} steps.`,
    };
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || !VALID_STEP_KINDS.has(step.kind)) {
      return {
        valid: false,
        error: `Step ${i + 1} has an invalid step type.`,
      };
    }
    if (!step.title || !step.title.trim()) {
      return {
        valid: false,
        error: `Step ${i + 1} requires a short title.`,
      };
    }
    if (!step.instruction || !step.instruction.trim()) {
      return {
        valid: false,
        error: `Step ${i + 1} requires an instruction or query.`,
      };
    }
  }

  return { valid: true };
}

export const CHAIN_PRESET_TEMPLATES: Array<{
  id: string;
  label: string;
  steps: WorkflowChainStep[];
}> = [
  {
    id: 'notes_to_summary_note',
    label: 'Notes → Summarize → Draft Note',
    steps: [
      {
        id: 'step_lookup_1',
        kind: 'note_lookup',
        title: 'Find Recent Notes',
        instruction: 'project',
      },
      {
        id: 'step_summarize_2',
        kind: 'prompt',
        title: 'Summarize Key Points',
        instruction: 'Summarize the key takeaways and next 3 action items concisely.',
      },
      {
        id: 'step_draft_3',
        kind: 'draft_note',
        title: 'Save Action Summary Note',
        instruction: 'Save the summarized action items as a clean Workspace Note.',
      },
    ],
  },
  {
    id: 'notes_to_reminder',
    label: 'Notes → Plan → Schedule Reminder',
    steps: [
      {
        id: 'step_lookup_a',
        kind: 'note_lookup',
        title: 'Lookup Priority Notes',
        instruction: 'plan',
      },
      {
        id: 'step_plan_b',
        kind: 'prompt',
        title: 'Draft Daily Focus Check',
        instruction: 'Turn these notes into a short morning focus checklist prompt.',
      },
      {
        id: 'step_sched_c',
        kind: 'schedule_automation',
        title: 'Schedule Daily Check-In',
        instruction: '{{prev}}',
        schedule: 'daily',
        scheduleTime: '09:00',
      },
    ],
  },
];
