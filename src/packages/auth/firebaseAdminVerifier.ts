/**
 * RAVION Server-Side Firebase ID Token Verifier
 *
 * Strictly follows Firebase Admin SDK stateless verification rules:
 * - Initializes `firebase-admin/app` once with ONLY `{ projectId }` from `firebase-applet-config.json`.
 * - Verifies Firebase ID tokens via `getAuth(app).verifyIdToken(token)` (requires NO IAM roles,
 *   works identically on Starter Tier and standard Google Cloud projects, and scales statelessly
 *   across 1,000+ concurrent Cloud Run instances).
 * - Enforces `decoded.email_verified === true` (rejecting unverified callers with HTTP 403).
 * - Preserves server-enforced role hierarchy (`master` for verified founder `hraj554400@gmail.com`
 *   only, plus server-configured `developer` and default `user`), blocking client self-escalation.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp, App as FirebaseAdminApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { UserProfile, UserSession } from './types.ts';
import {
  RavionAccountRole,
  resolveRavionRoleFromClaims,
} from './firebaseAuthHelpers.ts';
import { getServerConfig } from '../../server/config.ts';

export interface DecodedFirebaseIdentity {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp?: number;
  iat?: number;
  aud?: string;
  role?: string;
  ravionRole?: string;
}

export type FirebaseTokenVerifierFn = (
  rawIdToken: string
) => Promise<DecodedFirebaseIdentity>;

export interface FirebaseTokenVerificationResult {
  valid: boolean;
  statusCode: number;
  code?: 'UNAUTHORIZED' | 'EMAIL_NOT_VERIFIED' | 'FORBIDDEN';
  error?: string;
  user?: UserProfile;
  session?: UserSession;
  ravionRole?: RavionAccountRole;
  claims?: DecodedFirebaseIdentity;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedProjectId: string | null = null;
let cachedAdminApp: FirebaseAdminApp | null = null;
let customTestVerifier: FirebaseTokenVerifierFn | null = null;

function loadConfiguredFirebaseProjectId(): string | null {
  if (cachedProjectId !== null) return cachedProjectId || null;

  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '../../../firebase-applet-config.json'),
  ];

  for (const configPath of candidates) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        projectId?: string;
      };
      const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
      if (projectId && projectId !== 'remixed-project-id') {
        cachedProjectId = projectId;
        return projectId;
      }
    } catch {
      // Try next candidate
    }
  }

  cachedProjectId = '';
  return null;
}

function getFirebaseAdminApp(): FirebaseAdminApp | null {
  if (cachedAdminApp) return cachedAdminApp;
  const projectId = loadConfiguredFirebaseProjectId();
  if (!projectId) return null;

  cachedAdminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return cachedAdminApp;
}

/**
 * Checks whether a raw Bearer/cookie token has the three-segment JWT shape
 * used by Firebase ID tokens (versus RAVION's opaque `rvn_srv_*` local test tokens).
 */
export function isLikelyJwtToken(rawToken?: string): boolean {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const clean = rawToken.replace(/^Bearer\s+/i, '').trim();
  if (clean.length < 40 || clean.startsWith('rvn_srv_') || clean.startsWith('sovereign_mem_')) {
    return false;
  }
  const parts = clean.split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0 && /^[A-Za-z0-9_-]+$/.test(p));
}

/**
 * Allows deterministic unit/integration tests to inject a stubbed Firebase ID token verifier
 * without hitting Google's public key endpoints.
 */
export function setCustomFirebaseTokenVerifier(
  verifier: FirebaseTokenVerifierFn | null
): void {
  customTestVerifier = verifier;
}

function getConfiguredDeveloperLists(): {
  developerEmails: string[];
  developerUids: string[];
} {
  const config = getServerConfig();
  const developerEmails = config.developerEmails
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const developerUids = config.developerUids
    .map((id) => id.trim())
    .filter(Boolean);
  return { developerEmails, developerUids };
}

