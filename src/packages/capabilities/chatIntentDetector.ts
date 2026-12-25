/**
 * RAVION Chat Multimodal Intent Detector
 *
 * Maps explicit `+` composer tool pills, uploaded/captured attachments, and
 * everyday natural-language requests to RAVION's governed capability IDs
 * without breaking normal conversational / informational questions.
 */

export type ChatToolMode =
  | 'auto'
  | 'image_generate'
  | 'image_edit'
  | 'video_generate'
  | 'image_animate'
  | 'music_generate'
  | 'audio_transcribe'
  | 'web_search';

export type DetectedCapabilityAction =
  | 'chat'
  | 'chat_with_image'
  | 'media.image.generate'
  | 'media.image.edit'
  | 'media.video.generate'
  | 'media.image.animate'
  | 'media.music.generate'
  | 'audio.transcribe'
  | 'network.search';

export interface DetectChatIntentInput {
  prompt: string;
  selectedTool?: ChatToolMode;
  aspectRatioOverride?: '1:1' | '16:9' | '9:16';
  hasImageAttachment?: boolean;
  hasAudioAttachment?: boolean;
  hasVideoAttachment?: boolean;
}

export interface DetectedChatIntent {
  action: DetectedCapabilityAction;
  reason: 'tool_selected' | 'attachment_auto' | 'natural_language' | 'default_chat';
  aspectRatio: '1:1' | '16:9' | '9:16';
  requiresImageSource?: boolean;
  requiresAudioSource?: boolean;
}

export function extractAspectRatioFromPrompt(
  prompt: string,
  fallback: '1:1' | '16:9' | '9:16'
): '1:1' | '16:9' | '9:16' {
  const lower = (prompt || '').toLowerCase();
  if (
    lower.includes('9:16') ||
    /\b(vertical|portrait|mobile reel|tiktok|youtube shorts|shorts format)\b/.test(lower)
  ) {
    return '9:16';
  }
  if (
    lower.includes('16:9') ||
    /\b(landscape|widescreen|wide screen|ultrawide|cinematic frame)\b/.test(lower)
  ) {
    return '16:9';
  }
  if (lower.includes('1:1') || /\b(square aspect|square format|square icon|square logo)\b/.test(lower)) {
    return '1:1';
  }
  return fallback;
}

function isInformationalMetaQuestion(lower: string): boolean {
  if (
    /\b(how (?:does|do|to|can i)|what (?:is|are|does) .* (?:generation|codec|tool|feature)|difference between|explain (?:how|what))\b/.test(
      lower
    )
  ) {
    // Still allow live/latest web search if explicitly asking for current events
    if (/\b(latest|today|current|news|price of|weather|score)\b/.test(lower)) {
      return false;
    }
    return true;
  }

  const startsWithMeta =
    /^(what is|what are|what does|how does|how do|how is|why does|why do|why is|explain|describe|tell me about|compare|difference between)\b/.test(
      lower
    );
  if (!startsWithMeta) return false;
  // Still treat as search if explicitly asking for live/latest/current events
  if (/\b(latest|today|current|news|price of|weather|score)\b/.test(lower)) {
    return false;
  }
  // If user is asking about an attached image ("what is in this photo?"), caller checks attachments first.
  return true;
}

