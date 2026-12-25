import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  vionEngine,
  resolveCompanionDisplayName,
  getCompanionWakeWord,
  getCompanionStatusLabel,
} from '../src/packages/vion/stateEngine.ts';
import { VION_STATE_CONFIGS, VionState } from '../src/packages/vion/types.ts';
import {
  OFFICIAL_FEMALE_SHEET_URL,
  OFFICIAL_MALE_SHEET_URL,
  STATE_TO_EXPRESSION_MAP,
  STATE_EXPRESSION_MAPPING_REPORT,
  VionExpressionKey,
  getVionAssetBundle,
  getExpressionKeyForState,
  getStateExpressionMappingEntry,
  getCharacterImageForVariant,
  registerCustomVionAsset,
  resetCustomVionAssets,
} from '../src/packages/vion/characterAssets.ts';
import { platformEventBus } from '../src/packages/core-runtime/eventBus.ts';

const ALL_TWELVE_STATES: VionState[] = [
  'IDLE',
  'LISTENING',
  'THINKING',
  'PROCESSING',
  'EXECUTING',
  'SPEAKING',
  'SUCCESS',
  'WARNING',
  'ERROR',
  'FOCUSED',
  'SURPRISED',
  'HAPPY',
];

describe('VION Companion Reactive State Engine & Phase 9C Presentation Verification', () => {
  beforeEach(() => {
    vionEngine.setState('IDLE');
    vionEngine.setPersona('female');
    vionEngine.setCompanionName('VION');
    resetCustomVionAssets();
  });

  it('supports all 12 defined reactive states with complete metadata and expression mapping', () => {
    const usedExpressions = new Set<VionExpressionKey>();

    ALL_TWELVE_STATES.forEach((st) => {
      const meta = VION_STATE_CONFIGS[st];
      expect(meta).toBeDefined();
      expect(meta.state).toBe(st);
      expect(meta.eyeCoreColor).toBeTruthy();
      expect(meta.auraGlowColor).toBeTruthy();
      expect(meta.pupilScale).toBeGreaterThan(0);
      expect(meta.ringSpeedSec).toBeGreaterThan(0);
      expect(meta.glowIntensity).toBeGreaterThan(0);
      expect(meta.lookOffset).toBeDefined();
      expect(typeof meta.lookOffset.x).toBe('number');
      expect(typeof meta.lookOffset.y).toBe('number');

      const exprKey = getExpressionKeyForState(st);
      expect(['neutral', 'smile', 'thinking', 'happy', 'focused', 'surprised']).toContain(exprKey);
      usedExpressions.add(exprKey);
    });

    // Verify all 6 official reference sheet expressions are actively utilized across the 12 states
    expect(usedExpressions.size).toBe(6);
    expect(STATE_TO_EXPRESSION_MAP.IDLE).toBe('neutral');
    expect(STATE_TO_EXPRESSION_MAP.LISTENING).toBe('neutral');
    expect(STATE_TO_EXPRESSION_MAP.THINKING).toBe('thinking');
    expect(STATE_TO_EXPRESSION_MAP.PROCESSING).toBe('focused');
    expect(STATE_TO_EXPRESSION_MAP.EXECUTING).toBe('focused');
    expect(STATE_TO_EXPRESSION_MAP.SPEAKING).toBe('smile');
    expect(STATE_TO_EXPRESSION_MAP.SUCCESS).toBe('smile');
    expect(STATE_TO_EXPRESSION_MAP.WARNING).toBe('focused');
    expect(STATE_TO_EXPRESSION_MAP.ERROR).toBe('surprised');
    expect(STATE_TO_EXPRESSION_MAP.FOCUSED).toBe('focused');
    expect(STATE_TO_EXPRESSION_MAP.SURPRISED).toBe('surprised');
    expect(STATE_TO_EXPRESSION_MAP.HAPPY).toBe('happy');
  });

  it('explicitly indicates when an expression is a fallback because dedicated artwork is unavailable', () => {
    const dedicatedStates = ALL_TWELVE_STATES.filter(
      (st) => !getStateExpressionMappingEntry(st).isFallbackExpression
    );
    const fallbackStates = ALL_TWELVE_STATES.filter(
      (st) => getStateExpressionMappingEntry(st).isFallbackExpression
    );

    expect(dedicatedStates).toEqual(['IDLE', 'THINKING', 'FOCUSED', 'SURPRISED', 'HAPPY']);
    expect(fallbackStates).toEqual([
      'LISTENING',
      'PROCESSING',
      'EXECUTING',
      'SPEAKING',
      'SUCCESS',
      'WARNING',
      'ERROR',
    ]);

    ALL_TWELVE_STATES.forEach((st) => {
      const report = STATE_EXPRESSION_MAPPING_REPORT[st];
      expect(report).toBeDefined();
      expect(report.state).toBe(st);
      expect(report.isFallbackExpression).toBe(!report.hasDedicatedSheetTile);
      expect(report.statusLabel.length).toBeGreaterThan(5);
      expect(report.mappingNote.length).toBeGreaterThan(10);
      if (report.isFallbackExpression) {
        expect(report.statusLabel).toContain('Fallback');
      } else {
        expect(report.statusLabel).toContain('Dedicated');
      }
    });
  });

  it('provides valid PNG files on disk for Portrait, Expressions, and Full Body modes across both personas', () => {
    const femaleBundle = getVionAssetBundle('female');
    const maleBundle = getVionAssetBundle('male');

    expect(femaleBundle.masterReferenceSheetUrl).toBe(OFFICIAL_FEMALE_SHEET_URL);
    expect(maleBundle.masterReferenceSheetUrl).toBe(OFFICIAL_MALE_SHEET_URL);

    expect(femaleBundle.heroPortraitUrl).toBe('/assets/vion/female-hero.png');
    expect(maleBundle.heroPortraitUrl).toBe('/assets/vion/male-hero.png');
    expect(femaleBundle.fullBodyUrl).toBe('/assets/vion/female-fullbody.png');
    expect(maleBundle.fullBodyUrl).toBe('/assets/vion/male-fullbody.png');

    const rootDir = process.cwd();
    const allAssetUrls = [
      femaleBundle.masterReferenceSheetUrl,
      maleBundle.masterReferenceSheetUrl,
      femaleBundle.heroPortraitUrl,
      maleBundle.heroPortraitUrl,
      femaleBundle.fullBodyUrl,
      maleBundle.fullBodyUrl,
      ...Object.values(femaleBundle.expressions),
      ...Object.values(maleBundle.expressions),
    ];

    allAssetUrls.forEach((assetUrl) => {
      const fullPath = path.join(rootDir, 'public', assetUrl);
      expect(fs.existsSync(fullPath)).toBe(true);
      const buf = fs.readFileSync(fullPath);
      // Verify valid PNG magic header
      expect(buf[0]).toBe(137);
      expect(buf[1]).toBe(80);
      expect(buf[2]).toBe(78);
      expect(buf[3]).toBe(71);
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      expect(width).toBeGreaterThan(100);
      expect(height).toBeGreaterThan(100);
    });
  });

  it('resolves portrait, expression, and fullbody variants accurately per state and persona', () => {
    ALL_TWELVE_STATES.forEach((st) => {
      const expectedExpr = STATE_TO_EXPRESSION_MAP[st];

      const fPortrait = getCharacterImageForVariant('female', st, 'portrait');
      expect(fPortrait.primaryUrl).toBe('/assets/vion/female-hero.png');
      expect(fPortrait.expressionKey).toBe(expectedExpr);

      const fExpr = getCharacterImageForVariant('female', st, 'expression');
      expect(fExpr.primaryUrl).toBe(`/assets/vion/female-${expectedExpr}.png`);

      const fBody = getCharacterImageForVariant('female', st, 'fullbody');
      expect(fBody.primaryUrl).toBe('/assets/vion/female-fullbody.png');

      const mPortrait = getCharacterImageForVariant('male', st, 'portrait');
      expect(mPortrait.primaryUrl).toBe('/assets/vion/male-hero.png');
      expect(mPortrait.expressionKey).toBe(expectedExpr);

      const mExpr = getCharacterImageForVariant('male', st, 'expression');
      expect(mExpr.primaryUrl).toBe(`/assets/vion/male-${expectedExpr}.png`);

      const mBody = getCharacterImageForVariant('male', st, 'fullbody');
      expect(mBody.primaryUrl).toBe('/assets/vion/male-fullbody.png');
    });
  });

  it('supports documented custom asset overrides and resets cleanly', () => {
    registerCustomVionAsset('female', {
      heroPortraitUrl: '/assets/vion/custom-female.png',
    });
    expect(getVionAssetBundle('female').heroPortraitUrl).toBe('/assets/vion/custom-female.png');

    resetCustomVionAssets();
    expect(getVionAssetBundle('female').heroPortraitUrl).toBe('/assets/vion/female-hero.png');
  });

  it('switches personas between female and male accurately', () => {
    vionEngine.setPersona('female');
    expect(vionEngine.getPersona()).toBe('female');

    const toggled = vionEngine.togglePersona();
    expect(toggled).toBe('male');
    expect(vionEngine.getPersona()).toBe('male');

    vionEngine.setPersona('female');
    expect(vionEngine.getPersona()).toBe('female');
  });

  it('reacts to platform event bus mutations', () => {
    platformEventBus.publish('vion.state.change', { state: 'FOCUSED' });
    expect(vionEngine.getState()).toBe('FOCUSED');

    platformEventBus.publish('vion.state.change', { state: 'IDLE' });
    expect(vionEngine.getState()).toBe('IDLE');
  });

  it('enforces honest state transitions for tasks, microphone capture, and real speech output', () => {
    // 1. User submits prompt -> THINKING
    vionEngine.onPromptSubmit();
    expect(vionEngine.getState()).toBe('THINKING');

    // 2. Planning/Memory activity arrives -> PROCESSING
    vionEngine.onActivity('memory', false);
    expect(vionEngine.getState()).toBe('PROCESSING');

    // 3. Tool execution activity arrives -> EXECUTING
    vionEngine.onActivity('execution', true);
    expect(vionEngine.getState()).toBe('EXECUTING');

    // 4. Text token streaming (without audio playback) -> PROCESSING (not falsely SPEAKING)
    vionEngine.onStreamToken(false);
    expect(vionEngine.getState()).toBe('PROCESSING');

    // 5. Real speech output playback begins -> SPEAKING, and ends -> IDLE
    vionEngine.onSpeechStart();
    expect(vionEngine.getState()).toBe('SPEAKING');
    vionEngine.onSpeechEnd();
    expect(vionEngine.getState()).toBe('IDLE');

    // 6. Real microphone capture begins -> LISTENING, and ends -> IDLE
    vionEngine.onVoiceListening();
    expect(vionEngine.getState()).toBe('LISTENING');
    vionEngine.onVoiceListeningEnd();
    expect(vionEngine.getState()).toBe('IDLE');

    // 7. Successful completion -> SUCCESS
    vionEngine.onTaskSuccess(100);
    expect(vionEngine.getState()).toBe('SUCCESS');

    // 8. Error event -> ERROR
    vionEngine.onTaskError(100);
    expect(vionEngine.getState()).toBe('ERROR');
  });

  it('allows customizing and reading companion callsign', () => {
    expect(vionEngine.getCompanionName()).toBe('VION');
    vionEngine.setCompanionName('AURA');
    expect(vionEngine.getCompanionName()).toBe('AURA');
  });

  it('resolves male persona to RIVO and female persona to RIVA with dynamic wake words and status labels', () => {
    expect(resolveCompanionDisplayName('male', 'VION')).toBe('RIVO');
    expect(resolveCompanionDisplayName('female', 'VION')).toBe('RIVA');
    expect(resolveCompanionDisplayName('male', '')).toBe('RIVO');
    expect(resolveCompanionDisplayName('female', undefined)).toBe('RIVA');
    expect(resolveCompanionDisplayName('male', 'NOVA')).toBe('NOVA');

    expect(getCompanionWakeWord('male', 'VION')).toBe('Hey RIVO');
    expect(getCompanionWakeWord('female', 'VION')).toBe('Hey RIVA');

    expect(getCompanionStatusLabel('male', 'VION')).toBe('RIVO // ONLINE');
    expect(getCompanionStatusLabel('female', 'VION')).toBe('RIVA // ONLINE');

    vionEngine.setCompanionName('VION');
    vionEngine.setPersona('male');
    expect(vionEngine.getDisplayName()).toBe('RIVO');
    vionEngine.setPersona('female');
    expect(vionEngine.getDisplayName()).toBe('RIVA');
  });
});
