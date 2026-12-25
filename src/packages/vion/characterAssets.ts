/**
 * REVION VION Companion — Official Character Asset Registry & State Mapping Verification (Phase 9C)
 *
 * Centralizes all official VION character artwork assets grounded in the supplied
 * Female and Male VION character reference sheets:
 * - Female VION Reference Sheet: /assets/aistudio/file_00000000762c820887299090d2b56335_8584a98a.png
 * - Male VION Reference Sheet:   /assets/aistudio/file_00000000e9dc8208a0db8d5b845b401e_4735d3f4.png
 *
 * Truthfulness & Asset Completeness Disclosure:
 * Each official reference sheet provides:
 * 1. Hero Portrait (Bust)
 * 2. Full-Body Projection Figure
 * 3. Exactly 6 Expression Tiles: NEUTRAL, SMILE, THINKING, HAPPY, FOCUSED, SURPRISED
 *
 * No expression assets are invented or synthesized. States without a dedicated named tile
 * on the 6-tile reference sheet (LISTENING, PROCESSING, EXECUTING, SPEAKING, SUCCESS,
 * WARNING, ERROR) are explicitly marked as fallback expressions (`isFallbackExpression: true`)
 * mapped to the closest official reference tile and reported in STATE_EXPRESSION_MAPPING_REPORT.
 */

import { VionPersona, VionState } from './types.ts';

export type VionExpressionKey =
  | 'neutral'
  | 'smile'
  | 'thinking'
  | 'happy'
  | 'focused'
  | 'surprised';

export type VionViewVariant = 'portrait' | 'expression' | 'fullbody';

export interface SheetCropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  sheetWidth: number;
  sheetHeight: number;
}

export interface StateExpressionMappingEntry {
  state: VionState;
  expressionKey: VionExpressionKey;
  officialSheetTile: 'NEUTRAL' | 'SMILE' | 'THINKING' | 'HAPPY' | 'FOCUSED' | 'SURPRISED';
  hasDedicatedSheetTile: boolean;
  /** True when dedicated artwork for this state is unavailable and an official fallback tile is used */
  isFallbackExpression: boolean;
  /** Concise UI label indicating whether the expression is Dedicated or a Fallback */
  statusLabel: string;
  mappingNote: string;
}

export interface VionPersonaAssetBundle {
  persona: VionPersona;
  callsignDefault: string;
  tagline: string;
  /** Direct path to the supplied master reference sheet in /public/assets/aistudio/ */
  masterReferenceSheetUrl: string;
  /** High-resolution primary hero bust portrait extracted from the official reference sheet */
  heroPortraitUrl: string;
  /** Full-body standing holographic figure extracted from the official reference sheet */
  fullBodyUrl: string;
  /** Exact crop coordinates of the hero portrait within the 1254x1254 master reference sheet */
  heroSheetCrop: SheetCropRegion;
  /** 6 official facial expressions from the reference sheet EXPRESSIONS grid */
  expressions: Record<VionExpressionKey, string>;
  /** Normalized iris coordinates (in % of hero portrait) */
  irisCoordinates: {
    leftEye: { xPercent: number; yPercent: number };
    rightEye: { xPercent: number; yPercent: number };
  };
}

export const OFFICIAL_FEMALE_SHEET_URL =
  '/assets/aistudio/file_00000000762c820887299090d2b56335_8584a98a.png';

export const OFFICIAL_MALE_SHEET_URL =
  '/assets/aistudio/file_00000000e9dc8208a0db8d5b845b401e_4735d3f4.png';

export const DEFAULT_VION_CHARACTER_ASSETS: Record<VionPersona, VionPersonaAssetBundle> = {
  female: {
    persona: 'female',
    callsignDefault: 'RIVA',
    tagline: 'Calm · Intelligent · Empathetic · Supportive',
    masterReferenceSheetUrl: OFFICIAL_FEMALE_SHEET_URL,
    heroPortraitUrl: '/assets/vion/female-hero.png',
    fullBodyUrl: '/assets/vion/female-fullbody.png',
    heroSheetCrop: {
      x: 6,
      y: 206,
      width: 386,
      height: 470,
      sheetWidth: 1254,
      sheetHeight: 1254,
    },
    expressions: {
      neutral: '/assets/vion/female-neutral.png',
      smile: '/assets/vion/female-smile.png',
      thinking: '/assets/vion/female-thinking.png',
      happy: '/assets/vion/female-happy.png',
      focused: '/assets/vion/female-focused.png',
      surprised: '/assets/vion/female-surprised.png',
    },
    irisCoordinates: {
      leftEye: { xPercent: 38.5, yPercent: 42.0 },
      rightEye: { xPercent: 56.5, yPercent: 38.2 },
    },
  },
  male: {
    persona: 'male',
    callsignDefault: 'RIVO',
    tagline: 'Calm · Intelligent · Reliable · Focused',
    masterReferenceSheetUrl: OFFICIAL_MALE_SHEET_URL,
    heroPortraitUrl: '/assets/vion/male-hero.png',
    fullBodyUrl: '/assets/vion/male-fullbody.png',
    heroSheetCrop: {
      x: 12,
      y: 168,
      width: 420,
      height: 520,
      sheetWidth: 1254,
      sheetHeight: 1254,
    },
    expressions: {
      neutral: '/assets/vion/male-neutral.png',
      smile: '/assets/vion/male-smile.png',
      thinking: '/assets/vion/male-thinking.png',
      happy: '/assets/vion/male-happy.png',
      focused: '/assets/vion/male-focused.png',
      surprised: '/assets/vion/male-surprised.png',
    },
    irisCoordinates: {
      leftEye: { xPercent: 39.5, yPercent: 34.8 },
      rightEye: { xPercent: 58.5, yPercent: 34.2 },
    },
  },
};