export function detectChatCapabilityIntent(input: DetectChatIntentInput): DetectedChatIntent {
  const prompt = (input.prompt || '').trim();
  const lower = prompt.toLowerCase();
  const tool = input.selectedTool || 'auto';

  // 1. Explicit `+` Tool Chip selected by the user
  if (tool !== 'auto') {
    switch (tool) {
      case 'image_generate':
        return {
          action: 'media.image.generate',
          reason: 'tool_selected',
          aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '1:1'),
        };
      case 'image_edit':
        return {
          action: 'media.image.edit',
          reason: 'tool_selected',
          aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '1:1'),
          requiresImageSource: true,
        };
      case 'video_generate':
        return {
          action: 'media.video.generate',
          reason: 'tool_selected',
          aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '16:9'),
        };
      case 'image_animate':
        return {
          action: 'media.image.animate',
          reason: 'tool_selected',
          aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '16:9'),
          requiresImageSource: true,
        };
      case 'music_generate':
        return {
          action: 'media.music.generate',
          reason: 'tool_selected',
          aspectRatio: '16:9',
        };
      case 'audio_transcribe':
        return {
          action: 'audio.transcribe',
          reason: 'tool_selected',
          aspectRatio: '16:9',
          requiresAudioSource: true,
        };
      case 'web_search':
        return {
          action: 'network.search',
          reason: 'tool_selected',
          aspectRatio: '16:9',
        };
    }
  }

  // 2. Attachment-driven routing
  if (input.hasAudioAttachment) {
    return {
      action: 'audio.transcribe',
      reason: 'attachment_auto',
      aspectRatio: '16:9',
      requiresAudioSource: true,
    };
  }

  if (input.hasImageAttachment) {
    if (
      /\b(animate|motion|move|living|bring .* to life|turn .* into .* video|make .* video|image to video)\b/.test(
        lower
      )
    ) {
      return {
        action: 'media.image.animate',
        reason: 'attachment_auto',
        aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '16:9'),
        requiresImageSource: true,
      };
    }

    if (
      /\b(edit|modify|change|replace|remove|erase|add .* to|put .* in|restyle|transform|colorize|background|make it look|turn .* into)\b/.test(
        lower
      )
    ) {
      return {
        action: 'media.image.edit',
        reason: 'attachment_auto',
        aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '1:1'),
        requiresImageSource: true,
      };
    }

    return {
      action: 'chat_with_image',
      reason: 'attachment_auto',
      aspectRatio: '1:1',
    };
  }

  // 3. Natural language detection (guard pure informational/meta questions)
  if (!lower || isInformationalMetaQuestion(lower)) {
    return {
      action: 'chat',
      reason: 'default_chat',
      aspectRatio: '1:1',
    };
  }

  // Video animation (referencing previous/uploaded image, e.g. "animate this", "animate it", "is image ko animate karo")
  if (
    /\b(animate\s+(?:this|that|it|the|my|last|previous)(?:\s+(?:last|previous|recent))?(?:\s+(?:image|photo|picture|scene|pic))?|image[- ]to[- ]video|make\s+(?:(?:this|that|the|my|last|previous|recent)\s+){1,2}(?:image|photo|picture|pic)\s+move|bring\s+(?:(?:this|that|the|my|last|previous|recent)\s+){1,2}(?:image|photo|picture|pic)\s+to\s+life)\b/.test(
      lower
    ) ||
    /\b(?:image|photo|pic|picture|tasveer)\s+(?:ko\s+)?animate\s*(?:karo|kar\s*do|kar\s*de|kardo)?\b/.test(
      lower
    ) ||
    /^animate\b/.test(lower)
  ) {
    return {
      action: 'media.image.animate',
      reason: 'natural_language',
      aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '16:9'),
      requiresImageSource: true,
    };
  }

  // Video generation (English + Hinglish)
  if (
    /\b(create|generate|make|render|produce|shoot)\s+(?:me\s+)?(?:[\w:-]+\s+){0,5}?(?:video|clip|reel)\b/.test(
      lower
    ) ||
    /\b(?:ek\s+)?(?:video|reel|clip)\s+(?:banao|bana\s*do|bana\s*de|generate\s*karo|create\s*karo)\b/.test(
      lower
    ) ||
    /\b(?:banao|bana\s*do|bana\s*de)\s+(?:ek\s+)?(?:[\w:-]+\s+){0,4}?(?:video|reel|clip)\b/.test(
      lower
    ) ||
    /^(?:generate|create|make|render)\s+(?:a\s+|an\s+)?video\b/.test(lower)
  ) {
    return {
      action: 'media.video.generate',
      reason: 'natural_language',
      aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '16:9'),
    };
  }

  // Image editing (English + Hinglish)
  if (
    /\b(edit|modify|refine|restyle|transform|update|retouch)\s+(?:(?:this|that|the|last|previous|recent|my)\s+){1,2}(?:image|photo|picture|pic|artwork|logo)\b/.test(
      lower
    ) ||
    /\b(?:is|yeh|last|previous)\s+(?:image|photo|pic|picture|tasveer)\s+(?:ko\s+)?(?:edit|modify|restyle|change)\s*(?:karo|kar\s*do|kar\s*de|kardo)?\b/.test(
      lower
    ) ||
    /^(?:edit|modify|restyle|retouch)\s+(?:this\s+)?image\b/.test(lower)
  ) {
    return {
      action: 'media.image.edit',
      reason: 'natural_language',
      aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '1:1'),
      requiresImageSource: true,
    };
  }

  // Music generation (English + Hinglish)
  if (
    /\b(create|generate|compose|make|write|produce)\s+(?:me\s+)?(?:[\w:-]+\s+){0,5}?(?:music|song|track|beat|beats|melody|soundtrack|instrumental)\b/.test(
      lower
    ) ||
    /\b(?:ek\s+)?(?:music|song|gaana|beat|track|soundtrack)\s+(?:banao|bana\s*do|bana\s*de|compose\s*karo|generate\s*karo|create\s*karo)\b/.test(
      lower
    ) ||
    /\b(?:banao|bana\s*do|bana\s*de)\s+(?:ek\s+)?(?:[\w:-]+\s+){0,4}?(?:music|song|gaana|beat|track|soundtrack)\b/.test(
      lower
    ) ||
    /^(?:generate|create|compose)\s+(?:a\s+|some\s+)?(?:music|song|track|beat)\b/.test(lower) ||
    /\bbackground music\b/.test(lower)
  ) {
    return {
      action: 'media.music.generate',
      reason: 'natural_language',
      aspectRatio: '16:9',
    };
  }

  // Image generation (covers "create an image", "draw...", "generate a picture/photo", Hinglish "ek image banao", etc.)
  const imageNoun =
    '(?:image|picture|photo|pic|artwork|illustration|logo|poster|wallpaper|portrait|avatar|icon|scene)';
  if (
    new RegExp(
      `\\b(create|generate|make|draw|paint|sketch|illustrate|render|design|produce|show|give)\\s+(?:me\\s+)?(?:[\\w:-]+\\s+){0,6}?${imageNoun}\\b`
    ).test(lower) ||
    /\b(?:please|can you|could you|will you)\s+(?:draw|paint|sketch|illustrate)\b/.test(lower) ||
    /\b(?:please|can you|could you|will you)\s+(?:create|generate|make|design|render)\s+(?:me\s+)?(?:a|an|some|the)?\s*(?:[\w:-]+\s+){0,5}?(?:image|picture|photo|pic|artwork|illustration|logo|poster|wallpaper|portrait|avatar|icon)\b/.test(
      lower
    ) ||
    /^(?:draw|paint|sketch|illustrate)\s+/.test(lower) ||
    /^(?:an?\s+)?(?:image|picture|photo|pic|wallpaper|poster|logo|illustration|artwork|portrait)\s+(?:of|for|about|showing)\b/.test(
      lower
    ) ||
    /\b(?:ek\s+)?(?:image|photo|pic|picture|poster|wallpaper|logo|tasveer)\s+(?:banao|bana\s*do|bana\s*de|generate\s*karo|create\s*karo)\b/.test(
      lower
    ) ||
    /\b(?:banao|bana\s*do|bana\s*de)\s+(?:ek\s+)?(?:[\w:-]+\s+){0,4}?(?:image|photo|pic|picture|poster|wallpaper|logo|tasveer)\b/.test(
      lower
    ) ||
    /\b(?:create|generate)\s+image\b/.test(lower)
  ) {
    return {
      action: 'media.image.generate',
      reason: 'natural_language',
      aspectRatio: input.aspectRatioOverride || extractAspectRatioFromPrompt(prompt, '1:1'),
    };
  }

  // Audio transcription
  if (
    /\b(transcribe (?:audio|this|my voice|recording|file)|audio to text|speech to text)\b/.test(
      lower
    )
  ) {
    return {
      action: 'audio.transcribe',
      reason: 'natural_language',
      aspectRatio: '16:9',
      requiresAudioSource: true,
    };
  }

  // Live web search
  if (
    /^(?:search (?:the )?web|web search|search online|look up|google|find latest)\b/.test(lower) ||
    /\b(search the web|search online|latest news|current events|what is the latest|who won .* (?:today|yesterday|202\d)|live score)\b/.test(
      lower
    )
  ) {
    return {
      action: 'network.search',
      reason: 'natural_language',
      aspectRatio: '16:9',
    };
  }

  return {
    action: 'chat',
    reason: 'default_chat',
    aspectRatio: '1:1',
  };
}

