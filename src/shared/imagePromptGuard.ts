/**
 * Lightweight Subject-First Prompt Guard for Image Generation
 *
 * Detects prompts composed purely of generic quality/lighting/camera adjectives
 * (e.g., "ultra-realistic, 8K, cinematic lighting, masterpiece") without a concrete
 * subject so users can name a specific subject before spending image-generation
 * quota or Cloudflare Workers AI Neurons on a random scene.
 */

export const SUBJECT_IDEA_PRESETS: readonly string[] = [
  'A sleek obsidian cyber-observatory perched on a misty alpine ridge',
  'A lone astronaut standing beside a glowing crystalline canyon at dusk',
  'A steaming ceramic espresso cup on a rain-streaked cafe windowsill',
  'A luminous holographic owl perched on a neon-lit rain-soaked streetlamp',
];

const GENERIC_QUALITY_PHRASES: readonly string[] = [
  'ultra realistic',
  'hyper realistic',
  'photo realistic',
  'cinematic lighting',
  'volumetric lighting',
  'dramatic lighting',
  'studio lighting',
  'rim lighting',
  'soft lighting',
  'natural lighting',
  'ambient lighting',
  'golden hour',
  'blue hour',
  'best quality',
  'high quality',
  'highest quality',
  'masterpiece quality',
  'high resolution',
  'super resolution',
  'high detail',
  'highly detailed',
  'ultra detailed',
  'hyper detailed',
  'intricate details',
  'fine details',
  'sharp focus',
  'depth of field',
  'shallow depth of field',
  'ray tracing',
  'path tracing',
  'unreal engine',
  'unreal engine 5',
  'octane render',
  'trending on artstation',
  'award winning',
  'color grading',
  'film grain',
  '35mm film',
  '85mm lens',
  '50mm lens',
  'raw photo',
  'digital art',
  'concept art',
  'fine art',
  'art style',
  'visual style',
  'aspect ratio',
  'wide angle',
  'close up',
  'full hd',
  'ultra hd',
  'next gen',
  'cinematic shot',
  'movie still',
  'film still',
  'professional photography',
  'vivid colors',
  'vibrant colors',
  'rich textures',
  'bokeh background',
];

const GENERIC_QUALITY_TOKENS: ReadonlySet<string> = new Set([
  // Quality / resolution / detail adjectives
  'ultra',
  'hyper',
  'super',
  'mega',
  'extreme',
  'insane',
  'realistic',
  'realism',
  'photorealistic',
  'photorealism',
  'hyperreal',
  'ultrareal',
  'masterpiece',
  'epic',
  'stunning',
  'amazing',
  'awesome',
  'beautiful',
  'gorgeous',
  'breathtaking',
  'incredible',
  'perfect',
  'flawless',
  'aesthetic',
  'detailed',
  'details',
  'detail',
  'intricate',
  'sharp',
  'crisp',
  'clean',
  'smooth',
  'sleek',
  'polished',
  'professional',
  'pro',
  'high',
  'highest',
  'best',
  'top',
  'premium',
  'luxury',
  'quality',
  'resolution',
  'res',
  '8k',
  '4k',
  '12k',
  '16k',
  '2k',
  'hd',
  'fhd',
  'uhd',
  'hdr',
  'raw',
  // Lighting / atmosphere / color adjectives
  'cinematic',
  'lighting',
  'light',
  'lights',
  'lit',
  'volumetric',
  'dramatic',
  'moody',
  'vibrant',
  'vivid',
  'colorful',
  'atmospheric',
  'ethereal',
  'surreal',
  'dreamy',
  'glowing',
  'glow',
  'neon',
  'dark',
  'bright',
  'soft',
  'warm',
  'cool',
  'neon',
  'futuristic',
  'modern',
  'minimalist',
  'glossy',
  'matte',
  'shiny',
  'metallic',
  'texture',
  'textures',
  'textured',
  'color',
  'colors',
  'colour',
  'colours',
  'graded',
  'grading',
  'tone',
  'tones',
  'shadow',
  'shadows',
  'highlight',
  'highlights',
  'contrast',
  'saturation',
  'symmetry',
  'symmetrical',
  // Camera / render / medium buzzwords
  'render',
  'rendered',
  'rendering',
  'octane',
  'vray',
  'blender',
  '3d',
  '2d',
  'cgi',
  'vfx',
  'photo',
  'photograph',
  'photography',
  'photographic',
  'shot',
  'still',
  'image',
  'picture',
  'pic',
  'art',
  'artwork',
  'artistic',
  'illustration',
  'painting',
  'drawing',
  'style',
  'styled',
  'design',
  'focus',
  'focused',
  'bokeh',
  '35mm',
  '50mm',
  '85mm',
  'dslr',
  'imax',
  'iso',
  'lens',
  'camera',
  'angle',
  'wide',
  'macro',
  'scene',
  'background',
  'composition',
  'framing',
  // Filler / connectors
  'a',
  'an',
  'the',
  'and',
  'or',
  'with',
  'without',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'by',
  'from',
  'into',
  'very',
  'really',
  'extremely',
  'truly',
  'pure',
  'full',
  'max',
  'maximum',
  'more',
  'most',
  'make',
  'create',
  'generate',
  'draw',
  'show',
  'me',
  'something',
  'anything',
]);

export interface ImagePromptSubjectAnalysis {
  needsSubject: boolean;
  reason?: string;
  suggestedSubject: string;
}

export function analyzeImagePromptSubject(
  prompt: string,
  suggestionIndex = 0
): ImagePromptSubjectAnalysis {
  const suggestedSubject =
    SUBJECT_IDEA_PRESETS[Math.abs(suggestionIndex) % SUBJECT_IDEA_PRESETS.length];
  const trimmed = (prompt || '').trim();
  if (!trimmed) {
    return { needsSubject: false, suggestedSubject };
  }

  let normalized = trimmed
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return {
      needsSubject: true,
      reason:
        'Name a concrete subject (for example, a place, object, or character) so your generation quota and Neurons are not spent on a random scene.',
      suggestedSubject,
    };
  }

  for (const phrase of GENERIC_QUALITY_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    normalized = normalized.replace(new RegExp(`\\b${escaped}\\b`, 'g'), ' ');
  }

  const remainingTokens = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((token) => token.length > 0 && !GENERIC_QUALITY_TOKENS.has(token));

  if (remainingTokens.length === 0) {
    return {
      needsSubject: true,
      reason:
        'This prompt only lists quality or style modifiers without a clear subject. Name a specific subject first instead of burning Neurons on a random scene.',
      suggestedSubject,
    };
  }

  return { needsSubject: false, suggestedSubject };
}

export function prependSubjectIdea(currentPrompt: string, subjectIdea: string): string {
  const cleanSubject = subjectIdea.trim().replace(/[.,;:\s]+$/, '');
  const cleanPrompt = (currentPrompt || '').trim();
  if (!cleanPrompt) return cleanSubject;
  return `${cleanSubject}, ${cleanPrompt}`;
}