/**
 * Maps each of the 12 VION cognitive/emotional states to one of the 6 official
 * expression keys from the character reference sheet (neutral, smile, thinking,
 * happy, focused, surprised). All 6 official expressions are used.
 */
export const STATE_TO_EXPRESSION_MAP: Record<VionState, VionExpressionKey> = {
  IDLE: 'neutral',
  LISTENING: 'neutral',
  THINKING: 'thinking',
  PROCESSING: 'focused',
  EXECUTING: 'focused',
  SPEAKING: 'smile',
  SUCCESS: 'smile',
  WARNING: 'focused',
  ERROR: 'surprised',
  FOCUSED: 'focused',
  SURPRISED: 'surprised',
  HAPPY: 'happy',
};

/**
 * Explicit audit report of how all 12 VION states map to the 6 official reference
 * sheet expression tiles without inventing or fabricating missing expression assets.
 */
export const STATE_EXPRESSION_MAPPING_REPORT: Record<VionState, StateExpressionMappingEntry> = {
  IDLE: {
    state: 'IDLE',
    expressionKey: 'neutral',
    officialSheetTile: 'NEUTRAL',
    hasDedicatedSheetTile: true,
    isFallbackExpression: false,
    statusLabel: 'Dedicated Artwork (NEUTRAL)',
    mappingNote: 'Direct 1:1 match with official NEUTRAL reference tile.',
  },
  LISTENING: {
    state: 'LISTENING',
    expressionKey: 'neutral',
    officialSheetTile: 'NEUTRAL',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses NEUTRAL (No dedicated LISTENING tile)',
    mappingNote:
      'Fallback expression: uses official NEUTRAL tile because dedicated LISTENING artwork is unavailable in the supplied reference sheet.',
  },
  THINKING: {
    state: 'THINKING',
    expressionKey: 'thinking',
    officialSheetTile: 'THINKING',
    hasDedicatedSheetTile: true,
    isFallbackExpression: false,
    statusLabel: 'Dedicated Artwork (THINKING)',
    mappingNote: 'Direct 1:1 match with official THINKING reference tile.',
  },
  PROCESSING: {
    state: 'PROCESSING',
    expressionKey: 'focused',
    officialSheetTile: 'FOCUSED',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses FOCUSED (No dedicated PROCESSING tile)',
    mappingNote:
      'Fallback expression: uses official FOCUSED tile because dedicated PROCESSING artwork is unavailable in the supplied reference sheet.',
  },
  EXECUTING: {
    state: 'EXECUTING',
    expressionKey: 'focused',
    officialSheetTile: 'FOCUSED',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses FOCUSED (No dedicated EXECUTING tile)',
    mappingNote:
      'Fallback expression: uses official FOCUSED tile because dedicated EXECUTING artwork is unavailable in the supplied reference sheet.',
  },
  SPEAKING: {
    state: 'SPEAKING',
    expressionKey: 'smile',
    officialSheetTile: 'SMILE',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses SMILE (No dedicated SPEAKING tile)',
    mappingNote:
      'Fallback expression: uses official SMILE tile because dedicated SPEAKING artwork is unavailable in the supplied reference sheet.',
  },
  SUCCESS: {
    state: 'SUCCESS',
    expressionKey: 'smile',
    officialSheetTile: 'SMILE',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses SMILE (No dedicated SUCCESS tile)',
    mappingNote:
      'Fallback expression: uses official SMILE tile because dedicated SUCCESS artwork is unavailable in the supplied reference sheet.',
  },
  WARNING: {
    state: 'WARNING',
    expressionKey: 'focused',
    officialSheetTile: 'FOCUSED',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses FOCUSED (No dedicated WARNING tile)',
    mappingNote:
      'Fallback expression: uses official FOCUSED tile because dedicated WARNING artwork is unavailable in the supplied reference sheet.',
  },
  ERROR: {
    state: 'ERROR',
    expressionKey: 'surprised',
    officialSheetTile: 'SURPRISED',
    hasDedicatedSheetTile: false,
    isFallbackExpression: true,
    statusLabel: 'Fallback · Uses SURPRISED (No dedicated ERROR tile)',
    mappingNote:
      'Fallback expression: uses official SURPRISED tile because dedicated ERROR artwork is unavailable in the supplied reference sheet.',
  },
  FOCUSED: {
    state: 'FOCUSED',
    expressionKey: 'focused',
    officialSheetTile: 'FOCUSED',
    hasDedicatedSheetTile: true,
    isFallbackExpression: false,
    statusLabel: 'Dedicated Artwork (FOCUSED)',
    mappingNote: 'Direct 1:1 match with official FOCUSED reference tile.',
  },
  SURPRISED: {
    state: 'SURPRISED',
    expressionKey: 'surprised',
    officialSheetTile: 'SURPRISED',
    hasDedicatedSheetTile: true,
    isFallbackExpression: false,
    statusLabel: 'Dedicated Artwork (SURPRISED)',
    mappingNote: 'Direct 1:1 match with official SURPRISED reference tile.',
  },
  HAPPY: {
    state: 'HAPPY',
    expressionKey: 'happy',
    officialSheetTile: 'HAPPY',
    hasDedicatedSheetTile: true,
    isFallbackExpression: false,
    statusLabel: 'Dedicated Artwork (HAPPY)',
    mappingNote: 'Direct 1:1 match with official HAPPY reference tile.',
  },
};