export type DirectChatMediaAction =
  | 'media.image.generate'
  | 'media.image.edit'
  | 'media.image.animate'
  | 'media.video.generate'
  | 'media.music.generate';

const DIRECT_CHAT_MEDIA_ACTIONS: ReadonlySet<DetectedCapabilityAction> = new Set([
  'media.image.generate',
  'media.image.edit',
  'media.image.animate',
  'media.video.generate',
  'media.music.generate',
]);

export interface DirectChatMediaRoute {
  shouldInvokeMedia: boolean;
  action: DirectChatMediaAction | null;
  prompt: string;
  aspectRatio: '1:1' | '16:9' | '9:16';
  requiresImageSource: boolean;
  reason: DetectedChatIntent['reason'];
}

/**
 * Shared direct chat-intent router for RIVO/RIVA chat surfaces and
 * POST /api/intelligence/stream covering image generate, edit, animate,
 * video generate, and music generate capability contracts.
 */
export function routeDirectChatMediaIntent(input: DetectChatIntentInput): DirectChatMediaRoute {
  const prompt = (input.prompt || '').trim();
  const detected = detectChatCapabilityIntent({
    ...input,
    prompt,
  });
  const isMedia = DIRECT_CHAT_MEDIA_ACTIONS.has(detected.action);
  return {
    shouldInvokeMedia: isMedia,
    action: isMedia ? (detected.action as DirectChatMediaAction) : null,
    prompt,
    aspectRatio: detected.aspectRatio,
    requiresImageSource: Boolean(detected.requiresImageSource),
    reason: detected.reason,
  };
}

