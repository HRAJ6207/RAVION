/**
 * Per-user UI Appearance Preferences (Theme Accent & Layout Density)
 * Persisted in localStorage keyed by authenticated user ID and mirrored to
 * root `data-ravion-accent` / `data-ravion-density` attributes.
 */

export type ThemeAccentId = 'cyan_tactical' | 'violet_noir' | 'emerald_pulse';
export type UiDensityMode = 'standard' | 'compact';

export interface AppearancePreferences {
  accent: ThemeAccentId;
  density: UiDensityMode;
  forceReducedMotion?: boolean;
  webglFallbackEnabled?: boolean;
}

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  accent: 'cyan_tactical',
  density: 'standard',
  forceReducedMotion: false,
  webglFallbackEnabled: false,
};

export const THEME_ACCENT_OPTIONS: ReadonlyArray<{
  id: ThemeAccentId;
  name: string;
  tagline: string;
  swatchFrom: string;
  swatchTo: string;
}> = [
  {
    id: 'cyan_tactical',
    name: 'Cyan Tactical',
    tagline: 'Signature obsidian glass with luminous cyan-to-violet neon trim',
    swatchFrom: '#00E5FF',
    swatchTo: '#8B5CF6',
  },
  {
    id: 'violet_noir',
    name: 'Violet Noir',
    tagline: 'Deep amethyst telemetry glow with ultraviolet edge highlights',
    swatchFrom: '#A855F7',
    swatchTo: '#EC4899',
  },
  {
    id: 'emerald_pulse',
    name: 'Emerald Pulse',
    tagline: 'Bio-cyber emerald matrix trim with cool teal glass luminance',
    swatchFrom: '#10B981',
    swatchTo: '#06B6D4',
  },
];

const VALID_ACCENTS = new Set<ThemeAccentId>(['cyan_tactical', 'violet_noir', 'emerald_pulse']);
const VALID_DENSITIES = new Set<UiDensityMode>(['standard', 'compact']);

export function getAppearanceStorageKey(userId?: string | null): string {
  const cleanId = (userId || 'guest').trim() || 'guest';
  return `ravion_appearance_prefs_${cleanId}`;
}

export function loadAppearancePreferences(userId?: string | null): AppearancePreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_APPEARANCE_PREFERENCES };
  try {
    const raw = localStorage.getItem(getAppearanceStorageKey(userId));
    if (!raw) return { ...DEFAULT_APPEARANCE_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<AppearancePreferences>;
    return {
      accent:
        parsed.accent && VALID_ACCENTS.has(parsed.accent)
          ? parsed.accent
          : DEFAULT_APPEARANCE_PREFERENCES.accent,
      density:
        parsed.density && VALID_DENSITIES.has(parsed.density)
          ? parsed.density
          : DEFAULT_APPEARANCE_PREFERENCES.density,
      forceReducedMotion: Boolean(parsed.forceReducedMotion),
      webglFallbackEnabled: Boolean(parsed.webglFallbackEnabled),
    };
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFERENCES };
  }
}

export function saveAppearancePreferences(
  userId: string | null | undefined,
  prefs: AppearancePreferences
): AppearancePreferences {
  const normalized: AppearancePreferences = {
    accent: VALID_ACCENTS.has(prefs.accent) ? prefs.accent : DEFAULT_APPEARANCE_PREFERENCES.accent,
    density: VALID_DENSITIES.has(prefs.density)
      ? prefs.density
      : DEFAULT_APPEARANCE_PREFERENCES.density,
    forceReducedMotion: Boolean(prefs.forceReducedMotion),
    webglFallbackEnabled: Boolean(prefs.webglFallbackEnabled),
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getAppearanceStorageKey(userId), JSON.stringify(normalized));
    } catch {
      // Ignore storage quota restrictions
    }
    applyAppearanceToDocument(normalized);
  }
  return normalized;
}

export function applyAppearanceToDocument(prefs: AppearancePreferences): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.ravionAccent = prefs.accent;
  document.documentElement.dataset.ravionDensity = prefs.density;
  document.documentElement.dataset.ravionReducedMotion = prefs.forceReducedMotion
    ? 'true'
    : 'false';
}
