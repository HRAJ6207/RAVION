/**
 * RAVION Firebase Client SDK Initialization, Connection Check & Structured Error Handler
 *
 * Uses the provisioned named Firestore database (`firebaseConfig.firestoreDatabaseId`)
 * and Google Authentication via signInWithPopup.
 */
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Firebase JS SDK 13.5+ uses modern Fetch streams with automatic buffering-proxy
// detection (`experimentalAutoDetectLongPolling: true`) by default. Passing
// `firestoreDatabaseId` explicitly binds to the provisioned named database.
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/**
 * Detects transient Firestore network/offline errors (`unavailable` / `client is offline`)
 * so background reads and profile hydration can degrade cleanly to local SQLite and retry
 * when connectivity returns, while real permission/validation errors still surface via
 * `handleFirestoreError`.
 */
export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'firestore/unavailable' ||
    message.includes('the client is offline') ||
    message.includes('client is offline') ||
    message.includes('could not reach cloud firestore') ||
    message.includes("backend didn't respond")
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inFlightConnectionCheck: Promise<boolean> | null = null;
let hasCompletedConnectionCheck = false;

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  const activeUid = auth.currentUser?.emailVerified ? auth.currentUser.uid : null;
  if (!activeUid) {
    return true;
  }
  if (inFlightConnectionCheck) {
    return inFlightConnectionCheck;
  }

  inFlightConnectionCheck = (async () => {
    try {
      await getDocFromServer(doc(db, 'users', activeUid));
      hasCompletedConnectionCheck = true;
      return true;
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        await enableNetwork(db).catch(() => {});
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ravion-firestore-offline'));
        }
        return false;
      }
      hasCompletedConnectionCheck = true;
      return true;
    } finally {
      inFlightConnectionCheck = null;
    }
  })();

  return inFlightConnectionCheck;
}

// Execute connectivity check only once a verified user session is active (never on unauthenticated landing load)
if (typeof window !== 'undefined' && !import.meta.env?.VITEST) {
  onAuthStateChanged(auth, (user) => {
    if (
      user?.emailVerified &&
      !hasCompletedConnectionCheck &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void testConnection();
    }
  });

  window.addEventListener('online', () => {
    if (!auth.currentUser?.emailVerified) return;
    void enableNetwork(db)
      .catch(() => {})
      .then(() => testConnection());
  });
}