export interface DirectChatImageRoute {
  shouldInvokeImageGenerate: boolean;
  prompt: string;
  aspectRatio: '1:1' | '16:9' | '9:16';
  reason: DetectedChatIntent['reason'];
}

/**
 * Backwards-compatible image-generation route helper delegating to
 * `routeDirectChatMediaIntent`.
 */
export function routeDirectChatImageIntent(input: DetectChatIntentInput): DirectChatImageRoute {
  const media = routeDirectChatMediaIntent(input);
  return {
    shouldInvokeImageGenerate: media.action === 'media.image.generate',
    prompt: media.prompt,
    aspectRatio: media.aspectRatio,
    reason: media.reason,
  };
}

// ---------------------------------------------------------------------------
// Direct Chat Action Intent Router (Workspace Notes & Scheduled Automations)
// ---------------------------------------------------------------------------

export type DirectChatActionType = 'workspace.notes.create' | 'automation.schedule.create';

export interface DirectChatNotePayload {
  title: string;
  content: string;
  tags: string[];
  usedPreviousTurn: boolean;
}

export interface DirectChatAutomationPayload {
  name: string;
  prompt: string;
  schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
  scheduleTime?: string; // 24h "HH:MM"
  timezone: string;
  isOneShot: boolean;
  nextRunLabel: string;
}

export interface DirectChatActionRoute {
  shouldInvokeAction: boolean;
  action: DirectChatActionType | null;
  note?: DirectChatNotePayload;
  automation?: DirectChatAutomationPayload;
}

export interface DetectChatActionInput extends DetectChatIntentInput {
  previousAssistantText?: string;
  timezone?: string;
}

const NOTE_TITLE_MAX_LEN = 120;
const NOTE_CONTENT_MAX_LEN = 2000;
const NOTE_MAX_TAGS = 8;
const NOTE_TAG_MAX_LEN = 32;
const AUTOMATION_NAME_MAX_LEN = 120;
const AUTOMATION_PROMPT_MAX_LEN = 4000;

/**
 * Validates an IANA timezone string using Intl.DateTimeFormat; falls back to 'UTC'.
 */
