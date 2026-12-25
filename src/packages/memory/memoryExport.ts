/**
 * RAVION Memory Visualizer Search & Sanitized Export Utilities
 *
 * - Pure live client-side filtering across all 8 hydrated memory tiers.
 * - Strict export sanitization scoped to the signed-in user:
 *   excludes raw binary blobs/data URLs, redacts credentials/tokens/secrets via
 *   BoundaryGuard, and enforces white-label sanitization.
 */
import { MemoryTier } from './types.ts';
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { sanitizeUserFacingModelText } from '../../shared/ravionBrandSanitizer.ts';
import { SemanticBackendConfig } from './semanticBackendConfig.ts';

export interface ExportableMemoryEntry {
  id: string;
  tier: MemoryTier;
  title: string;
  content: string;
  timestamp: number;
  privacy: 'USER_PRIVATE';
  tags: string[];
}

export interface MemoryExportSnapshot {
  schemaVersion: 'ravion.memory.export.v1';
  exportedAt: string;
  ownerUserId: string;
  ownerLabel: string;
  notice: string;
  semanticBackend: {
    mode: SemanticBackendConfig['mode'];
    label: string;
    vectorEnabled: boolean;
    graphExtractionEnabled: boolean;
  };
  tierCounts: Record<MemoryTier, number>;
  totalEntries: number;
  entries: ExportableMemoryEntry[];
}

export const MEMORY_TIER_ORDER: MemoryTier[] = [
  'WORKING',
  'CONVERSATION',
  'EPISODIC',
  'SEMANTIC',
  'PROJECT',
  'USER',
  'KNOWLEDGE_GRAPH',
  'LONG_TERM_ARCHIVE',
];

const INLINE_DATA_URL_REGEX =
  /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*;base64,[A-Za-z0-9+/=_\-\s]{32,}/gi;
const LONG_BASE64_BLOB_REGEX = /\b[A-Za-z0-9+/]{160,}={0,2}\b/g;

function stripBinaryBlobs(text: string): string {
  if (!text) return '';
  return text
    .replace(INLINE_DATA_URL_REGEX, '[BINARY_EXCLUDED]')
    .replace(LONG_BASE64_BLOB_REGEX, '[BINARY_EXCLUDED]');
}

function sanitizeExportText(raw: string): string {
  const withoutBinary = stripBinaryBlobs(String(raw || ''));
  const withoutSecrets = boundaryGuard.scanForSecrets(withoutBinary).redactedText;
  return sanitizeUserFacingModelText(withoutSecrets);
}

/**
 * Multi-term case-insensitive search across memory entry fields.
 */
export function filterMemoryEntriesByQuery<
  T extends { title: string; content: string; tags: string[]; id?: string; tier?: string },
>(entries: T[], rawQuery: string): T[] {
  const trimmed = (rawQuery || '').trim().toLowerCase();
  if (!trimmed) return entries;
  const terms = trimmed.split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const haystack = [
      entry.title,
      entry.content,
      entry.id || '',
      entry.tier || '',
      ...(entry.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Sanitizes a single memory entry for safe user-scoped export.
 */
export function sanitizeMemoryEntryForExport(
  entry: ExportableMemoryEntry
): ExportableMemoryEntry {
  return {
    id: sanitizeExportText(entry.id).slice(0, 160),
    tier: entry.tier,
    title: sanitizeExportText(entry.title).slice(0, 240),
    content: sanitizeExportText(entry.content).slice(0, 4000),
    timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : 0,
    privacy: 'USER_PRIVATE',
    tags: (entry.tags || [])
      .map((tag) => sanitizeExportText(tag).slice(0, 64))
      .filter(Boolean)
      .slice(0, 16),
  };
}

/**
 * Builds a sanitized, user-scoped snapshot across all 8 memory tiers.
 * Throws if ownerUserId is missing so unauthenticated exports cannot occur.
 */
export function buildSanitizedMemorySnapshot(params: {
  ownerUserId: string;
  ownerLabel: string;
  entriesByTier: Record<MemoryTier, ExportableMemoryEntry[]>;
  semanticBackend: SemanticBackendConfig;
  nowMs?: number;
}): MemoryExportSnapshot {
  const ownerUserId = (params.ownerUserId || '').trim();
  if (!ownerUserId) {
    throw new Error('Sign in is required to export your private memory snapshot.');
  }

  const tierCounts: Record<MemoryTier, number> = {
    WORKING: 0,
    CONVERSATION: 0,
    EPISODIC: 0,
    SEMANTIC: 0,
    PROJECT: 0,
    USER: 0,
    KNOWLEDGE_GRAPH: 0,
    LONG_TERM_ARCHIVE: 0,
  };

  const entries: ExportableMemoryEntry[] = [];
  for (const tier of MEMORY_TIER_ORDER) {
    const rawList = params.entriesByTier[tier] || [];
    const sanitizedList = rawList.map(sanitizeMemoryEntryForExport);
    tierCounts[tier] = sanitizedList.length;
    entries.push(...sanitizedList);
  }

  const exportedAt = new Date(params.nowMs ?? Date.now()).toISOString();

  return {
    schemaVersion: 'ravion.memory.export.v1',
    exportedAt,
    ownerUserId,
    ownerLabel: sanitizeExportText(params.ownerLabel || 'Operator').slice(0, 120),
    notice:
      'User-scoped RAVION memory snapshot. Raw binary media blobs, API keys, passwords, and auth tokens are excluded.',
    semanticBackend: {
      mode: params.semanticBackend.mode,
      label: params.semanticBackend.label,
      vectorEnabled: params.semanticBackend.vectorEnabled,
      graphExtractionEnabled: params.semanticBackend.graphExtractionEnabled,
    },
    tierCounts,
    totalEntries: entries.length,
    entries,
  };
}

export function formatMemoryExportJson(snapshot: MemoryExportSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

export function formatMemoryExportMarkdown(snapshot: MemoryExportSnapshot): string {
  const lines: string[] = [
    '# RAVION Unified Memory Snapshot',
    '',
    `- **Schema:** \`${snapshot.schemaVersion}\``,
    `- **Exported At:** ${snapshot.exportedAt}`,
    `- **Owner:** ${snapshot.ownerLabel} (\`${snapshot.ownerUserId}\`)`,
    `- **Total Entries:** ${snapshot.totalEntries}`,
    `- **Semantic & Graph Mode:** ${snapshot.semanticBackend.label}`,
    '',
    `> ${snapshot.notice}`,
    '',
  ];

  for (const tier of MEMORY_TIER_ORDER) {
    const tierEntries = snapshot.entries.filter((e) => e.tier === tier);
    const tierLabel =
      tier === 'SEMANTIC' || tier === 'KNOWLEDGE_GRAPH'
        ? `${tier} (${snapshot.semanticBackend.label})`
        : tier;
    lines.push(`## ${tierLabel} (${tierEntries.length})`);
    lines.push('');

    if (tierEntries.length === 0) {
      lines.push('_No entries recorded in this tier._');
      lines.push('');
      continue;
    }

    for (const entry of tierEntries) {
      const dateIso = entry.timestamp > 0 ? new Date(entry.timestamp).toISOString() : 'unknown';
      const tagsText = entry.tags.length ? entry.tags.map((t) => `#${t}`).join(' ') : 'none';
      lines.push(`### ${entry.title}`);
      lines.push(`- **ID:** \`${entry.id}\` · **Date:** ${dateIso} · **Privacy:** ${entry.privacy}`);
      lines.push(`- **Tags:** ${tagsText}`);
      lines.push('');
      lines.push(entry.content);
      lines.push('');
    }
  }

  return lines.join('\n');
}
