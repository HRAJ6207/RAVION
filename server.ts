/**
 * REVION Platform Server — Express API, SSE Gateway & Multimodal Capability Engine
 * 
 * Strict invariants:
 * - Runs on port 3000.
 * - API keys reside strictly on the server (process.env.GEMINI_API_KEY).
 * - Zero third-party SDK calls in frontend.
 * - Governed capability routes: Image Gen, Image Edit, Video Gen, Animation, Music, Voice, Transcribe, Web Search.
 * - Real asynchronous job tracking and media asset store.
 * - HttpOnly SameSite=Strict cookie sessions with Helmet security headers and API rate limiting.
 */
import 'dotenv/config';
import express, { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import http from 'http';
import os from 'os';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { attachVoiceLiveWebSocket } from './src/packages/voice/geminiLiveProxy.ts';
import {
  CLOUDFLARE_FLUX_EDIT_MODEL,
  CLOUDFLARE_FLUX_MODEL,
  getCloudflareWorkersAiCredentials,
  getRazorpayConfig,
  getServerConfig,
  getStripeConfig,
} from './src/server/config.ts';
import {
  PRO_MONTHLY_PLANS,
  createRazorpayCheckoutSession,
  createStripeCheckoutSession,
  parseRazorpayWebhookEvent,
  parseStripeWebhookEvent,
  sanitizeReturnUrl,
  verifyRazorpayWebhookSignature,
  verifyStripeWebhookSignature,
} from './src/server/billingAdapters.ts';
import { providerRouter } from './src/packages/providers/providerRouter.ts';
import { MAX_PROMPT_CHARACTERS } from './src/shared/constants.ts';
import { geminiProviderAdapter } from './src/packages/providers/geminiAdapter.ts';
import { realIntelligencePipeline } from './src/packages/intelligence/intelligencePipeline.ts';
import { scopedMemoryStore, ScopedMemoryIdentity } from './src/packages/memory/conversationStore.ts';
import { capabilityManager } from './src/packages/capabilities/capabilityManager.ts';
import { mediaAssetStore } from './src/packages/capabilities/mediaStore.ts';
import { asyncJobManager } from './src/packages/capabilities/asyncJobManager.ts';
import { capabilityGovernance } from './src/packages/capabilities/governance.ts';
import { freeMediaQuotaStore } from './src/packages/capabilities/freeMediaQuotaStore.ts';
import {
  formatScheduleWindowLabel,
  routeDirectChatActionIntent,
  routeDirectChatMediaIntent,
  validateIanaTimezone,
} from './src/packages/capabilities/chatIntentDetector.ts';
import {
  createNoteInFirestoreWithIdToken,
  listNotesFromFirestoreWithIdToken,
} from './src/packages/agents/firestoreNotesBridge.ts';
import { getSemanticBackendConfig } from './src/packages/memory/semanticBackendConfig.ts';
import { AsyncJob, MediaAsset, MediaType } from './src/packages/capabilities/types.ts';
import { ProviderError } from './src/packages/providers/types.ts';
import { agentRegistry } from './src/packages/agents/agentRegistry.ts';
import { agentRuntime } from './src/packages/agents/agentRuntime.ts';
import { agentRunStore } from './src/packages/agents/agentRunStore.ts';
import {
  formatRavionModelBadge,
  sanitizeUserFacingModelText,
} from './src/shared/ravionBrandSanitizer.ts';
import {
  buildRavionChatSystemInstruction,
  resolveActiveCompanionName,
  resolveSignedInUserDisplayName,
} from './src/shared/ravionPersonaPrompt.ts';
import { agentEventBus } from './src/packages/agents/agentEventBus.ts';
import { approvalManager } from './src/packages/agents/approvalManager.ts';
import { governedWorkspaceCapabilities } from './src/packages/agents/workspaceCapabilities.ts';
import {
  DesktopSidecarSessionBinding,
  desktopKillSwitch,
  desktopSidecarPairing,
  isLoopbackAddress,
  isValidDesktopActionType,
  negotiateCapabilityMode,
  planDesktopActionRecord,
  resolveDesktopExecutionBadge,
} from './src/packages/desktop-companion/governedExecutor.ts';
import {
  DESKTOP_KILL_SWITCH_HOTKEY,
  DESKTOP_SIDECAR_TOKEN_HEADER,
  DesktopSidecarRuntime,
} from './src/packages/desktop-companion/types.ts';
import {
  localModelRuntime,
  LOCAL_MODEL_CATALOG,
  validateEndpointUrl,
  validateModelName,
} from './src/packages/providers/localModelRuntime.ts';
import { serverAuthManager, RavionPermission } from './src/packages/auth/serverAuthManager.ts';
import { evaluateProductReadiness } from './src/packages/core-runtime/capabilityReadiness.ts';
import {
  SqliteDurableStorageEngine,
  getDurableStorage,
} from './src/packages/storage/sqliteEngine.ts';
import { hardwareProfiler } from './src/packages/core-runtime/hardwareProfiler.ts';
import {
  fetchEnvironmentWeather,
  WeatherServiceError,
} from './src/packages/core-runtime/weatherService.ts';
import { boundaryGuard } from './src/packages/security/boundaryGuard.ts';
import { mcpClientManager } from './src/packages/mcp/mcpClient.ts';
import {
  AutomationScheduleTicker,
  isWorkflowDueForWindow,
} from './src/packages/automations/scheduleTicker.ts';
import { fetchAutomationFromFirestoreWithIdToken } from './src/packages/automations/firestoreLookup.ts';
import { AutomationWorkflowRecord } from './src/packages/storage/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'ravion_session';
const LEGACY_SESSION_COOKIE_NAME = 'revion_session';
const SESSION_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLOUD_TEXT_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
] as const;

const CHAT_STREAM_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-neon',
] as const;

function formatAutomationExecutionError(err: unknown): string {
  const errObj = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof errObj.message === 'string'
      ? errObj.message
      : typeof err === 'string'
      ? err
      : '';
  const code = typeof errObj.code === 'string' ? errObj.code.toUpperCase() : '';
  const statusCode =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
      ? errObj.status
      : undefined;
  const providerId = typeof errObj.providerId === 'string' ? errObj.providerId.toLowerCase() : '';

  const isLocalProviderErr =
    providerId === 'ollama' ||
    /LOCAL_HOST_UNREACHABLE|LOCAL_MODEL_MISSING/i.test(rawMessage);
  if (isLocalProviderErr && rawMessage.trim()) {
    return sanitizeUserFacingModelText(rawMessage.trim());
  }

  if (
    code === 'MISSING_API_KEY' ||
    code === 'AUTH_FAILED' ||
    statusCode === 401 ||
    statusCode === 403 ||
    /API_KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(rawMessage)
  ) {
    return 'RAVION Cloud credentials are missing or unauthorized. Check server configuration or switch to Local / Demo engine.';
  }

  if (
    statusCode === 404 ||
    /\b404\b|no longer available|is not supported for generateContent|model.*not found/i.test(
      rawMessage
    ) ||
    /\bNOT_FOUND\b/.test(rawMessage)
  ) {
    return 'RAVION Cloud is updating model capacity across fallback routes. Please retry in a moment.';
  }

  if (
    statusCode === 503 ||
    /\b503\b|high demand|overloaded/i.test(rawMessage) ||
    /\bUNAVAILABLE\b/.test(rawMessage)
  ) {
    return 'RAVION Cloud is experiencing a brief traffic spike across fallback routes. Please retry in a moment.';
  }

  if (
    code === 'RATE_LIMITED' ||
    statusCode === 429 ||
    /\b429\b|\bRESOURCE_EXHAUSTED\b|rate.?limit|quota/i.test(rawMessage)
  ) {
    return 'RAVION Cloud is temporarily at rate or quota capacity. Please try again in a moment.';
  }

  if (
    code === 'TIMEOUT' ||
    statusCode === 504 ||
    /timed out|timeout|DEADLINE_EXCEEDED/i.test(rawMessage)
  ) {
    return 'RAVION Cloud timed out waiting for a workflow response. Try shortening the prompt or retrying.';
  }

  const sanitized = sanitizeUserFacingModelText(rawMessage).trim();
  if (!sanitized || /^automation execution failed\.?$/i.test(sanitized)) {
    return 'RAVION Cloud could not complete this workflow run right now. Please retry or switch engines.';
  }
  return sanitized;
}

