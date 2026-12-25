/**
 * RAVION Firestore Cloud Sync Service
 *
 * All payload constraints and patterns are synchronized verbatim with `firebase-blueprint.json`
 * and `firestore.rules` (Validation Synchronicity):
 * - Atomic unique username handle registry (`/usernames/{usernameNormalized}`) via `runTransaction`
 * - Verified per-user profile, settings & active persona (`/users/{uid}`) — never writing client `role`
 * - Split PII isolation (`/users/{uid}/private/info`)
 * - Durable per-user conversation threads & turns (`/users/{uid}/conversations/{sessionId}/turns/{turnId}`)
 * - User-saved Google Maps pins (`/users/{uid}/savedPlaces/{placeDocId}`)
 * - Cloud-synced workspace notes (`/users/{uid}/notes/{noteId}`)
 * - Every read/write wraps errors through `handleFirestoreError`.
 */
import {
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, isFirestoreOfflineError, OperationType } from '../firebase.ts';
import { validateUsername } from '../packages/auth/firebaseAuthHelpers.ts';
import { VionArchetype } from '../packages/auth/types.ts';

// Blueprint validation constants (verbatim from firebase-blueprint.json)
export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX_LENGTH: 128,
  USERNAME_MIN: 3,
  USERNAME_MAX: 32,
  USERNAME_PATTERN: /^[a-z0-9_-]{3,32}$/,
  DISPLAY_NAME_MAX: 80,
  COMPANION_NAME_MAX: 40,
  LOCATION_LABEL_MAX: 120,
  EMAIL_MAX: 254,
  PHOTO_URL_MAX: 500,
  PLACE_ID_MAX: 256,
  PLACE_LABEL_MAX: 120,
  PLACE_NOTES_MAX: 300,
  NOTE_TITLE_MAX: 120,
  NOTE_CONTENT_MAX: 2000,
  NOTE_MAX_TAGS: 8,
  NOTE_TAG_MAX_LEN: 32,
  THREAD_TITLE_MAX: 120,
  THREAD_PREVIEW_MAX: 300,
  TURN_CONTENT_MAX: 12000,
  PROVIDER_ID_MAX: 40,
  MODEL_MAX: 80,
  AUTOMATION_NAME_MAX: 120,
  AUTOMATION_PROMPT_MAX: 4000,
  AUTOMATION_PREVIEW_MAX: 600,
  MEDIA_TITLE_MAX: 160,
  MEDIA_PROVIDER_MAX: 60,
  MEDIA_MODEL_MAX: 120,
  MEDIA_MIME_MAX: 80,
  MEDIA_ASPECT_MAX: 24,
  MEDIA_EXTERNAL_URL_MAX: 1000,
  MEDIA_PROMPT_SUMMARY_MAX: 400,
  MEDIA_FALLBACK_LABEL_MAX: 80,
} as const;

export type SyncedPersona = 'male' | 'female';
export type SyncedProvider = 'ollama' | 'gemini' | 'mock_simulated';
export type SyncedCommunicationStyle = 'concise' | 'balanced' | 'comprehensive';
export type SyncedThemeAccent = 'cyan_tactical' | 'violet_noir' | 'emerald_pulse';
export type SyncedUiDensity = 'standard' | 'compact';
export type SyncedAutomationSchedule = 'manual' | 'hourly' | 'daily' | 'weekly';
export type SyncedMediaType = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'MUSIC' | 'TRANSCRIPT';
export type SyncedMediaStatus = 'DRAFT' | 'PROCESSING' | 'READY' | 'FAILED' | 'ARCHIVED';

