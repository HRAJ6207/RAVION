import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  COMPANION_STAGE_STATES,
  COMPANION_STAGE_STATE_META,
  DEFAULT_COMPANION_STAGE_MODE,
  STAGE_MOOD_COLORS,
  getCompanionStageStorageKey,
  getStageMoodColors,
  loadCompanionStageMode,
  resolveCompanionStageState,
  saveCompanionStageMode,
} from '../src/shared/companionStagePreferences.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Expressive RIVO & RIVA Layered Anime 3D Companion Stage & Parallax Polish', () => {
  it('maps runtime and voice signals cleanly into all 6 companion stage states', () => {
    expect(COMPANION_STAGE_STATES).toEqual([
      'STANDBY',
      'LISTENING',
      'SPEAKING',
      'THINKING',
      'CAPTURED',
      'PAUSED',
    ]);

    expect(resolveCompanionStageState({ vionState: 'IDLE' })).toBe('STANDBY');
    expect(resolveCompanionStageState({ isListening: true })).toBe('LISTENING');
    expect(resolveCompanionStageState({ isSpeaking: true })).toBe('SPEAKING');
    expect(resolveCompanionStageState({ isThinking: true })).toBe('THINKING');
    expect(resolveCompanionStageState({ isCaptured: true })).toBe('CAPTURED');
    expect(resolveCompanionStageState({ isPaused: true, isSpeaking: true })).toBe('PAUSED');
    expect(resolveCompanionStageState({ vionState: 'SUCCESS' })).toBe('CAPTURED');
    expect(resolveCompanionStageState({ vionState: 'PROCESSING' })).toBe('THINKING');
    expect(resolveCompanionStageState({ vionState: 'ERROR' })).toBe('PAUSED');

    for (const st of COMPANION_STAGE_STATES) {
      expect(COMPANION_STAGE_STATE_META[st].label.length).toBeGreaterThan(0);
      expect(COMPANION_STAGE_STATE_META[st].cue.length).toBeGreaterThan(0);
    }
  });

  it('provides distinct mood color palettes for obsidian-default, crimson-velvet, amber-gold, and violet-swirl', () => {
    expect(STAGE_MOOD_COLORS['obsidian-default'].canvas).toBe('#030712');
    expect(STAGE_MOOD_COLORS['crimson-velvet'].canvas).toBe('#090407');
    expect(STAGE_MOOD_COLORS['amber-gold'].canvas).toBe('#090603');
    expect(STAGE_MOOD_COLORS['violet-swirl'].canvas).toBe('#06040c');

    const primaries = new Set(Object.values(STAGE_MOOD_COLORS).map((p) => p.primary));
    expect(primaries.size).toBe(4);
    expect(getStageMoodColors('obsidian-default').primary).toBe('#00E5FF');
  });

  it('persists companion stage mode safely per user and defaults to expressive-3d', () => {
    expect(DEFAULT_COMPANION_STAGE_MODE).toBe('expressive-3d');
    expect(getCompanionStageStorageKey('uid_42')).toBe('ravion_companion_stage_uid_42');
    expect(loadCompanionStageMode('uid_42')).toBe('expressive-3d');
    expect(saveCompanionStageMode('classic-portrait', 'uid_42')).toBe('classic-portrait');
  });

  it('wires AppearancePanel toggle, safe fallbacks, and white-label hygiene while keeping LiveLocationMapCard intact', () => {
    const appearance = readProjectFile('src/components/AppearancePanel.tsx');
    expect(appearance).toContain('stage-mode-option-${option.id}');
    expect(appearance).toContain("id: 'expressive-3d'");
    expect(appearance).toContain("id: 'classic-portrait'");
    expect(appearance).toContain('Expressive 3D Rig');
    expect(appearance).toContain('Classic Portrait');

    const landing = readProjectFile('src/components/LandingPage.tsx');
    expect(landing).toContain('ExpressiveCompanionStage');
    expect(landing).toContain('ParallaxTiltCard');
    expect(landing).toContain('<VionAvatar');

    const dashboard = readProjectFile('src/components/Dashboard.tsx');
    expect(dashboard).toContain('ExpressiveCompanionStage');
    expect(dashboard).toContain('<LiveLocationMapCard');
    expect(dashboard).toContain('heroAvatarSrc');

    const mapCard = readProjectFile('src/components/LiveLocationMapCard.tsx');
    expect(mapCard).toContain('GOOGLE MAPS');

    const stageFiles = [
      'src/shared/companionStagePreferences.ts',
      'src/components/stage/WebGLAuraCanvas.tsx',
      'src/components/stage/LayeredAnimeStage.tsx',
      'src/components/stage/ExpressiveCompanionStage.tsx',
      'src/components/ParallaxTiltCard.tsx',
    ];
    for (const file of stageFiles) {
      const content = readProjectFile(file);
      expect(content).not.toMatch(/gemini|openai|ollama|claude|anthropic/i);
    }

    const css = readProjectFile('src/index.css');
    expect(css).toContain('.revion-tilt-card');
    expect(css).toContain('@media (hover: none), (pointer: coarse)');
  });

  it('uses official layered anime artwork with seamless feathering, rim glow, expression crossfade, and VRM/GLB extension hook', () => {
    const layered = readProjectFile('src/components/stage/LayeredAnimeStage.tsx');
    expect(layered).toContain('DEFAULT_VION_CHARACTER_ASSETS');
    expect(layered).toContain('maskImage');
    expect(layered).toContain('expressions.thinking');
    expect(layered).toContain('expressions.happy');
    expect(layered).toContain('irisCoordinates');
    expect(layered).toContain('anticipationRef');
    expect(layered).toContain('prefers-reduced-motion');

    const stage = readProjectFile('src/components/stage/ExpressiveCompanionStage.tsx');
    expect(stage).toContain('LayeredAnimeStage');
    expect(stage).toContain('customModelUrl?: string');
    expect(stage).toContain('ANIME 3D · LIVE');
    expect(stage).toContain('CLASSIC PORTRAIT');
  });
});
