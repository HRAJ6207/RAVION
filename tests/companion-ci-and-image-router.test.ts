import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { createRavionApp } from '../server.ts';
import {
  routeDirectChatImageIntent,
  routeDirectChatMediaIntent,
} from '../src/packages/capabilities/chatIntentDetector.ts';

function readRel(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Companion CI Workflow & Direct Chat Media-Intent Router', () => {
  it('defines .github/workflows/companion-build.yml for Windows, macOS, and Linux using Tauri v2 and tauri-action', () => {
    const workflow = readRel('.github/workflows/companion-build.yml');
    expect(workflow).toContain('tauri-apps/tauri-action@v1');
    expect(workflow).toContain('projectPath: desktop-companion');
    expect(workflow).toContain('windows-latest');
    expect(workflow).toContain('macos-latest');
    expect(workflow).toContain('ubuntu-22.04');
    expect(workflow).toContain('aarch64-apple-darwin');
    expect(workflow).toContain('x86_64-apple-darwin');
    expect(workflow).toContain('x86_64-pc-windows-msvc');
    expect(workflow).toContain('x86_64-unknown-linux-gnu');
    expect(workflow).toContain('libwebkit2gtk-4.1-dev');
    expect(workflow).toContain('run test:rust');
    expect(workflow).toContain('actions/upload-artifact@v4');
    expect(workflow).toContain('permissions:');
    expect(workflow).toContain('contents: read');
    expect(workflow).not.toContain('GITHUB_TOKEN: ghp_');
  });

  it('routes natural-language and Hinglish image/edit/animate/video/music prompts while guarding informational questions', () => {
    const positiveImagePrompts = [
      { prompt: 'Create an image of a golden sunset beach', expectedRatio: '1:1' },
      { prompt: 'image of a misty mountain lake in 16:9', expectedRatio: '16:9' },
      { prompt: 'can you create a logo for RAVION?', expectedRatio: '1:1' },
      { prompt: 'show me a vertical poster of a neon skyline', expectedRatio: '9:16' },
      { prompt: 'ek photo banao sunset beach ka', expectedRatio: '1:1' },
      { prompt: 'banao ek wallpaper of cyberpunk city', expectedRatio: '1:1' },
    ];
    for (const { prompt, expectedRatio } of positiveImagePrompts) {
      const routed = routeDirectChatImageIntent({ prompt });
      expect(routed.shouldInvokeImageGenerate, `should route: ${prompt}`).toBe(true);
      expect(routed.aspectRatio).toBe(expectedRatio);
    }

    const mediaCases = [
      { prompt: 'edit this image to add dramatic sunset lighting', action: 'media.image.edit' },
      { prompt: 'last photo ko restyle karo', action: 'media.image.edit' },
      { prompt: 'animate this photo with gentle camera drift', action: 'media.image.animate' },
      { prompt: 'is image ko animate karo', action: 'media.image.animate' },
      { prompt: 'create a 16:9 video of ocean waves crashing', action: 'media.video.generate' },
      { prompt: 'ek reel banao mountain sunrise ka', action: 'media.video.generate' },
      { prompt: 'compose relaxing lo-fi music track', action: 'media.music.generate' },
      { prompt: 'ek calm gaana banao', action: 'media.music.generate' },
    ] as const;

    for (const tc of mediaCases) {
      const routed = routeDirectChatMediaIntent({ prompt: tc.prompt });
      expect(routed.shouldInvokeMedia, `should route media: ${tc.prompt}`).toBe(true);
      expect(routed.action, `action mismatch for: ${tc.prompt}`).toBe(tc.action);
    }

    const negativePrompts = [
      'How does image generation work?',
      'What is the difference between video codecs?',
      'How do I draw a realistic cat?',
      'Explain how to design a brand logo',
    ];
    for (const prompt of negativePrompts) {
      const routed = routeDirectChatMediaIntent({ prompt });
      expect(routed.shouldInvokeMedia, `should stay chat: ${prompt}`).toBe(false);
    }
  });

  it('wires direct media-intent routing and metadata-only sync into Dashboard inline RIVO/RIVA chat', () => {
    const dashboardSrc = readRel('src/components/Dashboard.tsx');
    expect(dashboardSrc).toContain('routeDirectChatMediaIntent');
    expect(dashboardSrc).toContain("'media.image.generate'");
    expect(dashboardSrc).toContain("'media.image.edit'");
    expect(dashboardSrc).toContain("'media.image.animate'");
    expect(dashboardSrc).toContain("'media.video.generate'");
    expect(dashboardSrc).toContain("'media.music.generate'");
    expect(dashboardSrc).toContain('syncMediaAssetMetadata');
    expect(dashboardSrc).toContain('formatRavionModelBadge');
  });

  it('POST /api/intelligence/stream dispatches all 5 media capabilities into SQLite Media Vault with white-label badges, owner isolation, and vision bypass', async () => {
    const app = createRavionApp(':memory:');
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const parseDone = (sseBody: string) => {
      const m = sseBody.match(/event: done\ndata: (.+)\n/);
      expect(m, `expected done event in SSE:\n${sseBody}`).not.toBeNull();
      return JSON.parse(m![1]);
    };

    try {
      const stamp = Date.now();
      const regA = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `media_router_a_${stamp}`,
            email: `media_router_a_${stamp}@ravion.test`,
            password: 'Password123!Strong',
          }),
        })
      ).json();
      const tokenA = regA.session.token as string;
      const userA = regA.user.id as string;

      const regB = await (
        await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `media_router_b_${stamp}`,
            email: `media_router_b_${stamp}@ravion.test`,
            password: 'Password123!Strong',
          }),
        })
      ).json();
      const tokenB = regB.session.token as string;
      const userB = regB.user.id as string;

      const sessionId = `media_session_${stamp}`;
      const callStream = async (token: string, userId: string, body: Record<string, unknown>) => {
        const res = await fetch(`${baseUrl}/api/intelligence/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            identity: {
              tenantId: 'default_tenant',
              userId,
              workspaceId: 'ravion_main',
              sessionId,
            },
            preferredProviderId: 'mock_simulated',
            userConfirmedCost: true,
            ...body,
          }),
        });
        expect(res.status).toBe(200);
        return await res.text();
      };

      // 1. Edit without prior image -> polite guidance (no crash, no fake edit)
      const editMissing = parseDone(
        await callStream(tokenA, userA, { prompt: 'Edit this image to look warmer' })
      );
      expect(editMissing.response.text).toMatch(/Attach a photo/i);

      // 2. Generate image -> saved in SQLite Media Vault + metadata-only sync hint
      const imgBody = await callStream(tokenA, userA, {
        prompt: 'Create an image of a calm futuristic city at dusk',
      });
      const imgDone = parseDone(imgBody);
      expect(imgDone.response.metadata.capabilityId).toBe('media.image.generate');
      expect(imgDone.response.metadata.vaultSaved).toBe(true);
      expect(imgDone.response.metadata.metadataSyncHint).toBe('metadata_only');
      expect(imgDone.response.metadata.badgeLabel).toMatch(/^RAVION/);
      expect(imgDone.response.metadata.quota).toBeDefined();
      expect(imgDone.response.text).not.toMatch(/\b(?:Gemini|Ollama|OpenAI|Claude|FLUX|Lyria)\b/i);
      const generatedImageId = imgDone.response.metadata.asset.assetId as string;

      // 3. Edit using session image -> persisted as derivative IMAGE in Media Vault
      const editDone = parseDone(
        await callStream(tokenA, userA, { prompt: 'Edit the last image with golden hour glow' })
      );
      expect(editDone.response.metadata.capabilityId).toBe('media.image.edit');
      expect(editDone.response.metadata.vaultSaved).toBe(true);
      expect(editDone.response.metadata.metadataSyncHint).toBe('metadata_only');

      // 4. User B cannot edit User A's assetId via explicit sourceAssetId
      const crossUserEdit = parseDone(
        await callStream(tokenB, userB, {
          prompt: 'Edit this image with neon rain',
          sourceAssetId: generatedImageId,
        })
      );
      expect(crossUserEdit.response.text).toMatch(/Attach a photo/i);

      // 5. Animate using session image -> completes async job & persists VIDEO asset
      const animDone = parseDone(
        await callStream(tokenA, userA, { prompt: 'Animate this image with gentle wind motion' })
      );
      expect(animDone.response.metadata.capabilityId).toBe('media.image.animate');
      expect(animDone.response.metadata.kind).toBe('video');
      expect(animDone.response.metadata.vaultSaved).toBe(true);
      expect(animDone.response.metadata.badgeLabel).toMatch(/^RAVION/);

      // 6. Video generate -> completes async job & persists VIDEO asset
      const vidDone = parseDone(
        await callStream(tokenA, userA, { prompt: 'Create a 16:9 video of starlight over desert' })
      );
      expect(vidDone.response.metadata.capabilityId).toBe('media.video.generate');
      expect(vidDone.response.metadata.kind).toBe('video');
      expect(vidDone.response.metadata.vaultSaved).toBe(true);

      // 7. Music generate -> completes async job & persists MUSIC asset
      const musicDone = parseDone(
        await callStream(tokenA, userA, { prompt: 'Compose an ambient lo-fi music track' })
      );
      expect(musicDone.response.metadata.capabilityId).toBe('media.music.generate');
      expect(musicDone.response.metadata.kind).toBe('music');
      expect(musicDone.response.metadata.vaultSaved).toBe(true);

      // 8. Verify all 5 assets exist in User A's SQLite Media Vault (and 0 owned by User B)
      const vaultA = await (
        await fetch(
          `${baseUrl}/api/media?tenantId=default_tenant&workspaceId=ravion_main`,
          { headers: { Authorization: `Bearer ${tokenA}` } }
        )
      ).json();
      const userAOwned = (vaultA.assets as Array<{ ownerId: string }>).filter(
        (a) => a.ownerId === userA
      );
      expect(userAOwned.length).toBeGreaterThanOrEqual(5);

      const vaultB = await (
        await fetch(
          `${baseUrl}/api/media?tenantId=default_tenant&workspaceId=ravion_main`,
          { headers: { Authorization: `Bearer ${tokenB}` } }
        )
      ).json();
      const userAOwnedVisibleToB = (vaultB.assets as Array<{ ownerId: string }>).filter(
        (a) => a.ownerId === userA
      );
      expect(userAOwnedVisibleToB.length).toBe(0);

      // 9. Vision snapshot bypass preserved (camera attachment never routed to media.image.generate)
      const tinyPngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const visionDone = parseDone(
        await callStream(tokenA, userA, {
          prompt: 'Create an image description of what you see here',
          imageBase64: tinyPngBase64,
          imageMimeType: 'image/png',
        })
      );
      expect(visionDone.response.metadata?.capabilityId).not.toBe('media.image.generate');

      // 10. Desktop companion browser_sandbox safeguard remains intact
      const deskStatus = await (
        await fetch(`${baseUrl}/api/desktop-companion/status`, {
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).json();
      expect(deskStatus.capabilityMode).toBe('browser_sandbox');
      expect(deskStatus.osInputAvailable).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20_000);
});