export interface CloudUserProfile {
  uid: string;
  username?: string;
  displayName: string;
  persona: SyncedPersona;
  companionName: string;
  archetype?: VionArchetype;
  preferredProvider: SyncedProvider;
  communicationStyle?: SyncedCommunicationStyle;
  reducedMotion?: boolean;
  soundEffects?: boolean;
  audioFeedback?: boolean;
  hasCompletedOnboarding?: boolean;
  locationLabel?: string;
  themeAccent?: SyncedThemeAccent;
  uiDensity?: SyncedUiDensity;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CloudSavedPlace {
  id: string;
  uid: string;
  placeId: string;
  label: string;
  lat: number;
  lng: number;
  notes?: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CloudSyncedNote {
  id: string;
  uid: string;
  title: string;
  content: string;
  status: 'active' | 'archived';
  tags: string[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CloudConversationThread {
  id: string;
  uid: string;
  sessionId: string;
  title: string;
  persona: SyncedPersona;
  companionName: string;
  turnCount: number;
  lastMessagePreview?: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CloudConversationTurn {
  id: string;
  uid: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  providerId?: string;
  model?: string;
  createdAt?: Timestamp | unknown;
}

export interface CloudAutomationWorkflow {
  id: string;
  uid: string;
  automationId: string;
  name: string;
  prompt: string;
  schedule: SyncedAutomationSchedule;
  enabled: boolean;
  runCount: number;
  lastRunAtMs?: number;
  lastResultPreview?: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CloudMediaAssetMetadata {
  id: string;
  uid: string;
  assetId: string;
  type: SyncedMediaType;
  title: string;
  providerId: string;
  modelOrService: string;
  status: SyncedMediaStatus;
  mimeType?: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  externalUrl?: string;
  promptSummary?: string;
  fallbackLabel?: string;
  hasLocalInlinePayload?: boolean;
  createdAtMs?: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

const VALID_ARCHETYPES: ReadonlySet<string> = new Set([
  'analytical_sentinel',
  'creative_synthesizer',
  'tactful_copilot',
  'autonomous_guardian',
]);

const VALID_THEME_ACCENTS: ReadonlySet<string> = new Set([
  'cyan_tactical',
  'violet_noir',
  'emerald_pulse',
]);

const VALID_UI_DENSITIES: ReadonlySet<string> = new Set(['standard', 'compact']);

const VALID_AUTOMATION_SCHEDULES: ReadonlySet<string> = new Set([
  'manual',
  'hourly',
  'daily',
  'weekly',
]);

const VALID_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'MUSIC',
  'TRANSCRIPT',
]);

const VALID_MEDIA_STATUSES: ReadonlySet<string> = new Set([
  'DRAFT',
  'PROCESSING',
  'READY',
  'FAILED',
  'ARCHIVED',
]);

function clampString(value: string, maxLen: number, fallback = ''): string {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

export function sanitizeDocumentId(raw: string, fallbackPrefix = 'item'): string {
  const normalized = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.ID_MAX_LENGTH);
  if (normalized && BLUEPRINT_LIMITS.ID_PATTERN.test(normalized)) {
    return normalized;
  }
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sanitizeNoteTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of tags || []) {
    const trimmed = clampString(tag, BLUEPRINT_LIMITS.NOTE_TAG_MAX_LEN);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= BLUEPRINT_LIMITS.NOTE_MAX_TAGS) break;
  }
  return cleaned;
}

/**
 * Checks whether a lowercase normalized username handle is currently unclaimed.
 */
export async function checkUsernameAvailable(rawUsername: string): Promise<{
  available: boolean;
  normalized: string;
  error?: string;
}> {
  const validation = validateUsername(rawUsername);
  if (!validation.valid) {
    return {
      available: false,
      normalized: validation.normalized,
      error: validation.error,
    };
  }

  const handlePath = `usernames/${validation.normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', validation.normalized));
    if (snap.exists()) {
      return {
        available: false,
        normalized: validation.normalized,
        error: 'That username is already taken. Please choose a different username.',
      };
    }
    return { available: true, normalized: validation.normalized };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, handlePath);
  }
}

/**
 * Resolves a username handle (`usernames/{usernameNormalized}`) to its registered email
 * so users can sign in or reset passwords using either Username or Email.
 */
export async function lookupEmailByUsername(rawUsername: string): Promise<string | null> {
  const validation = validateUsername(rawUsername);
  if (!validation.valid) return null;

  const handlePath = `usernames/${validation.normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', validation.normalized));
    if (!snap.exists()) return null;
    const data = snap.data() as { email?: unknown };
    return typeof data?.email === 'string' && data.email.includes('@')
      ? data.email.trim().toLowerCase()
      : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, handlePath);
  }
}

/**
 * Atomically claims `usernames/{usernameNormalized}` -> `{ uid, email, createdAt }` inside
 * a Firestore transaction during sign-up so two concurrent users can never claim the same handle.
 */
export async function claimUsernameTransaction(
  firebaseUser: User,
  rawUsername: string
): Promise<string> {
  const validation = validateUsername(rawUsername);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid username.');
  }
  const email = clampString(
    (firebaseUser.email || '').toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX
  );
  if (!email || !email.includes('@')) {
    throw new Error('A valid account email is required to claim a username.');
  }

  const normalized = validation.normalized;
  const handlePath = `usernames/${normalized}`;
  const handleRef = doc(db, 'usernames', normalized);

  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(handleRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as { uid?: string };
        if (existingData.uid !== firebaseUser.uid) {
          const takenErr = new Error('USERNAME_TAKEN');
          (takenErr as Error & { code?: string }).code = 'USERNAME_TAKEN';
          throw takenErr;
        }
        return;
      }

      tx.set(handleRef, {
        uid: firebaseUser.uid,
        email,
        createdAt: serverTimestamp(),
      });
    });
    return normalized;
  } catch (error) {
    if (error instanceof Error && error.message === 'USERNAME_TAKEN') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, handlePath);
  }
}

/**
 * Ensures `/users/{uid}` and PII-isolated `/users/{uid}/private/info` exist for a verified Firebase user.
 * Skips redundant writes when existing profile is already present.
 */
