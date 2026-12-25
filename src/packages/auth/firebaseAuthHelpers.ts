/**
 * RAVION Unified Firebase Auth Helpers, Role Resolver & Error Mapper
 *
 * Shared pure logic for:
 * - Username normalization & validation (matching Firestore `isValidUsernameId`)
 * - Server-enforced role hierarchy (`master` for founder hraj554400@gmail.com only,
 *   plus `developer` and `user`, never self-escalatable by clients)
 * - User-friendly inline mapping for Firebase Auth error codes
 */

export const FOUNDER_MASTER_EMAIL = 'hraj554400@gmail.com';
export const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/;

export type RavionAccountRole = 'master' | 'developer' | 'user';

export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function validateUsername(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeUsername(raw);
  if (normalized.length < 3) {
    return {
      valid: false,
      normalized,
      error: 'Username must be at least 3 characters.',
    };
  }
  if (normalized.length > 32) {
    return {
      valid: false,
      normalized,
      error: 'Username must be 32 characters or fewer.',
    };
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Username can only contain lowercase letters, numbers, underscores, and hyphens.',
    };
  }
  return { valid: true, normalized };
}

export function isEmailIdentifier(identifier: string): boolean {
  return String(identifier || '').trim().includes('@');
}

export function resolveRavionRoleFromClaims(input: {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  customRole?: string | null;
  developerEmails?: string[];
  developerUids?: string[];
}): {
  ravionRole: RavionAccountRole;
  rbacRole: 'admin' | 'operator' | 'researcher';
} {
  const normalizedEmail = String(input.email || '').trim().toLowerCase();
  const uid = String(input.uid || '').trim();
  const isVerified = Boolean(input.emailVerified);

  // Founder master account requires a verified founder email — never spoofable via unverified email or client fields
  if (isVerified && normalizedEmail === FOUNDER_MASTER_EMAIL) {
    return { ravionRole: 'master', rbacRole: 'admin' };
  }

  const normalizedCustomRole = String(input.customRole || '').trim().toLowerCase();
  const devEmails = (input.developerEmails || []).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const devUids = (input.developerUids || []).map((id) => id.trim()).filter(Boolean);

  if (
    isVerified &&
    (normalizedCustomRole === 'developer' ||
      (normalizedEmail && devEmails.includes(normalizedEmail)) ||
      (uid && devUids.includes(uid)))
  ) {
    return { ravionRole: 'developer', rbacRole: 'operator' };
  }

  return { ravionRole: 'user', rbacRole: 'operator' };
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : '';

  if (code === 'USERNAME_TAKEN' || message.includes('USERNAME_TAKEN')) {
    return 'That username is already taken. Please choose a different username.';
  }
  if (code === 'USERNAME_NOT_FOUND' || message.includes('USERNAME_NOT_FOUND')) {
    return 'No RAVION account found for that username. Check your spelling or sign in with your email address.';
  }

  switch (code) {
    case 'auth/invalid-credential':
      return 'Invalid email, username, or password. Please check your credentials and try again.';
    case 'auth/user-not-found':
      return 'No RAVION account found for that email address. Please sign up first or check your email.';
    case 'auth/wrong-password':
      return 'Incorrect password. Please try again or use "Forgot password?" to reset it.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in or reset your password.';
    case 'auth/too-many-requests':
      return 'Too many authentication attempts. Please wait a few minutes before trying again.';
    case 'auth/network-request-failed':
      return 'Network error while reaching Firebase Authentication. Check your internet connection and retry.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Please choose a stronger password with at least 8 characters.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support for assistance.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console. Enable Email/Password under Authentication -> Sign-in method, or use Continue with Google.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/requires-recent-login':
      return 'For security, please sign in again to complete this action.';
    default: {
      if (message.includes('auth/invalid-credential')) {
        return 'Invalid email, username, or password. Please check your credentials and try again.';
      }
      if (message.includes('auth/user-not-found')) {
        return 'No RAVION account found for that email address. Please sign up first or check your email.';
      }
      if (message.includes('auth/wrong-password')) {
        return 'Incorrect password. Please try again or use "Forgot password?" to reset it.';
      }
      if (message.includes('auth/email-already-in-use')) {
        return 'An account with this email address already exists. Please sign in or reset your password.';
      }
      if (message.includes('auth/too-many-requests')) {
        return 'Too many authentication attempts. Please wait a few minutes before trying again.';
      }
      if (message.includes('auth/network-request-failed')) {
        return 'Network error while reaching Firebase Authentication. Check your internet connection and retry.';
      }
      if (message.includes('auth/operation-not-allowed')) {
        return 'Email/Password sign-in is not yet enabled in Firebase Console. Enable Email/Password under Authentication -> Sign-in method, or use Continue with Google.';
      }
      return message || 'Authentication failed. Please try again.';
    }
  }
}
