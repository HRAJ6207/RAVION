/**
 * Editorial Motion Mood Palettes (optional layer alongside theme accents)
 *
 * Keeps `#030712` (`obsidian-default`) as the default baseline while allowing
 * users to switch between mood-reactive ambient backdrops without modifying
 * existing `ThemeAccentId` / `AppearancePreferences` contracts.
 */

export type EditorialMoodPaletteId =
  | 'obsidian-default'
  | 'crimson-velvet'
  | 'amber-gold'
  | 'violet-swirl';

export interface EditorialMoodPaletteOption {
  id: EditorialMoodPaletteId;
  name: string;
  tagline: string;
  canvas: string;
  swatchFrom: string;
  swatchTo: string;
  ringClass: string;
}

export const DEFAULT_EDITORIAL_MOOD: EditorialMoodPaletteId = 'obsidian-default';

export const EDITORIAL_MOOD_OPTIONS: ReadonlyArray<EditorialMoodPaletteOption> = [
  {
    id: 'obsidian-default',
    name: 'Obsidian Default',
    tagline: 'Baseline #030712 canvas with calibrated cyan-violet luminance',
    canvas: '#030712',
    swatchFrom: '#00E5FF',
    swatchTo: '#8B5CF6',
    ringClass: 'ring-cyan-400',
  },
  {
    id: 'crimson-velvet',
    name: 'Crimson Velvet',
    tagline: 'Editorial dark ruby undertone with warm rose ambient crossfade',
    canvas: '#090407',
    swatchFrom: '#E11D48',
    swatchTo: '#FB7185',
    ringClass: 'ring-rose-400',
  },
  {
    id: 'amber-gold',
    name: 'Amber Gold',
    tagline: 'Warm obsidian bronze with gilded amber edge highlights',
    canvas: '#090603',
    swatchFrom: '#F59E0B',
    swatchTo: '#FDE68A',
    ringClass: 'ring-amber-400',
  },
  {
    id: 'violet-swirl',
    name: 'Violet Swirl',
    tagline: 'Nocturne ultraviolet bloom with soft magenta atmospheric glow',
    canvas: '#06040c',
    swatchFrom: '#A855F7',
    swatchTo: '#EC4899',
    ringClass: 'ring-violet-400',
  },
];

const VALID_MOODS = new Set<EditorialMoodPaletteId>([
  'obsidian-default',
  'crimson-velvet',
  'amber-gold',
  'violet-swirl',
]);

const MOOD_CHANGE_EVENT = 'ravion-editorial-mood-change';

export function getEditorialMoodStorageKey(userId?: string | null): string {
  const cleanId = (userId || 'global').trim() || 'global';
  return `ravion_editorial_mood_${cleanId}`;
}

export function loadEditorialMood(userId?: string | null): EditorialMoodPaletteId {
  if (typeof window === 'undefined') return DEFAULT_EDITORIAL_MOOD;
  try {
    const raw =
      localStorage.getItem(getEditorialMoodStorageKey(userId)) ||
      localStorage.getItem(getEditorialMoodStorageKey('global'));
    if (raw && VALID_MOODS.has(raw as EditorialMoodPaletteId)) {
      return raw as EditorialMoodPaletteId;
    }
    return DEFAULT_EDITORIAL_MOOD;
  } catch {
    return DEFAULT_EDITORIAL_MOOD;
  }
}

export function applyEditorialMoodToDocument(mood: EditorialMoodPaletteId): void {
  if (typeof document === 'undefined') return;
  const resolved = VALID_MOODS.has(mood) ? mood : DEFAULT_EDITORIAL_MOOD;
  document.documentElement.dataset.ravionMood = resolved;
}

export function saveEditorialMood(
  mood: EditorialMoodPaletteId,
  userId?: string | null
): EditorialMoodPaletteId {
  const normalized = VALID_MOODS.has(mood) ? mood : DEFAULT_EDITORIAL_MOOD;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getEditorialMoodStorageKey(userId), normalized);
      if (userId) {
        localStorage.setItem(getEditorialMoodStorageKey('global'), normalized);
      }
    } catch {
      // Ignore storage quota restrictions
    }
    applyEditorialMoodToDocument(normalized);
    window.dispatchEvent(
      new CustomEvent<EditorialMoodPaletteId>(MOOD_CHANGE_EVENT, { detail: normalized })
    );
  }
  return normalized;
}

export function subscribeEditorialMood(
  listener: (mood: EditorialMoodPaletteId) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const custom = event as CustomEvent<EditorialMoodPaletteId>;
    if (custom.detail && VALID_MOODS.has(custom.detail)) {
      listener(custom.detail);
    }
  };
  window.addEventListener(MOOD_CHANGE_EVENT, handler);
  return () => window.removeEventListener(MOOD_CHANGE_EVENT, handler);
}
