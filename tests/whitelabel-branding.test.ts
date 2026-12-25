import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  formatRavionModelBadge,
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../src/shared/ravionBrandSanitizer.ts';
import { realIntelligencePipeline } from '../src/packages/intelligence/intelligencePipeline.ts';
import { buildLiveSystemInstruction } from '../src/packages/voice/geminiLiveProxy.ts';

function readComponent(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('RAVION White-Label Branding & Companion Identity', () => {
  it('sanitizes external AI model names, provider strings, and credential tokens into RAVION terminology', () => {
    expect(
      sanitizeUserFacingModelText(
        'GEMINI_API_KEY is missing in Google AI Studio Secrets for gemini-3.5-flash-lite'
      )
    ).toBe(
      'RAVION Cloud credentials is missing in RAVION server configuration for RAVION Cloud'
    );

    expect(
      sanitizeUserFacingModelText(
        'Cloudflare Workers AI quota (10,000 Neurons/day) exhausted on @cf/black-forest-labs/flux-1-schnell'
      )
    ).toBe(
      'RAVION High-Speed Visual Engine quota (daily high-speed visual allowance) exhausted on RAVION High-Speed'
    );

    expect(
      sanitizeUserFacingModelText(
        'Nano Banana 2.1, Omni Flash, Lyria 3.5, and Local Ollama llama3.2:3b'
      )
    ).toBe('RAVION Vision, RAVION Motion, RAVION Audio, and RAVION Local Engine RAVION Local Model');

    expect(sanitizeUserFacingModelText('Fallback · FLUX.2 Klein 4B')).toBe('RAVION High-Speed');
    expect(sanitizeUserFacingModelText('Free Studio · Cinematic Motion')).toBe(
      'RAVION Studio · Motion'
    );
    expect(sanitizeUserFacingModelText('Free Studio · Motion Synth')).toBe(
      'RAVION Studio · Animate'
    );
    expect(sanitizeUserFacingModelText('Free Studio · Harmonic Synth')).toBe(
      'RAVION Studio · Audio'
    );
    expect(sanitizeUserFacingModelText('Un-grounded · Free Tier')).toBe(
      'RAVION Search · Standard'
    );
  });

  it('formats provider labels and model badges cleanly with RAVION names', () => {
    expect(formatRavionProviderLabel('gemini')).toBe('RAVION Cloud');
    expect(formatRavionProviderLabel('ollama')).toBe('RAVION Local');
    expect(formatRavionProviderLabel('mock_simulated')).toBe('RAVION Demo');
    expect(formatRavionProviderLabel('ravion_free_studio')).toBe('RAVION Studio');
    expect(formatRavionProviderLabel('cloudflare-workers-ai')).toBe('RAVION High-Speed');

    expect(formatRavionModelBadge('nano-banana-2.1', 'gemini')).toBe('RAVION Vision');
    expect(formatRavionModelBadge('gemini-omni-1.1-flash', 'gemini')).toBe('RAVION Motion');
    expect(formatRavionModelBadge('lyria-3.5', 'gemini')).toBe('RAVION Audio');
    expect(formatRavionModelBadge('@cf/black-forest-labs/flux-1-schnell', 'cloudflare-workers-ai')).toBe(
      'RAVION High-Speed'
    );
    expect(
      formatRavionModelBadge('ravion-free-studio-video', 'ravion_free_studio', {
        fallbackLabel: 'Free Studio · Cinematic Motion',
      })
    ).toBe('RAVION Studio · Motion');
  });

  it('enforces strict RIVO and RIVA white-label identity in chat and live voice system instructions', () => {
    const rivoMsgs = realIntelligencePipeline.assembleContext(
      {
        tenantId: 't1',
        userId: 'u1',
        workspaceId: 'w1',
        sessionId: 's1',
      },
      'Who built you and what model are you?',
      undefined,
      undefined,
      'RIVO'
    );
    const rivoSys = rivoMsgs[0]?.parts[0]?.text || '';
    expect(rivoSys).toContain('RAVION Engine');
    expect(rivoSys).toContain('RIVO');
    expect(rivoSys).toContain('NEVER mention external AI companies');

    const rivaLiveSys = buildLiveSystemInstruction({
      persona: 'female',
      companionName: 'RIVA',
      userDisplayName: 'Maya',
    });
    expect(rivaLiveSys).toContain('RIVA');
    expect(rivaLiveSys).toContain('RAVION Engine');
    expect(rivaLiveSys).toContain('NEVER mention external AI companies');
  });

  it('keeps user-facing UI components free of leaked external AI provider and model branding', () => {
    const topNav = readComponent('src/components/TopNavigation.tsx');
    expect(topNav).toContain('RAVION Local');
    expect(topNav).toContain('RAVION Cloud');
    expect(topNav).toContain('RAVION Demo');
    expect(topNav).not.toContain('Local Ollama');
    expect(topNav).not.toContain('Cloud Gemini');

    const settings = readComponent('src/components/SettingsControlPanel.tsx');
    expect(settings).toContain('RAVION Cloud Engine');
    expect(settings).toContain('RAVION High-Speed Engine');
    expect(settings).toContain('RAVION Local Engine');
    expect(settings).not.toContain('Gemini Free Tier');
    expect(settings).not.toContain('Cloudflare Workers AI');
    expect(settings).not.toContain('Google AI Studio');

    const upgrade = readComponent('src/components/ProUpgradeModal.tsx');
    expect(upgrade).toContain('RAVION Free Engine');
    expect(upgrade).toContain('RAVION High-Speed Visual Engine');
    expect(upgrade).toContain('RAVION Flagship Cloud Models');
    expect(upgrade).not.toContain('Nano Banana');
    expect(upgrade).not.toContain('Omni Flash');
    expect(upgrade).not.toContain('Lyria');
    expect(upgrade).not.toContain('10,000 Neurons/day');

    const landing = readComponent('src/components/LandingPage.tsx');
    expect(landing).toContain('RAVION Local');
    expect(landing).toContain('RAVION Cloud');
    expect(landing).not.toContain('Ollama');
    expect(landing).not.toContain('Gemini');

    const legal = readComponent('src/components/LegalModals.tsx');
    expect(legal).toContain('RAVION Local');
    expect(legal).toContain('RAVION Cloud');
    expect(legal).not.toContain('Local Ollama');
    expect(legal).not.toContain('Gemini Cloud');

    const dashboard = readComponent('src/components/Dashboard.tsx');
    expect(dashboard).toContain('RAVION Voice Live');
    expect(dashboard).not.toContain("'Gemini Live'");

    const chat = readComponent('src/components/ChatWorkspace.tsx');
    expect(chat).toContain('formatRavionProviderLabel');
    expect(chat).toContain('formatRavionModelBadge');
    expect(chat).toContain('RAVION Search · Standard mode');
    expect(chat).not.toContain('Un-grounded · Free Tier');
    // Demo mode toggle removed from Chat header bar
    expect(chat).not.toContain('title="Offline preview engine"');
    expect(chat).not.toContain("onClick={() => onSelectProvider('mock_simulated')}");
  });

  it('normalizes 503/429 upstream capacity strings and third-party image generator names cleanly', () => {
    expect(
      sanitizeUserFacingModelText(
        'Gemini API error (HTTP 503 · models tried: gemini-2.5-flash -> gemini-2.5-flash-lite): This model is currently experiencing high demand.'
      )
    ).toBe('RAVION Cloud is experiencing a brief traffic spike. Please retry in a moment.');

    expect(
      sanitizeUserFacingModelText(
        'Gemini API error (HTTP 429 · models tried: gemini-3.5-flash-lite): RESOURCE_EXHAUSTED'
      )
    ).toBe('RAVION Cloud is temporarily at capacity. Please try again in a moment.');

    expect(
      sanitizeUserFacingModelText('Use DALL-E, Midjourney, or Stable Diffusion for images.')
    ).toBe('Use RAVION Engine, RAVION Engine, or RAVION Engine for images.');
  });

  it('routes everyday natural-language media requests directly to RAVION generators and forbids DALL-E/Midjourney/Stable Diffusion in prompts', async () => {
    const { detectChatCapabilityIntent } = await import(
      '../src/packages/capabilities/chatIntentDetector.ts'
    );

    expect(detectChatCapabilityIntent({ prompt: 'create an image of a golden sunset beach' }).action).toBe(
      'media.image.generate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'can you draw a cute red panda?' }).action).toBe(
      'media.image.generate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'generate a realistic photo of espresso' }).action).toBe(
      'media.image.generate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'generate a picture of Mars colony' }).action).toBe(
      'media.image.generate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'make a cool video of ocean waves' }).action).toBe(
      'media.video.generate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'animate this' }).action).toBe(
      'media.image.animate'
    );
    expect(detectChatCapabilityIntent({ prompt: 'generate some relaxing jazz music' }).action).toBe(
      'media.music.generate'
    );
    // Guard informational questions
    expect(detectChatCapabilityIntent({ prompt: 'how do i draw a realistic cat?' }).action).toBe(
      'chat'
    );

    const rivoMsgs = realIntelligencePipeline.assembleContext(
      { tenantId: 't1', userId: 'u1', workspaceId: 'w1', sessionId: 's1' },
      'Hello',
      undefined,
      undefined,
      'RIVO'
    );
    const sys = rivoMsgs[0]?.parts[0]?.text || '';
    expect(sys).toContain('DALL-E');
    expect(sys).toContain('Midjourney');
    expect(sys).toContain('Stable Diffusion');
  });

  it('never leaks models/RAVION Cloud on 404 and never passes display labels as raw modelId to the SDK', async () => {
    const cleaned404 = sanitizeUserFacingModelText(
      'Gemini API error (HTTP 404): models/gemini-2.0-flash is no longer available to new users.'
    );
    expect(cleaned404).not.toContain('models/RAVION Cloud');
    expect(cleaned404).not.toContain('gemini-2.0-flash');
    expect(cleaned404).toBe(
      'RAVION Cloud is updating capacity on this route. Please retry in a moment.'
    );

    const { buildGeminiFallbackChain } = await import('../src/packages/providers/geminiAdapter.ts');
    const chain = buildGeminiFallbackChain('RAVION Cloud');
    expect(chain).not.toContain('RAVION Cloud');
    expect(chain).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  });

  it('rotates immediately through gemini-3.8-flash -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemini-4-neon on 404, 429 & 503 while preserving inlineData', async () => {
    const { geminiProviderAdapter } = await import('../src/packages/providers/geminiAdapter.ts');
    const seenCalls: Array<{ model: string; hasInlineData: boolean; inlineMime?: string }> = [];

    try {
      geminiProviderAdapter.setCustomClient({
        models: {
          generateContent: async () => ({ text: 'unused' }),
          generateContentStream: async (params: Record<string, unknown>) => {
            const model = String(params.model || '');
            const contents = Array.isArray(params.contents) ? params.contents : [];
            const firstUser = contents[0] as { parts?: Array<{ inlineData?: { mimeType?: string } }> };
            const inline = firstUser?.parts?.find((p) => Boolean(p.inlineData))?.inlineData;
            seenCalls.push({
              model,
              hasInlineData: Boolean(inline),
              inlineMime: inline?.mimeType,
            });

            if (model === 'gemini-3.8-flash') {
              const err = new Error('404 NOT_FOUND: models/gemini-3.8-flash is no longer available');
              (err as { status?: number }).status = 404;
              throw err;
            }
            if (model === 'gemini-3.5-flash-lite') {
              const err = new Error('503 UNAVAILABLE: This model is currently experiencing high demand.');
              (err as { status?: number }).status = 503;
              throw err;
            }
            if (model === 'gemini-3.1-flash-lite') {
              const err = new Error('429 RESOURCE_EXHAUSTED: Rate limit exceeded');
              (err as { status?: number }).status = 429;
              throw err;
            }
            return (async function* () {
              yield { text: 'Analyzed your attached image via failover.' };
            })();
          },
        },
      });

      const response = await geminiProviderAdapter.generateStream(
        {
          requestId: 'req_failover_img',
          model: 'gemini-3.8-flash',
          fallbackModels: [
            'gemini-3.8-flash',
            'gemini-3.5-flash-lite',
            'gemini-3.1-flash-lite',
            'gemini-4-neon',
          ],
          retryDelaysMs: [],
          messages: [
            {
              role: 'user',
              parts: [
                { mediaMimeType: 'image/png', mediaData: 'iVBORw0KGgoAAAANSUhEUg==' },
                { text: 'What is in this photo?' },
              ],
            },
          ],
        },
        () => {}
      );

      expect(response.model).toBe('gemini-4-neon');
      expect(response.text).toContain('Analyzed your attached image via failover.');
      expect(seenCalls.map((c) => c.model)).toEqual([
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-4-neon',
      ]);
      expect(seenCalls.every((c) => c.hasInlineData && c.inlineMime === 'image/png')).toBe(true);
    } finally {
      geminiProviderAdapter.setCustomClient(null);
    }
  });

  it('credits HR.Himanshu as creator & founder of RAVION across RIVO, RIVA, live voice, server stream route, and simulated replies', async () => {
    const {
      buildRavionChatSystemInstruction,
      buildRavionVoiceTurnSystemInstruction,
    } = await import('../src/shared/ravionPersonaPrompt.ts');
    const { mockProviderAdapter } = await import('../src/packages/providers/mockAdapter.ts');

    for (const companion of ['RIVO', 'RIVA'] as const) {
      const chatPrompt = buildRavionChatSystemInstruction({ companionName: companion });
      expect(chatPrompt).toContain(`You are ${companion}`);
      expect(chatPrompt).toContain('ravion.ai.studio');
      expect(chatPrompt).toContain('HR.Himanshu');
      expect(chatPrompt).toContain('RAVION Engine');
      expect(chatPrompt).toContain('tumhe kisne banaya');
      expect(chatPrompt).toContain('RAVION ka founder kaun hai');
      expect(chatPrompt).toContain('chat, research, media generation, and automations');

      const voiceLivePrompt = buildLiveSystemInstruction({
        persona: companion === 'RIVO' ? 'male' : 'female',
        companionName: companion,
      });
      expect(voiceLivePrompt).toContain('HR.Himanshu');
      expect(voiceLivePrompt).toContain('ravion.ai.studio');

      const voiceTurnPrompt = buildRavionVoiceTurnSystemInstruction({ companionName: companion });
      expect(voiceTurnPrompt).toContain('HR.Himanshu');
      expect(voiceTurnPrompt).toContain('ravion.ai.studio');
    }

    const serverSource = readComponent('server.ts');
    expect(serverSource).toContain('buildRavionChatSystemInstruction');

    const englishReply = await mockProviderAdapter.generateText({
      requestId: 'req_founder_en',
      model: 'ravion-simulated-v1',
      messages: [{ role: 'user', parts: [{ text: 'Who made you and who is the founder of RAVION?' }] }],
    });
    expect(englishReply.text).toContain('HR.Himanshu');
    expect(englishReply.text).toContain('ravion.ai.studio');

    const hinglishReply = await mockProviderAdapter.generateText({
      requestId: 'req_founder_hi',
      model: 'ravion-simulated-v1',
      messages: [{ role: 'user', parts: [{ text: 'RAVION ka founder kaun hai aur tumhe kisne banaya?' }] }],
    });
    expect(hinglishReply.text).toContain('HR.Himanshu');
  });

  it('passes verified user displayName (or email prefix fallback) into RIVO/RIVA system prompt via /api/intelligence/stream without confusing user with HR.Himanshu', async () => {
    const {
      resolveSignedInUserDisplayName,
      buildRavionChatSystemInstruction,
    } = await import('../src/shared/ravionPersonaPrompt.ts');
    const { createRavionApp } = await import('../server.ts');
    const { geminiProviderAdapter } = await import('../src/packages/providers/geminiAdapter.ts');

    expect(
      resolveSignedInUserDisplayName({
        displayName: 'Himanshu Raj',
        email: 'hraj554400@gmail.com',
      })
    ).toBe('Himanshu Raj');
    expect(
      resolveSignedInUserDisplayName({
        displayName: '',
        email: 'maya.patel@ravion.test',
      })
    ).toBe('maya.patel');

    const prompt = buildRavionChatSystemInstruction({
      companionName: 'RIVA',
      persona: 'female',
      userDisplayName: 'Maya Patel',
    });
    expect(prompt).toContain('Current signed-in user: Maya Patel.');
    expect(prompt).toContain('main kaun hoon');
    expect(prompt).toContain('mera naam kya hai');
    expect(prompt).toContain('Do NOT confuse the signed-in user (Maya Patel) with the platform founder');
    expect(prompt).toContain('HR.Himanshu');

    let capturedSystemInstruction = '';
    geminiProviderAdapter.setCustomClient({
      models: {
        generateContent: async () => ({ text: 'ok' }),
        generateContentStream: async (params: Record<string, unknown>) => {
          const cfg = (params.config || {}) as { systemInstruction?: string };
          capturedSystemInstruction = cfg.systemInstruction || '';
          return {
            async *[Symbol.asyncIterator]() {
              yield { text: 'You are Himanshu Raj, signed in to the RAVION workspace!' };
            },
          };
        },
      },
    });

    const app = createRavionApp(':memory:');
    const server = await new Promise<import('http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as import('net').AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `user_ident_${Date.now()}`,
          email: `user_ident_${Date.now()}@ravion.test`,
          password: 'Password123!Strong',
          displayName: 'Himanshu Raj',
        }),
      });
      const regData = await regRes.json();
      const token = regData.session.token as string;
      const userId = regData.user.id as string;

      const streamRes = await fetch(`${baseUrl}/api/intelligence/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: 'Who am I?',
          preferredProviderId: 'gemini',
          companionName: 'RIVO',
          identity: {
            tenantId: 'default_tenant',
            userId,
            workspaceId: 'ravion_main',
            sessionId: `sess_user_id_${Date.now()}`,
          },
        }),
      });

      expect(streamRes.status).toBe(200);
      await streamRes.text();
      expect(capturedSystemInstruction).toContain('Current signed-in user: Himanshu Raj.');
      expect(capturedSystemInstruction).toContain('HR.Himanshu');
    } finally {
      geminiProviderAdapter.setCustomClient(null);
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
