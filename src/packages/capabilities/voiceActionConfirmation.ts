/**
 * RAVION Voice-to-Action Confirmation Classifier
 *
 * Detects when spoken dictation or voice commands would mutate persistent state
 * (Workspace Notes, Scheduled Automations) or spend media generation quotas
 * so RIVO/RIVA chat can present a compact pre-dispatch confirmation pill/card
 * (editable target text + Cancel / Confirm) before executing.
 */
import {
  ChatToolMode,
  routeDirectChatActionIntent,
  routeDirectChatMediaIntent,
} from './chatIntentDetector.ts';

export type VoicePendingActionKind = 'note' | 'automation' | 'media';

export interface VoicePendingActionPlan {
  kind: VoicePendingActionKind;
  capabilityId: string;
  label: string;
  prompt: string;
  summary: string;
  requiresConfirmation: boolean;
}

export interface ClassifyVoiceActionInput {
  prompt: string;
  selectedTool?: ChatToolMode;
  aspectRatioOverride?: '1:1' | '16:9' | '9:16';
  hasImageAttachment?: boolean;
  hasAudioAttachment?: boolean;
  hasVideoAttachment?: boolean;
  previousAssistantText?: string;
  timezone?: string;
}

const MEDIA_ACTION_LABELS: Record<string, string> = {
  'media.image.generate': 'Generate Image',
  'media.image.edit': 'Edit Image',
  'media.image.animate': 'Animate Image',
  'media.video.generate': 'Generate Video',
  'media.music.generate': 'Compose Music',
};

/**
 * Classifies a dictated voice transcript before dispatch.
 * Returns null for ordinary conversational Q&A or vision analysis bypasses.
 */
export function classifyVoiceActionForConfirmation(
  input: ClassifyVoiceActionInput
): VoicePendingActionPlan | null {
  const prompt = (input.prompt || '').trim();
  if (!prompt) return null;

  // 1. Check media generation/edit/animate/video/music intents first
  const mediaRoute = routeDirectChatMediaIntent({
    prompt,
    selectedTool: input.selectedTool,
    aspectRatioOverride: input.aspectRatioOverride,
    hasImageAttachment: input.hasImageAttachment,
    hasAudioAttachment: input.hasAudioAttachment,
    hasVideoAttachment: input.hasVideoAttachment,
  });

  if (mediaRoute.shouldInvokeMedia && mediaRoute.action) {
    const label = MEDIA_ACTION_LABELS[mediaRoute.action] || 'Create Media';
    const ratioDetail =
      mediaRoute.action === 'media.music.generate'
        ? 'Audio track · Uses media studio quota'
        : `Aspect ${mediaRoute.aspectRatio} · Uses media studio quota`;
    return {
      kind: 'media',
      capabilityId: mediaRoute.action,
      label,
      prompt,
      summary: ratioDetail,
      requiresConfirmation: true,
    };
  }

  // 2. Check Workspace Notes & Scheduled Automation intents
  const actionRoute = routeDirectChatActionIntent({
    prompt,
    selectedTool: input.selectedTool,
    hasImageAttachment: input.hasImageAttachment,
    hasAudioAttachment: input.hasAudioAttachment,
    hasVideoAttachment: input.hasVideoAttachment,
    previousAssistantText: input.previousAssistantText,
    timezone: input.timezone,
  });

  if (!actionRoute.shouldInvokeAction || !actionRoute.action) {
    return null;
  }

  if (actionRoute.action === 'workspace.notes.create' && actionRoute.note) {
    const tagsLabel = actionRoute.note.tags.length
      ? `Tags: ${actionRoute.note.tags.map((t) => `#${t}`).join(' ')}`
      : 'Saves to Workspace Notes';
    return {
      kind: 'note',
      capabilityId: 'workspace.notes.create',
      label: 'Save Note',
      prompt,
      summary: actionRoute.note.usedPreviousTurn
        ? `Previous reply · ${tagsLabel}`
        : `"${actionRoute.note.title.slice(0, 48)}${actionRoute.note.title.length > 48 ? '…' : ''}" · ${tagsLabel}`,
      requiresConfirmation: true,
    };
  }

  if (actionRoute.action === 'automation.schedule.create' && actionRoute.automation) {
    return {
      kind: 'automation',
      capabilityId: 'automation.schedule.create',
      label: 'Schedule Automation',
      prompt,
      summary: actionRoute.automation.nextRunLabel,
      requiresConfirmation: true,
    };
  }

  return null;
}