export async function ensureCloudUserProfile(
  firebaseUser: User,
  defaults: {
    username?: string;
    persona: SyncedPersona;
    companionName: string;
    preferredProvider: SyncedProvider;
    locationLabel?: string | null;
    archetype?: VionArchetype;
    hasCompletedOnboarding?: boolean;
  }
): Promise<CloudUserProfile | null> {
  const uid = firebaseUser.uid;
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return null;

  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'info');

  const buildLocalFallbackProfile = (): CloudUserProfile => {
    const fallbackDisplayName = clampString(
      firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'RAVION Operator',
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
      'RAVION Operator'
    );
    const fallbackCompanionName = clampString(
      defaults.companionName || (defaults.persona === 'male' ? 'RIVO' : 'RIVA'),
      BLUEPRINT_LIMITS.COMPANION_NAME_MAX,
      defaults.persona === 'male' ? 'RIVO' : 'RIVA'
    );
    const uCheck = defaults.username ? validateUsername(defaults.username) : null;
    return {
      uid,
      username: uCheck?.valid ? uCheck.normalized : undefined,
      displayName: fallbackDisplayName,
      persona: defaults.persona === 'female' ? 'female' : 'male',
      companionName: fallbackCompanionName,
      archetype:
        defaults.archetype && VALID_ARCHETYPES.has(defaults.archetype)
          ? defaults.archetype
          : undefined,
      preferredProvider:
        defaults.preferredProvider === 'ollama' || defaults.preferredProvider === 'gemini'
          ? defaults.preferredProvider
          : 'mock_simulated',
      hasCompletedOnboarding: Boolean(defaults.hasCompletedOnboarding ?? false),
      locationLabel: defaults.locationLabel
        ? clampString(defaults.locationLabel, BLUEPRINT_LIMITS.LOCATION_LABEL_MAX)
        : undefined,
    };
  };

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      try {
        await enableNetwork(db).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 1000));
        existingSnap = await getDoc(userRef);
      } catch (retryError) {
        if (isFirestoreOfflineError(retryError)) {
          return buildLocalFallbackProfile();
        }
        handleFirestoreError(retryError, OperationType.GET, userPath);
      }
    } else {
      handleFirestoreError(error, OperationType.GET, userPath);
    }
  }

  if (existingSnap.exists()) {
    return existingSnap.data() as CloudUserProfile;
  }

  const displayName = clampString(
    firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'RAVION Operator',
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
    'RAVION Operator'
  );
  const companionName = clampString(
    defaults.companionName || (defaults.persona === 'male' ? 'RIVO' : 'RIVA'),
    BLUEPRINT_LIMITS.COMPANION_NAME_MAX,
    defaults.persona === 'male' ? 'RIVO' : 'RIVA'
  );
  const locationLabel = defaults.locationLabel
    ? clampString(defaults.locationLabel, BLUEPRINT_LIMITS.LOCATION_LABEL_MAX)
    : undefined;

  const profilePayload: Record<string, unknown> = {
    uid,
    displayName,
    persona: defaults.persona === 'female' ? 'female' : 'male',
    companionName,
    preferredProvider:
      defaults.preferredProvider === 'ollama' || defaults.preferredProvider === 'gemini'
        ? defaults.preferredProvider
        : 'mock_simulated',
    hasCompletedOnboarding: Boolean(defaults.hasCompletedOnboarding ?? false),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (defaults.username) {
    const uCheck = validateUsername(defaults.username);
    if (uCheck.valid) {
      profilePayload.username = uCheck.normalized;
    }
  }
  if (defaults.archetype && VALID_ARCHETYPES.has(defaults.archetype)) {
    profilePayload.archetype = defaults.archetype;
  }
  if (locationLabel) {
    profilePayload.locationLabel = locationLabel;
  }

  const email = clampString(
    (firebaseUser.email || `${uid}@users.ravion.local`).toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX,
    `${uid}@users.ravion.local`
  );
  const photoUrl = firebaseUser.photoURL
    ? clampString(firebaseUser.photoURL, BLUEPRINT_LIMITS.PHOTO_URL_MAX)
    : undefined;

  const privatePayload: Record<string, unknown> = {
    uid,
    email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (photoUrl) {
    privatePayload.photoUrl = photoUrl;
  }

  try {
    // Atomic batch satisfies Pillar 7 (`userProfileExistsAfter`) and keeps PII isolated
    const batch = writeBatch(db);
    batch.set(userRef, profilePayload);
    batch.set(privateRef, privatePayload);
    await batch.commit();
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return buildLocalFallbackProfile();
    }
    handleFirestoreError(error, OperationType.WRITE, `${userPath} & ${privatePath}`);
  }

  return {
    uid,
    username: profilePayload.username as string | undefined,
    displayName,
    persona: profilePayload.persona as SyncedPersona,
    companionName,
    archetype: profilePayload.archetype as VionArchetype | undefined,
    preferredProvider: profilePayload.preferredProvider as SyncedProvider,
    hasCompletedOnboarding: Boolean(profilePayload.hasCompletedOnboarding),
    locationLabel,
  };
}