export async function verifyFirebaseIdToken(
  rawToken: string
): Promise<FirebaseTokenVerificationResult> {
  const cleanToken = String(rawToken || '').replace(/^Bearer\s+/i, '').trim();
  if (!cleanToken) {
    return {
      valid: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Missing authentication token.',
    };
  }

  let decoded: DecodedFirebaseIdentity;
  try {
    if (customTestVerifier) {
      decoded = await customTestVerifier(cleanToken);
    } else {
      const adminApp = getFirebaseAdminApp();
      if (!adminApp) {
        return {
          valid: false,
          statusCode: 503,
          code: 'UNAUTHORIZED',
          error: 'Firebase Authentication is not configured on the server.',
        };
      }
      // Single-argument verifyIdToken(token) verifies signature, expiry, issuer, and audience
      // via Google's public certs with zero IAM requirements (works on Starter Tier & Cloud Run).
      const verified = await getAuth(adminApp).verifyIdToken(cleanToken);
      decoded = {
        uid: verified.uid,
        email: verified.email,
        email_verified: verified.email_verified,
        name: typeof verified.name === 'string' ? verified.name : undefined,
        picture: typeof verified.picture === 'string' ? verified.picture : undefined,
        exp: verified.exp,
        iat: verified.iat,
        aud: verified.aud,
        role: typeof verified.role === 'string' ? verified.role : undefined,
        ravionRole: typeof verified.ravionRole === 'string' ? verified.ravionRole : undefined,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isExpired =
      msg.toLowerCase().includes('expired') || msg.includes('auth/id-token-expired');
    return {
      valid: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: isExpired
        ? 'Your session has expired. Please sign in again.'
        : 'Invalid or expired authentication token.',
    };
  }

  if (!decoded?.uid || typeof decoded.uid !== 'string') {
    return {
      valid: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Invalid authentication token payload.',
    };
  }

  // Strictly block unverified email accounts from Dashboard, APIs, and /api/voice/live
  if (decoded.email_verified !== true) {
    return {
      valid: false,
      statusCode: 403,
      code: 'EMAIL_NOT_VERIFIED',
      error:
        'Please verify your email address before accessing RAVION. Check your inbox for the verification link.',
      claims: decoded,
    };
  }

  const { developerEmails, developerUids } = getConfiguredDeveloperLists();
  const { ravionRole, rbacRole } = resolveRavionRoleFromClaims({
    uid: decoded.uid,
    email: decoded.email,
    emailVerified: decoded.email_verified,
    customRole: decoded.ravionRole || decoded.role || null,
    developerEmails,
    developerUids,
  });

  const email = (decoded.email || `${decoded.uid}@users.ravion.ai`).trim().toLowerCase();
  const fallbackHandle = email
    .split('@')[0]
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 32) || `user_${decoded.uid.slice(0, 8)}`;
  const displayName = (decoded.name || fallbackHandle || 'RAVION User').trim().slice(0, 80);
  const now = Date.now();
  const expiresAt =
    typeof decoded.exp === 'number' && Number.isFinite(decoded.exp)
      ? decoded.exp * 1000
      : now + 60 * 60 * 1000;

  const userProfile: UserProfile = {
    id: decoded.uid,
    username: fallbackHandle,
    email,
    displayName,
    createdAt: typeof decoded.iat === 'number' ? decoded.iat * 1000 : now,
    lastLoginAt: now,
    role: rbacRole,
    ravionRole,
    emailVerified: true,
    companionPreferences: {
      companionName: 'RIVO',
      persona: 'male',
      archetype: 'analytical_sentinel',
      reducedMotion: false,
      soundEffects: true,
      communicationStyle: 'balanced',
      audioFeedback: true,
    },
    onboardingCompleted: true,
    hasCompletedOnboarding: true,
  };

  const session: UserSession = {
    user: userProfile,
    token: cleanToken,
    expiresAt,
    mode: 'firebase_auth',
  };

  return {
    valid: true,
    statusCode: 200,
    user: userProfile,
    session,
    ravionRole,
    claims: decoded,
  };
}
