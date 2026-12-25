/**
 * Optional Semantic & Knowledge Graph Backend Config Hook
 *
 * Defaults cleanly to deterministic local derivation over live SQLite/Firestore
 * workspace records so offline/local-first mode works with zero external vector DB.
 * Future embeddings or graph-extraction backends can plug in via registerSemanticBackend().
 */

export type SemanticBackendMode = 'local_derived' | 'external_vector' | 'hybrid';

export interface SemanticBackendConfig {
  mode: SemanticBackendMode;
  vectorEnabled: boolean;
  graphExtractionEnabled: boolean;
  label: string;
  description: string;
}

const DEFAULT_SEMANTIC_BACKEND_CONFIG: SemanticBackendConfig = {
  mode: 'local_derived',
  vectorEnabled: false,
  graphExtractionEnabled: false,
  label: 'LOCAL / DERIVED',
  description:
    'Deterministic local keyword & entity-relation derivation over synced workspace records. No external vector DB configured.',
};

let activeConfig: SemanticBackendConfig = { ...DEFAULT_SEMANTIC_BACKEND_CONFIG };

export function getSemanticBackendConfig(): SemanticBackendConfig {
  return { ...activeConfig };
}

export function registerSemanticBackend(
  overrides: Partial<SemanticBackendConfig>
): SemanticBackendConfig {
  activeConfig = {
    ...DEFAULT_SEMANTIC_BACKEND_CONFIG,
    ...overrides,
  };
  return getSemanticBackendConfig();
}

export function resetSemanticBackendConfig(): void {
  activeConfig = { ...DEFAULT_SEMANTIC_BACKEND_CONFIG };
}
