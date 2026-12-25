import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { normalizeNavSection } from '../src/components/LeftNavigationRail.tsx';
import { detectChatCapabilityIntent } from '../src/packages/capabilities/chatIntentDetector.ts';
import { realIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';
import { buildLiveSystemInstruction } from '../src/packages/voice/geminiLiveProxy.ts';
import { SqliteDurableStorageEngine } from '../src/packages/storage/sqliteEngine.ts';

const rootDir = process.cwd();
const leftRailSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/LeftNavigationRail.tsx'),
  'utf8'
);
const settingsSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/SettingsControlPanel.tsx'),
  'utf8'
);
const chatSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/ChatWorkspace.tsx'),
  'utf8'
);

describe('RAVION Unified Multimodal Chat & Streamlined Navigation', () => {
  it('consolidates LeftNavigationRail to 4 destinations and moves Appearance & About into SettingsControlPanel', () => {
    expect(leftRailSrc).toContain("label: 'Home'");
    expect(leftRailSrc).toContain("label: 'Chat'");
    expect(leftRailSrc).toContain("label: 'Automations'");
    expect(leftRailSrc).toContain("label: 'Settings'");
    expect(leftRailSrc).not.toContain("label: 'History'");
    expect(leftRailSrc).not.toContain("label: 'Files & Tools'");
    expect(leftRailSrc).not.toContain("label: 'Appearance'");
    expect(leftRailSrc).not.toContain("label: 'About'");

    expect(normalizeNavSection('history', 'home')).toBe('chat');
    expect(normalizeNavSection('files', 'home')).toBe('chat');
    expect(normalizeNavSection('tools', 'home')).toBe('chat');
    expect(normalizeNavSection('studio', 'home')).toBe('chat');
    expect(normalizeNavSection('appearance', 'home')).toBe('settings');
    expect(normalizeNavSection('about', 'home')).toBe('settings');
    expect(normalizeNavSection('automations', 'home')).toBe('automation');

    expect(settingsSrc).toContain("'appearance'");
    expect(settingsSrc).toContain("'about'");
    expect(settingsSrc).toContain('<AppearancePanel');
    expect(settingsSrc).toContain('Sovereign Local-First AI Operating Interface');
  });

  it('detects natural language, explicit + tool chips, and attachments cleanly without false positives on informational questions', () => {
    expect(
      detectChatCapabilityIntent({ prompt: 'Create an image of an astronaut in 16:9' })
    ).toMatchObject({
      action: 'media.image.generate',
      aspectRatio: '16:9',
      reason: 'natural_language',
    });

    expect(
      detectChatCapabilityIntent({ prompt: 'Generate a video of ocean waves crashing at sunset' })
    ).toMatchObject({
      action: 'media.video.generate',
      aspectRatio: '16:9',
      reason: 'natural_language',
    });

    expect(
      detectChatCapabilityIntent({ prompt: 'Compose an upbeat synthwave background music track' })
    ).toMatchObject({
      action: 'media.music.generate',
      reason: 'natural_language',
    });

    expect(
      detectChatCapabilityIntent({ prompt: 'Search the web for latest SpaceX launch news' })
    ).toMatchObject({
      action: 'network.search',
      reason: 'natural_language',
    });

    // Informational meta questions stay in regular chat
    expect(
      detectChatCapabilityIntent({ prompt: 'How does image generation work?' }).action
    ).toBe('chat');
    expect(
      detectChatCapabilityIntent({ prompt: 'What is the difference between video codecs?' }).action
    ).toBe('chat');

    // Explicit + tool override always wins
    expect(
      detectChatCapabilityIntent({
        prompt: 'cyberpunk rainy street',
        selectedTool: 'video_generate',
        aspectRatioOverride: '9:16',
      })
    ).toMatchObject({
      action: 'media.video.generate',
      aspectRatio: '9:16',
      reason: 'tool_selected',
    });

    // Attachment-aware routing
    expect(
      detectChatCapabilityIntent({
        prompt: 'What kind of plant is this?',
        hasImageAttachment: true,
      }).action
    ).toBe('chat_with_image');

    expect(
      detectChatCapabilityIntent({
        prompt: 'Change the sky to golden sunset',
        hasImageAttachment: true,
      }).action
    ).toBe('media.image.edit');

    expect(
      detectChatCapabilityIntent({
        prompt: 'Animate this photo with slow zoom',
        hasImageAttachment: true,
      }).action
    ).toBe('media.image.animate');

    expect(
      detectChatCapabilityIntent({
        prompt: 'Please process this clip',
        hasAudioAttachment: true,
      }).action
    ).toBe('audio.transcribe');
  });

  it('instructs RIVO/RIVA in both text and live voice that multimodal generation is supported', () => {
    const msgs = realIntelligencePipeline.assembleContext(
      {
        tenantId: 't1',
        userId: 'u1',
        workspaceId: 'w1',
        sessionId: 's1',
      },
      'Hello RIVO',
      undefined,
      undefined,
      'RIVO'
    );
    const sysText = msgs[0]?.parts[0]?.text || '';
    expect(sysText).toContain('Image Generation');
    expect(sysText).toContain('Video Generation');
    expect(sysText).toContain('Music Generation');
    expect(sysText).toContain('NEVER say "I am unable to generate images"');

    const liveSys = buildLiveSystemInstruction({
      persona: 'female',
      companionName: 'RIVA',
      userDisplayName: 'Alex',
    });
    expect(liveSys).toContain('Image Generation');
    expect(liveSys).toContain('NEVER claim "I am unable to generate images"');
  });

  it('provides Gemini-style + menu, collapsible search/history drawer, rich media playback, and clean user-facing headers in ChatWorkspace', () => {
    expect(chatSrc).toContain('data-testid="chat-history-drawer"');
    expect(chatSrc).toContain('data-testid="chat-drawer-search-input"');
    expect(chatSrc).toContain('data-testid="chat-drawer-toggle-button"');
    expect(chatSrc).toContain('data-testid="chat-plus-menu-button"');
    expect(chatSrc).toContain('data-testid="chat-plus-popover"');
    expect(chatSrc).toContain('data-testid="active-tool-chip"');
    expect(chatSrc).toContain('renderRecipeToWebmInBrowser');
    expect(chatSrc).toContain('<video');
    expect(chatSrc).toContain('<audio');

    // Technical jargon removed from user-facing Chat UI
    expect(chatSrc).not.toContain('SQLite WAL Persistence');
    expect(chatSrc).not.toContain('Mock [SIMULATED]');
    expect(chatSrc).not.toContain('AI ASSISTANT WORKSPACE');
  });

  it('persists and restores TurnRichMetadata inside SQLite conversation_turns', () => {
    const engine = new SqliteDurableStorageEngine(':memory:');
    try {
      const identity = {
        tenantId: 'default_tenant',
        userId: 'user_meta_1',
        workspaceId: 'ravion_main',
        sessionId: 'session_meta_1',
      };

      engine.conversations.appendTurn(identity, {
        role: 'assistant',
        content: 'Created an image for "sunset mountains".',
        providerId: 'gemini',
        model: 'gemini-image',
        metadata: {
          kind: 'image',
          capabilityId: 'media.image.generate',
          badgeLabel: 'Cloud · gemini-image',
          vaultSaved: true,
          asset: {
            assetId: 'ast_img_123',
            type: 'IMAGE',
            title: 'Sunset Mountains',
            storageLocation: 'data:image/png;base64,iVBORw0KGgo=',
            mimeType: 'image/png',
          },
        },
      });

      const turns = engine.conversations.getRecentTurns(identity, 10);
      expect(turns).toHaveLength(1);
      expect(turns[0].metadata?.kind).toBe('image');
      expect(turns[0].metadata?.badgeLabel).toBe('Cloud · gemini-image');
      expect(turns[0].metadata?.asset?.assetId).toBe('ast_img_123');
      expect(turns[0].metadata?.vaultSaved).toBe(true);
    } finally {
      engine.close();
    }
  });
});
