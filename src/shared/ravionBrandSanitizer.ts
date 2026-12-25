/**
 * RAVION White-Label Brand & Copy Sanitizer
 *
 * Ensures all user-facing badges, provider labels, modal text, and error
 * banners present RAVION, RIVO, and RIVA cleanly without exposing external
 * third-party AI vendors or internal model codenames.
 */

export function sanitizeUserFacingModelText(input: string | null | undefined): string {
  if (!input) return '';
  let text = String(input);

  // Credentials & platform configuration references
  text = text
    .replace(/\bGEMINI_API_KEY\b/g, 'RAVION Cloud credentials')
    .replace(/\bCLOUDFLARE_ACCOUNT_ID\b/g, 'RAVION High-Speed Engine credentials')
    .replace(/\bCLOUDFLARE_API_TOKEN\b/g, 'RAVION High-Speed Engine token')
    .replace(/Google AI Studio Secrets/gi, 'RAVION server configuration')
    .replace(/Google AI Studio/gi, 'RAVION Cloud Console');

  // Legacy Studio & fallback labels
  text = text
    .replace(/Fallback\s*·\s*FLUX\.?2\s*Klein\s*4B(?:\s*\(Cloudflare Workers AI\))?/gi, 'RAVION High-Speed')
    .replace(/Fallback\s*·\s*FLUX\.?1\s*Schnell(?:\s*\(Cloudflare Workers AI\))?/gi, 'RAVION High-Speed')
    .replace(/Free Studio\s*·\s*Cinematic Motion/gi, 'RAVION Studio · Motion')
    .replace(/Free Studio\s*·\s*Motion Synth/gi, 'RAVION Studio · Animate')
    .replace(/Free Studio\s*·\s*Harmonic Synth/gi, 'RAVION Studio · Audio')
    .replace(/Un-grounded\s*·\s*Free Tier/gi, 'RAVION Search · Standard');

  // Collapse verbose upstream capacity / rate-limit / unavailable model errors into friendly RAVION copy
  if (
    (/HTTP\s*404|no longer available|is not supported for generateContent|model.*not found/i.test(
      text
    ) ||
      /\bNOT_FOUND\b/.test(text)) &&
    !/LOCAL_HOST_UNREACHABLE|LOCAL_MODEL_MISSING/i.test(text)
  ) {
    return 'RAVION Cloud is updating capacity on this route. Please retry in a moment.';
  }
  if (
    (/HTTP\s*503|currently experiencing high demand|model is overloaded/i.test(text) ||
      /\bUNAVAILABLE\b/.test(text)) &&
    !/LOCAL_HOST_UNREACHABLE|LOCAL_MODEL_MISSING/i.test(text)
  ) {
    return 'RAVION Cloud is experiencing a brief traffic spike. Please retry in a moment.';
  }
  if (
    /(?:Gemini\s+API|RAVION\s+Cloud)\s+error\s*\(HTTP\s*429|RESOURCE_EXHAUSTED/i.test(text) &&
    !/daily free allowance|upgrade|LOCAL_HOST_UNREACHABLE|LOCAL_MODEL_MISSING/i.test(text)
  ) {
    return 'RAVION Cloud is temporarily at capacity. Please try again in a moment.';
  }

  // External model codenames & vendor names
  text = text
    .replace(/@cf\/[a-z0-9_./-]+/gi, 'RAVION High-Speed')
    .replace(/Cloudflare\s+Workers\s+AI/gi, 'RAVION High-Speed Visual Engine')
    .replace(/Workers\s+AI/gi, 'RAVION High-Speed Visual Engine')
    .replace(/\bCloudflare\s+Workers\b/gi, 'RAVION High-Speed Engine')
    .replace(/\bCloudflare\b/gi, 'RAVION High-Speed Engine')
    .replace(/10,000\s*Neurons\/day/gi, 'daily high-speed visual allowance')
    .replace(/\bNeuron(?:s)?\s*limit\b/gi, 'daily visual allowance')
    .replace(/\bNeurons\b/gi, 'visual credits')
    .replace(/FLUX\.?2\s*Klein(?:\s*4B)?/gi, 'RAVION High-Speed')
    .replace(/FLUX\.?1\s*Schnell/gi, 'RAVION High-Speed')
    .replace(/\bFLUX\b/gi, 'RAVION High-Speed')
    .replace(/Nano\s*Banana(?:\s*[0-9.]+)?/gi, 'RAVION Vision')
    .replace(/Omni\s*Flash(?:\s*[0-9.]+)?/gi, 'RAVION Motion')
    .replace(/gemini-omni-[a-z0-9.-]+/gi, 'RAVION Motion')
    .replace(/lyria-[a-z0-9.-]+/gi, 'RAVION Audio')
    .replace(/\bLyria(?:\s*[0-9.]+)?\b/gi, 'RAVION Audio')
    .replace(/Gemini\s+Transcribe(?:\s*[0-9.]+)?/gi, 'RAVION Audio')
    .replace(/gemini-[0-9.]+-transcribe/gi, 'RAVION Audio')
    .replace(/Gemini\s+Live(?:\s+API)?/gi, 'RAVION Live Voice')
    .replace(/Gemini\s+Free\s+Tier/gi, 'RAVION Free Engine')
    .replace(/Gemini\s+API/gi, 'RAVION Cloud')
    .replace(/gemini-[a-z0-9.-]+/gi, 'RAVION Cloud')
    .replace(/\bGoogle\s+Gemini\b/gi, 'RAVION Cloud')
    .replace(/\bGemini\b/gi, 'RAVION Cloud')
    .replace(/Local\s+Ollama(?:\s+Host)?/gi, 'RAVION Local Engine')
    .replace(/\bOllama\b/gi, 'RAVION Local')
    .replace(/\bImagen(?:\s*[0-9.]+)?\b/gi, 'RAVION Vision')
    .replace(/\bVeo(?:\s*[0-9.]+)?\b/gi, 'RAVION Motion')
    .replace(/Google\s+Search\s+Grounding/gi, 'RAVION Web Search')
    .replace(/Google\s+Search/gi, 'RAVION Web Search')
    .replace(/\bGoogle\s+Multimodal\s+Adapter\b/gi, 'RAVION Multimodal Engine')
    .replace(/\bMockMultimodalAdapter\b/gi, 'RAVION Studio Demo')
    .replace(
      /\b(?:OpenAI|ChatGPT|Anthropic|Claude|DALL[·-]?E(?:\s*[0-9]+)?|Midjourney|Stable\s+Diffusion|Stability\s+AI|Sora|Runway|ElevenLabs|Suno|Udio|Whisper)\b/gi,
      'RAVION Engine'
    )
    .replace(/\b(?:llama3(?:\.[0-9]+)?|mistral|qwen[0-9.]*)\b(?::[a-z0-9.-]+)?/gi, 'RAVION Local Model');

  // Collapse duplicate repeated labels like "RAVION Cloud / RAVION Cloud"
  text = text
    .replace(/(RAVION Cloud)(?:\s*\/\s*RAVION Cloud)+/g, '$1')
    .replace(/(RAVION Cloud)(?:\s*->\s*RAVION Cloud)+/g, '$1')
    .replace(/(RAVION Motion)(?:\s*\/\s*RAVION Motion)+/g, '$1')
    .replace(/(RAVION Vision)(?:\s*\/\s*RAVION Vision)+/g, '$1')
    .replace(/(RAVION Audio)(?:\s*\/\s*RAVION Audio)+/g, '$1')
    .replace(/(RAVION High-Speed)(?:\s*\/\s*RAVION High-Speed)+/g, '$1');

  return text;
}

export function formatRavionProviderLabel(providerId?: string | null): string {
  const normalized = (providerId || '').trim().toLowerCase();
  if (normalized === 'gemini') return 'RAVION Cloud';
  if (normalized === 'ollama') return 'RAVION Local';
  if (normalized === 'mock_simulated') return 'RAVION Demo';
  if (normalized === 'ravion_free_studio') return 'RAVION Studio';
  if (normalized === 'cloudflare-workers-ai') return 'RAVION High-Speed';
  return normalized ? sanitizeUserFacingModelText(providerId) : 'RAVION Engine';
}

export function formatRavionModelBadge(
  modelOrService?: string | null,
  providerId?: string | null,
  metadata?: Record<string, unknown> | null
): string {
  const fallbackLabel = typeof metadata?.fallbackLabel === 'string' ? metadata.fallbackLabel : '';
  const freeStudioMode = typeof metadata?.freeStudioMode === 'string' ? metadata.freeStudioMode : '';
  const modelLower = (modelOrService || '').toLowerCase();
  const providerLower = (providerId || '').toLowerCase();

  if (fallbackLabel) {
    return sanitizeUserFacingModelText(fallbackLabel);
  }
  if (freeStudioMode === 'video') return 'RAVION Studio · Motion';
  if (freeStudioMode === 'animation') return 'RAVION Studio · Animate';
  if (freeStudioMode === 'music') return 'RAVION Studio · Audio';

  if (
    providerLower === 'cloudflare-workers-ai' ||
    modelLower.includes('@cf/') ||
    modelLower.includes('flux')
  ) {
    return 'RAVION High-Speed';
  }
  if (modelLower.includes('nano-banana') || modelLower.includes('image')) {
    return 'RAVION Vision';
  }
  if (modelLower.includes('omni')) {
    return 'RAVION Motion';
  }
  if (modelLower.includes('lyria') || modelLower.includes('transcribe')) {
    return 'RAVION Audio';
  }
  if (modelLower.includes('live')) {
    return 'RAVION Live Voice';
  }
  if (providerLower === 'ollama') return 'RAVION Local';
  if (providerLower === 'mock_simulated') return 'RAVION Demo';
  if (providerLower === 'ravion_free_studio') return 'RAVION Studio';
  if (providerLower === 'gemini' || modelLower.includes('gemini')) return 'RAVION Cloud';

  return formatRavionProviderLabel(providerId);
}