export function createRavionApp(customDbPath?: string) {
  const storage = customDbPath
    ? new SqliteDurableStorageEngine(customDbPath)
    : process.env.VITEST === 'true'
    ? new SqliteDurableStorageEngine(':memory:')
    : getDurableStorage();

  // Bind provider-neutral repository interfaces to SQLite durable storage
  serverAuthManager.setRepositories(storage.users, storage.sessions);
  scopedMemoryStore.setRepository(storage.conversations);
  mediaAssetStore.setRepository(storage.mediaAssets);
  agentRunStore.setRepository(storage.agentRuns);
  asyncJobManager.setRepository(storage.asyncJobs);
  freeMediaQuotaStore.setRepository(storage.freeMediaUsage);
  capabilityGovernance.setRepository(storage.governanceAudits);
  mcpClientManager.setRepository(storage.mcpAudits);

  // Restore persisted non-secret local runtime settings if stored in the database
  const savedRuntimeSettings = storage.runtimeConfig.getSettings();
  if (savedRuntimeSettings) {
    const endpointCheck = validateEndpointUrl(savedRuntimeSettings.endpoint);
    if (endpointCheck.valid && endpointCheck.normalizedUrl) {
      localModelRuntime.setEndpoint(endpointCheck.normalizedUrl);
    }
    localModelRuntime.setDefaultModel(savedRuntimeSettings.defaultModel);
    localModelRuntime.setConnectionMode(savedRuntimeSettings.connectionMode);
  }

  const app = express();
  app.locals.storage = storage;
  app.set('trust proxy', 1);

  // Security headers (iframe, Vite dev & Google Maps API Referer compatible)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  // Explicitly allow self-origin camera, microphone, and geolocation prompts,
  // apply a non-breaking report-only CSP with frame-ancestors for iframe compatibility,
  // enforce no-store defaults across /api/*, and block sensitive dotfiles/backups/AUDIT.md.
  const reportOnlyCsp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app",
    "script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https: wss: http://127.0.0.1:* http://[::1]:* ws://127.0.0.1:* ws://[::1]:*",
    "worker-src 'self' blob:",
  ].join('; ');
  const blockedSensitivePathPattern =
    /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|docs\/audits(?:\/|$)|AUDIT[^/]*\.md$|RAVION_[^/]*Audit_Report\.pdf$)|(?:\.(?:bak|backup|sqlite|sqlite-wal|sqlite-shm|db))$/i;

  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    res.setHeader('Content-Security-Policy-Report-Only', reportOnlyCsp);

    let decodedPath = req.path || '';
    try {
      decodedPath = decodeURIComponent(decodedPath);
    } catch {
      res.status(400).end();
      return;
    }
    if (blockedSensitivePathPattern.test(decodedPath)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).end();
      return;
    }

    if (req.path === '/api' || req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });
  app.use(cookieParser());
  app.use(
    express.json({
      limit: '50mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // API Rate Limiting
  const apiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      code: 'RATE_LIMITED',
      error: 'Too many API requests from this client. Please retry shortly.',
    },
  });

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      code: 'RATE_LIMITED',
      error: 'Too many authentication attempts. Please wait before retrying.',
    },
  });

  const authLookupRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      code: 'RATE_LIMITED',
      error: 'Too many authentication or lookup requests. Please wait a moment before retrying.',
    },
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRateLimiter);

  const isSecureTransport = (req: Request): boolean => {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
    const protoValue = typeof proto === 'string' ? proto.split(',')[0]?.trim().toLowerCase() : '';
    return Boolean(req.secure || protoValue === 'https');
  };

  const appendPartitionedAttribute = (res: Response): void => {
    const existing = res.getHeader('Set-Cookie');
    if (!existing) return;
    const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
    const updated = list.map((cookieStr) => {
      if (
        (cookieStr.startsWith(`${SESSION_COOKIE_NAME}=`) ||
          cookieStr.startsWith(`${LEGACY_SESSION_COOKIE_NAME}=`)) &&
        !/;\s*partitioned\b/i.test(cookieStr)
      ) {
        return `${cookieStr}; Partitioned`;
      }
      return cookieStr;
    });
    res.setHeader('Set-Cookie', updated.length === 1 ? updated[0] : updated);
  };

  const setSessionCookie = (req: Request, res: Response, token: string): void => {
    const secure = isSecureTransport(req);
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: secure ? 'none' : 'lax',
      secure,
      path: '/',
      maxAge: SESSION_COOKIE_MAX_AGE_MS,
    });
    if (secure) {
      appendPartitionedAttribute(res);
    }
  };

  const clearSessionCookie = (req: Request, res: Response): void => {
    const secure = isSecureTransport(req);
    const cookieOpts = {
      httpOnly: true,
      sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
      secure,
      path: '/',
    };
    res.clearCookie(SESSION_COOKIE_NAME, cookieOpts);
    res.clearCookie(LEGACY_SESSION_COOKIE_NAME, cookieOpts);
    if (secure) {
      appendPartitionedAttribute(res);
    }
  };

  const extractSessionToken = (req: Request): string | undefined => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.trim().length > 0) {
      return authHeader.trim();
    }
    const cookieToken =
      req.cookies?.[SESSION_COOKIE_NAME] || req.cookies?.[LEGACY_SESSION_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.trim().length > 0) {
      return cookieToken.trim();
    }
    return undefined;
  };

  // Protect cookie-authenticated state-changing endpoints against cross-origin mutations
  const verifySameOriginForCookieMutation = (req: Request, res: Response): boolean => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }
    const usingCookieAuth =
      Boolean(req.cookies?.[SESSION_COOKIE_NAME] || req.cookies?.[LEGACY_SESSION_COOKIE_NAME]) &&
      !req.headers.authorization;
    if (!usingCookieAuth) {
      return true;
    }
    const originHeader = req.headers.origin;
    if (!originHeader) {
      return true;
    }
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      const expectedHosts = new Set<string>();
      if (typeof req.headers.host === 'string' && req.headers.host.trim()) {
        expectedHosts.add(req.headers.host.trim().toLowerCase());
      }
      const forwardedHostHeader = req.headers['x-forwarded-host'];
      const forwardedHost = Array.isArray(forwardedHostHeader)
        ? forwardedHostHeader[0]
        : forwardedHostHeader;
      if (typeof forwardedHost === 'string' && forwardedHost.trim()) {
        expectedHosts.add(forwardedHost.split(',')[0].trim().toLowerCase());
      }
      if (expectedHosts.size > 0 && !expectedHosts.has(originHost)) {
        res.status(403).json({
          code: 'CSRF_ORIGIN_MISMATCH',
          error: 'Cross-origin state-changing request rejected.',
        });
        return false;
      }
    } catch {
      res.status(403).json({
        code: 'CSRF_ORIGIN_INVALID',
        error: 'Invalid Origin header on state-changing request.',
      });
      return false;
    }
    return true;
  };

  // Strictly enforce backend session authentication (Firebase ID token + email_verified, or local session token) & RBAC scope authorization.
  // Unauthenticated requests are always rejected (401); unverified email accounts are rejected (403); default/demo identities never grant privileges.
  const enforceBackendAuth = async (
    req: Request,
    res: Response,
    permission: RavionPermission,
    requestedIdentity?: Partial<ScopedMemoryIdentity>
  ): Promise<{
    allowed: boolean;
    identity: ScopedMemoryIdentity;
    role?: 'admin' | 'operator' | 'researcher';
    user?: ReturnType<typeof serverAuthManager.authorizeAction>['user'];
  }> => {
    if (!verifySameOriginForCookieMutation(req, res)) {
      return {
        allowed: false,
        identity: {
          tenantId: 'unauthenticated',
          userId: 'unauthenticated',
          workspaceId: 'unauthenticated',
          sessionId: 'unauthenticated',
        },
      };
    }

    const sessionToken = extractSessionToken(req);
    const decision = await serverAuthManager.authorizeActionAsync(
      sessionToken,
      permission,
      requestedIdentity
    );

    if (!decision.authorized || !decision.enforcedIdentity || !decision.user) {
      res.status(decision.statusCode).json({
        code: decision.code || 'UNAUTHORIZED',
        error: decision.error || 'Unauthorized request.',
      });
      return {
        allowed: false,
        identity: {
          tenantId: 'unauthenticated',
          userId: 'unauthenticated',
          workspaceId: 'unauthenticated',
          sessionId: 'unauthenticated',
        },
      };
    }

    return {
      allowed: true,
      identity: decision.enforcedIdentity,
      role: decision.user.role,
      user: decision.user,
    };
  };

  // 0. Backend Authentication & RBAC Authorization Endpoints (Independent of Gemini Configuration)
  app.get('/api/auth/disclosure', (_req: Request, res: Response) => {
    res.json(serverAuthManager.getSecurityDisclosure());
  });

  app.get('/api/auth/setup-status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.json({
      setupRequired: serverAuthManager.isSetupRequired(),
    });
  });

  // Legacy SQLite auth routes — isolated/API-only for backward compatibility & automated tests.
  // Production browser sessions authenticate via Firebase Auth + POST /api/auth/firebase-session.
  const markLegacyAuthRoute = (res: Response) => {
    res.setHeader('Deprecation', 'true');
    res.setHeader('X-Ravion-Auth-Mode', 'legacy-api-only');
    res.setHeader('X-Ravion-Auth-Replacement', '/api/auth/firebase-session');
  };

  app.post('/api/auth/setup', async (req: Request, res: Response) => {
    markLegacyAuthRoute(res);
    const { username, email, password, displayName } = req.body || {};
    const result = await serverAuthManager.setupMasterAdmin(
      username,
      email,
      password,
      displayName
    );
    if (result.success && result.session?.token) {
      setSessionCookie(req, res, result.session.token);
    }
    res.status(result.statusCode || (result.success ? 201 : 400)).json(result);
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    markLegacyAuthRoute(res);
    const { usernameOrEmail, password } = req.body || {};
    const result = await serverAuthManager.login(usernameOrEmail, password);
    if (result.success && result.session?.token) {
      setSessionCookie(req, res, result.session.token);
    }
    res.status(result.statusCode || (result.success ? 200 : 401)).json(result);
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    markLegacyAuthRoute(res);
    const { username, email, password, displayName, role } = req.body || {};
    // Public registration can never self-assign the 'admin' role
    const safeRole = role === 'researcher' ? 'researcher' : 'operator';
    const result = await serverAuthManager.register(
      username,
      email,
      password,
      displayName,
      safeRole
    );
    if (result.success && result.session?.token) {
      setSessionCookie(req, res, result.session.token);
    }
    res.status(result.statusCode || (result.success ? 201 : 400)).json(result);
  });

  // Stateless Firebase ID token session exchange (sets HttpOnly cookie after verifying signature & email_verified)
  app.post('/api/auth/firebase-session', authLookupRateLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');

    const rawToken =
      extractSessionToken(req) ||
      (typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : undefined);

    if (!rawToken) {
      res.status(401).json({
        success: false,
        authenticated: false,
        code: 'UNAUTHORIZED',
        error: 'Firebase ID token is required.',
      });
      return;
    }

    const check = await serverAuthManager.verifyAnyTokenAsync(rawToken);
    if (!check.valid || !check.session || !check.user) {
      clearSessionCookie(req, res);
      res.status(check.statusCode || 401).json({
        success: false,
        authenticated: false,
        code: check.code || 'UNAUTHORIZED',
        error: check.error || 'Authentication failed.',
      });
      return;
    }

    // Store verified token in HttpOnly cookie so SSR/WebSocket/browser reloads work seamlessly across instances
    setSessionCookie(req, res, check.session.token);
    res.status(200).json({
      success: true,
      authenticated: true,
      session: check.session,
      user: check.user,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!verifySameOriginForCookieMutation(req, res)) return;
    const token = extractSessionToken(req) || req.body?.token;
    const revoked = serverAuthManager.logout(token);
    clearSessionCookie(req, res);
    res.json({ success: true, revoked });
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const token = extractSessionToken(req);
    if (!token) {
      res.status(200).json({
        authenticated: false,
        code: 'UNAUTHENTICATED',
      });
      return;
    }
    const check = await serverAuthManager.verifyAnyTokenAsync(token);
    if (!check.valid || !check.session || !check.user) {
      if (req.cookies?.[SESSION_COOKIE_NAME] || req.cookies?.[LEGACY_SESSION_COOKIE_NAME]) {
        clearSessionCookie(req, res);
      }
      res.status(check.statusCode || 401).json({
        authenticated: false,
        code: check.code || 'UNAUTHORIZED',
        error: check.error,
      });
      return;
    }
    res.json({
      authenticated: true,
      session: check.session,
      user: check.user,
    });
  });

  app.put('/api/auth/preferences', async (req: Request, res: Response) => {
    if (!verifySameOriginForCookieMutation(req, res)) return;
    const token = extractSessionToken(req);
    const check = await serverAuthManager.verifyAnyTokenAsync(token);
    if (!check.valid || !check.user) {
      res.status(check.statusCode || 401).json({
        success: false,
        code: check.code || 'UNAUTHORIZED',
        error: check.error || 'Authentication required.',
      });
      return;
    }

    try {
      const updatedUser = await serverAuthManager.updateCompanionPreferences(
        check.user.id,
        req.body?.preferences || {},
        check.user
      );
      res.json({ success: true, user: updatedUser });
    } catch (err) {
      res.status(400).json({ success: false, error: (err as Error).message });
    }
  });

  const isFirestoreSyncConfigured = (): boolean =>
    fs.existsSync(path.join(__dirname, 'firebase-applet-config.json'));

  // 1. Health & Readiness Status Endpoint (Local-First Independent)
  app.get('/api/health', async (_req: Request, res: Response) => {
    const localHealth = await localModelRuntime.checkHealth();
    const isGeminiConfigured = geminiProviderAdapter.isConfigured();
    const geminiVerification = geminiProviderAdapter.getVerificationState();
    const isDurableHealthy = storage.isHealthy();
    const isCloudflareConfigured = Boolean(getCloudflareWorkersAiCredentials());
    const isFirestoreConfigured = isFirestoreSyncConfigured();

    const readiness = evaluateProductReadiness({
      localHealth,
      geminiConfigured: isGeminiConfigured,
      geminiVerificationState: geminiVerification,
      cloudflareFallbackConfigured: isCloudflareConfigured,
      firestoreSyncConfigured: isFirestoreConfigured,
      durableStorageActive: isDurableHealthy,
    });

    res.json({
      status: 'ONLINE',
      platform: 'RAVION',
      architecture: 'LOCAL_FIRST_API_INDEPENDENT',
      version: '1.6.0-local-first',
      timestamp: Date.now(),
      auth: {
        status: 'ACTIVE',
        backendRbacEnabled: true,
        firebaseAuthEnabled: true,
        requiresCloudApiKey: false,
        persistence: isDurableHealthy ? 'SQLITE_DURABLE' : 'IN_MEMORY_ONLY',
      },
      storage: {
        engine: 'SQLITE_WAL',
        healthy: isDurableHealthy,
        pragmas: storage.getConcurrencyPragmas(),
        appliedMigrations: storage.getAppliedMigrations(),
      },
      localRuntime: {
        status: localHealth.status,
        hostStatus: localHealth.hostStatus,
        modelStatus: localHealth.modelStatus,
        endpoint: localHealth.endpoint,
        activeModel: localHealth.activeModel,
        installedModels: localHealth.installedModels,
        isAvailable: localHealth.isAvailable,
        isHostReachable: localHealth.isHostReachable,
        connectionMode: localHealth.connectionMode,
        isRemote: localHealth.isRemote,
        hasAuthToken: localHealth.hasAuthToken,
        appAvailability: localHealth.appAvailability,
        inferenceAvailability: localHealth.inferenceAvailability,
        message: localHealth.message,
        setupInstructions: localHealth.setupInstructions,
        offlineCapable: true,
      },
      providers: {
        ollama: {
          status: localHealth.status,
          readinessStatus: readiness.executionModes.LOCAL_MODEL.readinessStatus,
          operationalAvailability: readiness.executionModes.LOCAL_MODEL.operationalAvailability,
          name: 'Ollama Local Engine (Laptop)',
          endpoint: localHealth.endpoint,
          isReal: true,
          isLocal: true,
          isAvailable: localHealth.isAvailable,
          isHostReachable: localHealth.isHostReachable,
          offlineCapable: true,
        },
        mock_simulated: {
          status: 'EMULATED',
          readinessStatus: 'SIMULATED',
          operationalAvailability: 'SIMULATED',
          name: 'MockMultimodalAdapter',
          model: 'ravion-simulated-v1',
          isReal: false,
          isEmulated: true,
          isLocal: true,
          offlineCapable: true,
        },
        gemini: {
          status: isGeminiConfigured
            ? geminiVerification === 'VERIFIED'
              ? 'CONNECTED'
              : 'CONFIGURED'
            : geminiVerification === 'AUTH_FAILED'
            ? 'AUTH_FAILED'
            : 'NOT_CONFIGURED',
          readinessStatus: readiness.executionModes.REMOTE_CLOUD.readinessStatus,
          operationalAvailability: readiness.executionModes.REMOTE_CLOUD.operationalAvailability,
          verificationState: geminiVerification,
          lastError: geminiProviderAdapter.getLastErrorMessage(),
          model: geminiProviderAdapter.getFastModel(),
          fallbackModel: geminiProviderAdapter.getFallbackModel(),
          planningModel: geminiProviderAdapter.getPlanningModel(),
          isReal: true,
          isCloud: true,
          offlineCapable: false,
        },
        cloudflareFallback: {
          configured: Boolean(getCloudflareWorkersAiCredentials()),
          status: getCloudflareWorkersAiCredentials() ? 'READY' : 'NOT_CONFIGURED',
          imageModel: CLOUDFLARE_FLUX_MODEL,
          editModel: CLOUDFLARE_FLUX_EDIT_MODEL,
          dailyFreeNeurons: 10000,
          resetUtc: '00:00 UTC',
        },
      },
      readiness,
      capabilitiesCount: capabilityManager.listCapabilities().length,
    });
  });

  // 1.0b Capability-Status & Local-First Readiness Endpoint
  app.get('/api/readiness', async (_req: Request, res: Response) => {
    const localHealth = await localModelRuntime.checkHealth();
    const isGeminiConfigured = geminiProviderAdapter.isConfigured();
    const geminiVerification = geminiProviderAdapter.getVerificationState();
    const razorpayCfg = getRazorpayConfig();
    const stripeCfg = getStripeConfig();
    const report = evaluateProductReadiness({
      localHealth,
      geminiConfigured: isGeminiConfigured,
      geminiVerificationState: geminiVerification,
      cloudflareFallbackConfigured: Boolean(getCloudflareWorkersAiCredentials()),
      firestoreSyncConfigured: isFirestoreSyncConfigured(),
      durableStorageActive: storage.isHealthy(),
      billing: {
        razorpayConfigured: razorpayCfg.configured,
        stripeConfigured: stripeCfg.configured,
        checkoutEnabled: razorpayCfg.checkoutConfigured || stripeCfg.checkoutConfigured,
      },
    });
    res.json(report);
  });

  // 1.0c Host Hardware Profile & Model Recommendations (Phase 21)
  // Protected: unauthenticated requests are rejected (401) to prevent system reconnaissance
  app.get('/api/hardware/profile', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const profile = hardwareProfiler.getProfile();
    res.json(profile);
  });

  // 1.0c2 Real Ambient Environment Weather & Optional City Geocoding (Open-Meteo, No API Key)
  app.get('/api/environment/weather', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const rawLat = typeof req.query.lat === 'string' ? req.query.lat.trim() : '';
    const rawLon = typeof req.query.lon === 'string' ? req.query.lon.trim() : '';
    const rawCity = typeof req.query.city === 'string' ? req.query.city.trim() : '';

    let lat: number | undefined;
    let lon: number | undefined;

    if (rawLat !== '' || rawLon !== '') {
      lat = Number(rawLat);
      lon = Number(rawLon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        res.status(400).json({
          code: 'INVALID_COORDINATES',
          error: 'lat and lon must be valid finite numbers.',
        });
        return;
      }
    }

    try {
      const weather = await fetchEnvironmentWeather({
        lat,
        lon,
        city: rawCity || undefined,
      });
      res.json(weather);
    } catch (err) {
      if (err instanceof WeatherServiceError) {
        res.status(err.statusCode).json({
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(502).json({
        code: 'WEATHER_ERROR',
        error: 'Unable to retrieve ambient weather data.',
      });
    }
  });

  // 1.0d Verified Durable SQLite Backup Download (VACUUM INTO)
  // Strictly admin-only because the snapshot contains the full database across all tables.
  app.post('/api/storage/backup', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'admin:all');
    if (!authCheck.allowed) return;

    const tmpBase = path.resolve(os.tmpdir());
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const nonce = crypto.randomBytes(6).toString('hex');
    const filename = `ravion-backup-${stamp}.sqlite`;
    const tempBackupPath = path.resolve(tmpBase, `ravion-backup-${nonce}.sqlite`);

    if (!tempBackupPath.startsWith(tmpBase + path.sep)) {
      res.status(500).json({ error: 'Invalid temporary backup path.' });
      return;
    }

    try {
      const meta = storage.createBackup(tempBackupPath);
      const buffer = fs.readFileSync(meta.backupPath);

      res.setHeader('Content-Type', 'application/x-sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Ravion-Backup-Size', String(meta.sizeBytes));
      res.setHeader('X-Ravion-Schema-Version', String(meta.schemaVersion));
      res.setHeader('X-Ravion-Integrity-Verified', String(meta.integrityVerified));
      res.status(200).send(buffer);
    } catch (err) {
      res.status(500).json({
        code: 'BACKUP_FAILED',
        error: `Failed to generate SQLite backup: ${(err as Error).message}`,
      });
    } finally {
      try {
        if (fs.existsSync(tempBackupPath)) {
          fs.unlinkSync(tempBackupPath);
        }
      } catch {
        // Ignore best-effort temp cleanup failure
      }
    }
  });

  // 1.1 Local Model Runtime Configuration & Discovery Endpoints
  app.get('/api/local-runtime/status', async (_req: Request, res: Response) => {
    const health = await localModelRuntime.checkHealth();
    res.json(health);
  });

  app.get('/api/local-runtime/catalog', (_req: Request, res: Response) => {
    res.json({
      catalog: LOCAL_MODEL_CATALOG,
      installed: localModelRuntime.getInstalledModels(),
      currentEndpoint: localModelRuntime.getEndpoint(),
      currentDefaultModel: localModelRuntime.getDefaultModel(),
      connectionMode: localModelRuntime.getConnectionMode(),
      isRemote: localModelRuntime.isRemote(),
      hasAuthToken: localModelRuntime.hasAuthToken(),
    });
  });

  app.post('/api/local-runtime/configure', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'runtime:configure');
    if (!authCheck.allowed) return;
    const { endpoint, defaultModel, model, authToken, connectionMode } = req.body || {};

    if (endpoint !== undefined) {
      const check = validateEndpointUrl(endpoint);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({
          success: false,
          code: 'INVALID_CONFIG',
          error: check.error || 'Invalid Ollama endpoint URL.',
        });
        return;
      }
      localModelRuntime.setEndpoint(check.normalizedUrl);
    }

    const requestedModel = defaultModel !== undefined ? defaultModel : model;
    if (requestedModel !== undefined) {
      const modelCheck = validateModelName(requestedModel);
      if (!modelCheck.valid || !modelCheck.normalizedModel) {
        res.status(400).json({
          success: false,
          code: 'INVALID_CONFIG',
          error: modelCheck.error || 'Invalid model name.',
        });
        return;
      }
      localModelRuntime.setDefaultModel(modelCheck.normalizedModel);
    }

    if (authToken !== undefined) {
      localModelRuntime.setAuthToken(typeof authToken === 'string' ? authToken : undefined);
    }
    if (connectionMode) {
      localModelRuntime.setConnectionMode(connectionMode);
    }

    const currentConfig = localModelRuntime.getConfig();
    storage.runtimeConfig.saveSettings({
      endpoint: currentConfig.endpoint,
      defaultModel: currentConfig.defaultModel,
      connectionMode: currentConfig.connectionMode,
      updatedAt: Date.now(),
      updatedByUserId: authCheck.identity.userId,
    });

    const health = await localModelRuntime.checkHealth();
    res.json({
      success: true,
      config: {
        endpoint: currentConfig.endpoint,
        defaultModel: currentConfig.defaultModel,
        connectionMode: currentConfig.connectionMode,
        hasAuthToken: localModelRuntime.hasAuthToken(),
      },
      health,
    });
  });

  app.post('/api/local-runtime/test-connection', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'runtime:configure');
    if (!authCheck.allowed) return;

    const { endpoint, authToken, model, connectionMode, ephemeral } = req.body || {};
    if (endpoint !== undefined) {
      const check = validateEndpointUrl(endpoint);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({
          success: false,
          code: 'INVALID_CONFIG',
          error: check.error || 'Invalid Ollama endpoint URL.',
        });
        return;
      }
    }
    if (model !== undefined) {
      const modelCheck = validateModelName(model);
      if (!modelCheck.valid || !modelCheck.normalizedModel) {
        res.status(400).json({
          success: false,
          code: 'INVALID_CONFIG',
          error: modelCheck.error || 'Invalid model name.',
        });
        return;
      }
    }

    const originalEndpoint = localModelRuntime.getEndpoint();
    const originalToken = localModelRuntime.getAuthToken();
    const originalMode = localModelRuntime.getConnectionMode();

    if (endpoint && typeof endpoint === 'string') {
      localModelRuntime.setEndpoint(endpoint);
    }
    if (authToken !== undefined) {
      localModelRuntime.setAuthToken(typeof authToken === 'string' ? authToken : undefined);
    }
    if (connectionMode) {
      localModelRuntime.setConnectionMode(connectionMode);
    }

    try {
      const health = await localModelRuntime.checkHealth(model);
      res.json({ success: health.isHostReachable, health });
    } finally {
      if (ephemeral !== false) {
        localModelRuntime.setEndpoint(originalEndpoint);
        localModelRuntime.setAuthToken(originalToken);
        localModelRuntime.setConnectionMode(originalMode);
      }
    }
  });

  // 2. Providers Catalog Endpoint
  app.get('/api/providers', (_req: Request, res: Response) => {
    res.json({
      profiles: providerRouter.getAllProfiles(),
    });
  });

  // 3. Multimodal Capabilities Catalog Endpoint
  app.get('/api/capabilities', (_req: Request, res: Response) => {
    res.json({
      capabilities: capabilityManager.listCapabilities(),
      auditCount: capabilityGovernance.getAuditLog().length,
    });
  });

  // 3b. Daily Free-Tier Media Quota Status Endpoint (Auth + Verified Email Required)
  app.get('/api/capabilities/free-quota', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const isUnlimited = Boolean(
      authCheck.user?.ravionRole === 'master' ||
        storage.billing.getUserLicense(authCheck.identity.userId)
    );
    const quota = freeMediaQuotaStore.getQuotaSummary(authCheck.identity.userId, isUnlimited);
    res.json({ quota });
  });

  // 4. Multimodal Capability Direct Invocation Endpoint
  app.post('/api/capabilities/invoke', async (req: Request, res: Response) => {
    const { capabilityId, payload: rawPayload, identity, userConfirmed } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke', identity);
    if (!authCheck.allowed) return;

    const payload = boundaryGuard.sanitizePayload(rawPayload || {});
    const scopedIdentity: ScopedMemoryIdentity = authCheck.identity;
    const isProOrMaster = Boolean(
      authCheck.user?.ravionRole === 'master' ||
        storage.billing.getUserLicense(scopedIdentity.userId)
    );

    try {
      let result: unknown;

      switch (capabilityId) {
        case 'media.image.generate':
          result = await capabilityManager.generateImage(
            {
              prompt: payload.prompt,
              aspectRatio: payload.aspectRatio,
              resolution: payload.resolution,
              styleHint: payload.styleHint,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider: payload.preferRealProvider,
            },
            userConfirmed
          );
          break;

        case 'media.image.edit':
          result = await capabilityManager.editImage(
            {
              sourceAssetId: payload.sourceAssetId,
              sourceImageBase64: payload.sourceImageBase64,
              sourceImageMimeType: payload.sourceImageMimeType,
              referenceImageBase64: payload.referenceImageBase64,
              referenceImageMimeType: payload.referenceImageMimeType,
              aspectRatio: payload.aspectRatio,
              instructions: payload.instructions,
              preserveOriginal: payload.preserveOriginal,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider: payload.preferRealProvider,
            },
            userConfirmed
          );
          break;

        case 'media.video.generate':
          result = await capabilityManager.createVideoJob(
            {
              prompt: payload.prompt,
              aspectRatio: payload.aspectRatio,
              durationSeconds: payload.durationSeconds,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider: payload.preferRealProvider,
              isProOrMaster,
            },
            userConfirmed
          );
          break;

        case 'media.image.animate':
          result = await capabilityManager.createAnimationJob(
            {
              sourceAssetId: payload.sourceAssetId,
              sourceImageBase64: payload.sourceImageBase64,
              sourceImageMimeType: payload.sourceImageMimeType,
              animationInstruction: payload.animationInstruction,
              aspectRatio: payload.aspectRatio,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider: payload.preferRealProvider,
              isProOrMaster,
            },
            userConfirmed
          );
          break;

        case 'media.music.generate':
          result = await capabilityManager.createMusicJob(
            {
              description: payload.description,
              genreOrMood: payload.genreOrMood,
              tags: Array.isArray(payload.tags) ? payload.tags : undefined,
              durationSeconds: payload.durationSeconds,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider: payload.preferRealProvider,
              isProOrMaster,
            },
            userConfirmed
          );
          break;

        case 'voice.conversation':
          result = await capabilityManager.processVoiceTurn({
            audioBase64: payload.audioBase64,
            audioMimeType: payload.audioMimeType,
            textInput: payload.textInput,
            voiceName: payload.voiceName,
            tenantId: scopedIdentity.tenantId,
            userId: scopedIdentity.userId,
            workspaceId: scopedIdentity.workspaceId,
            sessionId: scopedIdentity.sessionId,
            preferRealProvider: payload.preferRealProvider,
          });
          break;

        case 'audio.transcribe':
          result = await capabilityManager.transcribeAudio({
            audioBase64: payload.audioBase64,
            audioMimeType: payload.audioMimeType || 'audio/wav',
            languageHint: payload.languageHint,
            tenantId: scopedIdentity.tenantId,
            userId: scopedIdentity.userId,
            workspaceId: scopedIdentity.workspaceId,
            preferRealProvider: payload.preferRealProvider,
          });
          break;

        case 'network.search':
          result = await capabilityManager.searchWeb({
            query: payload.query,
            maxResults: payload.maxResults,
            tenantId: scopedIdentity.tenantId,
            userId: scopedIdentity.userId,
            workspaceId: scopedIdentity.workspaceId,
            preferRealProvider: payload.preferRealProvider,
          });
          break;

        default:
          res.status(400).json({ error: `Unknown capabilityId: ${capabilityId}` });
          return;
      }

      res.json({ success: true, result });
    } catch (err) {
      const anyErr = err as { statusCode?: number; code?: string; message?: string };
      const statusCode =
        typeof anyErr.statusCode === 'number' && anyErr.statusCode >= 400 && anyErr.statusCode < 600
          ? anyErr.statusCode
          : 400;
      res.status(statusCode).json({
        error: anyErr.message || 'Capability execution failed.',
        code: anyErr.code,
      });
    }
  });

  // 5. Asynchronous Jobs Management Endpoints
  app.get('/api/jobs', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
    };
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke', requestedIdentity);
    if (!authCheck.allowed) return;

    const jobs = asyncJobManager.listJobs({
      tenantId: authCheck.identity.tenantId,
      workspaceId: authCheck.identity.workspaceId,
      userId: authCheck.role === 'admin' ? undefined : authCheck.identity.userId,
    });
    res.json({ jobs });
  });

  app.get('/api/jobs/:jobId', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke');
    if (!authCheck.allowed) return;

    const job = asyncJobManager.getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (
      authCheck.role !== 'admin' &&
      (job.userId !== authCheck.identity.userId || job.tenantId !== authCheck.identity.tenantId)
    ) {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: `Cross-user scope violation: user '${authCheck.identity.userId}' cannot access job '${req.params.jobId}'.`,
      });
      return;
    }
    res.json({ job });
  });

  app.post('/api/jobs/:jobId/cancel', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke');
    if (!authCheck.allowed) return;

    const job = asyncJobManager.getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (
      authCheck.role !== 'admin' &&
      (job.userId !== authCheck.identity.userId || job.tenantId !== authCheck.identity.tenantId)
    ) {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: `Cross-user scope violation: user '${authCheck.identity.userId}' cannot cancel job '${req.params.jobId}'.`,
      });
      return;
    }
    const cancelled = asyncJobManager.cancelJob(req.params.jobId);
    res.json({ success: cancelled, status: cancelled ? 'CANCELLED' : 'NOT_CANCELLED' });
  });

  app.post('/api/jobs/:jobId/complete-client-render', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke');
    if (!authCheck.allowed) return;

    const job = asyncJobManager.getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (
      authCheck.role !== 'admin' &&
      (job.userId !== authCheck.identity.userId || job.tenantId !== authCheck.identity.tenantId)
    ) {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: `Cross-user scope violation: user '${authCheck.identity.userId}' cannot attach media to job '${req.params.jobId}'.`,
      });
      return;
    }
    if (job.status === 'CANCELLED') {
      res.status(409).json({ code: 'JOB_CANCELLED', error: 'Job was cancelled.' });
      return;
    }
    if (job.status === 'COMPLETED' && job.resultAsset) {
      res.json({ success: true, job, asset: job.resultAsset });
      return;
    }
    if (
      (job.status !== 'CLIENT_RENDER_REQUIRED' && !job.requiresClientRender) ||
      !job.clientRenderRecipe
    ) {
      res.status(409).json({
        code: 'INVALID_JOB_STATE',
        error: `Job '${job.jobId}' is not awaiting client WebM rendering (status: ${job.status}).`,
      });
      return;
    }

    const body = (req.body || {}) as {
      videoDataUrl?: unknown;
      mimeType?: unknown;
      durationSeconds?: unknown;
      fileSizeBytes?: unknown;
    };
    const videoDataUrl = typeof body.videoDataUrl === 'string' ? body.videoDataUrl.trim() : '';
    const isAllowedVideoDataUrl =
      /^data:video\/(webm|mp4)(?:;[^;,]+)*;base64,[A-Za-z0-9+/=\s]+$/i.test(videoDataUrl);
    if (!isAllowedVideoDataUrl || videoDataUrl.length > 24 * 1024 * 1024) {
      res.status(400).json({
        code: 'INVALID_VIDEO_PAYLOAD',
        error: 'A valid base64 video/webm or video/mp4 data URL (under 24MB) is required.',
      });
      return;
    }

    const recipe = job.clientRenderRecipe;
    const mimeType =
      typeof body.mimeType === 'string' && /^video\/(webm|mp4)/i.test(body.mimeType)
        ? body.mimeType.split(';')[0].trim().toLowerCase()
        : videoDataUrl.toLowerCase().startsWith('data:video/mp4')
        ? 'video/mp4'
        : 'video/webm';
    const durationSeconds =
      typeof body.durationSeconds === 'number' && Number.isFinite(body.durationSeconds)
        ? Math.max(1, Math.min(30, Math.round(body.durationSeconds)))
        : Math.max(1, Math.round(recipe.durationMs / 1000));
    const fileSizeBytes =
      typeof body.fileSizeBytes === 'number' && Number.isFinite(body.fileSizeBytes) && body.fileSizeBytes > 0
        ? Math.round(body.fileSizeBytes)
        : Math.floor((videoDataUrl.length * 3) / 4);

    const assetId = `${recipe.assetPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = Date.now();
    const asset = mediaAssetStore.saveAsset(
      {
        assetId,
        ownerId: authCheck.identity.userId,
        workspaceId: job.workspaceId,
        tenantId: job.tenantId,
        type: 'VIDEO',
        title: recipe.title,
        createdAt: now,
        updatedAt: now,
        providerId: 'ravion_free_studio',
        provider: 'ravion_free_studio',
        modelOrService: recipe.modelOrService,
        model: recipe.modelOrService,
        status: 'READY',
        storageLocation: videoDataUrl,
        mimeType,
        fileSizeBytes,
        durationSeconds,
        dimensions: {
          width: recipe.width,
          height: recipe.height,
          aspectRatio: recipe.aspectRatio,
        },
        permissions: 'READ_WRITE',
        metadata: {
          ...recipe.metadata,
          fallbackUsed: true,
          fallbackLabel: recipe.fallbackLabel,
          freeStudioEngine: recipe.engine,
          clientRendered: true,
          renderEngine: 'browser_canvas_mediarecorder',
          motionStyle: recipe.motion.motionStyle,
        },
        isSimulated: false,
      },
      authCheck.identity.userId,
      authCheck.role === 'admin'
    );

    const completedJob = asyncJobManager.completeJob(job.jobId, asset);
    res.json({ success: true, job: completedJob, asset });
  });

  // 6. Media Asset Vault Endpoints
  app.get('/api/media', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const type = req.query.type as MediaType | undefined;
    res.json({
      assets: mediaAssetStore.listAssets({
        tenantId: authCheck.identity.tenantId,
        workspaceId: authCheck.identity.workspaceId,
        userId: authCheck.identity.userId,
        isAdmin: authCheck.role === 'admin',
        type,
      }),
    });
  });

  app.post('/api/media', async (req: Request, res: Response) => {
    const bodyAsset = req.body || {};
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: bodyAsset.tenantId,
      userId: bodyAsset.ownerId,
      workspaceId: bodyAsset.workspaceId,
    };
    const authCheck = await enforceBackendAuth(req, res, 'memory:write', requestedIdentity);
    if (!authCheck.allowed) return;

    try {
      const enforcedAsset = {
        ...bodyAsset,
        ownerId: authCheck.identity.userId,
        tenantId: authCheck.identity.tenantId,
        workspaceId: authCheck.identity.workspaceId,
      };
      const asset = mediaAssetStore.saveAsset(
        enforcedAsset,
        authCheck.identity.userId,
        authCheck.role === 'admin'
      );
      res.json({ success: true, asset });
    } catch (err) {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: (err as Error).message,
      });
    }
  });

  app.get('/api/media/:assetId', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const asset = mediaAssetStore.getAsset(
      req.params.assetId,
      authCheck.identity.tenantId,
      authCheck.identity.workspaceId,
      authCheck.identity.userId,
      authCheck.role === 'admin'
    );
    if (!asset) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'Asset not found or access denied.' });
      return;
    }
    res.json({ asset });
  });

  app.delete('/api/media/:assetId', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'memory:write');
    if (!authCheck.allowed) return;

    try {
      const deleted = mediaAssetStore.deleteAsset(
        req.params.assetId,
        authCheck.identity.userId,
        authCheck.role === 'admin',
        authCheck.identity.tenantId
      );
      if (!deleted) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      res.json({ success: true, deleted });
    } catch (err) {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: (err as Error).message,
      });
    }
  });

  // 7. Scoped Session Conversation Memory Endpoint
  app.get('/api/memory/session', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || 'session_default',
    };

    const authCheck = await enforceBackendAuth(req, res, 'memory:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const session = scopedMemoryStore.getOrCreateSession(authCheck.identity);
    res.json({
      identity: session.identity,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
      turns: session.turns,
      workingMemory: session.workingMemory,
      tierStatus: scopedMemoryStore.getTierMaturityStatus(),
    });
  });

  app.post('/api/memory/session/turn', async (req: Request, res: Response) => {
    const { identity, turn } = req.body;
    if (!turn || !turn.role || !turn.content) {
      res.status(400).json({ error: 'Turn with role and content is required.' });
      return;
    }

    const authCheck = await enforceBackendAuth(req, res, 'memory:write', identity);
    if (!authCheck.allowed) return;

    const addedTurn = scopedMemoryStore.appendTurn(authCheck.identity, turn);
    res.json({ success: true, turn: addedTurn });
  });

  app.patch('/api/memory/session', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const bodyIdentity =
      body.identity && typeof body.identity === 'object' ? body.identity : {};
    const rawSessionId =
      typeof bodyIdentity.sessionId === 'string'
        ? bodyIdentity.sessionId
        : typeof body.sessionId === 'string'
        ? body.sessionId
        : typeof req.query.sessionId === 'string'
        ? req.query.sessionId
        : '';
    const sessionId = rawSessionId.trim();

    if (!sessionId || sessionId.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(sessionId)) {
      res.status(400).json({
        code: 'INVALID_SESSION_ID',
        error: 'A valid sessionId is required.',
      });
      return;
    }

    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId:
        typeof bodyIdentity.tenantId === 'string' && bodyIdentity.tenantId.trim()
          ? bodyIdentity.tenantId.trim()
          : (req.query.tenantId as string) || 'default_tenant',
      userId:
        typeof bodyIdentity.userId === 'string' && bodyIdentity.userId.trim()
          ? bodyIdentity.userId.trim()
          : (req.query.userId as string) || undefined,
      workspaceId:
        typeof bodyIdentity.workspaceId === 'string' && bodyIdentity.workspaceId.trim()
          ? bodyIdentity.workspaceId.trim()
          : (req.query.workspaceId as string) || 'ravion_main',
      sessionId,
    };

    const authCheck = await enforceBackendAuth(req, res, 'memory:write', requestedIdentity);
    if (!authCheck.allowed) return;

    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before updating conversation threads.',
      });
      return;
    }

    const update: { title?: string | null; isPinned?: boolean } = {};
    if (Object.prototype.hasOwnProperty.call(body, 'title')) {
      if (body.title === null) {
        update.title = null;
      } else if (typeof body.title === 'string') {
        const cleaned = body.title.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleaned.length > 120) {
          res.status(400).json({
            code: 'INVALID_TITLE',
            error: 'Thread title must be 120 characters or fewer.',
          });
          return;
        }
        update.title = cleaned || null;
      } else {
        res.status(400).json({
          code: 'INVALID_TITLE',
          error: 'Thread title must be a string or null.',
        });
        return;
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, 'isPinned')) {
      if (typeof body.isPinned !== 'boolean') {
        res.status(400).json({
          code: 'INVALID_PIN_FLAG',
          error: 'isPinned must be a boolean.',
        });
        return;
      }
      update.isPinned = body.isPinned;
    }

    if (update.title === undefined && update.isPinned === undefined) {
      res.status(400).json({
        code: 'NO_UPDATE_FIELDS',
        error: 'Provide title and/or isPinned to update the thread.',
      });
      return;
    }

    const updated = scopedMemoryStore.updateSessionMetadata(
      authCheck.identity,
      update,
      authCheck.identity
    );

    if (!updated) {
      res.status(404).json({
        code: 'SESSION_NOT_FOUND',
        error: 'Conversation thread not found.',
      });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ success: true, session: updated });
  });

  app.delete('/api/memory/session', async (req: Request, res: Response) => {
    const bodySessionId =
      req.body && typeof req.body === 'object' && typeof req.body.sessionId === 'string'
        ? req.body.sessionId.trim()
        : '';
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || bodySessionId || 'session_default',
    };

    const authCheck = await enforceBackendAuth(req, res, 'memory:write', requestedIdentity);
    if (!authCheck.allowed) return;

    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before deleting conversation threads.',
      });
      return;
    }

    const deleted = scopedMemoryStore.deleteSession(authCheck.identity, authCheck.identity);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({
      success: true,
      deleted,
      message: 'Session conversation cleared.',
    });
  });

  app.get('/api/memory/sessions', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
    };

    const authCheck = await enforceBackendAuth(req, res, 'memory:read', requestedIdentity);
    if (!authCheck.allowed) return;

    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before reading conversation history.',
      });
      return;
    }

    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : undefined;

    const list = scopedMemoryStore.listSessions(
      authCheck.identity.tenantId,
      authCheck.identity.userId,
      authCheck.identity.workspaceId,
      rawQuery || undefined
    );
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ sessions: list });
  });

  // 7.1 Durable Scoped Memory Search Endpoint (Phase 21: SQLite FTS5 BM25 Search)
  app.get('/api/memory/search', async (req: Request, res: Response) => {
    const query = (req.query.query as string) || '';
    const limit = parseInt((req.query.limit as string) || '20', 10);
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
    };

    const authCheck = await enforceBackendAuth(req, res, 'memory:read', requestedIdentity);
    if (!authCheck.allowed) return;

    if (!query || !query.trim()) {
      res.status(400).json({ error: 'Search query parameter is required.' });
      return;
    }

    const results = scopedMemoryStore.searchMemory(
      authCheck.identity,
      query.trim(),
      limit,
      authCheck.identity
    );

    res.json({
      query: query.trim(),
      count: results.length,
      results,
      engine: 'SQLITE_FTS5',
    });
  });

  // 8. Server-Sent Events (SSE) Real-Time Intelligence Streaming Endpoint
  app.post('/api/intelligence/stream', async (req: Request, res: Response) => {
    const {
      prompt,
      identity,
      preferredProviderId,
      model,
      temperature,
      timeoutMs,
      userConfirmedCost,
      imageBase64,
      imageMimeType,
      companionName,
    } = req.body || {};

    const authCheck = await enforceBackendAuth(req, res, 'intelligence:invoke', identity);
    if (!authCheck.allowed) return;

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: 'A non-empty prompt string is required.',
      });
      return;
    }

    if (prompt.trim().length > MAX_PROMPT_CHARACTERS) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: `Prompt exceeds maximum allowed length of ${MAX_PROMPT_CHARACTERS} characters.`,
      });
      return;
    }

    // Validate optional camera JPEG/PNG/WebP snapshot attachment
    let validatedImageAttachment: { mimeType: string; dataBase64: string } | undefined;
    if (imageBase64 !== undefined && imageBase64 !== null && imageBase64 !== '') {
      if (typeof imageBase64 !== 'string') {
        res.status(400).json({
          code: 'INVALID_ATTACHMENT',
          error: 'imageBase64 must be a base64-encoded image string.',
        });
        return;
      }
      const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
      const normalizedMime =
        typeof imageMimeType === 'string' && imageMimeType.trim()
          ? imageMimeType.trim().toLowerCase()
          : 'image/jpeg';
      if (!allowedMimes.has(normalizedMime)) {
        res.status(400).json({
          code: 'INVALID_ATTACHMENT',
          error: 'Supported snapshot MIME types are image/jpeg, image/png, and image/webp.',
        });
        return;
      }
      const stripped = imageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
      if (stripped.length === 0 || stripped.length > 6_000_000 || !/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
        res.status(400).json({
          code: 'INVALID_ATTACHMENT',
          error: 'Invalid or oversized camera snapshot payload (max 6MB base64).',
        });
        return;
      }
      validatedImageAttachment = {
        mimeType: normalizedMime,
        dataBase64: stripped.replace(/\s+/g, ''),
      };
    }

    // BoundaryGuard: Scan incoming prompt for sensitive credentials, private keys, or tokens
    const promptValidation = boundaryGuard.validatePrompt(prompt.trim());
    if (!promptValidation.valid) {
      res.status(400).json({
        code: 'SENSITIVE_SECRET_DETECTED',
        error: promptValidation.error,
        detectedSecrets: promptValidation.detectedSecrets,
      });
      return;
    }

    const scopedIdentity: ScopedMemoryIdentity = authCheck.identity;

    const requestAbortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        requestAbortController.abort();
      }
    });

    // Establish SSE Headers & flush immediately so proxies/mobile browsers never buffer or stall
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.status(200);
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const sendEvent = (eventName: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    let receivedFirstModelChunk = false;
    const writeKeepAlive = () => {
      if (!res.writableEnded && !receivedFirstModelChunk) {
        res.write(': keep-alive\n\n');
      }
    };
    writeKeepAlive();
    const keepAliveTimer = setInterval(writeKeepAlive, 3000);

    const stopKeepAlive = () => {
      clearInterval(keepAliveTimer);
    };

    try {
      sendEvent('init', { status: 'STARTED', timestamp: Date.now() });

      const userPrefs = authCheck.user?.companionPreferences;
      const resolvedPersona: 'male' | 'female' =
        userPrefs?.persona === 'male' ? 'male' : 'female';
      const requestedCompanion =
        typeof companionName === 'string' &&
        companionName.trim() &&
        companionName.trim().toUpperCase() !== 'VION'
          ? companionName.trim()
          : userPrefs?.companionName;
      const resolvedCompanionName = resolveActiveCompanionName(
        requestedCompanion,
        resolvedPersona
      );
      const resolvedUserDisplayName = resolveSignedInUserDisplayName({
        displayName: authCheck.user?.displayName,
        email: authCheck.user?.email,
        username: authCheck.user?.username,
      });
      const serverCompanionSystemPrompt = buildRavionChatSystemInstruction({
        companionName: resolvedCompanionName,
        persona: resolvedPersona,
        userDisplayName: resolvedUserDisplayName,
      });

      const sanitizedRawModel =
        typeof model === 'string' &&
        model.trim() &&
        !/\s/.test(model.trim()) &&
        !/^ravion\b/i.test(model.trim())
          ? model.trim()
          : undefined;

      const shouldUseCloudStreamFailover =
        !sanitizedRawModel &&
        preferredProviderId !== 'ollama' &&
        preferredProviderId !== 'mock_simulated';

      // Direct Chat-Intent Router: invoke governed media capability contracts
      // directly instead of returning text-only disclaimers. Vision snapshots bypass this block.
      const mediaRoute = !validatedImageAttachment
        ? routeDirectChatMediaIntent({ prompt: prompt.trim() })
        : null;
      if (mediaRoute?.shouldInvokeMedia && mediaRoute.action) {
        stopKeepAlive();
        const preferRealProvider = preferredProviderId !== 'mock_simulated';
        const isProOrMaster = Boolean(
          authCheck.user?.ravionRole === 'master' ||
            storage.billing.getUserLicense(scopedIdentity.userId)
        );
        const quotaSummary = freeMediaQuotaStore.getQuotaSummary(
          scopedIdentity.userId,
          isProOrMaster
        );

        const findOwnerVerifiedSourceImage = (): MediaAsset | undefined => {
          const requestedAssetId =
            typeof req.body?.sourceAssetId === 'string' && req.body.sourceAssetId.trim()
              ? req.body.sourceAssetId.trim()
              : undefined;
          if (requestedAssetId) {
            const explicit = mediaAssetStore.getAsset(
              requestedAssetId,
              scopedIdentity.tenantId,
              scopedIdentity.workspaceId,
              scopedIdentity.userId,
              false
            );
            if (explicit && explicit.type === 'IMAGE') return explicit;
          }

          const currentSession = scopedMemoryStore.getOrCreateSession(scopedIdentity);
          for (let i = currentSession.turns.length - 1; i >= 0; i--) {
            const meta = currentSession.turns[i]?.metadata as
              | { kind?: string; asset?: { assetId?: string } }
              | undefined;
            const candidateId = meta?.kind === 'image' ? meta.asset?.assetId : undefined;
            if (!candidateId) continue;
            const owned = mediaAssetStore.getAsset(
              candidateId,
              scopedIdentity.tenantId,
              scopedIdentity.workspaceId,
              scopedIdentity.userId,
              false
            );
            if (owned && owned.type === 'IMAGE') return owned;
          }
          return undefined;
        };

        const emitMediaGuidance = (guidance: string) => {
          const safeText = boundaryGuard.sanitizeOutput(guidance);
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'user', content: mediaRoute.prompt },
            scopedIdentity
          );
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'assistant', content: safeText },
            scopedIdentity
          );
          sendEvent('delta', {
            deltaText: safeText,
            providerId: 'mock_simulated',
            executionMode: 'REMOTE_CLOUD',
            isFinal: true,
          });
          sendEvent('done', {
            response: {
              text: safeText,
              providerId: 'mock_simulated',
              executionMode: 'REMOTE_CLOUD',
              isSimulated: false,
              timestamp: Date.now(),
            },
            session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
          });
          if (!res.writableEnded) res.end();
        };

        const persistAndEmitAsset = (
          asset: MediaAsset,
          capabilityId: string,
          kind: 'image' | 'video' | 'music',
          replyTemplate: string
        ) => {
          const savedAsset = mediaAssetStore.saveAsset(asset);
          const badgeLabel = formatRavionModelBadge(
            savedAsset.modelOrService,
            savedAsset.providerId,
            savedAsset.metadata
          );
          const isFallback = Boolean(
            savedAsset.isSimulated ||
              String(savedAsset.metadata?.fallbackUsed || '').toLowerCase() === 'true' ||
              savedAsset.providerId === 'cloudflare-workers-ai' ||
              savedAsset.providerId === 'ravion_free_studio'
          );
          const replyText = boundaryGuard.sanitizeOutput(replyTemplate);
          const richMetadata = {
            kind,
            capabilityId,
            asset: {
              assetId: savedAsset.assetId,
              type: savedAsset.type,
              title: savedAsset.title,
              storageLocation: savedAsset.storageLocation,
              mimeType: savedAsset.mimeType,
              providerId: savedAsset.providerId,
              modelOrService: savedAsset.modelOrService,
              dimensions: savedAsset.dimensions,
              durationSeconds: savedAsset.durationSeconds,
              metadata: savedAsset.metadata,
            },
            badgeLabel,
            fallbackUsed: isFallback,
            quota: quotaSummary,
            vaultSaved: true,
            metadataSyncHint: 'metadata_only',
          };

          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'user', content: mediaRoute.prompt },
            scopedIdentity
          );
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            {
              role: 'assistant',
              content: replyText,
              providerId: savedAsset.providerId,
              model: savedAsset.modelOrService,
              metadata: richMetadata,
            },
            scopedIdentity
          );

          const executionMode = savedAsset.isSimulated ? 'SIMULATED_MOCK' : 'REMOTE_CLOUD';
          sendEvent('delta', {
            deltaText: replyText,
            providerId: savedAsset.providerId,
            model: savedAsset.modelOrService,
            executionMode,
            isFinal: true,
            metadata: richMetadata,
          });
          sendEvent('done', {
            response: {
              text: replyText,
              providerId: savedAsset.providerId,
              model: savedAsset.modelOrService,
              executionMode,
              isSimulated: Boolean(savedAsset.isSimulated),
              metadata: richMetadata,
              timestamp: Date.now(),
            },
            session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
          });
          if (!res.writableEnded) res.end();
        };

        const waitForAsyncJob = async (
          initialJob: AsyncJob<MediaAsset>
        ): Promise<AsyncJob<MediaAsset>> => {
          let current = initialJob;
          const deadline = Date.now() + 12_000;
          while (
            (current.status === 'QUEUED' || current.status === 'PROCESSING') &&
            Date.now() < deadline &&
            !requestAbortController.signal.aborted
          ) {
            await new Promise((r) => setTimeout(r, 150));
            const latest = asyncJobManager.getJob(current.jobId) as AsyncJob<MediaAsset> | undefined;
            if (!latest) break;
            current = latest;
          }
          return current;
        };

        const actionLabelMap: Record<typeof mediaRoute.action, string> = {
          'media.image.generate': 'Generating image via RAVION Vision...',
          'media.image.edit': 'Editing image via RAVION Vision...',
          'media.image.animate': 'Animating image via RAVION Motion...',
          'media.video.generate': 'Generating video via RAVION Motion...',
          'media.music.generate': 'Composing track via RAVION Audio...',
        };
        sendEvent('activity', {
          id: `act_media_${Date.now()}`,
          stage: 'EXECUTING_CAPABILITY',
          label: actionLabelMap[mediaRoute.action],
          timestamp: Date.now(),
        });

        if (mediaRoute.action === 'media.image.generate') {
          const asset = await capabilityManager.generateImage(
            {
              prompt: mediaRoute.prompt,
              aspectRatio: mediaRoute.aspectRatio,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider,
            },
            Boolean(userConfirmedCost)
          );
          persistAndEmitAsset(
            asset,
            'media.image.generate',
            'image',
            `Created an image for "${mediaRoute.prompt}".`
          );
          return;
        }

        if (mediaRoute.action === 'media.image.edit') {
          const sourceAsset = findOwnerVerifiedSourceImage();
          if (!sourceAsset) {
            emitMediaGuidance(
              'Attach a photo using the `+` button (or generate an image first), then tell me how you want to edit it.'
            );
            return;
          }
          const asset = await capabilityManager.editImage(
            {
              sourceAssetId: sourceAsset.assetId,
              sourceImageMimeType: sourceAsset.mimeType,
              instructions: mediaRoute.prompt,
              aspectRatio: mediaRoute.aspectRatio,
              preserveOriginal: true,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider,
            },
            Boolean(userConfirmedCost)
          );
          persistAndEmitAsset(
            asset,
            'media.image.edit',
            'image',
            `Updated the image with your edits ("${mediaRoute.prompt}").`
          );
          return;
        }

        let initialJob: AsyncJob<MediaAsset>;
        if (mediaRoute.action === 'media.image.animate') {
          const sourceAsset = findOwnerVerifiedSourceImage();
          if (!sourceAsset) {
            emitMediaGuidance(
              'Attach a photo using the `+` button (or generate an image first), and I will animate it into a video clip for you.'
            );
            return;
          }
          initialJob = await capabilityManager.createAnimationJob(
            {
              sourceAssetId: sourceAsset.assetId,
              sourceImageMimeType: sourceAsset.mimeType,
              animationInstruction: mediaRoute.prompt,
              aspectRatio: mediaRoute.aspectRatio,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider,
              isProOrMaster,
            },
            Boolean(userConfirmedCost)
          );
        } else if (mediaRoute.action === 'media.video.generate') {
          initialJob = await capabilityManager.createVideoJob(
            {
              prompt: mediaRoute.prompt,
              aspectRatio: mediaRoute.aspectRatio,
              durationSeconds: 6,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider,
              isProOrMaster,
            },
            Boolean(userConfirmedCost)
          );
        } else {
          initialJob = await capabilityManager.createMusicJob(
            {
              description: mediaRoute.prompt,
              durationSeconds: 30,
              tenantId: scopedIdentity.tenantId,
              userId: scopedIdentity.userId,
              workspaceId: scopedIdentity.workspaceId,
              preferRealProvider,
              isProOrMaster,
            },
            Boolean(userConfirmedCost)
          );
        }

        const settledJob = await waitForAsyncJob(initialJob);
        const latestQuota = freeMediaQuotaStore.getQuotaSummary(
          scopedIdentity.userId,
          isProOrMaster
        );

        if (settledJob.status === 'TIER_UPGRADE_REQUIRED') {
          const upgradeMsg = sanitizeUserFacingModelText(
            settledJob.error?.message ||
              'Daily free allowance reached for this studio tool. Upgrade to RAVION Pro for higher quotas, or try again after 00:00 UTC.'
          );
          const tierMeta = {
            kind: 'tier_upgrade' as const,
            capabilityId: mediaRoute.action,
            badgeLabel: 'QUOTA REACHED',
            quota: latestQuota,
            tierUpgrade: {
              capabilityId: mediaRoute.action,
              message: upgradeMsg,
              jobId: settledJob.jobId,
            },
          };
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'user', content: mediaRoute.prompt },
            scopedIdentity
          );
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'assistant', content: upgradeMsg, metadata: tierMeta },
            scopedIdentity
          );
          sendEvent('delta', {
            deltaText: upgradeMsg,
            providerId: 'ravion_free_studio',
            executionMode: 'REMOTE_CLOUD',
            isFinal: true,
            metadata: tierMeta,
          });
          sendEvent('done', {
            response: {
              text: upgradeMsg,
              providerId: 'ravion_free_studio',
              executionMode: 'REMOTE_CLOUD',
              isSimulated: false,
              metadata: tierMeta,
              timestamp: Date.now(),
            },
            session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
          });
          if (!res.writableEnded) res.end();
          return;
        }

        if (settledJob.status === 'COMPLETED' && settledJob.resultAsset) {
          const kind =
            settledJob.resultAsset.type === 'MUSIC' || settledJob.resultAsset.type === 'AUDIO'
              ? 'music'
              : 'video';
          const reply =
            kind === 'music'
              ? `Composed your music track for "${mediaRoute.prompt}".`
              : `Generated your ${
                  mediaRoute.action === 'media.image.animate' ? 'animated clip' : 'video'
                } for "${mediaRoute.prompt}".`;
          persistAndEmitAsset(settledJob.resultAsset, mediaRoute.action, kind, reply);
          return;
        }

        if (settledJob.status === 'FAILED') {
          throw new Error(
            sanitizeUserFacingModelText(settledJob.error?.message || 'Media generation failed.')
          );
        }

        // Still running (long cloud job): return honest in-progress jobId for client polling
        const pendingMsg = boundaryGuard.sanitizeOutput(
          `Started ${
            mediaRoute.action === 'media.music.generate'
              ? 'music composition'
              : mediaRoute.action === 'media.image.animate'
              ? 'image animation'
              : 'video generation'
          }. Check job status to retrieve the finished asset.`
        );
        const pendingMeta = {
          kind: mediaRoute.action === 'media.music.generate' ? ('music' as const) : ('video' as const),
          capabilityId: mediaRoute.action,
          jobId: settledJob.jobId,
          badgeLabel: 'PROCESSING',
          quota: latestQuota,
          vaultSaved: false,
          metadataSyncHint: 'metadata_only',
        };
        sendEvent('delta', {
          deltaText: pendingMsg,
          providerId: preferRealProvider ? 'gemini' : 'mock_simulated',
          executionMode: preferRealProvider ? 'REMOTE_CLOUD' : 'SIMULATED_MOCK',
          isFinal: true,
          metadata: pendingMeta,
        });
        sendEvent('done', {
          response: {
            text: pendingMsg,
            providerId: preferRealProvider ? 'gemini' : 'mock_simulated',
            executionMode: preferRealProvider ? 'REMOTE_CLOUD' : 'SIMULATED_MOCK',
            isSimulated: !preferRealProvider,
            metadata: pendingMeta,
            timestamp: Date.now(),
          },
          session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
        });
          if (!res.writableEnded) res.end();
        return;
      }

      // Direct Chat Action Router: Workspace Notes & Scheduled Automations
      // Runs only when no vision snapshot is attached and no media capability matched.
      const actionRoute = !validatedImageAttachment
        ? (() => {
            const existingSession = scopedMemoryStore.getOrCreateSession(scopedIdentity);
            let previousAssistantText: string | undefined;
            for (let i = existingSession.turns.length - 1; i >= 0; i--) {
              const turn = existingSession.turns[i];
              if (turn.role === 'assistant' && typeof turn.content === 'string' && turn.content.trim()) {
                previousAssistantText = turn.content.trim();
                break;
              }
            }
            return routeDirectChatActionIntent({
              prompt: prompt.trim(),
              previousAssistantText,
              timezone: typeof req.body?.timezone === 'string' ? req.body.timezone : undefined,
            });
          })()
        : null;

      if (actionRoute?.shouldInvokeAction && actionRoute.action) {
        stopKeepAlive();

        if (authCheck.user?.emailVerified === false) {
          sendEvent('error', {
            code: 'EMAIL_NOT_VERIFIED',
            message: 'Please verify your email address before saving notes or scheduling automations.',
            retryable: false,
          });
          if (!res.writableEnded) res.end();
          return;
        }

        if (actionRoute.action === 'workspace.notes.create' && actionRoute.note) {
          const notePayload = actionRoute.note;
          const cleanTitle = notePayload.title.trim().slice(0, 120);
          const cleanContent = notePayload.content.trim().slice(0, 2000);
          const cleanTags = notePayload.tags
            .map((t) => t.trim().slice(0, 32))
            .filter(Boolean)
            .slice(0, 8);

          sendEvent('activity', {
            id: `act_note_${Date.now()}`,
            category: 'CAPABILITY_EXECUTION',
            label: 'Saving to Workspace Notes...',
            status: 'IN_PROGRESS',
            capabilityUsed: 'workspace.notes.create',
            timestamp: Date.now(),
          });

          const rawIdToken = extractSessionToken(req);
          const noteId = `chat_note_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
          const noteResult = await createNoteInFirestoreWithIdToken({
            userId: authCheck.identity.userId,
            rawIdToken,
            noteId,
            title: cleanTitle,
            content: cleanContent,
            tags: cleanTags,
          });

          const synced = Boolean(noteResult.ok && noteResult.data);
          const savedNoteId = noteResult.data?.id || noteId;
          const savedTitle = noteResult.data?.title || cleanTitle;
          const savedContent = noteResult.data?.content || cleanContent;
          const savedTags = noteResult.data?.tags || cleanTags;
          const createdAt = noteResult.data?.createdAtMs || Date.now();

          const noteAction = {
            id: savedNoteId,
            title: savedTitle,
            content: savedContent,
            tags: savedTags,
            synced,
            storageTarget: (synced ? 'firestore' : 'local_fallback') as
              | 'firestore'
              | 'local_fallback',
            createdAt,
          };

          const replyText = boundaryGuard.sanitizeOutput(
            synced
              ? `Saved "${savedTitle}" to your Workspace Notes.`
              : `Prepared note "${savedTitle}". Open Notes to finish syncing when your cloud session is ready.`
          );

          const richMetadata = {
            kind: 'note_saved' as const,
            capabilityId: 'workspace.notes.create',
            noteAction,
            badgeLabel: synced ? 'Saved to Notes' : 'Draft · Local',
          };

          sendEvent('activity', {
            id: `act_note_done_${Date.now()}`,
            category: 'CAPABILITY_EXECUTION',
            label: synced ? 'Note saved' : 'Note draft prepared',
            status: 'COMPLETED',
            capabilityUsed: 'workspace.notes.create',
            timestamp: Date.now(),
          });
          sendEvent('action', {
            action: 'workspace.notes.create',
            noteAction,
            synced,
            storageTarget: noteAction.storageTarget,
          });

          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'user', content: prompt.trim() },
            scopedIdentity
          );
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            {
              role: 'assistant',
              content: replyText,
              providerId: 'ravion_workspace',
              model: 'ravion-notes',
              metadata: richMetadata,
            },
            scopedIdentity
          );

          sendEvent('delta', {
            deltaText: replyText,
            providerId: 'ravion_workspace',
            model: 'ravion-notes',
            executionMode: 'LOCAL_MODEL',
            isFinal: true,
            metadata: richMetadata,
          });
          sendEvent('done', {
            response: {
              text: replyText,
              providerId: 'ravion_workspace',
              model: 'ravion-notes',
              executionMode: 'LOCAL_MODEL',
              isSimulated: false,
              metadata: richMetadata,
              timestamp: Date.now(),
            },
            session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
          });
          if (!res.writableEnded) res.end();
          return;
        }

        if (actionRoute.action === 'automation.schedule.create' && actionRoute.automation) {
          const autoPayload = actionRoute.automation;
          const validatedTz = validateIanaTimezone(autoPayload.timezone);
          const cleanScheduleTime =
            autoPayload.scheduleTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(autoPayload.scheduleTime)
              ? autoPayload.scheduleTime
              : undefined;

          sendEvent('activity', {
            id: `act_auto_${Date.now()}`,
            category: 'CAPABILITY_EXECUTION',
            label: 'Scheduling automation...',
            status: 'IN_PROGRESS',
            capabilityUsed: 'automation.schedule.create',
            timestamp: Date.now(),
          });

          const createdWorkflow = storage.automations.createAutomation({
            userId: authCheck.identity.userId,
            tenantId: authCheck.identity.tenantId,
            workspaceId: authCheck.identity.workspaceId || 'ravion_main',
            name: autoPayload.name.trim().slice(0, 120),
            prompt: autoPayload.prompt.trim().slice(0, 4000),
            schedule: autoPayload.schedule,
            scheduleTime: cleanScheduleTime,
            timezone: validatedTz,
            enabled: true,
          });

          const automationAction = {
            id: createdWorkflow.id,
            name: createdWorkflow.name,
            prompt: createdWorkflow.prompt,
            schedule: createdWorkflow.schedule,
            scheduleTime: createdWorkflow.scheduleTime,
            timezone: createdWorkflow.timezone || validatedTz,
            nextRunLabel: autoPayload.nextRunLabel,
            enabled: createdWorkflow.enabled,
            isOneShot: autoPayload.isOneShot,
          };

          const replyText = boundaryGuard.sanitizeOutput(
            `Scheduled "${createdWorkflow.name}" (${autoPayload.nextRunLabel}). You can run it right away or adjust it in Automations.`
          );

          const richMetadata = {
            kind: 'automation_scheduled' as const,
            capabilityId: 'automation.schedule.create',
            automationAction,
            badgeLabel: autoPayload.nextRunLabel,
          };

          sendEvent('activity', {
            id: `act_auto_done_${Date.now()}`,
            category: 'CAPABILITY_EXECUTION',
            label: 'Automation scheduled',
            status: 'COMPLETED',
            capabilityUsed: 'automation.schedule.create',
            timestamp: Date.now(),
          });
          sendEvent('action', {
            action: 'automation.schedule.create',
            automationAction,
          });

          scopedMemoryStore.appendTurn(
            scopedIdentity,
            { role: 'user', content: prompt.trim() },
            scopedIdentity
          );
          scopedMemoryStore.appendTurn(
            scopedIdentity,
            {
              role: 'assistant',
              content: replyText,
              providerId: 'ravion_workspace',
              model: 'ravion-automations',
              metadata: richMetadata,
            },
            scopedIdentity
          );

          sendEvent('delta', {
            deltaText: replyText,
            providerId: 'ravion_workspace',
            model: 'ravion-automations',
            executionMode: 'LOCAL_MODEL',
            isFinal: true,
            metadata: richMetadata,
          });
          sendEvent('done', {
            response: {
              text: replyText,
              providerId: 'ravion_workspace',
              model: 'ravion-automations',
              executionMode: 'LOCAL_MODEL',
              isSimulated: false,
              metadata: richMetadata,
              timestamp: Date.now(),
            },
            session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
          });
          if (!res.writableEnded) res.end();
          return;
        }
      }

      const finalResponse = await realIntelligencePipeline.executeStream(
        {
          prompt: prompt.trim(),
          identity: scopedIdentity,
          preferredProviderId,
          model: sanitizedRawModel,
          ...(shouldUseCloudStreamFailover
            ? {
                cloudFallbackModels: [...CHAT_STREAM_FALLBACK_MODELS],
                firstByteTimeoutMs: 8000,
                retryDelaysMs: [],
              }
            : {
                firstByteTimeoutMs: 8000,
              }),
          temperature,
          timeoutMs: typeof timeoutMs === 'number' ? Math.min(Math.max(timeoutMs, 25), 120000) : 42000,
          abortSignal: requestAbortController.signal,
          userConfirmedCost,
          imageAttachment: validatedImageAttachment,
          companionName: resolvedCompanionName,
          persona: resolvedPersona,
          userDisplayName: resolvedUserDisplayName,
          systemInstruction: serverCompanionSystemPrompt,
        },
        {
          onActivity: (act) => {
            sendEvent('activity', act);
          },
          onChunk: (chunk) => {
            if (chunk.deltaText && !receivedFirstModelChunk) {
              receivedFirstModelChunk = true;
              stopKeepAlive();
            }
            const sanitizedChunk = {
              ...chunk,
              deltaText: boundaryGuard.sanitizeOutput(chunk.deltaText),
            };
            sendEvent('delta', sanitizedChunk);
          },
          onVionState: (vionState) => {
            sendEvent('vion_state', { state: vionState });
          },
        }
      );

      stopKeepAlive();
      finalResponse.text = boundaryGuard.sanitizeOutput(finalResponse.text);
      sendEvent('done', {
        response: finalResponse,
        session: scopedMemoryStore.getOrCreateSession(scopedIdentity),
      });

      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      stopKeepAlive();
      const provErr = err as ProviderError;
      const rawMessage = provErr.message || String(err);
      const isLocalProviderErr =
        provErr.providerId === 'ollama' ||
        /LOCAL_HOST_UNREACHABLE|LOCAL_MODEL_MISSING/i.test(rawMessage);
      let userSafeMessage = isLocalProviderErr
        ? rawMessage
        : sanitizeUserFacingModelText(rawMessage);
      if (
        !isLocalProviderErr &&
        (provErr.statusCode === 404 ||
          /\b404\b|no longer available|is not supported for generateContent/i.test(rawMessage) ||
          /\bNOT_FOUND\b/.test(rawMessage))
      ) {
        userSafeMessage =
          'RAVION Cloud is updating capacity on this route. Please retry in a moment.';
      } else if (
        !isLocalProviderErr &&
        (provErr.statusCode === 503 ||
          /\b503\b|high demand|overloaded/i.test(rawMessage) ||
          /\bUNAVAILABLE\b/.test(rawMessage))
      ) {
        userSafeMessage =
          'RAVION Cloud is experiencing a brief traffic spike. Please retry in a moment.';
      } else if (
        !isLocalProviderErr &&
        (provErr.code === 'RATE_LIMITED' ||
          provErr.statusCode === 429 ||
          /\b429\b|\bRESOURCE_EXHAUSTED\b/i.test(rawMessage)) &&
        !/daily free allowance|upgrade/i.test(rawMessage)
      ) {
        userSafeMessage =
          'RAVION Cloud is temporarily at capacity. Please try again in a moment.';
      } else if (
        !isLocalProviderErr &&
        (provErr.code === 'TIMEOUT' ||
          provErr.statusCode === 504 ||
          /DEADLINE_EXCEEDED|timed out|timeout/i.test(rawMessage))
      ) {
        userSafeMessage =
          'RAVION Cloud took too long to respond across available routes. Please retry.';
      }
      sendEvent('error', {
        code: provErr.code || 'PROVIDER_ERROR',
        message: userSafeMessage,
        providerId: provErr.providerId || preferredProviderId || 'unknown',
        retryable: provErr.retryable || false,
      });
      if (!res.writableEnded) {
        res.end();
      }
    } finally {
      stopKeepAlive();
    }
  });

  // 9. Governed Agent Runtime API Endpoints (Phase 4)
  app.get('/api/agents', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    res.json({ agents: agentRegistry.listAgents() });
  });

  app.post('/api/agents/runs', async (req: Request, res: Response) => {
    const { agentId, identity, userPrompt, parameters } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'agent:manage', identity);
    if (!authCheck.allowed) return;

    try {
      const sanitizedPrompt = boundaryGuard.scanForSecrets(
        typeof userPrompt === 'string' && userPrompt.trim() ? userPrompt : 'Autonomous governed task'
      ).redactedText;
      const sanitizedParams = boundaryGuard.sanitizePayload(parameters || {});
      const run = agentRuntime.createRun(
        agentId,
        authCheck.identity,
        sanitizedPrompt,
        sanitizedParams
      );
      res.json({ success: true, run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/agents/runs', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const runs = agentRunStore.listRuns(authCheck.identity);
    res.json({ runs });
  });

  app.get('/api/agents/runs/:runId', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    try {
      const run = agentRunStore.getRun(req.params.runId, authCheck.identity);
      if (!run) {
        res.status(404).json({ error: 'Run not found.' });
        return;
      }
      res.json({ run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(403).json({ code: 'FORBIDDEN', error: msg });
    }
  });

  app.get('/api/agents/runs/:runId/stream', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: (req.query.sessionId as string) || 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const runId = req.params.runId;
    let initialRun;
    try {
      initialRun = agentRunStore.getRun(runId, authCheck.identity);
      if (!initialRun) {
        res.status(404).json({ error: 'Run not found.' });
        return;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(403).json({ code: 'FORBIDDEN', error: msg });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent('snapshot', { run: initialRun });

    const terminalStatuses = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
    if (terminalStatuses.has(initialRun.status)) {
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    let cleanedUp = false;
    let unsubscribe = () => {};
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      unsubscribe();
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    const terminalEventTypes = new Set([
      'agent.run.completed',
      'agent.run.failed',
      'agent.run.cancelled',
    ]);

    unsubscribe = agentEventBus.on('*', (evt) => {
      if (evt.runId !== runId) return;
      let latestRun;
      try {
        latestRun = agentRunStore.getRun(runId, authCheck.identity);
      } catch {
        latestRun = undefined;
      }
      sendEvent('update', { event: evt, run: latestRun });

      if (terminalEventTypes.has(evt.type)) {
        cleanup();
        if (!res.writableEnded) {
          res.end();
        }
      }
    });

    heartbeatTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      } else {
        cleanup();
      }
    }, 20000);

    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  app.post('/api/agents/runs/:runId/plan', async (req: Request, res: Response) => {
    const { identity, preferredProviderId, model } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'agent:manage', identity);
    if (!authCheck.allowed) return;

    try {
      const run = await agentRuntime.planRunAsync(req.params.runId, authCheck.identity, {
        preferredProviderId,
        model,
      });
      res.json({ success: true, run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      const status =
        lower.includes('isolation') || lower.includes('denied') || lower.includes('unauthorized')
          ? 403
          : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/agents/runs/:runId/execute', async (req: Request, res: Response) => {
    const { identity, preferRealProvider } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'agent:manage', identity);
    if (!authCheck.allowed) return;

    // Transient bearer token forwarded in-memory only for user-scoped Firestore Notes REST calls; never persisted.
    const rawIdToken = extractSessionToken(req) || undefined;
    const executionOptions = {
      rawIdToken,
      preferRealProvider: preferRealProvider !== false,
    };

    try {
      const run = await agentRuntime.executeRun(req.params.runId, authCheck.identity, executionOptions);
      res.json({ success: true, run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      const status =
        lower.includes('isolation') || lower.includes('denied') || lower.includes('unauthorized')
          ? 403
          : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/agents/runs/:runId/approvals/:approvalId/decide', async (req: Request, res: Response) => {
    const { decision, reason, identity, preferRealProvider } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'agent:approve', identity);
    if (!authCheck.allowed) return;

    // Transient bearer token forwarded in-memory only for user-scoped Firestore Notes REST calls; never persisted.
    const rawIdToken = extractSessionToken(req) || undefined;
    const executionOptions = {
      rawIdToken,
      preferRealProvider: preferRealProvider !== false,
    };

    try {
      let run;
      if (decision === 'APPROVE') {
        run = await agentRuntime.approveStep(
          req.params.runId,
          req.params.approvalId,
          authCheck.identity.userId,
          authCheck.identity,
          executionOptions
        );
      } else {
        run = await agentRuntime.denyStep(
          req.params.runId,
          req.params.approvalId,
          authCheck.identity.userId,
          reason,
          authCheck.identity
        );
      }
      res.json({ success: true, run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      const status =
        lower.includes('isolation') || lower.includes('denied') || lower.includes('unauthorized')
          ? 403
          : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/agents/runs/:runId/cancel', async (req: Request, res: Response) => {
    const { identity } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'agent:manage', identity);
    if (!authCheck.allowed) return;

    try {
      const run = agentRuntime.cancelRun(req.params.runId, authCheck.identity);
      res.json({ success: true, run });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      const status =
        lower.includes('isolation') || lower.includes('denied') || lower.includes('unauthorized')
          ? 403
          : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/workspace/metadata', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const meta = await governedWorkspaceCapabilities.readWorkspaceMetadata(authCheck.identity);
    res.json({ metadata: meta });
  });

  app.get('/api/workspace/files', async (req: Request, res: Response) => {
    const requestedIdentity: Partial<ScopedMemoryIdentity> = {
      tenantId: (req.query.tenantId as string) || 'default_tenant',
      userId: (req.query.userId as string) || undefined,
      workspaceId: (req.query.workspaceId as string) || 'ravion_main',
      sessionId: 'session_default',
    };
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read', requestedIdentity);
    if (!authCheck.allowed) return;

    const files = await governedWorkspaceCapabilities.searchWorkspaceFiles(authCheck.identity, {
      query: req.query.query as string,
      extension: req.query.extension as string,
    });
    res.json(files);
  });

  // 11. Governed Model Context Protocol (MCP) Endpoints (Phase 21)
  app.get('/api/mcp/tools', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    res.json({ tools: mcpClientManager.listTools() });
  });

  app.post('/api/mcp/tools/invoke', async (req: Request, res: Response) => {
    const { toolName, parameters, userApproved, identity } = req.body || {};
    const authCheck = await enforceBackendAuth(req, res, 'capability:invoke', identity);
    if (!authCheck.allowed) return;

    if (!toolName || typeof toolName !== 'string') {
      res.status(400).json({ error: 'Field "toolName" is required.' });
      return;
    }

    const result = await mcpClientManager.invokeTool({
      toolName,
      parameters: parameters || {},
      callerIdentity: authCheck.identity,
      userApproved: Boolean(userApproved),
    });

    const statusCode = result.success ? 200 : result.error?.includes('approval') ? 403 : 400;
    res.status(statusCode).json(result);
  });

  app.get('/api/mcp/audit', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const tenantId = authCheck.identity.tenantId;
    const userId = authCheck.role === 'admin' ? undefined : authCheck.identity.userId;
    res.json({ auditLogs: mcpClientManager.getAuditLogs(tenantId, userId) });
  });

  // 12. RAVION Pro Licensing & Waitlist Endpoints (SQLite-backed)
  // Pro self-serve activation is strictly allowlist-verified (fail-closed) and preview/waitlist-gated
  // until real payment verification is integrated.
  const WAITLIST_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const getConfiguredProLicenseAllowlist = (): string[] =>
    getServerConfig()
      .proLicenseKeys.map((k) => k.trim().toUpperCase())
      .filter((k) => k.length > 0);

  const verifyProLicenseKey = (normalizedKey: string): boolean => {
    const allowlist = getConfiguredProLicenseAllowlist();
    if (allowlist.length === 0) {
      return false;
    }
    const candidateDigest = crypto.createHash('sha256').update(normalizedKey).digest();
    return allowlist.some((allowedKey) => {
      const allowedDigest = crypto.createHash('sha256').update(allowedKey).digest();
      return crypto.timingSafeEqual(candidateDigest, allowedDigest);
    });
  };

  app.get('/api/billing/status', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const billingRepo = storage.billing;
    const license = billingRepo.getUserLicense(authCheck.identity.userId) ?? null;
    const waitlistEntry = billingRepo.getWaitlistEntryByUserId(authCheck.identity.userId) ?? null;
    const allowlistConfigured = getConfiguredProLicenseAllowlist().length > 0;
    const razorpayCfg = getRazorpayConfig();
    const stripeCfg = getStripeConfig();
    const razorpayConfigured = razorpayCfg.configured;
    const stripeConfigured = stripeCfg.configured;
    const proActive = Boolean(license);
    const expiresAt = license?.expiresAt ?? null;

    res.json({
      planTier: proActive ? 'PRO' : 'FREE',
      proActive,
      expiresAt,
      razorpayConfigured,
      stripeConfigured,
      checkoutAvailable: razorpayConfigured || stripeConfigured,
      licensingMode:
        razorpayConfigured || stripeConfigured
          ? 'CHECKOUT_LIVE'
          : allowlistConfigured
          ? 'ALLOWLIST_PREVIEW'
          : 'WAITLIST_ONLY',
      licenseActivationEnabled: allowlistConfigured,
      license,
      onWaitlist: Boolean(waitlistEntry),
      waitlistEntry: waitlistEntry
        ? {
            id: waitlistEntry.id,
            email: waitlistEntry.email,
            preferredCurrency: waitlistEntry.preferredCurrency,
            createdAt: waitlistEntry.createdAt,
          }
        : null,
    });
  });

  app.post('/api/billing/checkout', authRateLimiter, async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    // Require verified email for live payment checkout
    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before starting RAVION Pro checkout.',
      });
      return;
    }

    const rawCurrency =
      typeof req.body?.currency === 'string' ? req.body.currency.trim().toUpperCase() : '';
    if (rawCurrency !== 'INR' && rawCurrency !== 'USD') {
      res.status(400).json({
        code: 'INVALID_CURRENCY',
        error: 'Supported checkout currencies are INR and USD.',
      });
      return;
    }

    const rawPlan =
      typeof req.body?.plan === 'string' ? req.body.plan.trim().toLowerCase() : 'pro_monthly';
    if (rawPlan !== 'pro_monthly') {
      res.status(400).json({
        code: 'INVALID_PLAN',
        error: 'Only the pro_monthly plan is available for checkout.',
      });
      return;
    }

    const email = (authCheck.user?.email || '').trim().toLowerCase();
    if (!email || !WAITLIST_EMAIL_PATTERN.test(email)) {
      res.status(400).json({
        code: 'MISSING_ACCOUNT_EMAIL',
        error: 'A valid verified account email is required for checkout.',
      });
      return;
    }

    const requestOrigin = (() => {
      const originHeader = req.get('origin');
      if (originHeader) return originHeader;
      const host = req.get('x-forwarded-host') || req.get('host');
      const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
      return host ? `${proto}://${host}` : 'https://ravion.ai.studio';
    })();

    const successUrl = sanitizeReturnUrl(req.body?.successUrl, requestOrigin);
    const cancelUrl = sanitizeReturnUrl(req.body?.cancelUrl, requestOrigin);

    if (rawCurrency === 'INR') {
      const rzp = getRazorpayConfig();
      if (!rzp.checkoutConfigured || !rzp.webhookConfigured || !rzp.keyId || !rzp.keySecret) {
        res.status(503).json({
          code: 'BILLING_PROVIDER_UNCONFIGURED',
          currency: 'INR',
          plan: 'pro_monthly',
          displayPrice: PRO_MONTHLY_PLANS.INR.displayPrice,
          error:
            'INR checkout is not configured on this server yet. Join the RAVION Pro waitlist for early access.',
        });
        return;
      }

      try {
        const session = await createRazorpayCheckoutSession({
          keyId: rzp.keyId,
          keySecret: rzp.keySecret,
          userId: authCheck.identity.userId,
          email,
          displayName: authCheck.user?.displayName,
          callbackUrl: successUrl,
        });
        res.status(201).json({
          success: true,
          checkoutUrl: session.checkoutUrl,
          sessionId: session.sessionId,
          currency: session.currency,
          amountMinor: session.amountMinor,
          displayPrice: session.displayPrice,
          plan: session.plan,
        });
      } catch (err) {
        res.status(502).json({
          code: 'BILLING_PROVIDER_ERROR',
          error: sanitizeUserFacingModelText(
            (err as Error)?.message || 'Unable to start INR checkout right now.'
          ),
        });
      }
      return;
    }

    const stripe = getStripeConfig();
    if (!stripe.checkoutConfigured || !stripe.webhookConfigured || !stripe.secretKey) {
      res.status(503).json({
        code: 'BILLING_PROVIDER_UNCONFIGURED',
        currency: 'USD',
        plan: 'pro_monthly',
        displayPrice: PRO_MONTHLY_PLANS.USD.displayPrice,
        error:
          'USD checkout is not configured on this server yet. Join the RAVION Pro waitlist for early access.',
      });
      return;
    }

    try {
      const session = await createStripeCheckoutSession({
        secretKey: stripe.secretKey,
        userId: authCheck.identity.userId,
        email,
        successUrl,
        cancelUrl,
      });
      res.status(201).json({
        success: true,
        checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId,
        currency: session.currency,
        amountMinor: session.amountMinor,
        displayPrice: session.displayPrice,
        plan: session.plan,
      });
    } catch (err) {
      res.status(502).json({
        code: 'BILLING_PROVIDER_ERROR',
        error: sanitizeUserFacingModelText(
          (err as Error)?.message || 'Unable to start USD checkout right now.'
        ),
      });
    }
  });

  app.post('/api/billing/webhooks/razorpay', async (req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    if (!rzp.webhookSecret) {
      res.status(503).json({
        code: 'BILLING_PROVIDER_UNCONFIGURED',
        error: 'Razorpay webhook verification secret is not configured.',
      });
      return;
    }

    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signature = req.get('x-razorpay-signature');
    if (
      !rawBody ||
      !signature ||
      !verifyRazorpayWebhookSignature(rawBody, signature, rzp.webhookSecret)
    ) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        error: 'Webhook signature verification failed.',
      });
      return;
    }

    const event = parseRazorpayWebhookEvent(req.body, req.get('x-razorpay-event-id'));
    if (!event) {
      res.status(400).json({ code: 'INVALID_WEBHOOK_PAYLOAD', error: 'Malformed webhook event.' });
      return;
    }

    if (!event.isPaidEvent) {
      res.status(200).json({ received: true, ignored: true, eventType: event.eventType });
      return;
    }

    if (!event.userId || !event.email) {
      res.status(400).json({
        code: 'MISSING_ACCOUNT_BINDING',
        error: 'Verified payment event is missing ravion_uid or ravion_email notes.',
      });
      return;
    }

    const outcome = storage.billing.recordVerifiedTransactionAndGrantPro({
      provider: 'razorpay',
      providerEventId: event.providerEventId,
      providerPaymentId: event.providerPaymentId,
      userId: event.userId,
      email: event.email,
      plan: event.plan,
      currency: event.currency,
      amountMinor: event.amountMinor,
      eventType: event.eventType,
      durationDays: PRO_MONTHLY_PLANS.INR.durationDays,
    });

    res.status(200).json({
      received: true,
      duplicate: outcome.duplicate,
      transactionId: outcome.transaction.id,
      proActive: true,
      expiresAt: outcome.license.expiresAt ?? null,
    });
  });

  app.post('/api/billing/webhooks/stripe', async (req: Request, res: Response) => {
    const stripe = getStripeConfig();
    if (!stripe.webhookSecret) {
      res.status(503).json({
        code: 'BILLING_PROVIDER_UNCONFIGURED',
        error: 'Stripe webhook verification secret is not configured.',
      });
      return;
    }

    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signature = req.get('stripe-signature');
    if (
      !rawBody ||
      !signature ||
      !verifyStripeWebhookSignature(rawBody, signature, stripe.webhookSecret)
    ) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        error: 'Webhook signature verification failed.',
      });
      return;
    }

    const event = parseStripeWebhookEvent(req.body);
    if (!event) {
      res.status(400).json({ code: 'INVALID_WEBHOOK_PAYLOAD', error: 'Malformed webhook event.' });
      return;
    }

    if (!event.isPaidEvent) {
      res.status(200).json({ received: true, ignored: true, eventType: event.eventType });
      return;
    }

    if (!event.userId || !event.email) {
      res.status(400).json({
        code: 'MISSING_ACCOUNT_BINDING',
        error: 'Verified payment event is missing ravion_uid or ravion_email metadata.',
      });
      return;
    }

    const outcome = storage.billing.recordVerifiedTransactionAndGrantPro({
      provider: 'stripe',
      providerEventId: event.providerEventId,
      providerPaymentId: event.providerPaymentId,
      userId: event.userId,
      email: event.email,
      plan: event.plan,
      currency: event.currency,
      amountMinor: event.amountMinor,
      eventType: event.eventType,
      durationDays: PRO_MONTHLY_PLANS.USD.durationDays,
    });

    res.status(200).json({
      received: true,
      duplicate: outcome.duplicate,
      transactionId: outcome.transaction.id,
      proActive: true,
      expiresAt: outcome.license.expiresAt ?? null,
    });
  });

  app.post('/api/billing/activate', authRateLimiter, async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    // Never honor raw client booleans (e.g., isPro/paid/activated).
    const requestedTxId =
      typeof req.body?.transactionId === 'string' && req.body.transactionId.trim()
        ? req.body.transactionId.trim()
        : undefined;
    const requestedEventId =
      typeof req.body?.providerEventId === 'string' && req.body.providerEventId.trim()
        ? req.body.providerEventId.trim()
        : undefined;

    if (requestedTxId || requestedEventId) {
      const txGrant = storage.billing.grantProFromTransaction({
        transactionId: requestedTxId,
        providerEventId: requestedEventId,
        userId: authCheck.identity.userId,
        email: authCheck.user?.email,
      });

      if (!txGrant.success) {
        const statusCode = txGrant.reason === 'FORBIDDEN' ? 403 : 404;
        res.status(statusCode).json({
          code:
            txGrant.reason === 'FORBIDDEN'
              ? 'TRANSACTION_OWNERSHIP_MISMATCH'
              : 'TRANSACTION_NOT_FOUND',
          error:
            txGrant.reason === 'FORBIDDEN'
              ? 'This payment transaction belongs to another RAVION account.'
              : 'No verified billing transaction matched that reference.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        planTier: 'PRO',
        proActive: true,
        expiresAt: txGrant.license.expiresAt ?? null,
        source: 'CHECKOUT_WEBHOOK',
        license: txGrant.license,
      });
      return;
    }

    const allowlist = getConfiguredProLicenseAllowlist();
    if (allowlist.length === 0) {
      res.status(403).json({
        code: 'PRO_ACTIVATION_GATED',
        error:
          'RAVION Pro activation requires a verified checkout transaction or a server-verified preview key. Join the Pro waitlist to request early access.',
      });
      return;
    }

    const rawInput = typeof req.body?.licenseKey === 'string' ? req.body.licenseKey : '';
    const normalizedKey = rawInput.trim().toUpperCase();

    if (!normalizedKey || normalizedKey.length > 80 || !verifyProLicenseKey(normalizedKey)) {
      res.status(400).json({
        code: 'INVALID_LICENSE_KEY',
        error:
          'Invalid or unrecognized RAVION Pro license key. Only server-verified preview keys or verified billing transactions are accepted.',
      });
      return;
    }

    const tail = normalizedKey.slice(-4);
    const keyPrefix = `RAVION-PRO-••••-${tail}`;
    const result = storage.billing.activateLicense({
      userId: authCheck.identity.userId,
      email: authCheck.user?.email,
      rawKey: normalizedKey,
      keyPrefix,
      planTier: 'PRO',
    });

    if (!result.success) {
      res.status(409).json({
        error: 'This license key is already activated on another RAVION account.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      planTier: 'PRO',
      proActive: true,
      expiresAt: result.license.expiresAt ?? null,
      source: 'ALLOWLIST_KEY',
      license: result.license,
    });
  });

  app.post('/api/billing/waitlist', authRateLimiter, async (req: Request, res: Response) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawCurrency = typeof req.body?.preferredCurrency === 'string' ? req.body.preferredCurrency.toUpperCase() : 'INR';
    const rawSource = typeof req.body?.source === 'string' ? req.body.source.trim().slice(0, 64) : 'upgrade_modal';
    const rawNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 280) : undefined;

    if (!rawEmail || rawEmail.length > 160 || !WAITLIST_EMAIL_PATTERN.test(rawEmail)) {
      res.status(400).json({
        error: 'Please enter a valid email address to join the RAVION Pro waitlist.',
      });
      return;
    }

    const preferredCurrency = rawCurrency === 'USD' ? 'USD' : 'INR';

    let userId: string | undefined;
    const token = extractSessionToken(req);
    if (token) {
      const verification = await serverAuthManager.verifyAnyTokenAsync(token);
      if (verification.valid && verification.user?.id) {
        userId = verification.user.id;
      }
    }

    const result = storage.billing.joinWaitlist({
      email: rawEmail,
      userId,
      preferredCurrency,
      source: rawSource || 'upgrade_modal',
      notes: rawNotes || undefined,
    });

    res.status(result.alreadyJoined ? 200 : 201).json({
      success: true,
      alreadyJoined: result.alreadyJoined,
      entry: {
        id: result.entry.id,
        email: result.entry.email,
        preferredCurrency: result.entry.preferredCurrency,
        createdAt: result.entry.createdAt,
      },
    });
  });

  // -------------------------------------------------------------------------
  // Scheduled & Saved Prompt Automations (SQLite Durable + Firestore Fallback)
  // -------------------------------------------------------------------------
  const resolveAutomationWorkflow = async (
    req: Request,
    workflowId: string,
    identity: ScopedMemoryIdentity
  ): Promise<AutomationWorkflowRecord | undefined> => {
    const localMatch = storage.automations.getAutomation(workflowId, identity.userId);
    if (localMatch) {
      return localMatch;
    }

    const sessionToken = extractSessionToken(req);
    const cloudWorkflow = await fetchAutomationFromFirestoreWithIdToken({
      userId: identity.userId,
      workflowId,
      rawIdToken: sessionToken,
    });
    if (!cloudWorkflow) {
      return undefined;
    }

    return storage.automations.createAutomation({
      id: cloudWorkflow.id,
      userId: identity.userId,
      tenantId: identity.tenantId,
      workspaceId: identity.workspaceId || 'ravion_main',
      name: cloudWorkflow.name,
      prompt: cloudWorkflow.prompt,
      schedule: cloudWorkflow.schedule,
      enabled: cloudWorkflow.enabled,
      runCount: cloudWorkflow.runCount,
      lastRunAt: cloudWorkflow.lastRunAt,
      lastResultPreview: cloudWorkflow.lastResultPreview,
      createdAt: cloudWorkflow.createdAt,
    });
  };

  const executeAutomationWorkflow = async (
    workflow: AutomationWorkflowRecord,
    requestedProviderId?: string
  ): Promise<{
    success: boolean;
    automation: AutomationWorkflowRecord;
    outputText?: string;
    providerId?: string;
    model?: string;
    error?: string;
  }> => {
    const preferredProvider =
      typeof requestedProviderId === 'string' &&
      ['gemini', 'ollama', 'mock_simulated'].includes(requestedProviderId)
        ? (requestedProviderId as 'gemini' | 'ollama' | 'mock_simulated')
        : geminiProviderAdapter.isConfigured()
        ? 'gemini'
        : 'mock_simulated';

    const shouldUseCloudFailover =
      preferredProvider !== 'ollama' && preferredProvider !== 'mock_simulated';

    const scopedIdentity: ScopedMemoryIdentity = {
      tenantId: workflow.tenantId || 'default_tenant',
      userId: workflow.userId,
      workspaceId: workflow.workspaceId || 'ravion_main',
      sessionId: `automation_${workflow.id}`,
    };

    try {
      const response = await realIntelligencePipeline.executeStream(
        {
          prompt: workflow.prompt,
          identity: scopedIdentity,
          preferredProviderId: preferredProvider,
          ...(shouldUseCloudFailover
            ? {
                cloudFallbackModels: [...CLOUD_TEXT_FALLBACK_MODELS],
                retryDelaysMs: [],
              }
            : {}),
          timeoutMs: 30000,
        },
        {}
      );
      const outputText =
        boundaryGuard.sanitizeOutput(response.text || '').trim() ||
        'Workflow executed with empty response.';
      const updated = storage.automations.recordRun(workflow.id, workflow.userId, outputText);
      return {
        success: true,
        automation: updated || workflow,
        outputText,
        providerId: response.providerId,
        model: response.model,
      };
    } catch (err) {
      const errMsg = formatAutomationExecutionError(err);
      const updated = storage.automations.recordRun(
        workflow.id,
        workflow.userId,
        `Run failed: ${errMsg}`
      );
      return {
        success: false,
        error: errMsg,
        automation: updated || workflow,
      };
    }
  };

  const automationTicker = new AutomationScheduleTicker({
    automations: storage.automations,
    intervalMs: 60_000,
    executeWorkflow: async (workflow) => {
      await executeAutomationWorkflow(workflow);
    },
  });
  app.locals.automationTicker = automationTicker;

  app.get('/api/automations', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const automations = storage.automations.listAutomations(authCheck.identity.userId);
    const tickerStatus = automationTicker.getStatus();
    res.json({
      automations,
      scheduler: {
        active: tickerStatus.active,
        pollIntervalSeconds: tickerStatus.pollIntervalSeconds,
        lastTickAt: tickerStatus.lastTickAt,
        totalTriggered: tickerStatus.totalTriggered,
        deduplication: 'PER_UTC_WINDOW',
        serverlessNote:
          'Active hourly/daily/weekly workflows run automatically while the server process is awake; stateless/serverless scale-to-zero restarts will not fire schedules while sleeping.',
      },
    });
  });

  app.post('/api/automations', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const schedule = typeof req.body?.schedule === 'string' ? req.body.schedule.trim() : 'manual';
    const rawScheduleTime =
      typeof req.body?.scheduleTime === 'string' ? req.body.scheduleTime.trim() : '';
    const scheduleTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawScheduleTime)
      ? rawScheduleTime
      : undefined;
    const timezone = validateIanaTimezone(
      typeof req.body?.timezone === 'string' ? req.body.timezone : undefined
    );
    const enabled = req.body?.enabled !== false;
    const restoredId =
      typeof req.body?.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(req.body.id.trim())
        ? req.body.id.trim()
        : undefined;
    const restoredRunCount =
      typeof req.body?.runCount === 'number' && Number.isFinite(req.body.runCount) && req.body.runCount >= 0
        ? Math.min(1_000_000, Math.round(req.body.runCount))
        : undefined;
    const restoredLastRunAt =
      typeof req.body?.lastRunAt === 'number' && Number.isFinite(req.body.lastRunAt) && req.body.lastRunAt > 0
        ? Math.round(req.body.lastRunAt)
        : undefined;
    const restoredPreview =
      typeof req.body?.lastResultPreview === 'string' && req.body.lastResultPreview.trim()
        ? req.body.lastResultPreview.trim().slice(0, 600)
        : undefined;
    const restoredCreatedAt =
      typeof req.body?.createdAt === 'number' && Number.isFinite(req.body.createdAt) && req.body.createdAt > 0
        ? Math.round(req.body.createdAt)
        : undefined;

    if (!name || name.length > 120) {
      res.status(400).json({ error: 'Workflow name is required (max 120 characters).' });
      return;
    }
    if (!prompt || prompt.length > 4000) {
      res.status(400).json({ error: 'Workflow prompt is required (max 4,000 characters).' });
      return;
    }

    const created = storage.automations.createAutomation({
      id: restoredId,
      userId: authCheck.identity.userId,
      tenantId: authCheck.identity.tenantId,
      workspaceId: authCheck.identity.workspaceId || 'ravion_main',
      name,
      prompt,
      schedule: (['manual', 'hourly', 'daily', 'weekly'].includes(schedule)
        ? schedule
        : 'manual') as 'manual' | 'hourly' | 'daily' | 'weekly',
      scheduleTime,
      timezone,
      enabled,
      runCount: restoredRunCount,
      lastRunAt: restoredLastRunAt,
      lastResultPreview: restoredPreview,
      createdAt: restoredCreatedAt,
    });

    res.status(201).json({ automation: created });
  });

  app.patch('/api/automations/:id', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const id = String(req.params.id || '').trim();
    const patch: {
      name?: string;
      prompt?: string;
      schedule?: 'manual' | 'hourly' | 'daily' | 'weekly';
      scheduleTime?: string;
      timezone?: string;
      enabled?: boolean;
    } = {};

    if (typeof req.body?.name === 'string') patch.name = req.body.name.trim();
    if (typeof req.body?.prompt === 'string') patch.prompt = req.body.prompt.trim();
    if (typeof req.body?.schedule === 'string' && ['manual', 'hourly', 'daily', 'weekly'].includes(req.body.schedule)) {
      patch.schedule = req.body.schedule as 'manual' | 'hourly' | 'daily' | 'weekly';
    }
    if (typeof req.body?.scheduleTime === 'string') {
      const candidate = req.body.scheduleTime.trim();
      patch.scheduleTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate) ? candidate : '';
    }
    if (typeof req.body?.timezone === 'string') {
      patch.timezone = validateIanaTimezone(req.body.timezone);
    }
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;

    await resolveAutomationWorkflow(req, id, authCheck.identity);
    const updated = storage.automations.updateAutomation(id, authCheck.identity.userId, patch);
    if (!updated) {
      res.status(404).json({ error: 'Automation workflow not found.' });
      return;
    }

    res.json({ automation: updated });
  });

  app.delete('/api/automations/:id', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const id = String(req.params.id || '').trim();
    await resolveAutomationWorkflow(req, id, authCheck.identity);
    const deleted = storage.automations.deleteAutomation(id, authCheck.identity.userId);
    if (!deleted) {
      res.status(404).json({ error: 'Automation workflow not found.' });
      return;
    }

    res.json({ success: true, id });
  });

  app.post('/api/automations/:id/run', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    const id = String(req.params.id || '').trim();
    const workflow = await resolveAutomationWorkflow(req, id, authCheck.identity);
    if (!workflow) {
      res.status(404).json({
        success: false,
        error: 'Automation workflow not found in local or cloud storage. Refresh the list and try again.',
      });
      return;
    }

    automationTicker.markExecuted(workflow.id, workflow.schedule, Date.now(), workflow.timezone);
    const execution = await executeAutomationWorkflow(
      workflow,
      typeof req.body?.providerId === 'string' ? req.body.providerId : undefined
    );
    if (execution.success) {
      res.json(execution);
    } else {
      res.status(502).json(execution);
    }
  });

  // -------------------------------------------------------------------------
  // Proactive Daily Briefing Hub (User-Scoped Notes + Automations + Memory)
  // -------------------------------------------------------------------------
  app.get('/api/briefing/daily', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;

    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address to access your Daily Briefing.',
      });
      return;
    }

    const userId = authCheck.identity.userId;
    const tenantId = authCheck.identity.tenantId;
    const workspaceId = authCheck.identity.workspaceId || 'ravion_main';
    const timezone = validateIanaTimezone(
      typeof req.query.timezone === 'string' ? req.query.timezone : undefined
    );
    const nowMs = Date.now();
    const semanticBackend = getSemanticBackendConfig();

    const sanitizeBriefingText = (raw: string, maxLen = 180): string => {
      const clean = sanitizeUserFacingModelText(boundaryGuard.sanitizeOutput(String(raw || '').trim()));
      return clean.length > maxLen ? `${clean.slice(0, Math.max(0, maxLen - 3))}...` : clean;
    };

    // 1. Recent Workspace Notes (strictly owner-scoped via caller's verified bearer token)
    const notesResult = await listNotesFromFirestoreWithIdToken({
      userId,
      rawIdToken: extractSessionToken(req),
      limit: 5,
      status: 'active',
    });
    const notes =
      notesResult.ok && notesResult.data
        ? notesResult.data.slice(0, 5).map((note) => ({
            id: note.id,
            title: sanitizeBriefingText(note.title, 120),
            contentPreview: sanitizeBriefingText(note.content, 160),
            tags: note.tags.slice(0, 6),
            updatedAtMs: note.updatedAtMs || note.createdAtMs || nowMs,
          }))
        : [];
    const notesSource: 'firestore' | 'unavailable' = notesResult.ok ? 'firestore' : 'unavailable';

    // 2. Scheduled Automations due today (strictly user-scoped)
    const allAutomations = storage.automations.listAutomations(userId);
    const enabledAutomations = allAutomations.filter((wf) => wf.enabled);
    const dueToday = enabledAutomations
      .filter((wf) => wf.schedule !== 'manual')
      .map((wf) => {
        const wfTz = validateIanaTimezone(wf.timezone || timezone);
        return {
          id: wf.id,
          name: sanitizeBriefingText(wf.name, 120),
          schedule: wf.schedule,
          scheduleTime: wf.scheduleTime,
          timezone: wfTz,
          scheduleLabel: formatScheduleWindowLabel(wf.schedule, wf.scheduleTime, wfTz),
          isDueNow: isWorkflowDueForWindow({ ...wf, timezone: wfTz }, nowMs),
          runCount: wf.runCount,
          lastRunAt: wf.lastRunAt,
        };
      });

    // 3. Memory Visualizer Highlights (metadata-only, zero binary blobs, honest backend label)
    const sessions = scopedMemoryStore.listSessions(tenantId, userId, workspaceId);
    const mediaAssets = mediaAssetStore.listAssets({
      tenantId,
      workspaceId,
      userId,
      isAdmin: false,
    });
    const latestSessionPrompt = sessions[0]?.initialPrompt
      ? sanitizeBriefingText(sessions[0].initialPrompt, 140)
      : undefined;

    const stopWords = new Set([
      'about', 'after', 'again', 'being', 'could', 'doing', 'every', 'first', 'found',
      'great', 'hello', 'here', 'just', 'later', 'maybe', 'never', 'other', 'please',
      'ravion', 'right', 'should', 'since', 'still', 'thank', 'their', 'there', 'these',
      'thing', 'think', 'those', 'today', 'under', 'using', 'where', 'which', 'while',
      'would', 'write', 'your',
    ]);
    const topicCounts = new Map<string, number>();
    const bumpTopic = (rawWord: string) => {
      const key = rawWord.trim().toLowerCase();
      if (key.length < 4 || stopWords.has(key)) return;
      topicCounts.set(key, (topicCounts.get(key) || 0) + 1);
    };
    for (const note of notes) {
      for (const tag of note.tags) bumpTopic(tag);
      for (const w of `${note.title} ${note.contentPreview}`.replace(/[^a-zA-Z0-9\s_-]/g, ' ').split(/\s+/)) {
        bumpTopic(w);
      }
    }
    for (const sess of sessions.slice(0, 10)) {
      if (!sess.initialPrompt) continue;
      for (const w of sess.initialPrompt.replace(/[^a-zA-Z0-9\s_-]/g, ' ').split(/\s+/)) {
        bumpTopic(w);
      }
    }
    const topTopics = Array.from(topicCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([word]) => word);

    const summaryLines = [
      `Give me a concise executive Daily Briefing (${timezone}) based on my current workspace state:`,
      notes.length > 0
        ? `- Recent Workspace Notes (${notes.length}): ${notes.slice(0, 3).map((n) => n.title).join('; ')}`
        : '- Recent Workspace Notes: none synced yet',
      dueToday.length > 0
        ? `- Scheduled Automations due (${dueToday.length}): ${dueToday.slice(0, 3).map((a) => `${a.name} (${a.scheduleLabel})`).join('; ')}`
        : '- Scheduled Automations due: none active',
      `- Memory highlights (${semanticBackend.label}): ${sessions.length} conversation session(s), ${mediaAssets.length} media metadata item(s)${topTopics.length ? `, top topics: ${topTopics.join(', ')}` : ''}.`,
      'Highlight top 3 priorities and suggest one practical next step.',
    ];

    res.json({
      generatedAt: nowMs,
      timezone,
      notes,
      notesSource,
      notesMessage: notesResult.ok
        ? undefined
        : 'Cloud Workspace Notes sync is unavailable for this session.',
      automations: {
        totalEnabled: enabledAutomations.length,
        dueTodayCount: dueToday.length,
        dueNowCount: dueToday.filter((w) => w.isDueNow).length,
        dueToday,
      },
      memoryHighlights: {
        sessionCount: sessions.length,
        mediaMetadataCount: mediaAssets.length,
        latestSessionPrompt,
        topTopics,
        semanticBackendLabel: semanticBackend.label,
        knowledgeGraphBackendLabel: semanticBackend.label,
        semanticMode: semanticBackend.mode,
      },
      summaryPrompt: sanitizeBriefingText(summaryLines.join('\n'), 1400),
    });
  });

  // -------------------------------------------------------------------------
  // Ravion Desktop Companion — Loopback Pairing & Governed Device Control Bridge
  // -------------------------------------------------------------------------
  const resolveDesktopCaller = async (
    req: Request,
    res: Response
  ): Promise<{
    allowed: boolean;
    source: 'sidecar' | 'web';
    identity: ScopedMemoryIdentity;
    sidecarBinding: DesktopSidecarSessionBinding | null;
  }> => {
    const rawSidecarHeader = req.headers[DESKTOP_SIDECAR_TOKEN_HEADER];
    const sidecarToken = Array.isArray(rawSidecarHeader) ? rawSidecarHeader[0] : rawSidecarHeader;

    if (typeof sidecarToken === 'string' && sidecarToken.trim().length > 0) {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        res.status(403).json({
          code: 'LOOPBACK_REQUIRED',
          error: 'Desktop sidecar token calls are restricted to loopback (127.0.0.1 / ::1).',
        });
        return {
          allowed: false,
          source: 'sidecar',
          identity: {
            tenantId: 'unauthenticated',
            userId: 'unauthenticated',
            workspaceId: 'unauthenticated',
            sessionId: 'unauthenticated',
          },
          sidecarBinding: null,
        };
      }
      const binding = desktopSidecarPairing.verifySidecarToken(sidecarToken);
      if (!binding) {
        res.status(401).json({
          code: 'SIDECAR_UNAUTHORIZED',
          error: 'Invalid or expired desktop sidecar session binding.',
        });
        return {
          allowed: false,
          source: 'sidecar',
          identity: {
            tenantId: 'unauthenticated',
            userId: 'unauthenticated',
            workspaceId: 'unauthenticated',
            sessionId: 'unauthenticated',
          },
          sidecarBinding: null,
        };
      }
      return {
        allowed: true,
        source: 'sidecar',
        identity: {
          tenantId: binding.tenantId,
          userId: binding.userId,
          workspaceId: binding.workspaceId,
          sessionId: binding.sessionId,
        },
        sidecarBinding: binding,
      };
    }

    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) {
      return {
        allowed: false,
        source: 'web',
        identity: authCheck.identity,
        sidecarBinding: null,
      };
    }
    return {
      allowed: true,
      source: 'web',
      identity: authCheck.identity,
      sidecarBinding: desktopSidecarPairing.getActiveSessionForUser(authCheck.identity.userId),
    };
  };

  app.post('/api/desktop-companion/pair/init', async (req: Request, res: Response) => {
    const authCheck = await enforceBackendAuth(req, res, 'workspace:read');
    if (!authCheck.allowed) return;
    if (authCheck.user?.emailVerified === false) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before pairing the Desktop Companion.',
      });
      return;
    }

    const port = req.socket.localPort || Number(process.env.PORT) || 3000;
    const loopbackEndpoint = `http://127.0.0.1:${port}`;
    const challenge = desktopSidecarPairing.createPairingChallenge({
      userId: authCheck.identity.userId,
      tenantId: authCheck.identity.tenantId,
      workspaceId: authCheck.identity.workspaceId,
      sessionId: authCheck.identity.sessionId,
      loopbackEndpoint,
    });

    res.status(201).json({
      pairingCode: challenge.pairingCode,
      expiresAt: challenge.expiresAt,
      loopbackEndpoint: challenge.loopbackEndpoint,
      userId: authCheck.identity.userId,
      sessionId: authCheck.identity.sessionId,
    });
  });

  app.post('/api/desktop-companion/pair/complete', (req: Request, res: Response) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({
        code: 'LOOPBACK_REQUIRED',
        error: 'Sidecar pairing handshake is restricted to loopback (127.0.0.1 / ::1).',
      });
      return;
    }

    const result = desktopSidecarPairing.completePairing({
      pairingCode: typeof req.body?.pairingCode === 'string' ? req.body.pairingCode : '',
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : '',
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      runtime: typeof req.body?.runtime === 'string' ? req.body.runtime : undefined,
      capabilities: req.body?.capabilities,
    });

    if (!result.ok) {
      res.status(401).json({ code: 'PAIRING_FAILED', error: result.error });
      return;
    }

    const killState = desktopKillSwitch.getState(result.binding.userId);
    const negotiated = negotiateCapabilityMode({
      activeSidecarSession: result.binding,
      killSwitchActive: killState.active,
    });

    res.status(200).json({
      success: true,
      sidecarToken: result.sidecarToken,
      capabilityMode: negotiated.capabilityMode,
      sidecarRuntime: negotiated.sidecarRuntime,
      osInputAvailable: negotiated.osInputAvailable,
      killSwitchActive: killState.active,
      pairedDevice: desktopSidecarPairing.toPublicDeviceInfo(result.binding),
    });
  });

  app.post('/api/desktop-companion/pair/heartbeat', async (req: Request, res: Response) => {
    const rawSidecarHeader = req.headers[DESKTOP_SIDECAR_TOKEN_HEADER];
    const sidecarToken = Array.isArray(rawSidecarHeader) ? rawSidecarHeader[0] : rawSidecarHeader;

    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({
        code: 'LOOPBACK_REQUIRED',
        error: 'Sidecar heartbeat is restricted to loopback (127.0.0.1 / ::1).',
      });
      return;
    }
    if (typeof sidecarToken !== 'string' || !sidecarToken.trim()) {
      res.status(401).json({
        code: 'SIDECAR_UNAUTHORIZED',
        error: 'Missing desktop sidecar session token.',
      });
      return;
    }

    const updated = desktopSidecarPairing.updateHeartbeat(sidecarToken, {
      captureActive:
        typeof req.body?.captureActive === 'boolean' ? req.body.captureActive : undefined,
      activeAppName:
        typeof req.body?.activeAppName === 'string' ? req.body.activeAppName : undefined,
      activeWindowTitle:
        typeof req.body?.activeWindowTitle === 'string' ? req.body.activeWindowTitle : undefined,
    });
    if (!updated) {
      res.status(401).json({
        code: 'SIDECAR_UNAUTHORIZED',
        error: 'Invalid or expired desktop sidecar session binding.',
      });
      return;
    }

    const killState = desktopKillSwitch.getState(updated.userId);
    if (killState.active && updated.captureActive) {
      updated.captureActive = false;
    }
    const pendingCount = storage.desktopActions.countPendingByUser(updated.userId);

    res.json({
      ok: true,
      capabilityMode: 'sidecar_live',
      killSwitchActive: killState.active,
      captureAllowed: !killState.active,
      pendingActionCount: pendingCount,
      pairedDevice: desktopSidecarPairing.toPublicDeviceInfo(updated),
    });
  });

  app.post('/api/desktop-companion/pair/disconnect', async (req: Request, res: Response) => {
    const caller = await resolveDesktopCaller(req, res);
    if (!caller.allowed) return;

    const rawSidecarHeader = req.headers[DESKTOP_SIDECAR_TOKEN_HEADER];
    const sidecarToken = Array.isArray(rawSidecarHeader) ? rawSidecarHeader[0] : rawSidecarHeader;
    if (typeof sidecarToken === 'string' && sidecarToken.trim()) {
      desktopSidecarPairing.disconnectByToken(sidecarToken);
    } else {
      desktopSidecarPairing.disconnectByUser(caller.identity.userId);
    }

    res.json({
      disconnected: true,
      capabilityMode: 'browser_sandbox',
      sidecarConnected: false,
      captureActive: false,
    });
  });

  app.get('/api/desktop-companion/status', async (req: Request, res: Response) => {
    const caller = await resolveDesktopCaller(req, res);
    if (!caller.allowed) return;

    const killState = desktopKillSwitch.getState(caller.identity.userId);
    const cfConfigured = Boolean(getCloudflareWorkersAiCredentials());
    const negotiated = negotiateCapabilityMode({
      activeSidecarSession: caller.sidecarBinding,
      killSwitchActive: killState.active,
    });
    const pendingActionCount = storage.desktopActions.countPendingByUser(caller.identity.userId);
    const pairedDevice = desktopSidecarPairing.toPublicDeviceInfo(caller.sidecarBinding);

    res.json({
      sidecarRuntime: negotiated.sidecarRuntime,
      capabilityMode: negotiated.capabilityMode,
      sidecarConnected: Boolean(caller.sidecarBinding),
      osInputAvailable: negotiated.osInputAvailable,
      captureSupportedInBrowser: true,
      captureActive: Boolean(caller.sidecarBinding?.captureActive && !killState.active),
      activeAppName: caller.sidecarBinding?.activeAppName,
      activeWindowTitle: caller.sidecarBinding?.activeWindowTitle,
      pairedDevice,
      pendingActionCount,
      killSwitchActive: killState.active,
      killSwitchHotkey: DESKTOP_KILL_SWITCH_HOTKEY,
      lastAbortAt: killState.lastTriggeredAt,
      cloudKeysReady: {
        cloudIntelligence: geminiProviderAdapter.isConfigured(),
        highSpeedImages: cfConfigured,
        mapsPlatform: false,
      },
      notice: caller.sidecarBinding
        ? `Paired with ${caller.sidecarBinding.deviceName} over loopback (${negotiated.capabilityMode}). High-risk actions still pause for approval.`
        : 'Browser tabs on ravion.ai.studio are sandboxed from OS input. Pair the standalone Ravion Desktop Companion over loopback for sidecar_live execution; actions preview safely as SIMULATED in browser mode.',
    });
  });

  app.post('/api/desktop-companion/actions', async (req: Request, res: Response) => {
    const caller = await resolveDesktopCaller(req, res);
    if (!caller.allowed) return;

    const rawType = req.body?.actionType;
    if (!isValidDesktopActionType(rawType)) {
      res.status(400).json({ error: 'Invalid or unsupported desktop actionType.' });
      return;
    }

    const targetSummary =
      typeof req.body?.targetSummary === 'string' ? req.body.targetSummary.trim() : '';
    if (!targetSummary) {
      res.status(400).json({ error: 'targetSummary is required.' });
      return;
    }

    // Never trust a client claim of sidecar execution without a verified loopback pairing session
    const killState = desktopKillSwitch.getState(caller.identity.userId);
    const negotiated = negotiateCapabilityMode({
      activeSidecarSession: caller.sidecarBinding,
      killSwitchActive: killState.active,
    });
    const sidecarRuntime: DesktopSidecarRuntime = negotiated.sidecarRuntime;

    const record = planDesktopActionRecord({
      userId: caller.identity.userId,
      tenantId: caller.identity.tenantId,
      workspaceId: caller.identity.workspaceId,
      killSwitchActive: killState.active,
      intent: {
        actionType: rawType,
        targetSummary,
        appName:
          typeof req.body?.appName === 'string'
            ? req.body.appName
            : caller.sidecarBinding?.activeAppName,
        windowTitle:
          typeof req.body?.windowTitle === 'string'
            ? req.body.windowTitle
            : caller.sidecarBinding?.activeWindowTitle,
        payloadSummary:
          typeof req.body?.payloadSummary === 'string' ? req.body.payloadSummary : undefined,
        sessionId:
          typeof req.body?.sessionId === 'string'
            ? req.body.sessionId
            : caller.identity.sessionId,
        sidecarRuntime,
        capabilityMode: negotiated.capabilityMode,
      },
    });

    const saved = storage.desktopActions.record(record);
    res.status(record.killSwitchTriggered ? 423 : record.requiresApproval ? 202 : 200).json({
      success: !record.killSwitchTriggered,
      capabilityMode: negotiated.capabilityMode,
      action: saved,
    });
  });

  app.post(
    '/api/desktop-companion/actions/:actionId/decide',
    async (req: Request, res: Response) => {
      const caller = await resolveDesktopCaller(req, res);
      if (!caller.allowed) return;

      const actionId = String(req.params.actionId || '').trim();
      const decision =
        req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'deny' ? 'deny' : null;
      if (!actionId || !decision) {
        res.status(400).json({ error: 'actionId and decision ("approve" | "deny") are required.' });
        return;
      }

      const existing = storage.desktopActions.getById(actionId, caller.identity.userId);
      if (!existing) {
        res.status(404).json({ error: 'Desktop action record not found.' });
        return;
      }
      if (existing.approvalStatus !== 'PENDING_APPROVAL') {
        res.status(409).json({ error: `Action is already finalized (${existing.approvalStatus}).` });
        return;
      }

      const killState = desktopKillSwitch.getState(caller.identity.userId);
      const negotiated = negotiateCapabilityMode({
        activeSidecarSession: caller.sidecarBinding,
        killSwitchActive: killState.active,
      });

      const nextApprovalStatus =
        killState.active && decision === 'approve'
          ? 'KILLED'
          : decision === 'approve'
          ? 'APPROVED'
          : 'DENIED';
      const nextBadge = resolveDesktopExecutionBadge({
        killSwitchActive: killState.active,
        approvalStatus: nextApprovalStatus,
        sidecarRuntime: negotiated.sidecarRuntime,
      });

      const updated = storage.desktopActions.updateDecision({
        id: actionId,
        userId: caller.identity.userId,
        approvalStatus: nextApprovalStatus,
        executionBadge: nextBadge,
        decisionNote:
          killState.active && decision === 'approve'
            ? 'Blocked because instant kill switch is active.'
            : decision === 'approve'
            ? negotiated.capabilityMode === 'sidecar_live'
              ? 'Approved by operator for verified loopback sidecar execution.'
              : 'Approved by operator (executed as SIMULATED in browser sandbox).'
            : 'Denied by operator.',
      });

      res.status(killState.active && decision === 'approve' ? 423 : 200).json({
        success: nextApprovalStatus === 'APPROVED',
        capabilityMode: negotiated.capabilityMode,
        action: updated,
      });
    }
  );

  app.post('/api/desktop-companion/kill-switch', async (req: Request, res: Response) => {
    const caller = await resolveDesktopCaller(req, res);
    if (!caller.allowed) return;

    const shouldActivate = req.body?.active !== false;
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : 'Operator triggered instant abort (Double-Esc).';

    if (shouldActivate) {
      const next = desktopKillSwitch.trigger(caller.identity.userId, reason);
      desktopSidecarPairing.clearCaptureStateForUser(caller.identity.userId);
      const cancelledCount = storage.desktopActions.cancelPendingByUser(
        caller.identity.userId,
        reason
      );
      const auditEntry = planDesktopActionRecord({
        userId: caller.identity.userId,
        tenantId: caller.identity.tenantId,
        workspaceId: caller.identity.workspaceId,
        killSwitchActive: true,
        intent: {
          actionType: 'read_screen',
          targetSummary: `Kill Switch Triggered: ${reason} (${cancelledCount} queued cancelled)`,
          sidecarRuntime: caller.sidecarBinding?.runtime || 'browser_sandbox',
        },
      });
      storage.desktopActions.record(auditEntry);
      res.json({
        active: next.active,
        lastTriggeredAt: next.lastTriggeredAt,
        reason: next.lastReason,
        cancelledCount,
        badge: 'BLOCKED',
      });
    } else {
      const next = desktopKillSwitch.reset(caller.identity.userId);
      res.json({
        active: next.active,
        lastTriggeredAt: next.lastTriggeredAt,
      });
    }
  });

  app.get('/api/desktop-companion/audit', async (req: Request, res: Response) => {
    const caller = await resolveDesktopCaller(req, res);
    if (!caller.allowed) return;

    const limit = Number(req.query?.limit || 40);
    const logs = storage.desktopActions.listByUser(caller.identity.userId, limit);
    res.json({ logs });
  });

  // 11. Privacy & Account Data Controls (Export JSON, Clear Chat History, Delete Account Data)
  app.get('/api/privacy/export', authRateLimiter, async (req: Request, res: Response) => {
    try {
      const authCheck = await enforceBackendAuth(req, res, 'memory:read');
      if (!authCheck.allowed) return;

      if (authCheck.user?.emailVerified === false) {
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Please verify your email address before exporting your account data.',
        });
        return;
      }

      const payload = storage.exportUserData(
        authCheck.identity.tenantId,
        authCheck.identity.userId
      );
      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ravion-data-export-${dateStamp}.json"`
      );
      res.status(200).json(payload);
    } catch {
      res.status(500).json({
        code: 'PRIVACY_EXPORT_FAILED',
        error: 'Unable to export account data right now. Please try again.',
      });
    }
  });

  app.post('/api/privacy/clear-history', authRateLimiter, async (req: Request, res: Response) => {
    try {
      const authCheck = await enforceBackendAuth(req, res, 'memory:write');
      if (!authCheck.allowed) return;

      if (authCheck.user?.emailVerified === false) {
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Please verify your email address before clearing your chat history.',
        });
        return;
      }

      const outcome = storage.clearUserChatHistory(
        authCheck.identity.tenantId,
        authCheck.identity.userId
      );
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json({
        success: true,
        ...outcome,
      });
    } catch {
      res.status(500).json({
        code: 'PRIVACY_CLEAR_HISTORY_FAILED',
        error: 'Unable to clear chat history right now. Please try again.',
      });
    }
  });

  app.delete('/api/privacy/account-data', authRateLimiter, async (req: Request, res: Response) => {
    try {
      const authCheck = await enforceBackendAuth(req, res, 'memory:write');
      if (!authCheck.allowed) return;

      if (authCheck.user?.emailVerified === false) {
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Please verify your email address before deleting your account data.',
        });
        return;
      }

      const confirmation =
        typeof req.body?.confirm === 'string' ? req.body.confirm.trim().toUpperCase() : '';
      if (confirmation !== 'DELETE MY ACCOUNT DATA') {
        res.status(400).json({
          code: 'CONFIRMATION_REQUIRED',
          error: 'Type "DELETE MY ACCOUNT DATA" to confirm permanent account data deletion.',
        });
        return;
      }

      const pairingRevoked = desktopSidecarPairing.disconnectByUser(authCheck.identity.userId);
      desktopKillSwitch.reset(authCheck.identity.userId);
      const deleted = storage.deleteUserAccountData(
        authCheck.identity.tenantId,
        authCheck.identity.userId
      );

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.clearCookie('ravion_session', { path: '/' });
      res.status(200).json({
        success: true,
        pairingRevoked,
        deleted,
      });
    } catch {
      res.status(500).json({
        code: 'PRIVACY_DELETE_FAILED',
        error: 'Unable to delete account data right now. Please try again.',
      });
    }
  });

  return app;
}

export const createRevionApp = createRavionApp;
export { attachVoiceLiveWebSocket };

async function bootstrap() {
  const app = createRavionApp();

  // Start lightweight schedule ticker for active recurring automations while server is running
  const ticker = app.locals.automationTicker as AutomationScheduleTicker | undefined;
  ticker?.start();
  const stopTicker = () => ticker?.stop();
  process.once('SIGTERM', stopTicker);
  process.once('SIGINT', stopTicker);

  // 10. Mount Vite in Dev or Serve Static Assets in Prod
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(path.join(__dirname, 'dist'), {
        dotfiles: 'ignore',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachVoiceLiveWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[RAVION Platform Server] Running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.VITEST !== 'true') {
  bootstrap().catch((err) => {
    console.error('[RAVION Server Fatal Error]', err);
    process.exit(1);
  });
}
