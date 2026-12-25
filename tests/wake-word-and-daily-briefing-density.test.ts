import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  detectWakeWordPhrase,
  getMicPermissionFallbackText,
  resolveWakeWordState,
  WAKE_WORD_STATE_META,
} from '../src/packages/voice/wakeWordState.ts';

const ROOT = resolve(import.meta.dirname, '..');

function readText(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

describe('Wake-Word Feedback State Machine', () => {
  it('resolves all four wake-word visual states accurately', () => {
    expect(resolveWakeWordState({ isActive: false })).toBe('STANDBY');
    expect(resolveWakeWordState({ isActive: false, isMicMuted: true })).toBe('PAUSED');
    expect(resolveWakeWordState({ isActive: true, isMicMuted: true })).toBe('PAUSED');
    expect(resolveWakeWordState({ isActive: true, hasError: true })).toBe('PAUSED');
    expect(resolveWakeWordState({ isActive: true, isOutputMuted: true })).toBe('PAUSED');
    expect(resolveWakeWordState({ isActive: true, isListening: true })).toBe('LISTENING');
    expect(resolveWakeWordState({ isActive: true, isFallbackVoice: true })).toBe('LISTENING');
    expect(resolveWakeWordState({ isActive: true, isConnecting: true })).toBe('LISTENING');
    expect(
      resolveWakeWordState({ isActive: true, isListening: true, capturedActive: true }),
    ).toBe('CAPTURED');
    // Error or mic mute overrides transient captured state
    expect(
      resolveWakeWordState({ isActive: true, isMicMuted: true, capturedActive: true }),
    ).toBe('PAUSED');
    expect(
      resolveWakeWordState({ isActive: true, hasError: true, capturedActive: true }),
    ).toBe('PAUSED');
  });

  it('exposes pulse ring only for LISTENING and CAPTURED', () => {
    expect(WAKE_WORD_STATE_META.STANDBY.showPulseRing).toBe(false);
    expect(WAKE_WORD_STATE_META.PAUSED.showPulseRing).toBe(false);
    expect(WAKE_WORD_STATE_META.LISTENING.showPulseRing).toBe(true);
    expect(WAKE_WORD_STATE_META.CAPTURED.showPulseRing).toBe(true);
  });

  it('detects "Hey RIVO", "Hey RIVA", "Hey RAVION", and custom wake words', () => {
    expect(detectWakeWordPhrase('Hey RIVO, save this note')).toBe(true);
    expect(detectWakeWordPhrase('hey riva! what is due today?')).toBe(true);
    expect(detectWakeWordPhrase('Okay RAVION start briefing')).toBe(true);
    expect(detectWakeWordPhrase('Hi Nova, check notes', 'Hey Nova')).toBe(true);
    expect(detectWakeWordPhrase('just reading a regular message')).toBe(false);
    expect(detectWakeWordPhrase('')).toBe(false);
  });

  it('returns white-labeled mic-permission and mobile fallback guidance', () => {
    const mobileDenied = getMicPermissionFallbackText('NotAllowedError: permission denied', true);
    const desktopDenied = getMicPermissionFallbackText('Microphone blocked by browser', false);
    const mobileUnsupported = getMicPermissionFallbackText('getUserMedia unavailable', true);
    const micPaused = getMicPermissionFallbackText('Audio stream interrupted', true);

    expect(mobileDenied).toContain('mobile browser site settings');
    expect(desktopDenied).toContain('browser site settings');
    expect(mobileUnsupported).toContain('unavailable on this mobile browser');
    expect(micPaused).toContain('mobile device');
    expect(getMicPermissionFallbackText(null, true)).toBeNull();
    expect(getMicPermissionFallbackText('', false)).toBeNull();

    for (const msg of [mobileDenied, desktopDenied, mobileUnsupported, micPaused]) {
      expect(msg).not.toMatch(/gemini|openai|anthropic|claude|gpt|google/i);
    }
  });
});

describe('Smart Listening & Daily Briefing UI Contracts', () => {
  it('wires wake-word badge, pulse ring, and mic-permission fallback in Dashboard.tsx', () => {
    const dashboard = readText('src/components/Dashboard.tsx');
    expect(dashboard).toContain('data-testid="wake-word-state-badge"');
    expect(dashboard).toContain('data-testid="wake-word-pulse-ring"');
    expect(dashboard).toContain('data-testid="wake-word-permission-fallback"');
    expect(dashboard).toContain('data-testid="smart-listening-state-pill"');
    expect(dashboard).toContain('detectWakeWordPhrase');
    expect(dashboard).toContain('resolveWakeWordState');
    expect(dashboard).toContain('getMicPermissionFallbackText');
  });

  it('preserves editable pre-dispatch voice confirmation card in ChatWorkspace.tsx', () => {
    const chat = readText('src/components/ChatWorkspace.tsx');
    expect(chat).toContain('classifyVoiceActionForConfirmation');
    expect(chat).toContain('data-testid="voice-action-confirm-card"');
    expect(chat).toContain('Cancel');
    expect(chat).toContain('Confirm');
  });

  it('tightens Daily Briefing mobile density while preserving LOCAL / DERIVED and offline guards', () => {
    const card = readText('src/components/DailyBriefingCard.tsx');
    expect(card).toContain('px-3 py-2 sm:px-4 sm:py-2.5');
    expect(card).toContain('overflow-hidden');
    expect(card).toContain('data-testid="daily-briefing-summary-chips"');
    expect(card).toContain('flex flex-wrap items-center gap-1 text-[9px] sm:text-[10px]');
    expect(card).toContain('p-2.5 sm:p-3');
    expect(card).toContain('gap-2 sm:gap-3');
    expect(card).toContain('LOCAL / DERIVED');
    expect(card).toContain('disabled={!isOnline}');
    expect(card).toContain('disabled={isLoading || !isOnline}');
    expect(card).toContain('<span>Notes</span>');
    expect(card).toContain('<span>Automations</span>');
    expect(card).not.toMatch(/gemini|openai|anthropic|claude|gpt/i);
  });

  it('preserves SW network-only /api/* rule and server safety gates', () => {
    const sw = readText('public/sw.js');
    expect(sw).toContain("/api/");
    const server = readText('server.ts');
    expect(server).toContain('browser_sandbox');
    expect(server).toContain('/api/billing/activate');
  });
});
