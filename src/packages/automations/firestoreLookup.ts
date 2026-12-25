/**
 * RAVION Server-Side Firestore Automation Lookup
 *
 * Resolves a user's Firestore-synced prompt automation workflow via the
 * Firestore REST API using the caller's own verified Firebase ID token
 * (`Authorization: Bearer <idToken>`).
 *
 * Because this sends the user's verified ID token directly to Firestore:
 * - Cloud Firestore enforces `firestore.rules` (`email_verified == true` and owner check).
 * - Zero `firebase-admin` IAM roles are required (works on Starter Tier & Cloud Run).
 * - Automatically rehydrates local SQLite after Cloud Run cold starts / restarts.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isLikelyJwtToken } from '../auth/firebaseAdminVerifier.ts';
import { AutomationSchedule } from '../storage/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_SCHEDULES = new Set<AutomationSchedule>(['manual', 'hourly', 'daily', 'weekly']);

export interface ResolvedFirestoreAutomation {
  id: string;
  userId: string;
  name: string;
  prompt: string;
  schedule: AutomationSchedule;
  enabled: boolean;
  runCount: number;
  lastRunAt?: number;
  lastResultPreview?: string;
  createdAt?: number;
}

export type AutomationFirestoreFetchFn = typeof fetch;

interface FirebaseAppletProjectConfig {
  projectId: string;
  databaseId: string;
}

let cachedConfig: FirebaseAppletProjectConfig | null | undefined;
let customFetchFnForTest: AutomationFirestoreFetchFn | null = null;

export function setFirestoreAutomationFetchForTest(
  fetchFn: AutomationFirestoreFetchFn | null
): void {
  customFetchFnForTest = fetchFn;
}

export function resetFirestoreConfigCacheForTest(): void {
  cachedConfig = undefined;
}

function loadFirebaseProjectConfig(): FirebaseAppletProjectConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;

  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '../../../firebase-applet-config.json'),
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
      const rawDb =
        typeof parsed.firestoreDatabaseId === 'string' ? parsed.firestoreDatabaseId.trim() : '';
      const databaseId =
        rawDb && rawDb !== 'remixed-firestore-database-id' ? rawDb : '(default)';

      if (projectId && projectId !== 'remixed-project-id') {
        cachedConfig = { projectId, databaseId };
        return cachedConfig;
      }
    } catch {
      // Try next candidate
    }
  }

  cachedConfig = null;
  return null;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number;
  timestampValue?: string;
}

function readStringField(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): string | undefined {
  const val = fields?.[key]?.stringValue;
  return typeof val === 'string' ? val.trim() : undefined;
}

function readNumberField(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): number | undefined {
  const field = fields?.[key];
  if (!field) return undefined;
  if (typeof field.integerValue === 'number' && Number.isFinite(field.integerValue)) {
    return field.integerValue;
  }
  if (typeof field.integerValue === 'string' && /^-?\d+$/.test(field.integerValue.trim())) {
    const parsed = Number(field.integerValue.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (typeof field.doubleValue === 'number' && Number.isFinite(field.doubleValue)) {
    return field.doubleValue;
  }
  return undefined;
}

function readTimestampFieldMs(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): number | undefined {
  const raw = fields?.[key]?.timestampValue;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Fetches a single automation workflow document from `/users/{userId}/automations/{workflowId}`
 * in Firestore using the caller's verified Firebase ID token. Returns `null` if unavailable.
 */
export async function fetchAutomationFromFirestoreWithIdToken(params: {
  userId: string;
  workflowId: string;
  rawIdToken?: string;
}): Promise<ResolvedFirestoreAutomation | null> {
  const userId = (params.userId || '').trim();
  const workflowId = (params.workflowId || '').trim();
  const cleanToken = String(params.rawIdToken || '')
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!VALID_ID_PATTERN.test(userId) || !VALID_ID_PATTERN.test(workflowId)) {
    return null;
  }
  if (!isLikelyJwtToken(cleanToken)) {
    return null;
  }

  const config = loadFirebaseProjectConfig();
  if (!config) {
    return null;
  }

  const fetchImpl = customFetchFnForTest || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return null;
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.databaseId)}/documents/users/${encodeURIComponent(
    userId
  )}/automations/${encodeURIComponent(workflowId)}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const doc = (await response.json()) as {
      fields?: Record<string, FirestoreRestValue>;
    };
    const fields = doc?.fields;
    if (!fields) {
      return null;
    }

    const docUid = readStringField(fields, 'uid');
    if (docUid && docUid !== userId) {
      return null;
    }

    const name = readStringField(fields, 'name')?.slice(0, 120);
    const prompt = readStringField(fields, 'prompt')?.slice(0, 4000);
    if (!name || !prompt) {
      return null;
    }

    const rawSchedule = readStringField(fields, 'schedule') as AutomationSchedule | undefined;
    const schedule: AutomationSchedule =
      rawSchedule && VALID_SCHEDULES.has(rawSchedule) ? rawSchedule : 'manual';

    const enabled =
      typeof fields.enabled?.booleanValue === 'boolean' ? fields.enabled.booleanValue : true;
    const rawRunCount = readNumberField(fields, 'runCount');
    const runCount =
      typeof rawRunCount === 'number' && rawRunCount >= 0
        ? Math.min(1_000_000, Math.round(rawRunCount))
        : 0;
    const rawLastRunAt = readNumberField(fields, 'lastRunAtMs');
    const lastRunAt =
      typeof rawLastRunAt === 'number' && rawLastRunAt > 0
        ? Math.round(rawLastRunAt)
        : undefined;
    const lastResultPreview = readStringField(fields, 'lastResultPreview')?.slice(0, 600);
    const createdAt = readTimestampFieldMs(fields, 'createdAt');

    return {
      id: workflowId,
      userId,
      name,
      prompt,
      schedule,
      enabled,
      runCount,
      lastRunAt,
      lastResultPreview,
      createdAt,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