export async function syncCloudUserPreferences(
  uid: string,
  updates: {
    username?: string;
    displayName?: string;
    persona?: SyncedPersona;
    companionName?: string;
    archetype?: VionArchetype;
    preferredProvider?: SyncedProvider;
    communicationStyle?: SyncedCommunicationStyle;
    reducedMotion?: boolean;
    soundEffects?: boolean;
    audioFeedback?: boolean;
    hasCompletedOnboarding?: boolean;
    locationLabel?: string;
    themeAccent?: SyncedThemeAccent;
    uiDensity?: SyncedUiDensity;
  }
): Promise<void> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return;
  const userPath = `users/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.username === 'string') {
    const check = validateUsername(updates.username);
    if (check.valid) payload.username = check.normalized;
  }
  if (typeof updates.displayName === 'string' && updates.displayName.trim()) {
    payload.displayName = clampString(updates.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  }
  if (updates.persona === 'male' || updates.persona === 'female') {
    payload.persona = updates.persona;
  }
  if (typeof updates.companionName === 'string' && updates.companionName.trim()) {
    payload.companionName = clampString(updates.companionName, BLUEPRINT_LIMITS.COMPANION_NAME_MAX);
  }
  if (updates.archetype && VALID_ARCHETYPES.has(updates.archetype)) {
    payload.archetype = updates.archetype;
  }
  if (
    updates.preferredProvider === 'ollama' ||
    updates.preferredProvider === 'gemini' ||
    updates.preferredProvider === 'mock_simulated'
  ) {
    payload.preferredProvider = updates.preferredProvider;
  }
  if (
    updates.communicationStyle === 'concise' ||
    updates.communicationStyle === 'balanced' ||
    updates.communicationStyle === 'comprehensive'
  ) {
    payload.communicationStyle = updates.communicationStyle;
  }
  if (typeof updates.reducedMotion === 'boolean') {
    payload.reducedMotion = updates.reducedMotion;
  }
  if (typeof updates.soundEffects === 'boolean') {
    payload.soundEffects = updates.soundEffects;
  }
  if (typeof updates.audioFeedback === 'boolean') {
    payload.audioFeedback = updates.audioFeedback;
  }
  if (typeof updates.hasCompletedOnboarding === 'boolean') {
    payload.hasCompletedOnboarding = updates.hasCompletedOnboarding;
  }
  if (typeof updates.locationLabel === 'string') {
    payload.locationLabel = clampString(updates.locationLabel, BLUEPRINT_LIMITS.LOCATION_LABEL_MAX);
  }
  if (updates.themeAccent && VALID_THEME_ACCENTS.has(updates.themeAccent)) {
    payload.themeAccent = updates.themeAccent;
  }
  if (updates.uiDensity && VALID_UI_DENSITIES.has(updates.uiDensity)) {
    payload.uiDensity = updates.uiDensity;
  }

  // Skip no-op writes
  if (Object.keys(payload).length <= 1) return;

  const userRef = doc(db, 'users', uid);
  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  // Avoid `not-found` updateDoc errors if user profile has not been bootstrapped yet
  if (!existingSnap.exists()) {
    return;
  }

  // Preserve immutable username handle once set on /users/{uid}
  const existingData = existingSnap.data();
  if (typeof existingData?.username === 'string' && existingData.username.trim()) {
    delete payload.username;
  }
  if (Object.keys(payload).length <= 1) return;

  try {
    await updateDoc(userRef, payload);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

/**
 * Persists a conversation turn and updates its parent thread metadata in Cloud Firestore
 * under `users/{uid}/conversations/{sessionId}/turns/{turnId}` so chats survive republishes
 * and multi-instance Cloud Run autoscaling.
 */
export async function syncConversationTurnToCloud(
  uid: string,
  sessionId: string,
  turn: {
    id?: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    providerId?: string;
    model?: string;
  },
  meta: {
    persona: SyncedPersona;
    companionName: string;
    turnCount: number;
    title?: string;
  }
): Promise<void> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return;
  const cleanContent = clampString(turn.content, BLUEPRINT_LIMITS.TURN_CONTENT_MAX);
  if (!cleanContent) return;

  const safeSessionId = sanitizeDocumentId(sessionId || 'session_prod_01', 'session');
  const safeTurnId = sanitizeDocumentId(
    turn.id || `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'turn'
  );

  const threadPath = `users/${uid}/conversations/${safeSessionId}`;
  const turnPath = `${threadPath}/turns/${safeTurnId}`;
  const threadRef = doc(db, 'users', uid, 'conversations', safeSessionId);
  const turnRef = doc(db, 'users', uid, 'conversations', safeSessionId, 'turns', safeTurnId);

  const safePersona: SyncedPersona = meta.persona === 'female' ? 'female' : 'male';
  const safeCompanionName = clampString(
    meta.companionName || (safePersona === 'male' ? 'RIVO' : 'RIVA'),
    BLUEPRINT_LIMITS.COMPANION_NAME_MAX,
    safePersona === 'male' ? 'RIVO' : 'RIVA'
  );
  const safeTitle = clampString(
    meta.title || (turn.role === 'user' ? cleanContent : `${safeCompanionName} Conversation`),
    BLUEPRINT_LIMITS.THREAD_TITLE_MAX,
    `${safeCompanionName} Conversation`
  );
  const safePreview = clampString(cleanContent, BLUEPRINT_LIMITS.THREAD_PREVIEW_MAX);
  const safeTurnCount = Math.max(0, Math.min(50000, Math.round(meta.turnCount || 1)));

  let existingThreadSnap;
  try {
    existingThreadSnap = await getDoc(threadRef);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.GET, threadPath);
  }

  const turnPayload: Record<string, unknown> = {
    uid,
    sessionId: safeSessionId,
    role: turn.role === 'assistant' || turn.role === 'system' ? turn.role : 'user',
    content: cleanContent,
    createdAt: serverTimestamp(),
  };
  if (typeof turn.providerId === 'string' && turn.providerId.trim()) {
    turnPayload.providerId = clampString(turn.providerId, BLUEPRINT_LIMITS.PROVIDER_ID_MAX);
  }
  if (typeof turn.model === 'string' && turn.model.trim()) {
    turnPayload.model = clampString(turn.model, BLUEPRINT_LIMITS.MODEL_MAX);
  }

  try {
    const batch = writeBatch(db);
    if (existingThreadSnap.exists()) {
      batch.update(threadRef, {
        persona: safePersona,
        companionName: safeCompanionName,
        turnCount: safeTurnCount,
        lastMessagePreview: safePreview,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(threadRef, {
        uid,
        sessionId: safeSessionId,
        title: safeTitle,
        persona: safePersona,
        companionName: safeCompanionName,
        turnCount: safeTurnCount,
        lastMessagePreview: safePreview,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(turnRef, turnPayload);
    await batch.commit();
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `${threadPath} & ${turnPath}`);
  }
}

export function timestampToMillis(value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  const ts = value as { toMillis?: () => number; seconds?: number };
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

export async function loadCloudConversations(
  uid: string,
  maxThreads = 20
): Promise<CloudConversationThread[]> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return [];
  const path = `users/${uid}/conversations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations'),
      where('uid', '==', uid),
      limit(Math.max(1, Math.min(50, maxThreads)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CloudConversationThread, 'id'>),
      }))
      .sort((a, b) => timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadCloudConversationTurns(
  uid: string,
  sessionId: string,
  maxTurns = 60
): Promise<CloudConversationTurn[]> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return [];
  const safeSessionId = sanitizeDocumentId(sessionId || 'session_prod_01', 'session');
  const path = `users/${uid}/conversations/${safeSessionId}/turns`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations', safeSessionId, 'turns'),
      where('uid', '==', uid),
      limit(Math.max(1, Math.min(100, maxTurns)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CloudConversationTurn, 'id'>),
      }))
      .sort((a, b) => {
        const diff = timestampToMillis(a.createdAt) - timestampToMillis(b.createdAt);
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      });
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Deletes a conversation thread and its turns subcollection from Cloud Firestore
 * (`users/{uid}/conversations/{sessionId}`) so deleted chats cannot re-hydrate on reload.
 */
export async function deleteCloudConversation(
  uid: string,
  sessionId: string
): Promise<boolean> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return false;
  const safeSessionId = sanitizeDocumentId(sessionId || '', 'session');
  if (!safeSessionId) return false;

  const threadPath = `users/${uid}/conversations/${safeSessionId}`;
  const turnsRef = collection(db, 'users', uid, 'conversations', safeSessionId, 'turns');
  const threadRef = doc(db, 'users', uid, 'conversations', safeSessionId);

  try {
    let batchCount = 0;
    while (batchCount < 20) {
      batchCount += 1;
      const snap = await getDocs(query(turnsRef, where('uid', '==', uid), limit(400)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      for (const turnDoc of snap.docs) {
        batch.delete(turnDoc.ref);
      }
      await batch.commit();
      if (snap.size < 400) break;
    }
    await deleteDoc(threadRef);
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return false;
    }
    handleFirestoreError(error, OperationType.DELETE, threadPath);
  }
}

/**
 * Deletes all conversation threads (and their turns) owned by `uid` in Cloud Firestore.
 */
export async function clearAllCloudConversations(uid: string): Promise<number> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return 0;
  const path = `users/${uid}/conversations`;
  let deletedThreads = 0;
  try {
    let rounds = 0;
    while (rounds < 20) {
      rounds += 1;
      const q = query(collection(db, 'users', uid, 'conversations'), where('uid', '==', uid), limit(50));
      const snap = await getDocs(q);
      if (snap.empty) break;
      for (const threadDoc of snap.docs) {
        const ok = await deleteCloudConversation(uid, threadDoc.id);
        if (ok) deletedThreads += 1;
      }
      if (snap.size < 50) break;
    }
    return deletedThreads;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return deletedThreads;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}


export async function savePlaceToCloud(
  uid: string,
  place: {
    placeId: string;
    label: string;
    lat: number;
    lng: number;
    notes?: string;
  }
): Promise<CloudSavedPlace> {
  const safeDocId = sanitizeDocumentId(place.placeId, 'place');
  const placePath = `users/${uid}/savedPlaces/${safeDocId}`;
  const cleanLabel = clampString(place.label, BLUEPRINT_LIMITS.PLACE_LABEL_MAX, 'Pinned Location');
  const cleanPlaceId = clampString(place.placeId, BLUEPRINT_LIMITS.PLACE_ID_MAX, safeDocId);
  const cleanLat = Math.max(-90, Math.min(90, Number(place.lat)));
  const cleanLng = Math.max(-180, Math.min(180, Number(place.lng)));
  const cleanNotes = place.notes
    ? clampString(place.notes, BLUEPRINT_LIMITS.PLACE_NOTES_MAX)
    : undefined;

  const ref = doc(db, 'users', uid, 'savedPlaces', safeDocId);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.GET, placePath);
  }

  if (existingSnap.exists()) {
    const updatePayload: Record<string, unknown> = {
      label: cleanLabel,
      updatedAt: serverTimestamp(),
    };
    if (cleanNotes !== undefined) {
      updatePayload.notes = cleanNotes;
    }
    try {
      await updateDoc(ref, updatePayload);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
      }
      handleFirestoreError(error, OperationType.UPDATE, placePath);
    }
  } else {
    const createPayload: Record<string, unknown> = {
      uid,
      placeId: cleanPlaceId,
      label: cleanLabel,
      lat: cleanLat,
      lng: cleanLng,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNotes) {
      createPayload.notes = cleanNotes;
    }
    try {
      await setDoc(ref, createPayload);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
      }
      handleFirestoreError(error, OperationType.CREATE, placePath);
    }
  }

  return {
    id: safeDocId,
    uid,
    placeId: cleanPlaceId,
    label: cleanLabel,
    lat: cleanLat,
    lng: cleanLng,
    notes: cleanNotes,
  };
}

export async function deleteSavedPlaceFromCloud(uid: string, placeDocId: string): Promise<void> {
  const placePath = `users/${uid}/savedPlaces/${placeDocId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'savedPlaces', placeDocId));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.DELETE, placePath);
  }
}

