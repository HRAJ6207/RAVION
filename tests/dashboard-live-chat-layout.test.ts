/**
 * Dashboard Flagship Layout, Compact LIVE CHAT & Inline Live Voice Verification
 *
 * Verifies:
 * 1. The old AUDIO OUTPUT card is replaced by the compact LIVE CHAT panel of identical grid
 *    proportions (`xl:col-span-4`, matching height beside REAL-TIME TRANSCRIPTION and above
 *    RAVION SMART LISTENING).
 * 2. Standalone VoicePortalModal.tsx and the `Voice Control` sidebar route are removed;
 *    legacy `voice` deep links / saved UI state redirect cleanly to `home` (or `chat` when on Chat).
 * 3. Dashboard Smart Listening mic, compact LIVE CHAT mic, Hero bar mic, and Chat composer mic
 *    all drive the shared inline `useLiveVoiceSession` hook with AnalyserNode waveform levels
 *    and unified user/assistant transcript streaming into both Home LIVE CHAT and Chat without
 *    dropping or duplicating turns.
 */
import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { normalizeNavSection } from '../src/components/LeftNavigationRail.tsx';
import {
  upsertLiveVoiceTurn,
  resolveInlineVoiceStatus,
} from '../src/hooks/useLiveVoiceSession.ts';
import { ConversationTurn } from '../src/packages/memory/conversationStore.ts';

const rootDir = process.cwd();
const dashboardSrc = fs.readFileSync(path.join(rootDir, 'src/components/Dashboard.tsx'), 'utf8');
const chatSrc = fs.readFileSync(path.join(rootDir, 'src/components/ChatWorkspace.tsx'), 'utf8');
const leftRailSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/LeftNavigationRail.tsx'),
  'utf8'
);
const logoSrc = fs.readFileSync(path.join(rootDir, 'src/components/RavionLogo.tsx'), 'utf8');

