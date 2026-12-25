/**
 * RAVION Unified Firebase Auth & Scalable Cloud Persistence Provider
 *
 * Single source of truth for Email/Password Sign Up, Email or Username Sign In,
 * Password Reset, Google Sign-In, Mandatory Email Verification gating,
 * stateless server session sync (/api/auth/firebase-session), and verified-owner
 * Firestore persistence for profiles, preferences, conversations, saved places, and notes.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  googleProvider,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../firebase.ts';
import {
  archiveCloudNote,
  checkUsernameAvailable,
  claimUsernameTransaction,
  clearAllCloudConversations as clearAllCloudConversationsRemote,
  CloudAutomationWorkflow,
  CloudConversationTurn,
  CloudMediaAssetMetadata,
  CloudSavedPlace,
  CloudSyncedNote,
  CloudUserProfile,
  createCloudNote,
  deleteAutomationFromCloud,
  deleteCloudConversation,
  deleteCloudNote,
  deleteMediaAssetMetadataFromCloud,
  deleteSavedPlaceFromCloud,
  ensureCloudUserProfile,
  listCloudAutomations,
  listCloudMediaAssetMetadata,
  loadCloudConversationTurns,
  lookupEmailByUsername,
  savePlaceToCloud,
  syncAutomationToCloud,
  syncCloudUserPreferences,
  syncConversationTurnToCloud,
  syncMediaAssetMetadataToCloud,
  SyncedCommunicationStyle,
  SyncedPersona,
  SyncedProvider,
  SyncedThemeAccent,
  SyncedUiDensity,
  timestampToMillis,
  updateCloudNote,
} from '../services/firebaseSyncService.ts';
import {
  isEmailIdentifier,
  mapFirebaseAuthError,
  validateUsername,
} from '../packages/auth/firebaseAuthHelpers.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { UserSession, VionArchetype } from '../packages/auth/types.ts';
import { MediaAsset } from '../packages/capabilities/types.ts';

export interface FirebaseAuthActionResult {
  success: boolean;
  session?: UserSession;
  user?: User;
  requiresEmailVerification?: boolean;
  email?: string;
  error?: string;
}

export interface FirebaseContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  pendingVerificationUser: User | null;
  cloudProfile: CloudUserProfile | null;
  savedPlaces: CloudSavedPlace[];
  syncedNotes: CloudSyncedNote[];
  cloudAutomations: CloudAutomationWorkflow[];
  cloudMediaAssets: CloudMediaAssetMetadata[];
  isSigningIn: boolean;
  authError: string | null;
  quotaErrorUrl: string | null;
  clearAuthError: () => void;
  signUpWithEmailPassword: (params: {
    username: string;
    email: string;
    password: string;
    displayName?: string;
  }) => Promise<FirebaseAuthActionResult>;
  signInWithEmailOrUsername: (
    identifier: string,
    password: string
  ) => Promise<FirebaseAuthActionResult>;
  sendPasswordReset: (identifier: string) => Promise<{ success: boolean; email?: string; error?: string }>;
  signInWithGoogle: (defaults?: {
    persona?: SyncedPersona;
    companionName?: string;
    preferredProvider?: SyncedProvider;
    locationLabel?: string | null;
  }) => Promise<FirebaseAuthActionResult>;
  resendVerificationEmail: () => Promise<{ success: boolean; error?: string }>;
  checkEmailVerificationAndContinue: () => Promise<{
    verified: boolean;
    session?: UserSession;
    error?: string;
  }>;
  signOutFirebase: () => Promise<void>;
  syncPreferences: (updates: {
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
  }) => Promise<void>;
  syncConversationTurn: (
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
  ) => Promise<void>;
  loadCloudSessionTurns: (sessionId: string, maxTurns?: number) => Promise<CloudConversationTurn[]>;
  deleteConversationThread: (sessionId: string) => Promise<boolean>;
  clearAllCloudConversations: () => Promise<number>;
  savePlace: (place: {
    placeId: string;
    label: string;
    lat: number;
    lng: number;
    notes?: string;
  }) => Promise<CloudSavedPlace | null>;
  removeSavedPlace: (placeDocId: string) => Promise<void>;
  addNote: (note: { title: string; content: string; tags?: string[] }) => Promise<CloudSyncedNote | null>;
  updateNote: (
    noteId: string,
    patch: { title: string; content: string; tags?: string[] }
  ) => Promise<boolean>;
  archiveNote: (noteId: string) => Promise<boolean>;
  deleteNote: (noteId: string) => Promise<boolean>;
  syncAutomation: (workflow: {
    id: string;
    name: string;
    prompt: string;
    schedule: string;
    enabled: boolean;
    runCount?: number;
    lastRunAt?: number;
    lastResultPreview?: string;
  }) => Promise<CloudAutomationWorkflow | null>;
  removeCloudAutomation: (automationId: string) => Promise<void>;
  refreshCloudAutomations: () => Promise<CloudAutomationWorkflow[]>;
  syncMediaAssetMetadata: (asset: MediaAsset) => Promise<CloudMediaAssetMetadata | null>;
  removeCloudMediaAssetMetadata: (assetId: string) => Promise<void>;
  refreshCloudMediaAssets: () => Promise<CloudMediaAssetMetadata[]>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function extractQuotaMessage(error: unknown): string | null {
  const msg = error instanceof Error ? error.message : String(error);
  if (
    msg.includes('Quota exceeded') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Free daily')
  ) {
    return `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIREBASE_DATABASE_ID}/data?openUpgradeDialog=true`;
  }
  return null;
}

function formatFirestoreUiError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  let inner = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (typeof parsed?.error === 'string' && parsed.error.trim()) {
      inner = parsed.error.trim();
    }
  } catch {
    // Plain message
  }
  if (inner.toLowerCase().includes('client is offline') || inner.toLowerCase().includes('could not reach')) {
    return 'Cloud Firestore is temporarily unreachable. Using local SQLite storage until connection resumes.';
  }
  return inner || fallback;
}

/**
 * Verifies the active Firebase ID token against Express (`/api/auth/firebase-session`),
 * sets the HttpOnly session cookie, and hydrates the stateless in-memory authProvider session.
 */