// Runtime custom asset overrides (documented asset integration point)
const customAssetOverrides: Partial<Record<VionPersona, Partial<VionPersonaAssetBundle>>> = {};

export function getVionAssetBundle(persona: VionPersona): VionPersonaAssetBundle {
  const base = DEFAULT_VION_CHARACTER_ASSETS[persona] || DEFAULT_VION_CHARACTER_ASSETS.female;
  const override = customAssetOverrides[persona];
  if (!override) return base;
  return {
    ...base,
    ...override,
    expressions: {
      ...base.expressions,
      ...(override.expressions || {}),
    },
  };
}

export function getExpressionKeyForState(state: VionState): VionExpressionKey {
  return STATE_TO_EXPRESSION_MAP[state] || 'neutral';
}

export function getStateExpressionMappingEntry(state: VionState): StateExpressionMappingEntry {
  return STATE_EXPRESSION_MAPPING_REPORT[state] || STATE_EXPRESSION_MAPPING_REPORT.IDLE;
}

export function getCharacterImageForVariant(
  persona: VionPersona,
  state: VionState,
  variant: VionViewVariant = 'portrait'
): {
  primaryUrl: string;
  fallbackSheetUrl: string;
  expressionKey: VionExpressionKey;
  mappingEntry: StateExpressionMappingEntry;
} {
  const bundle = getVionAssetBundle(persona);
  const expressionKey = getExpressionKeyForState(state);
  const mappingEntry = getStateExpressionMappingEntry(state);

  if (variant === 'fullbody') {
    return {
      primaryUrl: bundle.fullBodyUrl,
      fallbackSheetUrl: bundle.masterReferenceSheetUrl,
      expressionKey,
      mappingEntry,
    };
  }

  if (variant === 'expression') {
    return {
      primaryUrl: bundle.expressions[expressionKey] || bundle.heroPortraitUrl,
      fallbackSheetUrl: bundle.masterReferenceSheetUrl,
      expressionKey,
      mappingEntry,
    };
  }

  return {
    primaryUrl: bundle.heroPortraitUrl,
    fallbackSheetUrl: bundle.masterReferenceSheetUrl,
    expressionKey,
    mappingEntry,
  };
}

let assetsPreloaded = false;

/**
 * Preloads all local VION character portraits, expression tiles, and full-body assets
 * in browser memory to prevent image decode flicker during mode or state changes.
 */
export function preloadVionCharacterAssets(): void {
  if (assetsPreloaded || typeof window === 'undefined' || typeof Image === 'undefined') return;
  assetsPreloaded = true;
  (['female', 'male'] as VionPersona[]).forEach((persona) => {
    const bundle = DEFAULT_VION_CHARACTER_ASSETS[persona];
    const urls = [
      bundle.heroPortraitUrl,
      bundle.fullBodyUrl,
      ...Object.values(bundle.expressions),
    ];
    urls.forEach((url) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
    });
  });
}

/**
 * Documented asset integration hook allowing external or local high-res character
 * portraits to be registered at runtime without altering component code.
 */
export function registerCustomVionAsset(
  persona: VionPersona,
  override: Partial<VionPersonaAssetBundle>
): void {
  customAssetOverrides[persona] = {
    ...(customAssetOverrides[persona] || {}),
    ...override,
  };
}

export function resetCustomVionAssets(): void {
  delete customAssetOverrides.female;
  delete customAssetOverrides.male;
}