export function validateIanaTimezone(rawTimezone?: string): string {
  const candidate = typeof rawTimezone === 'string' ? rawTimezone.trim() : '';
  if (!candidate || candidate.length > 64) return 'UTC';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

/**
 * Produces a concise human-readable schedule readout for confirmation cards.
 */
export function formatScheduleWindowLabel(
  schedule: 'manual' | 'hourly' | 'daily' | 'weekly',
  scheduleTime: string | undefined,
  timezone: string,
  isOneShot = false
): string {
  const tz = validateIanaTimezone(timezone);
  const timePart = scheduleTime ? ` at ${scheduleTime}` : '';
  if (isOneShot) return `Reminder${timePart} (${tz})`;
  switch (schedule) {
    case 'hourly':
      return `Hourly (${tz})`;
    case 'daily':
      return `Daily${timePart} (${tz})`;
    case 'weekly':
      return `Weekly${timePart} (${tz})`;
    default:
      return `On-demand (${tz})`;
  }
}

function extractHashtags(raw: string): string[] {
  const found = new Set<string>();
  const matches = raw.match(/#([a-zA-Z0-9_-]{1,32})/g) || [];
  for (const m of matches) {
    const clean = m.slice(1).toLowerCase().slice(0, NOTE_TAG_MAX_LEN);
    if (clean) found.add(clean);
    if (found.size >= NOTE_MAX_TAGS) break;
  }
  if (found.size === 0) found.add('chat');
  return Array.from(found).slice(0, NOTE_MAX_TAGS);
}

function deriveNoteTitle(content: string): string {
  const firstLine = content
    .split(/\r?\n/)[0]
    .replace(/#([a-zA-Z0-9_-]+)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = firstLine || 'Saved Chat Note';
  return base.length > NOTE_TITLE_MAX_LEN ? `${base.slice(0, NOTE_TITLE_MAX_LEN - 3)}...` : base;
}

function isExplicitVisionAnalysisRequest(lower: string): boolean {
  return /\b(what (?:do you see|is in this (?:photo|image|picture|frame|camera))|describe (?:this |the )?(?:photo|image|camera|scene|snapshot)|analyze (?:this |the )?(?:photo|image|camera|screenshot)|look at (?:this|the camera))\b/.test(
    lower
  );
}

function parseClockTime24h(text: string): string | undefined {
  const lower = text.toLowerCase();
  // "8:30 am", "9 pm", "08:00", "at 8", "subah 8 baje", "shaam 6 baje", "raat 10 baje"
  const explicitMatch = lower.match(/\b(?:at\s+|@)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (explicitMatch) {
    let hour = Number(explicitMatch[1]);
    const min = Number(explicitMatch[2] || '0');
    const mer = explicitMatch[3];
    if (hour >= 1 && hour <= 12 && min >= 0 && min <= 59) {
      if (mer === 'pm' && hour < 12) hour += 12;
      if (mer === 'am' && hour === 12) hour = 0;
      return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  const twentyFourMatch = lower.match(/\b(?:at\s+|@)(\d{1,2}):(\d{2})\b/);
  if (twentyFourMatch) {
    const hour = Number(twentyFourMatch[1]);
    const min = Number(twentyFourMatch[2]);
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  const hinglishTime = lower.match(/\b(subah|morning|dopahar|shaam|evening|raat|night)?\s*(\d{1,2})(?::(\d{2}))?\s*baje\b/);
  if (hinglishTime) {
    const period = hinglishTime[1] || '';
    let hour = Number(hinglishTime[2]);
    const min = Number(hinglishTime[3] || '0');
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      if ((period === 'shaam' || period === 'evening' || period === 'raat' || period === 'night') && hour >= 1 && hour < 12) {
        hour += 12;
      } else if (period === 'dopahar' && hour >= 1 && hour < 12) {
        hour += 12;
      } else if ((period === 'subah' || period === 'morning') && hour === 12) {
        hour = 0;
      }
      return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  const bareAtHour = lower.match(/\bat\s+(\d{1,2})\b(?!\s*(?:%|px|sec|second|min|minute|hour|day|week|month|year))/);
  if (bareAtHour) {
    let hour = Number(bareAtHour[1]);
    if (hour >= 0 && hour <= 23) {
      if (/\b(evening|night|tonight|afternoon)\b/.test(lower) && hour >= 1 && hour < 12) {
        hour += 12;
      }
      return `${String(hour).padStart(2, '0')}:00`;
    }
  }

  if (/\bmorning\b|\bsubah\b/.test(lower)) return '08:00';
  if (/\bevening\b|\bshaam\b/.test(lower)) return '18:00';
  if (/\bnight\b|\braat\b/.test(lower)) return '21:00';
  if (/\bnoon\b|\bdopahar\b/.test(lower)) return '12:00';
  return undefined;
}

/**
 * Shared direct chat-intent router for Workspace Notes creation and scheduled
 * Automation triggers. Strictly preserves normal Q&A, media generation/editing/
 * animation/video/music routes, and vision/camera analysis bypasses.
 */
export function routeDirectChatActionIntent(input: DetectChatActionInput): DirectChatActionRoute {
  const rawPrompt = (input.prompt || '').trim();
  if (!rawPrompt) return { shouldInvokeAction: false, action: null };

  // Never hijack explicit `+` tool pills or attachment/vision requests
  if (
    (input.selectedTool && input.selectedTool !== 'auto') ||
    input.hasImageAttachment ||
    input.hasAudioAttachment ||
    input.hasVideoAttachment
  ) {
    return { shouldInvokeAction: false, action: null };
  }

  const lower = rawPrompt.toLowerCase();

  // Preserve informational meta questions and explicit vision/camera analysis
  if (isInformationalMetaQuestion(lower) || isExplicitVisionAnalysisRequest(lower)) {
    return { shouldInvokeAction: false, action: null };
  }

  // Never intercept existing multimodal media intents
  const mediaCheck = routeDirectChatMediaIntent({
    prompt: rawPrompt,
    selectedTool: input.selectedTool,
    hasImageAttachment: input.hasImageAttachment,
    hasAudioAttachment: input.hasAudioAttachment,
    hasVideoAttachment: input.hasVideoAttachment,
  });
  if (mediaCheck.shouldInvokeMedia) {
    return { shouldInvokeAction: false, action: null };
  }

  // 1. Workspace Note Save Intent (English + Hinglish)
  const notePrefixes: RegExp[] = [
    /^(?:please\s+)?(?:save|store|keep)\s+(?:this|that|it|above|last\s+reply|last\s+message)\s+(?:as|in|to|into)\s+(?:a\s+|my\s+)?notes?(?:\s*[:\-–]\s*(.*))?$/is,
    /^(?:please\s+)?(?:save|add)\s+(?:to|into)\s+(?:my\s+)?notes?\s*[:\-–]?\s*(.+)$/is,
    /^(?:please\s+)?(?:note\s+down|jot\s+down|take\s+a\s+note|make\s+a\s+note|create\s+a\s+note|save\s+a\s+note|save\s+as\s+a?\s*note)\s*[:\-–]?\s*(.*)$/is,
    /^(?:please\s+)?note\s*:\s*(.+)$/is,
    // Hinglish note commands
    /^(?:isey|ise|isko|is\s+ko|ye|yeh|iss?\s+(?:answer|reply|message))\s+(?:ko\s+)?notes?\s+(?:mein|me|main)\s+(?:save|daal|likh)\s*(?:karo|kar\s*do|kar\s*de|kardo|do)?(?:\s*[:\-–]\s*(.*))?$/is,
    /^(?:ek\s+)?note\s+(?:mein|me|main)?\s*(?:save|likh|banao|bana|daal)\s*(?:karo|kar\s*do|kar\s*de|kardo|do)?\s*[:\-–]?\s*(.*)$/is,
    /^notes?\s+(?:mein|me|main)\s+save\s*(?:karo|kar\s*do|kardo)?\s*[:\-–]?\s*(.*)$/is,
  ];

  for (const pattern of notePrefixes) {
    const match = rawPrompt.match(pattern);
    if (match) {
      const inlineContent = (match[1] || '').replace(/^(?:that|this)\s+/i, '').trim();
      const prevAssistant = (input.previousAssistantText || '').trim();
      const usedPreviousTurn = !inlineContent && prevAssistant.length > 0;
      const rawContent = inlineContent || prevAssistant;
      if (!rawContent) {
        return { shouldInvokeAction: false, action: null };
      }

      const content = rawContent.slice(0, NOTE_CONTENT_MAX_LEN);
      const tags = extractHashtags(rawPrompt);
      const title = deriveNoteTitle(inlineContent || prevAssistant);
      return {
        shouldInvokeAction: true,
        action: 'workspace.notes.create',
        note: {
          title,
          content,
          tags,
          usedPreviousTurn,
        },
      };
    }
  }

  // 2. Scheduled Automation / Reminder Intent (English + Hinglish)
  const isAutomationMatch =
    /\b(remind\s+me\s+(?:every|each|daily|hourly|weekly|tomorrow|today|at|in)|set\s+(?:a|an)\s+(?:daily|hourly|weekly|morning|evening|nightly)?\s*reminder|schedule\s+(?:a|an|my|the)?\s*(?:hourly|daily|weekly|recurring|morning|evening)?\s*(?:summary|briefing|digest|check|report|update|task|automation|workflow|reminder)|create\s+(?:a|an)\s+(?:scheduled\s+)?(?:automation|workflow|reminder)|automate\s+(?:a|my|the|hourly|daily|weekly)|every\s+(?:morning|day|evening|night|hour|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+at\s+\d{1,2})\b/i.test(
      rawPrompt
    ) ||
    /\b(?:har\s+(?:roz|din|subah|shaam|ghante|hafte)|roz|daily)\s+(?:[\w:]+\s+){0,4}?(?:baje|remind|yaad|summary|report|update|bhejo|karo|kardo)\b/i.test(
      rawPrompt
    ) ||
    /\b(?:reminder|automation)\s+(?:laga|set|banao|schedule)\s*(?:do|karo|kar\s*do|kardo)?\b/i.test(
      rawPrompt
    );

  if (isAutomationMatch) {
    const timezone = validateIanaTimezone(input.timezone);
    const scheduleTime = parseClockTime24h(rawPrompt);

    let schedule: 'manual' | 'hourly' | 'daily' | 'weekly' = 'daily';
    let isOneShot = false;

    if (/\b(every\s+hour|hourly|har\s+ghante)\b/i.test(lower)) {
      schedule = 'hourly';
    } else if (
      /\b(every\s+week|weekly|every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|har\s+hafte)\b/i.test(
        lower
      )
    ) {
      schedule = 'weekly';
    } else if (
      /\b(every\s+(?:morning|day|evening|night)|daily|har\s+(?:roz|din|subah|shaam)|roz)\b/i.test(
        lower
      )
    ) {
      schedule = 'daily';
    } else if (/\b(tomorrow|today|later|once|one[- ]shot)\b/i.test(lower)) {
      schedule = 'daily';
      isOneShot = true;
    }

    // Build clean concise workflow name & prompt
    const cleanPrompt = rawPrompt.slice(0, AUTOMATION_PROMPT_MAX_LEN);
    const strippedForName = rawPrompt
      .replace(/^(?:please\s+)?(?:remind me|schedule|create an automation to|create a reminder to|set a reminder to|automate)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const rawName = strippedForName || 'Scheduled RAVION Workflow';
    const capitalized = rawName.charAt(0).toUpperCase() + rawName.slice(1);
    const name =
      capitalized.length > AUTOMATION_NAME_MAX_LEN
        ? `${capitalized.slice(0, AUTOMATION_NAME_MAX_LEN - 3)}...`
        : capitalized;

    return {
      shouldInvokeAction: true,
      action: 'automation.schedule.create',
      automation: {
        name,
        prompt: cleanPrompt,
        schedule,
        scheduleTime,
        timezone,
        isOneShot,
        nextRunLabel: formatScheduleWindowLabel(schedule, scheduleTime, timezone, isOneShot),
      },
    };
  }

  return { shouldInvokeAction: false, action: null };
}