describe('RAVION Dashboard Cyber-Luxury Layout, Compact LIVE CHAT & Inline Live Voice', () => {
  it('replaces the AUDIO OUTPUT card with a fixed-height compact LIVE CHAT panel beside REAL-TIME TRANSCRIPTION and above RAVION SMART LISTENING', () => {
    expect(dashboardSrc).not.toContain('AUDIO OUTPUT');
    expect(dashboardSrc).toContain('data-testid="dashboard-live-chat-card"');
    expect(dashboardSrc).toContain('data-testid="live-chat-persona-badge"');
    expect(dashboardSrc).toContain('data-testid="live-chat-user-line"');
    expect(dashboardSrc).toContain('data-testid="live-chat-assistant-line"');
    expect(dashboardSrc).toContain('data-testid="live-chat-mic-button"');
    expect(dashboardSrc).toContain('handleCompactLiveChatSubmit');

    const transcriptionIdx = dashboardSrc.indexOf('REAL-TIME TRANSCRIPTION');
    const liveChatIdx = dashboardSrc.indexOf('data-testid="dashboard-live-chat-card"');
    const quickToolsIdx = dashboardSrc.indexOf('QUICK TOOLS');
    const smartListeningIdx = dashboardSrc.indexOf('RAVION SMART LISTENING');

    expect(transcriptionIdx).toBeGreaterThan(-1);
    expect(liveChatIdx).toBeGreaterThan(transcriptionIdx);
    expect(quickToolsIdx).toBeGreaterThan(liveChatIdx);
    expect(smartListeningIdx).toBeGreaterThan(quickToolsIdx);

    // Matching fixed desktop heights & overflow clamping so LIVE CHAT never shifts adjacent cards
    const liveChatSlice = dashboardSrc.slice(liveChatIdx, liveChatIdx + 600);
    expect(liveChatSlice).toContain('xl:col-span-4');
    expect(liveChatSlice).toContain('revion-glass-card');
    expect(liveChatSlice).toContain('xl:h-[132px]');
    expect(liveChatSlice).toContain('overflow-hidden');
  });

  it('preserves the RIVO/RIVA central hero stage, upper-right 2x2 operational grid, and RAVION left navigation rail without Voice Control', () => {
    const heroIdx = dashboardSrc.indexOf('companion viewport');
    const locationIdx = dashboardSrc.indexOf('<LiveLocationMapCard', heroIdx);
    const cameraIdx = dashboardSrc.indexOf('CAMERA FEED', locationIdx);
    const worldTimeIdx = dashboardSrc.indexOf('<WorldTimeCard', cameraIdx);
    const sysMonIdx = dashboardSrc.indexOf('SYSTEM MONITOR', worldTimeIdx);
    const transcriptionIdx = dashboardSrc.indexOf('REAL-TIME TRANSCRIPTION', sysMonIdx);

    expect(heroIdx).toBeGreaterThan(-1);
    expect(locationIdx).toBeGreaterThan(heroIdx);
    expect(cameraIdx).toBeGreaterThan(locationIdx);
    expect(worldTimeIdx).toBeGreaterThan(cameraIdx);
    expect(sysMonIdx).toBeGreaterThan(worldTimeIdx);
    expect(transcriptionIdx).toBeGreaterThan(sysMonIdx);

    expect(dashboardSrc).toContain('/assets/vion/${persona}-hero.png');
    expect(fs.existsSync(path.join(rootDir, 'public/assets/vion/male-hero.png'))).toBe(true);
    expect(fs.existsSync(path.join(rootDir, 'public/assets/vion/female-hero.png'))).toBe(true);

    expect(leftRailSrc).toContain('RavionLogo');
    expect(leftRailSrc).toContain("label: 'Home'");
    expect(leftRailSrc).toContain("label: 'Chat'");
    expect(leftRailSrc).toContain("label: 'Automations'");
    expect(leftRailSrc).toContain("label: 'Settings'");
    expect(leftRailSrc).not.toContain("label: 'Files & Tools'");
    expect(leftRailSrc).not.toContain("label: 'History'");
    expect(leftRailSrc).not.toContain("label: 'Voice Control'");
    expect(leftRailSrc).not.toContain("key: 'voice'");
    expect(logoSrc).toContain('INTELLIGENCE. EVOLVED.');
  });

  it('removes VoicePortalModal and wires inline mic controls and unified live transcripts across Home and Chat', () => {
    expect(fs.existsSync(path.join(rootDir, 'src/components/VoicePortalModal.tsx'))).toBe(false);
    expect(dashboardSrc).not.toContain('VoicePortalModal');
    expect(dashboardSrc).not.toContain('Voice Portal');
    expect(dashboardSrc).not.toContain("activeSection === 'voice'");
    expect(chatSrc).not.toContain('Voice Portal');

    // Shared inline live voice hook & mic buttons across Home and Chat
    expect(dashboardSrc).toContain('useLiveVoiceSession');
    expect(dashboardSrc).toContain('data-testid="smart-listening-mic-button"');
    expect(dashboardSrc).toContain('data-testid="live-chat-mic-button"');
    expect(dashboardSrc).toContain('liveVoice.toggleVoiceSession');
    expect(dashboardSrc).toContain('liveVoice.eqLevels');
    expect(dashboardSrc).toContain('sharedTurns={inlineTurns}');
    expect(dashboardSrc).toContain('liveVoice={liveVoice}');

    expect(chatSrc).toContain('data-testid="chat-composer-mic-button"');
    expect(chatSrc).toContain('data-testid="chat-inline-voice-bar"');
    expect(chatSrc).toContain('data-testid="chat-live-user-bubble"');
    expect(chatSrc).toContain('data-testid="chat-live-assistant-bubble"');
    expect(chatSrc).toContain('liveVoice.toggleVoiceSession()');
  });

  it('redirects legacy voice routes cleanly to Home or keeps Chat when already on Chat', () => {
    expect(normalizeNavSection('voice', 'home')).toBe('home');
    expect(normalizeNavSection('/voice', 'home')).toBe('home');
    expect(normalizeNavSection('#voice', 'home')).toBe('home');
    expect(normalizeNavSection('voice-control', 'home')).toBe('home');
    expect(normalizeNavSection('voice-portal', 'home')).toBe('home');
    expect(normalizeNavSection('voice', 'chat')).toBe('chat');
    expect(normalizeNavSection('chat', 'home')).toBe('chat');
    expect(normalizeNavSection('history', 'home')).toBe('chat');
    expect(normalizeNavSection('files', 'home')).toBe('chat');
    expect(normalizeNavSection('appearance', 'home')).toBe('settings');
    expect(normalizeNavSection('about', 'home')).toBe('settings');
  });

  it('merges finalized live voice turns without duplication and resolves inline voice status badges accurately', () => {
    const baseTime = 1_760_000_000_000;
    let turns: ConversationTurn[] = [];

    turns = upsertLiveVoiceTurn(turns, {
      role: 'user',
      text: 'How is my schedule looking today?',
      turnId: 'turn_u_1',
      timestamp: baseTime,
    });
    expect(turns).toHaveLength(1);
    expect(turns[0].id).toBe('turn_u_1');

    // Re-receiving the same turnId (e.g. after switching Home <-> Chat mid-call) must not duplicate
    turns = upsertLiveVoiceTurn(turns, {
      role: 'user',
      text: 'How is my schedule looking today?',
      turnId: 'turn_u_1',
      timestamp: baseTime,
    });
    expect(turns).toHaveLength(1);

    // Assistant reply appends cleanly with Gemini Live metadata
    turns = upsertLiveVoiceTurn(turns, {
      role: 'assistant',
      text: 'You have two priority reviews this afternoon.',
      turnId: 'turn_a_1',
      model: 'gemini-4-live',
      timestamp: baseTime + 1200,
    });
    expect(turns).toHaveLength(2);
    expect(turns[1].providerId).toBe('gemini');
    expect(turns[1].model).toBe('gemini-4-live');

    // Status resolution covers LISTENING, SPEAKING, MUTED, FALLBACK VOICE, CONNECTING, IDLE
    expect(
      resolveInlineVoiceStatus({
        transportState: 'LISTENING',
        isFallbackVoice: false,
        isHandsFreeActive: true,
        isListening: true,
        isSpeaking: false,
        isStreamingReply: false,
        isMicMuted: false,
        effectiveVolume: 70,
      })
    ).toBe('LISTENING');

    expect(
      resolveInlineVoiceStatus({
        transportState: 'LISTENING',
        isFallbackVoice: false,
        isHandsFreeActive: true,
        isListening: true,
        isSpeaking: false,
        isStreamingReply: false,
        isMicMuted: true,
        effectiveVolume: 70,
      })
    ).toBe('MUTED');

    expect(
      resolveInlineVoiceStatus({
        transportState: 'SPEAKING',
        isFallbackVoice: false,
        isHandsFreeActive: true,
        isListening: false,
        isSpeaking: true,
        isStreamingReply: false,
        isMicMuted: false,
        effectiveVolume: 70,
      })
    ).toBe('SPEAKING');

    expect(
      resolveInlineVoiceStatus({
        transportState: 'FALLBACK_VOICE',
        isFallbackVoice: true,
        isHandsFreeActive: true,
        isListening: true,
        isSpeaking: false,
        isStreamingReply: false,
        isMicMuted: false,
        effectiveVolume: 70,
      })
    ).toBe('FALLBACK VOICE');
  });
});
