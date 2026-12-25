/**
 * RAVION Server-Side Firestore Notes Bridge
 *
 * Reads, searches, and creates user-owned Workspace Notes at
 * `/users/{uid}/notes/{noteId}` through the Firestore REST API using the
 * caller's own verified Firebase ID token (`Authorization: Bearer <idToken>`).
 *
 * Security invariants:
 * - Zero `firebase-admin` IAM roles required; Firestore enforces `firestore.rules`
 *   (`email_verified == true` and strict `uid == request.auth.uid` ownership).
 * - Validates document IDs, title/content lengths, and tag arrays verbatim
 *   against `firestore.rules` (`isValidSyncedNote`).
 * - Never stores or logs the caller's raw Firebase ID token.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isLikelyJwtToken } from '../auth/firebaseAdminVerifier.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const NOTE_TITLE_MAX = 120;
const NOTE_CONTENT_MAX = 2000;
const NOTE_MAX_TAGS = 8;
const NOTE_TAG_MAX_LEN = 32;

export interface BridgeWorkspaceNote {
  id: string;
  uid: string;
  title: string;
  content: string;
  status: 'active' | 'archived';
  tags: string[];
  createdAtMs?: number;
  updatedAtMs?: number;
}

export type FirestoreNotesFetchFn = typeof fetch;

interface FirebaseAppletProjectConfig {
  projectId: string;
  databaseId: string;
}

let cachedConfig: FirebaseAppletProjectConfig | null | undefined;
let customFetchFnForTest: FirestoreNotesFetchFn | null = null;

export function setFirestoreNotesFetchForTest(fetchFn: FirestoreNotesFetchFn | null): void {
  customFetchFnForTest = fetchFn;
}

export function resetFirestoreNotesConfigCacheForTest(): void {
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
      // Try next config location
    }
  }

  cachedConfig = null;
  return null;
}

function sanitizeBearerToken(rawIdToken?: string): string | null {
  const clean = String(rawIdToken || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  return isLikelyJwtToken(clean) ? clean : null;
}

interface FirestoreRestValue {
  stringValue?: string;
  timestampValue?: string;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function readTimestampMs(raw?: string): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseNoteDocument(doc: FirestoreRestDocument, expectedUid: string): BridgeWorkspaceNote | null {
  const fields = doc.fields;
  if (!fields) return null;

  const uid = fields.uid?.stringValue?.trim();
  if (!uid || uid !== expectedUid) return null;

  const title = fields.title?.stringValue?.trim();
  const content = fields.content?.stringValue?.trim();
  if (!title || !content) return null;

  const rawStatus = fields.status?.stringValue;
  const status: 'active' | 'archived' = rawStatus === 'archived' ? 'archived' : 'active';

  const rawTags = fields.tags?.arrayValue?.values || [];
  const tags = rawTags
    .map((v) => (typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''))
    .filter(Boolean)
    .slice(0, NOTE_MAX_TAGS);

  const docName = typeof doc.name === 'string' ? doc.name : '';
  const idSegment = docName.split('/').pop()?.trim() || '';
  if (!VALID_ID_PATTERN.test(idSegment)) return null;

  return {
    id: idSegment,
    uid,
    title: title.slice(0, NOTE_TITLE_MAX),
    content: content.slice(0, NOTE_CONTENT_MAX),
    status,
    tags,
    createdAtMs: readTimestampMs(fields.createdAt?.timestampValue),
    updatedAtMs: readTimestampMs(fields.updatedAt?.timestampValue),
  };
}

export function sanitizeNoteTagsForBridge(rawTags?: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawTags) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, NOTE_TAG_MAX_LEN);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= NOTE_MAX_TAGS) break;
  }
  return out;
}

export interface NotesBridgeResult<T> {
  ok: boolean;
  data?: T;
  unavailableReason?: string;
}

export async function listNotesFromFirestoreWithIdToken(params: {
  userId: string;
  rawIdToken?: string;
  limit?: number;
  status?: 'active' | 'archived' | 'all';
}): Promise<NotesBridgeResult<BridgeWorkspaceNote[]>> {
  const userId = (params.userId || '').trim();
  if (!VALID_ID_PATTERN.test(userId)) {
    return { ok: false, unavailableReason: 'Invalid user identifier for Workspace Notes lookup.' };
  }

  const token = sanitizeBearerToken(params.rawIdToken);
  if (!token) {
    return {
      ok: false,
      unavailableReason: 'Verified Firebase ID token unavailable for Workspace Notes access.',
    };
  }

  const config = loadFirebaseProjectConfig();
  if (!config) {
    return { ok: false, unavailableReason: 'Cloud Workspace Notes database is not configured.' };
  }

  const fetchImpl = customFetchFnForTest || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, unavailableReason: 'Network fetch runtime unavailable.' };
  }

  const pageSize = Math.min(Math.max(Math.round(params.limit || 25), 1), 50);
  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.databaseId)}/documents/users/${encodeURIComponent(
    userId
  )}:runQuery`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchImpl(queryUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'notes' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'uid' },
              op: 'EQUAL',
              value: { stringValue: userId },
            },
          },
          limit: pageSize,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        unavailableReason: `Workspace Notes query declined (HTTP ${response.status}).`,
      };
    }

    const rows = (await response.json()) as Array<{ document?: FirestoreRestDocument }>;
    const statusFilter = params.status || 'active';
    const notes: BridgeWorkspaceNote[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row?.document) continue;
      const parsed = parseNoteDocument(row.document, userId);
      if (!parsed) continue;
      if (statusFilter !== 'all' && parsed.status !== statusFilter) continue;
      notes.push(parsed);
    }

    notes.sort((a, b) => (b.updatedAtMs || b.createdAtMs || 0) - (a.updatedAtMs || a.createdAtMs || 0));
    return { ok: true, data: notes };
  } catch (err) {
    return {
      ok: false,
      unavailableReason: `Workspace Notes lookup failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function searchNotesFromFirestoreWithIdToken(params: {
  userId: string;
  rawIdToken?: string;
  query: string;
  limit?: number;
}): Promise<NotesBridgeResult<BridgeWorkspaceNote[]>> {
  const listResult = await listNotesFromFirestoreWithIdToken({
    userId: params.userId,
    rawIdToken: params.rawIdToken,
    limit: 50,
    status: 'all',
  });
  if (!listResult.ok || !listResult.data) {
    return listResult;
  }

  const q = (params.query || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Math.round(params.limit || 10), 1), 25);
  const matches = !q
    ? listResult.data
    : listResult.data.filter((note) => {
        const haystack = `${note.title} ${note.content} ${note.tags.join(' ')}`.toLowerCase();
        return haystack.includes(q);
      });

  return { ok: true, data: matches.slice(0, limit) };
}

export async function createNoteInFirestoreWithIdToken(params: {
  userId: string;
  rawIdToken?: string;
  title: string;
  content: string;
  tags?: string[];
  noteId?: string;
}): Promise<NotesBridgeResult<BridgeWorkspaceNote>> {
  const userId = (params.userId || '').trim();
  if (!VALID_ID_PATTERN.test(userId)) {
    return { ok: false, unavailableReason: 'Invalid user identifier for note creation.' };
  }

  const token = sanitizeBearerToken(params.rawIdToken);
  if (!token) {
    return {
      ok: false,
      unavailableReason: 'Verified Firebase ID token unavailable to create Workspace Note.',
    };
  }

  const config = loadFirebaseProjectConfig();
  if (!config) {
    return { ok: false, unavailableReason: 'Cloud Workspace Notes database is not configured.' };
  }

  const cleanTitle = String(params.title || '').trim().slice(0, NOTE_TITLE_MAX);
  const cleanContent = String(params.content || '').trim().slice(0, NOTE_CONTENT_MAX);
  if (!cleanTitle || !cleanContent) {
    return { ok: false, unavailableReason: 'Note title and content are required.' };
  }

  const cleanTags = sanitizeNoteTagsForBridge(params.tags);
  const candidateId =
    params.noteId && VALID_ID_PATTERN.test(params.noteId)
      ? params.noteId
      : `agent_note_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const fetchImpl = customFetchFnForTest || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, unavailableReason: 'Network fetch runtime unavailable.' };
  }

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.databaseId)}/documents:commit`;
  const documentName = `projects/${config.projectId}/databases/${config.databaseId}/documents/users/${userId}/notes/${candidateId}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchImpl(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: documentName,
              fields: {
                uid: { stringValue: userId },
                title: { stringValue: cleanTitle },
                content: { stringValue: cleanContent },
                status: { stringValue: 'active' },
                tags: {
                  arrayValue: {
                    values: cleanTags.map((t) => ({ stringValue: t })),
                  },
                },
              },
            },
            currentDocument: { exists: false },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        unavailableReason: `Workspace Note save declined (HTTP ${response.status}).`,
      };
    }

    const now = Date.now();
    return {
      ok: true,
      data: {
        id: candidateId,
        uid: userId,
        title: cleanTitle,
        content: cleanContent,
        status: 'active',
        tags: cleanTags,
        createdAtMs: now,
        updatedAtMs: now,
      },
    };
  } catch (err) {
    return {
      ok: false,
      unavailableReason: `Workspace Note save failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
