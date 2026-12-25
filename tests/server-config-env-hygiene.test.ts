import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_SERVER_CONFIG,
  getGeminiApiKey,
  getServerConfig,
  resetServerConfigOverrides,
  setServerConfigOverrides,
} from '../src/server/config.ts';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('RAVION Environment Variable Hygiene & Centralized Server Config', () => {
  afterEach(() => {
    resetServerConfigOverrides();
  });

  it('restricts process.env references across server.ts and src/ to real secrets and standard runtime flags only', () => {
    const allowedEnvVars = new Set([
      'GEMINI_API_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'PORT',
      'NODE_ENV',
      'VITEST',
    ]);

    const rootDir = process.cwd();
    const filesToCheck = [
      path.join(rootDir, 'server.ts'),
      ...collectSourceFiles(path.join(rootDir, 'src')),
    ];

    const unexpectedRefs: string[] = [];
    const envPattern = /\bprocess\.env\.([A-Z0-9_]+)/g;

    for (const file of filesToCheck) {
      const content = fs.readFileSync(file, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = envPattern.exec(content)) !== null) {
        const varName = match[1];
        if (!allowedEnvVars.has(varName)) {
          unexpectedRefs.push(`${path.relative(rootDir, file)} -> process.env.${varName}`);
        }
      }
    }

    expect(unexpectedRefs).toEqual([]);
  });

  it('keeps .env.example limited to real required secret credentials only', () => {
    const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
    const declaredKeys = envExample
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#') && line.includes('='))
      .map((line) => line.split('=')[0].trim());

    expect(declaredKeys).toEqual([
      'GEMINI_API_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
      'VITE_GOOGLE_MAPS_API_KEY',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
    ]);
    expect(envExample).not.toContain('GOOGLE_API_KEY=');
    expect(envExample).not.toContain('OLLAMA_AUTH_TOKEN');
    expect(envExample).not.toContain('RAVION_PRO_LICENSE_KEY');
    expect(envExample).not.toContain('GEMINI_MODEL=');
    expect(envExample).not.toContain('RAVION_SQLITE_PATH');
  });

  it('provides typed defaults, runtime overrides, reset, and disableCloudProviders gating for GEMINI_API_KEY', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      expect(getServerConfig().geminiModel).toBe(DEFAULT_SERVER_CONFIG.geminiModel);
      expect(getServerConfig().sqlitePath).toBe('data/ravion-local.sqlite');

      setServerConfigOverrides({
        geminiModel: 'gemini-4-hydrogen',
        disableCloudProviders: true,
      });
      expect(getServerConfig().geminiModel).toBe('gemini-4-hydrogen');

      process.env.GEMINI_API_KEY = 'test-secret-key';
      expect(getGeminiApiKey()).toBeUndefined();

      setServerConfigOverrides({ disableCloudProviders: false });
      expect(getGeminiApiKey()).toBe('test-secret-key');

      resetServerConfigOverrides();
      expect(getServerConfig().geminiModel).toBe(DEFAULT_SERVER_CONFIG.geminiModel);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