async function syncFirebaseSessionWithBackend(
  user: User,
  options?: { forceRefresh?: boolean; usernameHint?: string }
): Promise<{
  ok: boolean;
  session?: UserSession;
  code?: string;
  error?: string;
}> {
  const idToken = await user.getIdToken(Boolean(options?.forceRefresh));
  if (!idToken) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Unable to obtain Firebase ID token.' };
  }

  try {
    const res = await fetch('/api/auth/firebase-session', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        username: options?.usernameHint,
        displayName: user.displayName || undefined,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.session) {
      return {
        ok: false,
        code: typeof data.code === 'string' ? data.code : undefined,
        error:
          typeof data.error === 'string'
            ? data.error
            : res.status === 403
            ? 'Please verify your email address before continuing.'
            : 'Failed to establish authenticated session with RAVION server.',
      };
    }

    const session: UserSession = {
      ...data.session,
      token: idToken,
      mode: 'firebase_auth',
    };
    authProvider.setExternalFirebaseSession(session);
    return { ok: true, session };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: mapFirebaseAuthError(err),
    };
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [pendingVerificationUser, setPendingVerificationUser] = useState<User | null>(null);
  const [cloudProfile, setCloudProfile] = useState<CloudUserProfile | null>(null);
  const [savedPlaces, setSavedPlaces] = useState<CloudSavedPlace[]>([]);
  const [syncedNotes, setSyncedNotes] = useState<CloudSyncedNote[]>([]);
  const [cloudAutomations, setCloudAutomations] = useState<CloudAutomationWorkflow[]>([]);
  const [cloudMediaAssets, setCloudMediaAssets] = useState<CloudMediaAssetMetadata[]>([]);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [quotaErrorUrl, setQuotaErrorUrl] = useState<string | null>(null);

  const pendingUsernameHintRef = useRef<string | undefined>(undefined);
  const signupInFlightRef = useRef<boolean>(false);
  const profileBootstrapInFlightRef = useRef<Map<string, Promise<CloudUserProfile | null>>>(
    new Map()
  );

  const ensureProfileDeduped = useCallback(
    async (
      user: User,
      defaults: {
        username?: string;
        persona: SyncedPersona;
        companionName: string;
        preferredProvider: SyncedProvider;
        locationLabel?: string | null;
      }
    ): Promise<CloudUserProfile | null> => {
      const existing = profileBootstrapInFlightRef.current.get(user.uid);
      if (existing) return existing;
      const promise = ensureCloudUserProfile(user, defaults).finally(() => {
        profileBootstrapInFlightRef.current.delete(user.uid);
      });
      profileBootstrapInFlightRef.current.set(user.uid, promise);
      return promise;
    },
    []
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);

  // Unified Firebase Auth + ID Token Refresh Listener
  useEffect(() => {
    let active = true;
    const unsubscribe = onIdTokenChanged(auth, async (user) => {
      if (!active) return;

      // Avoid racing mid-signup while the username transaction or rollback is still executing
      if (signupInFlightRef.current) {
        return;
      }

      setFirebaseUser(user);

      if (!user) {
        setPendingVerificationUser(null);
        setCloudProfile(null);
        setSavedPlaces([]);
        setSyncedNotes([]);
        setCloudAutomations([]);
        setCloudMediaAssets([]);
        if (authProvider.getCurrentSession()?.mode === 'firebase_auth') {
          authProvider.setExternalFirebaseSession(null);
        }
        setAuthReady(true);
        return;
      }

      if (!user.emailVerified) {
        setPendingVerificationUser(user);
        setCloudProfile(null);
        setSavedPlaces([]);
        setSyncedNotes([]);
        setCloudAutomations([]);
        setCloudMediaAssets([]);
        if (authProvider.getCurrentSession()?.mode === 'firebase_auth') {
          authProvider.setExternalFirebaseSession(null);
        }
        setAuthReady(true);
        return;
      }

      setPendingVerificationUser(null);

      // Keep backend cookie & in-memory Bearer ID token freshly synchronized
      const syncResult = await syncFirebaseSessionWithBackend(user, {
        forceRefresh: false,
        usernameHint: pendingUsernameHintRef.current,
      });

      if (!active) return;
      if (!syncResult.ok && syncResult.code === 'EMAIL_NOT_VERIFIED') {
        setPendingVerificationUser(user);
        authProvider.setExternalFirebaseSession(null);
      }
      setAuthReady(true);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const uid = firebaseUser?.uid ?? null;
  const emailVerified = Boolean(firebaseUser?.emailVerified);

  // Ensure verified cloud user profile exists & attach limit-bounded Firestore listeners
  useEffect(() => {
    if (!authReady || !uid || !firebaseUser || !emailVerified) return;

    let cancelled = false;
    let unsubPlaces: (() => void) | null = null;
    let unsubNotes: (() => void) | null = null;

    const bootstrapAndSubscribe = async () => {
      try {
        const profile = await ensureProfileDeduped(firebaseUser, {
          username: pendingUsernameHintRef.current,
          persona: 'male',
          companionName: 'RIVO',
          preferredProvider: 'gemini',
        });
        if (!cancelled && profile) {
          setCloudProfile(profile);
          pendingUsernameHintRef.current = undefined;
        }
      } catch (err) {
        if (!cancelled && !isFirestoreOfflineError(err)) {
          const quotaLink = extractQuotaMessage(err);
          if (quotaLink) setQuotaErrorUrl(quotaLink);
          setAuthError(
            formatFirestoreUiError(err, 'Unable to initialize Firebase cloud profile.')
          );
          return;
        }
      }

      if (cancelled) return;

      const placesPath = `users/${uid}/savedPlaces`;
      const placesQuery = query(
        collection(db, 'users', uid, 'savedPlaces'),
        where('uid', '==', uid),
        limit(25)
      );
      unsubPlaces = onSnapshot(
        placesQuery,
        (snapshot) => {
          const items = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CloudSavedPlace, 'id'>),
          }));
          setSavedPlaces(items);
        },
        (error) => {
          if (isFirestoreOfflineError(error)) return;
          const quotaLink = extractQuotaMessage(error);
          if (quotaLink) setQuotaErrorUrl(quotaLink);
          try {
            handleFirestoreError(error, OperationType.LIST, placesPath);
          } catch (wrapped) {
            setAuthError(formatFirestoreUiError(wrapped, 'Unable to sync saved places.'));
          }
        }
      );

      const notesPath = `users/${uid}/notes`;
      const notesQuery = query(
        collection(db, 'users', uid, 'notes'),
        where('uid', '==', uid),
        limit(25)
      );
      unsubNotes = onSnapshot(
        notesQuery,
        (snapshot) => {
          const items = snapshot.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CloudSyncedNote, 'id'>),
            }))
            .sort((a, b) => timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt));
          setSyncedNotes(items);
        },
        (error) => {
          if (isFirestoreOfflineError(error)) return;
          const quotaLink = extractQuotaMessage(error);
          if (quotaLink) setQuotaErrorUrl(quotaLink);
          try {
            handleFirestoreError(error, OperationType.LIST, notesPath);
          } catch (wrapped) {
            setAuthError(formatFirestoreUiError(wrapped, 'Unable to sync cloud notes.'));
          }
        }
      );
      try {
        const [automationsList, mediaMetadataList] = await Promise.all([
          listCloudAutomations(uid, 50),
          listCloudMediaAssetMetadata(uid, 50),
        ]);
        if (!cancelled) {
          setCloudAutomations(automationsList);
          setCloudMediaAssets(mediaMetadataList);
        }
      } catch (err) {
        if (!cancelled && !isFirestoreOfflineError(err)) {
          const quotaLink = extractQuotaMessage(err);
          if (quotaLink) setQuotaErrorUrl(quotaLink);
        }
      }
    };

    void bootstrapAndSubscribe();

    return () => {
      cancelled = true;
      unsubPlaces?.();
      unsubNotes?.();
    };
  }, [authReady, uid, emailVerified, firebaseUser, ensureProfileDeduped]);

  /**
   * Unified Email/Password Sign Up:
   * 1. Validates username & checks handle availability fast-fail.
   * 2. Creates Firebase Auth account (`createUserWithEmailAndPassword`).
   * 3. Atomically claims `usernames/{usernameNormalized}` via Firestore transaction
   *    (rolling back the new Firebase Auth user if a concurrent user won the handle race).
   * 4. Sends mandatory verification email immediately (`sendEmailVerification`) and blocks
   *    Dashboard access until `email_verified === true`.
   */
  const signUpWithEmailPassword = useCallback(
    async (params: {
      username: string;
      email: string;
      password: string;
      displayName?: string;
    }): Promise<FirebaseAuthActionResult> => {
      setIsSigningIn(true);
      setAuthError(null);

      const usernameCheck = validateUsername(params.username);
      if (!usernameCheck.valid) {
        const msg = usernameCheck.error || 'Please choose a valid username.';
        setAuthError(msg);
        setIsSigningIn(false);
        return { success: false, error: msg };
      }

      const normalizedEmail = params.email.trim().toLowerCase();
      if (!normalizedEmail || !isEmailIdentifier(normalizedEmail)) {
        const msg = 'Please enter a valid email address.';
        setAuthError(msg);
        setIsSigningIn(false);
        return { success: false, error: msg };
      }

      if (!params.password || params.password.length < 8) {
        const msg = 'Password must be at least 8 characters long.';
        setAuthError(msg);
        setIsSigningIn(false);
        return { success: false, error: msg };
      }

      signupInFlightRef.current = true;
      let createdUser: User | null = null;

      try {
        // Fast availability pre-check before creating Auth user
        const availability = await checkUsernameAvailable(usernameCheck.normalized);
        if (!availability.available) {
          const msg = availability.error || mapFirebaseAuthError({ code: 'USERNAME_TAKEN' });
          setAuthError(msg);
          return { success: false, error: msg };
        }

        const credential = await createUserWithEmailAndPassword(
          auth,
          normalizedEmail,
          params.password
        );
        createdUser = credential.user;

        const cleanDisplayName = (params.displayName || '').trim() || usernameCheck.normalized;
        try {
          await updateProfile(createdUser, { displayName: cleanDisplayName });
        } catch {
          // Non-fatal profile displayName update
        }

        // Atomic Firestore transaction guaranteeing handle uniqueness under concurrent load
        try {
          await claimUsernameTransaction(createdUser, usernameCheck.normalized);
        } catch (txErr) {
          // Clean rollback of newly created Auth user so no orphaned account remains
          try {
            await deleteUser(createdUser);
          } catch {
            await signOut(auth).catch(() => {});
          }
          const msg = mapFirebaseAuthError(txErr);
          setAuthError(msg);
          return { success: false, error: msg };
        }

        pendingUsernameHintRef.current = usernameCheck.normalized;

        // Immediately send verification email
        await sendEmailVerification(createdUser);

        setFirebaseUser(createdUser);
        setPendingVerificationUser(createdUser);
        authProvider.setExternalFirebaseSession(null);

        return {
          success: true,
          user: createdUser,
          requiresEmailVerification: true,
          email: normalizedEmail,
        };
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        return { success: false, error: msg };
      } finally {
        signupInFlightRef.current = false;
        setIsSigningIn(false);
      }
    },
    []
  );

  /**
   * Unified Sign In supporting either Email OR Username (`usernames/{usernameNormalized}` lookup).
   */
  const signInWithEmailOrUsername = useCallback(
    async (identifier: string, password: string): Promise<FirebaseAuthActionResult> => {
      setIsSigningIn(true);
      setAuthError(null);

      const trimmed = identifier.trim();
      if (!trimmed || !password) {
        const msg = 'Please enter your email or username and password.';
        setAuthError(msg);
        setIsSigningIn(false);
        return { success: false, error: msg };
      }

      try {
        let resolvedEmail = trimmed.toLowerCase();
        if (!isEmailIdentifier(trimmed)) {
          const lookedUpEmail = await lookupEmailByUsername(trimmed);
          if (!lookedUpEmail) {
            const msg = mapFirebaseAuthError({ code: 'USERNAME_NOT_FOUND' });
            setAuthError(msg);
            return { success: false, error: msg };
          }
          resolvedEmail = lookedUpEmail;
          pendingUsernameHintRef.current = trimmed.toLowerCase();
        }

        const credential = await signInWithEmailAndPassword(auth, resolvedEmail, password);
        const signedInUser = credential.user;

        if (!signedInUser.emailVerified) {
          setFirebaseUser(signedInUser);
          setPendingVerificationUser(signedInUser);
          authProvider.setExternalFirebaseSession(null);
          return {
            success: false,
            user: signedInUser,
            requiresEmailVerification: true,
            email: resolvedEmail,
            error: 'Please verify your email address to access RAVION.',
          };
        }

        const backendSync = await syncFirebaseSessionWithBackend(signedInUser, {
          forceRefresh: true,
          usernameHint: pendingUsernameHintRef.current,
        });

        if (!backendSync.ok || !backendSync.session) {
          const msg = backendSync.error || 'Unable to verify session with RAVION server.';
          setAuthError(msg);
          return {
            success: false,
            requiresEmailVerification: backendSync.code === 'EMAIL_NOT_VERIFIED',
            email: resolvedEmail,
            error: msg,
          };
        }

        setPendingVerificationUser(null);
        return {
          success: true,
          user: signedInUser,
          session: backendSync.session,
        };
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        return { success: false, error: msg };
      } finally {
        setIsSigningIn(false);
      }
    },
    []
  );

  /**
   * Sends a Firebase Password Reset email using either an Email address or Username handle.
   */
  const sendPasswordReset = useCallback(
    async (identifier: string): Promise<{ success: boolean; email?: string; error?: string }> => {
      setAuthError(null);
      const trimmed = identifier.trim();
      if (!trimmed) {
        return { success: false, error: 'Enter your email address or username first.' };
      }

      try {
        let targetEmail = trimmed.toLowerCase();
        if (!isEmailIdentifier(trimmed)) {
          const lookedUp = await lookupEmailByUsername(trimmed);
          if (!lookedUp) {
            return { success: false, error: mapFirebaseAuthError({ code: 'USERNAME_NOT_FOUND' }) };
          }
          targetEmail = lookedUp;
        }
        await sendPasswordResetEmail(auth, targetEmail);
        return { success: true, email: targetEmail };
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        return { success: false, error: msg };
      }
    },
    []
  );

  /**
   * Google Sign-In via `signInWithPopup` + stateless backend ID token verification.
   */
  const signInWithGoogle = useCallback(
    async (defaults?: {
      persona?: SyncedPersona;
      companionName?: string;
      preferredProvider?: SyncedProvider;
      locationLabel?: string | null;
    }): Promise<FirebaseAuthActionResult> => {
      setIsSigningIn(true);
      setAuthError(null);
      try {
        const result = await signInWithPopup(auth, googleProvider);
        const signedInUser = result.user;

        if (!signedInUser.emailVerified) {
          try {
            await sendEmailVerification(signedInUser);
          } catch {
            // Ignore secondary verification send error
          }
          setPendingVerificationUser(signedInUser);
          authProvider.setExternalFirebaseSession(null);
          return {
            success: false,
            user: signedInUser,
            requiresEmailVerification: true,
            email: signedInUser.email || undefined,
          };
        }

        const backendSync = await syncFirebaseSessionWithBackend(signedInUser, {
          forceRefresh: true,
        });
        if (!backendSync.ok || !backendSync.session) {
          const msg = backendSync.error || 'Unable to verify Google session with RAVION server.';
          setAuthError(msg);
          return { success: false, error: msg };
        }

        try {
          const profile = await ensureProfileDeduped(signedInUser, {
            persona: defaults?.persona || 'male',
            companionName: defaults?.companionName || 'RIVO',
            preferredProvider: defaults?.preferredProvider || 'gemini',
            locationLabel: defaults?.locationLabel,
          });
          if (profile) setCloudProfile(profile);
        } catch (profileErr) {
          const quotaLink = extractQuotaMessage(profileErr);
          if (quotaLink) setQuotaErrorUrl(quotaLink);
        }

        setPendingVerificationUser(null);
        return {
          success: true,
          user: signedInUser,
          session: backendSync.session,
        };
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        return { success: false, error: msg };
      } finally {
        setIsSigningIn(false);
      }
    },
    [ensureProfileDeduped]
  );

  /**
   * Resends verification link to the currently pending unverified user.
   */
  const resendVerificationEmail = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
  }> => {
    const targetUser = auth.currentUser || pendingVerificationUser;
    if (!targetUser) {
      return { success: false, error: 'No pending account found. Please sign in again.' };
    }
    try {
      await sendEmailVerification(targetUser);
      return { success: true };
    } catch (err) {
      return { success: false, error: mapFirebaseAuthError(err) };
    }
  }, [pendingVerificationUser]);

  /**
   * Reloads Firebase user status (`user.reload()`), force-refreshes the ID token (`getIdToken(true)`),
   * and completes backend session verification once `email_verified === true`.
   */
  const checkEmailVerificationAndContinue = useCallback(async (): Promise<{
    verified: boolean;
    session?: UserSession;
    error?: string;
  }> => {
    const targetUser = auth.currentUser || pendingVerificationUser;
    if (!targetUser) {
      return { verified: false, error: 'Session expired. Please sign in again.' };
    }
    try {
      await targetUser.reload();
      const refreshedUser = auth.currentUser || targetUser;
      if (!refreshedUser.emailVerified) {
        return {
          verified: false,
          error:
            'Your email is not verified yet. Open the verification link in your inbox (check Spam/Promotions), then click "I\'ve verified — Continue".',
        };
      }

      // Force token refresh so `email_verified: true` is embedded in the signed JWT claims
      const backendSync = await syncFirebaseSessionWithBackend(refreshedUser, {
        forceRefresh: true,
        usernameHint: pendingUsernameHintRef.current,
      });

      if (!backendSync.ok || !backendSync.session) {
        return {
          verified: false,
          error: backendSync.error || 'Could not confirm verified session with server.',
        };
      }

      setFirebaseUser(refreshedUser);
      setPendingVerificationUser(null);

      try {
        const profile = await ensureProfileDeduped(refreshedUser, {
          username: pendingUsernameHintRef.current,
          persona: 'male',
          companionName: 'RIVO',
          preferredProvider: 'gemini',
        });
        if (profile) {
          setCloudProfile(profile);
          pendingUsernameHintRef.current = undefined;
        }
      } catch (profileErr) {
        const quotaLink = extractQuotaMessage(profileErr);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
      }

      return { verified: true, session: backendSync.session };
    } catch (err) {
      return { verified: false, error: mapFirebaseAuthError(err) };
    }
  }, [pendingVerificationUser, ensureProfileDeduped]);

  const signOutFirebase = useCallback(async () => {
    setAuthError(null);
    setPendingVerificationUser(null);
    setCloudProfile(null);
    setSavedPlaces([]);
    setSyncedNotes([]);
    setCloudAutomations([]);
    setCloudMediaAssets([]);
    pendingUsernameHintRef.current = undefined;
    try {
      await signOut(auth);
    } catch {
      // Ignore if already signed out
    }
  }, []);

  const syncPreferences = useCallback(
    async (updates: {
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
    }) => {
      if (!uid || !emailVerified) return;
      try {
        await syncCloudUserPreferences(uid, updates);
        setCloudProfile((prev) => (prev ? { ...prev, ...updates } : prev));
      } catch (err) {
        if (isFirestoreOfflineError(err)) return;
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to sync preferences.'));
      }
    },
    [uid, emailVerified]
  );

  const syncConversationTurn = useCallback(
    async (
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
    ) => {
      if (!uid || !emailVerified) return;
      try {
        await syncConversationTurnToCloud(uid, sessionId, turn, meta);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
      }
    },
    [uid, emailVerified]
  );

  const loadCloudSessionTurns = useCallback(
    async (sessionId: string, maxTurns = 60): Promise<CloudConversationTurn[]> => {
      if (!uid || !emailVerified) return [];
      try {
        return await loadCloudConversationTurns(uid, sessionId, maxTurns);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        return [];
      }
    },
    [uid, emailVerified]
  );

  const savePlace = useCallback(
    async (place: {
      placeId: string;
      label: string;
      lat: number;
      lng: number;
      notes?: string;
    }): Promise<CloudSavedPlace | null> => {
      if (!uid || !emailVerified) {
        setAuthError('Verify your email to save pins to Firebase Cloud.');
        return null;
      }
      try {
        return await savePlaceToCloud(uid, place);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to save place to Firestore.'));
        return null;
      }
    },
    [uid, emailVerified]
  );

  const removeSavedPlace = useCallback(
    async (placeDocId: string) => {
      if (!uid || !emailVerified) return;
      try {
        await deleteSavedPlaceFromCloud(uid, placeDocId);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to remove saved place.'));
      }
    },
    [uid, emailVerified]
  );

  const addNote = useCallback(
    async (note: { title: string; content: string; tags?: string[] }) => {
      if (!uid || !emailVerified) return null;
      try {
        return await createCloudNote(uid, note);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to create cloud note.'));
        return null;
      }
    },
    [uid, emailVerified]
  );

  const updateNote = useCallback(
    async (noteId: string, patch: { title: string; content: string; tags?: string[] }) => {
      if (!uid || !emailVerified) return false;
      try {
        await updateCloudNote(uid, noteId, patch);
        return true;
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to update cloud note.'));
        return false;
      }
    },
    [uid, emailVerified]
  );

  const archiveNote = useCallback(
    async (noteId: string) => {
      if (!uid || !emailVerified) return false;
      try {
        await archiveCloudNote(uid, noteId);
        return true;
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to archive cloud note.'));
        return false;
      }
    },
    [uid, emailVerified]
  );

  const deleteNote = useCallback(
    async (noteId: string) => {
      if (!uid || !emailVerified) return false;
      try {
        await deleteCloudNote(uid, noteId);
        return true;
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        setAuthError(formatFirestoreUiError(err, 'Failed to delete cloud note.'));
        return false;
      }
    },
    [uid, emailVerified]
  );

  const syncAutomation = useCallback(
    async (workflow: {
      id: string;
      name: string;
      prompt: string;
      schedule: string;
      enabled: boolean;
      runCount?: number;
      lastRunAt?: number;
      lastResultPreview?: string;
    }): Promise<CloudAutomationWorkflow | null> => {
      if (!uid || !emailVerified) return null;
      try {
        const synced = await syncAutomationToCloud(uid, workflow);
        if (synced) {
          setCloudAutomations((prev) => {
            const exists = prev.some((item) => item.automationId === synced.automationId);
            return exists
              ? prev.map((item) => (item.automationId === synced.automationId ? synced : item))
              : [synced, ...prev];
          });
        }
        return synced;
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        return null;
      }
    },
    [uid, emailVerified]
  );

  const removeCloudAutomation = useCallback(
    async (automationId: string) => {
      if (!uid || !emailVerified) return;
      try {
        await deleteAutomationFromCloud(uid, automationId);
        setCloudAutomations((prev) =>
          prev.filter((item) => item.automationId !== automationId && item.id !== automationId)
        );
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
      }
    },
    [uid, emailVerified]
  );

  const refreshCloudAutomations = useCallback(async (): Promise<CloudAutomationWorkflow[]> => {
    if (!uid || !emailVerified) return [];
    try {
      const list = await listCloudAutomations(uid, 50);
      setCloudAutomations(list);
      return list;
    } catch (err) {
      const quotaLink = extractQuotaMessage(err);
      if (quotaLink) setQuotaErrorUrl(quotaLink);
      return [];
    }
  }, [uid, emailVerified]);

  const syncMediaAssetMetadata = useCallback(
    async (asset: MediaAsset): Promise<CloudMediaAssetMetadata | null> => {
      if (!uid || !emailVerified) return null;
      try {
        const synced = await syncMediaAssetMetadataToCloud(uid, asset);
        if (synced) {
          setCloudMediaAssets((prev) => {
            const exists = prev.some((item) => item.assetId === synced.assetId);
            return exists
              ? prev.map((item) => (item.assetId === synced.assetId ? synced : item))
              : [synced, ...prev];
          });
        }
        return synced;
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        return null;
      }
    },
    [uid, emailVerified]
  );

  const removeCloudMediaAssetMetadata = useCallback(
    async (assetId: string) => {
      if (!uid || !emailVerified) return;
      try {
        await deleteMediaAssetMetadataFromCloud(uid, assetId);
        setCloudMediaAssets((prev) =>
          prev.filter((item) => item.assetId !== assetId && item.id !== assetId)
        );
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
      }
    },
    [uid, emailVerified]
  );

  const refreshCloudMediaAssets = useCallback(async (): Promise<CloudMediaAssetMetadata[]> => {
    if (!uid || !emailVerified) return [];
    try {
      const list = await listCloudMediaAssetMetadata(uid, 50);
      setCloudMediaAssets(list);
      return list;
    } catch (err) {
      const quotaLink = extractQuotaMessage(err);
      if (quotaLink) setQuotaErrorUrl(quotaLink);
      return [];
    }
  }, [uid, emailVerified]);

  const deleteConversationThread = useCallback(
    async (sessionId: string): Promise<boolean> => {
      if (!uid || !emailVerified || !sessionId.trim()) return false;
      try {
        return await deleteCloudConversation(uid, sessionId);
      } catch (err) {
        const quotaLink = extractQuotaMessage(err);
        if (quotaLink) setQuotaErrorUrl(quotaLink);
        return false;
      }
    },
    [uid, emailVerified]
  );

  const clearAllCloudConversations = useCallback(async (): Promise<number> => {
    if (!uid || !emailVerified) return 0;
    try {
      return await clearAllCloudConversationsRemote(uid);
    } catch (err) {
      const quotaLink = extractQuotaMessage(err);
      if (quotaLink) setQuotaErrorUrl(quotaLink);
      return 0;
    }
  }, [uid, emailVerified]);

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        firebaseUser,
        pendingVerificationUser,
        cloudProfile,
        savedPlaces,
        syncedNotes,
        cloudAutomations,
        cloudMediaAssets,
        isSigningIn,
        authError,
        quotaErrorUrl,
        clearAuthError,
        signUpWithEmailPassword,
        signInWithEmailOrUsername,
        sendPasswordReset,
        signInWithGoogle,
        resendVerificationEmail,
        checkEmailVerificationAndContinue,
        signOutFirebase,
        syncPreferences,
        syncConversationTurn,
        loadCloudSessionTurns,
        deleteConversationThread,
        clearAllCloudConversations,
        savePlace,
        removeSavedPlace,
        addNote,
        updateNote,
        archiveNote,
        deleteNote,
        syncAutomation,
        removeCloudAutomation,
        refreshCloudAutomations,
        syncMediaAssetMetadata,
        removeCloudMediaAssetMetadata,
        refreshCloudMediaAssets,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used within a FirebaseProvider');
  }
  return ctx;
}