export async function listSavedPlacesOnce(uid: string): Promise<CloudSavedPlace[]> {
  const path = `users/${uid}/savedPlaces`;
  try {
    const q = query(
      collection(db, 'users', uid, 'savedPlaces'),
      where('uid', '==', uid),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CloudSavedPlace, 'id'>),
      }))
      .sort((a, b) => timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCloudNote(
  uid: string,
  note: { title: string; content: string; tags?: string[] }
): Promise<CloudSyncedNote> {
  const noteId = sanitizeDocumentId(`note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, 'note');
  const notePath = `users/${uid}/notes/${noteId}`;
  const cleanTitle = clampString(note.title, BLUEPRINT_LIMITS.NOTE_TITLE_MAX, 'Quick Note');
  const cleanContent = clampString(note.content, BLUEPRINT_LIMITS.NOTE_CONTENT_MAX, ' ');
  const cleanTags = sanitizeNoteTags(note.tags || []);

  try {
    await setDoc(doc(db, 'users', uid, 'notes', noteId), {
      uid,
      title: cleanTitle,
      content: cleanContent,
      status: 'active',
      tags: cleanTags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.CREATE, notePath);
  }

  return {
    id: noteId,
    uid,
    title: cleanTitle,
    content: cleanContent,
    status: 'active',
    tags: cleanTags,
  };
}

export async function updateCloudNote(
  uid: string,
  noteId: string,
  patch: { title: string; content: string; tags?: string[] }
): Promise<void> {
  const notePath = `users/${uid}/notes/${noteId}`;
  const cleanTitle = clampString(patch.title, BLUEPRINT_LIMITS.NOTE_TITLE_MAX, 'Quick Note');
  const cleanContent = clampString(patch.content, BLUEPRINT_LIMITS.NOTE_CONTENT_MAX, ' ');
  const cleanTags = sanitizeNoteTags(patch.tags || []);

  try {
    await updateDoc(doc(db, 'users', uid, 'notes', noteId), {
      title: cleanTitle,
      content: cleanContent,
      tags: cleanTags,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.UPDATE, notePath);
  }
}

export async function archiveCloudNote(uid: string, noteId: string): Promise<void> {
  const notePath = `users/${uid}/notes/${noteId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notes', noteId), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.UPDATE, notePath);
  }
}

export async function deleteCloudNote(uid: string, noteId: string): Promise<void> {
  const notePath = `users/${uid}/notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', noteId));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new Error('Cloud Firestore is temporarily unreachable. Please retry when online.');
    }
    handleFirestoreError(error, OperationType.DELETE, notePath);
  }
}

// ============================================================================
// Automation Workflows Cloud Sync (`/users/{uid}/automations/{automationId}`)
// ============================================================================

export function buildAutomationFirestoreRecord(
  uid: string,
  workflow: {
    id: string;
    name: string;
    prompt: string;
    schedule: string;
    enabled: boolean;
    runCount?: number;
    lastRunAt?: number;
    lastResultPreview?: string;
  }
): Omit<CloudAutomationWorkflow, 'id' | 'createdAt' | 'updatedAt'> {
  const automationId = sanitizeDocumentId(workflow.id, 'auto');
  const schedule: SyncedAutomationSchedule = VALID_AUTOMATION_SCHEDULES.has(workflow.schedule)
    ? (workflow.schedule as SyncedAutomationSchedule)
    : 'manual';
  const runCount = Math.max(0, Math.min(1_000_000, Math.round(Number(workflow.runCount ?? 0))));
  const record: Omit<CloudAutomationWorkflow, 'id' | 'createdAt' | 'updatedAt'> = {
    uid,
    automationId,
    name: clampString(workflow.name, BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX, 'Untitled Workflow'),
    prompt: clampString(workflow.prompt, BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX, 'Run workflow'),
    schedule,
    enabled: Boolean(workflow.enabled),
    runCount,
  };
  if (typeof workflow.lastRunAt === 'number' && Number.isFinite(workflow.lastRunAt) && workflow.lastRunAt >= 0) {
    record.lastRunAtMs = Math.round(workflow.lastRunAt);
  }
  if (typeof workflow.lastResultPreview === 'string' && workflow.lastResultPreview.trim()) {
    record.lastResultPreview = clampString(
      workflow.lastResultPreview,
      BLUEPRINT_LIMITS.AUTOMATION_PREVIEW_MAX
    );
  }
  return record;
}

export async function syncAutomationToCloud(
  uid: string,
  workflow: {
    id: string;
    name: string;
    prompt: string;
    schedule: string;
    enabled: boolean;
    runCount?: number;
    lastRunAt?: number;
    lastResultPreview?: string;
  }
): Promise<CloudAutomationWorkflow | null> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return null;
  const record = buildAutomationFirestoreRecord(uid, workflow);
  const docId = record.automationId;
  const docPath = `users/${uid}/automations/${docId}`;
  const ref = doc(db, 'users', uid, 'automations', docId);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return { id: docId, ...record };
    }
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  try {
    if (existingSnap.exists()) {
      const updatePayload: Record<string, unknown> = {
        name: record.name,
        prompt: record.prompt,
        schedule: record.schedule,
        enabled: record.enabled,
        runCount: record.runCount,
        updatedAt: serverTimestamp(),
      };
      if (record.lastRunAtMs !== undefined) {
        updatePayload.lastRunAtMs = record.lastRunAtMs;
      }
      if (record.lastResultPreview !== undefined) {
        updatePayload.lastResultPreview = record.lastResultPreview;
      }
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return { id: docId, ...record };
    }
    handleFirestoreError(
      error,
      existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE,
      docPath
    );
  }

  return { id: docId, ...record };
}

export async function deleteAutomationFromCloud(
  uid: string,
  automationId: string
): Promise<void> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return;
  const docId = sanitizeDocumentId(automationId, 'auto');
  const docPath = `users/${uid}/automations/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'automations', docId));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function listCloudAutomations(
  uid: string,
  maxItems = 50
): Promise<CloudAutomationWorkflow[]> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return [];
  const path = `users/${uid}/automations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'automations'),
      where('uid', '==', uid),
      limit(Math.max(1, Math.min(50, maxItems)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CloudAutomationWorkflow, 'id'>),
      }))
      .sort((a, b) => timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ============================================================================
// Media Vault Asset Metadata Sync (`/users/{uid}/mediaAssets/{assetId}`)
// Never writes inline base64 `data:` blobs to Firestore (respects 1MB limit).
// ============================================================================

export function buildMediaAssetMetadataRecord(
  uid: string,
  asset: {
    assetId: string;
    type: string;
    title: string;
    providerId: string;
    modelOrService: string;
    status: string;
    mimeType?: string;
    storageLocation?: string;
    dimensions?: { width?: number; height?: number; aspectRatio?: string };
    durationSeconds?: number;
    createdAt?: number;
    metadata?: Record<string, unknown>;
  }
): Omit<CloudMediaAssetMetadata, 'id' | 'createdAt' | 'updatedAt'> {
  const assetId = sanitizeDocumentId(asset.assetId, 'ast');
  const type: SyncedMediaType = VALID_MEDIA_TYPES.has(asset.type)
    ? (asset.type as SyncedMediaType)
    : 'IMAGE';
  const status: SyncedMediaStatus = VALID_MEDIA_STATUSES.has(asset.status)
    ? (asset.status as SyncedMediaStatus)
    : 'READY';

  const storageLoc = typeof asset.storageLocation === 'string' ? asset.storageLocation.trim() : '';
  const isInlineDataUri = storageLoc.toLowerCase().startsWith('data:');
  const isHttpUrl = /^https?:\/\//i.test(storageLoc) && storageLoc.length <= BLUEPRINT_LIMITS.MEDIA_EXTERNAL_URL_MAX;

  const record: Omit<CloudMediaAssetMetadata, 'id' | 'createdAt' | 'updatedAt'> = {
    uid,
    assetId,
    type,
    title: clampString(asset.title, BLUEPRINT_LIMITS.MEDIA_TITLE_MAX, 'Generated Media Asset'),
    providerId: clampString(asset.providerId, BLUEPRINT_LIMITS.MEDIA_PROVIDER_MAX, 'ravion'),
    modelOrService: clampString(asset.modelOrService, BLUEPRINT_LIMITS.MEDIA_MODEL_MAX, 'multimodal'),
    status,
    hasLocalInlinePayload: isInlineDataUri,
  };

  if (typeof asset.mimeType === 'string' && asset.mimeType.trim()) {
    record.mimeType = clampString(asset.mimeType, BLUEPRINT_LIMITS.MEDIA_MIME_MAX);
  }
  if (asset.dimensions?.aspectRatio && typeof asset.dimensions.aspectRatio === 'string') {
    record.aspectRatio = clampString(asset.dimensions.aspectRatio, BLUEPRINT_LIMITS.MEDIA_ASPECT_MAX);
  }
  if (
    typeof asset.dimensions?.width === 'number' &&
    Number.isFinite(asset.dimensions.width) &&
    asset.dimensions.width >= 1
  ) {
    record.width = Math.min(16384, Math.round(asset.dimensions.width));
  }
  if (
    typeof asset.dimensions?.height === 'number' &&
    Number.isFinite(asset.dimensions.height) &&
    asset.dimensions.height >= 1
  ) {
    record.height = Math.min(16384, Math.round(asset.dimensions.height));
  }
  if (
    typeof asset.durationSeconds === 'number' &&
    Number.isFinite(asset.durationSeconds) &&
    asset.durationSeconds >= 0
  ) {
    record.durationSeconds = Math.min(86400, Math.round(asset.durationSeconds * 100) / 100);
  }
  if (isHttpUrl) {
    record.externalUrl = storageLoc;
  }

  const promptCandidate =
    typeof asset.metadata?.prompt === 'string'
      ? asset.metadata.prompt
      : typeof asset.metadata?.promptSummary === 'string'
      ? asset.metadata.promptSummary
      : undefined;
  if (promptCandidate && promptCandidate.trim()) {
    record.promptSummary = clampString(promptCandidate, BLUEPRINT_LIMITS.MEDIA_PROMPT_SUMMARY_MAX);
  }

  const fallbackCandidate =
    typeof asset.metadata?.fallbackLabel === 'string' ? asset.metadata.fallbackLabel : undefined;
  if (fallbackCandidate && fallbackCandidate.trim()) {
    record.fallbackLabel = clampString(fallbackCandidate, BLUEPRINT_LIMITS.MEDIA_FALLBACK_LABEL_MAX);
  }

  if (typeof asset.createdAt === 'number' && Number.isFinite(asset.createdAt) && asset.createdAt >= 0) {
    record.createdAtMs = Math.round(asset.createdAt);
  }

  return record;
}

export async function syncMediaAssetMetadataToCloud(
  uid: string,
  asset: {
    assetId: string;
    type: string;
    title: string;
    providerId: string;
    modelOrService: string;
    status: string;
    mimeType?: string;
    storageLocation?: string;
    dimensions?: { width?: number; height?: number; aspectRatio?: string };
    durationSeconds?: number;
    createdAt?: number;
    metadata?: Record<string, unknown>;
  }
): Promise<CloudMediaAssetMetadata | null> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return null;
  const record = buildMediaAssetMetadataRecord(uid, asset);
  const docId = record.assetId;
  const docPath = `users/${uid}/mediaAssets/${docId}`;
  const ref = doc(db, 'users', uid, 'mediaAssets', docId);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return { id: docId, ...record };
    }
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  try {
    if (existingSnap.exists()) {
      const updatePayload: Record<string, unknown> = {
        title: record.title,
        status: record.status,
        hasLocalInlinePayload: Boolean(record.hasLocalInlinePayload),
        updatedAt: serverTimestamp(),
      };
      if (record.mimeType !== undefined) updatePayload.mimeType = record.mimeType;
      if (record.aspectRatio !== undefined) updatePayload.aspectRatio = record.aspectRatio;
      if (record.width !== undefined) updatePayload.width = record.width;
      if (record.height !== undefined) updatePayload.height = record.height;
      if (record.durationSeconds !== undefined) updatePayload.durationSeconds = record.durationSeconds;
      if (record.externalUrl !== undefined) updatePayload.externalUrl = record.externalUrl;
      if (record.promptSummary !== undefined) updatePayload.promptSummary = record.promptSummary;
      if (record.fallbackLabel !== undefined) updatePayload.fallbackLabel = record.fallbackLabel;
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return { id: docId, ...record };
    }
    handleFirestoreError(
      error,
      existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE,
      docPath
    );
  }

  return { id: docId, ...record };
}

export async function deleteMediaAssetMetadataFromCloud(
  uid: string,
  assetId: string
): Promise<void> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return;
  const docId = sanitizeDocumentId(assetId, 'ast');
  const docPath = `users/${uid}/mediaAssets/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'mediaAssets', docId));
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function listCloudMediaAssetMetadata(
  uid: string,
  maxItems = 50
): Promise<CloudMediaAssetMetadata[]> {
  if (!uid || !BLUEPRINT_LIMITS.ID_PATTERN.test(uid)) return [];
  const path = `users/${uid}/mediaAssets`;
  try {
    const q = query(
      collection(db, 'users', uid, 'mediaAssets'),
      where('uid', '==', uid),
      limit(Math.max(1, Math.min(50, maxItems)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CloudMediaAssetMetadata, 'id'>),
      }))
      .sort((a, b) => {
        const tsDiff = timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt);
        if (tsDiff !== 0) return tsDiff;
        return (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0);
      });
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
