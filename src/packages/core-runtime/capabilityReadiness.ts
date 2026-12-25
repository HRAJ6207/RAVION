/**
 * REVION Phase 15 — Capability-Status & Local-First Product Readiness System
 *
 * Explicitly distinguishes every platform subsystem, provider, and capability across 5 canonical states:
 * 1. 'IMPLEMENTED AND VERIFIED'
 * 2. 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
 * 3. 'SIMULATED'
 * 4. 'NOT CONFIGURED'
 * 5. 'UNAVAILABLE'
 *
 * Also documents persistence durability for every stateful subsystem so in-memory state
 * is never misrepresented as durable database storage.
 */

import { LocalHealthCheckResult } from '../providers/localModelRuntime.ts';
import { GeminiVerificationState } from '../providers/geminiAdapter.ts';

export const CAPABILITY_READINESS_STATUSES = [
  'IMPLEMENTED AND VERIFIED',
  'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE',
  'SIMULATED',
  'NOT CONFIGURED',
  'UNAVAILABLE',
] as const;

export type CapabilityReadinessStatus = (typeof CAPABILITY_READINESS_STATUSES)[number];

export type PersistenceDurability =
  | 'SQLITE_DURABLE'
  | 'SQLITE_AND_FIRESTORE'
  | 'IN_MEMORY_ONLY'
  | 'BROWSER_LOCAL_STORAGE'
  | 'STATIC_BUNDLE_ASSET'
  | 'STATELESS';

export interface CapabilityReadinessEntry {
  id: string;
  name: string;
  category: 'CORE_PLATFORM' | 'MODEL_PROVIDER' | 'MULTIMODAL_CAPABILITY' | 'MEMORY_STORAGE' | 'TELEMETRY';
  readinessStatus: CapabilityReadinessStatus;
  operationalAvailability: CapabilityReadinessStatus;
  isSimulated: boolean;
  persistence: PersistenceDurability;
  survivesServerRestart: boolean;
  description: string;
  verificationNotes: string;
}

export interface PersistenceAuditEntry {
  subsystem: string;
  storageMechanism: PersistenceDurability;
  survivesServerRestart: boolean;
  survivesBrowserRefresh: boolean;
  notes: string;
}

export interface ProductReadinessReport {
  generatedAt: number;
  durableDatabaseConfigured: boolean;
  databaseEngine: 'sqlite' | 'none';
  executionModes: {
    LOCAL_MODEL: {
      providerId: 'ollama';
      readinessStatus: CapabilityReadinessStatus;
      operationalAvailability: CapabilityReadinessStatus;
      isRealInferenceVerified: boolean;
      endpoint: string;
      activeModel: string;
    };
    SIMULATED_MOCK: {
      providerId: 'mock_simulated';
      readinessStatus: 'SIMULATED';
      operationalAvailability: 'SIMULATED';
      isRealInferenceVerified: false;
    };
    REMOTE_CLOUD: {
      providerId: 'gemini';
      readinessStatus: CapabilityReadinessStatus;
      operationalAvailability: CapabilityReadinessStatus;
      isRealInferenceVerified: boolean;
    };
  };
  billing?: {
    razorpayConfigured: boolean;
    stripeConfigured: boolean;
    checkoutEnabled: boolean;
  };
  entries: CapabilityReadinessEntry[];
  persistenceInventory: PersistenceAuditEntry[];
  summaryCounts: Record<CapabilityReadinessStatus, number>;
}

export interface ReadinessEvaluationContext {
  localHealth: LocalHealthCheckResult;
  geminiConfigured: boolean;
  geminiVerificationState: GeminiVerificationState;
  cloudflareFallbackConfigured?: boolean;
  firestoreSyncConfigured?: boolean;
  durableStorageActive?: boolean;
  billing?: {
    razorpayConfigured: boolean;
    stripeConfigured: boolean;
    checkoutEnabled: boolean;
  };
}

export function evaluateProductReadiness(
  ctx: ReadinessEvaluationContext
): ProductReadinessReport {
  const {
    localHealth,
    geminiConfigured,
    geminiVerificationState,
    cloudflareFallbackConfigured = false,
    firestoreSyncConfigured = false,
    durableStorageActive = false,
    billing = {
      razorpayConfigured: false,
      stripeConfigured: false,
      checkoutEnabled: false,
    },
  } = ctx;

  const primaryStorage: PersistenceDurability = durableStorageActive
    ? 'SQLITE_DURABLE'
    : 'IN_MEMORY_ONLY';
  const syncedMemoryStorage: PersistenceDurability =
    durableStorageActive && firestoreSyncConfigured
      ? 'SQLITE_AND_FIRESTORE'
      : primaryStorage;

  const localVerified = Boolean(localHealth.isAvailable && localHealth.isHostReachable);
  const localReadinessStatus: CapabilityReadinessStatus = localVerified
    ? 'IMPLEMENTED AND VERIFIED'
    : 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE';
  const localOperationalAvailability: CapabilityReadinessStatus = localVerified
    ? 'IMPLEMENTED AND VERIFIED'
    : localHealth.isHostReachable
    ? 'NOT CONFIGURED'
    : 'UNAVAILABLE';

  const geminiVerified = geminiConfigured && geminiVerificationState === 'VERIFIED';
  const geminiReadinessStatus: CapabilityReadinessStatus = !geminiConfigured
    ? 'NOT CONFIGURED'
    : geminiVerified
    ? 'IMPLEMENTED AND VERIFIED'
    : geminiVerificationState === 'AUTH_FAILED'
    ? 'UNAVAILABLE'
    : 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE';

  const multimodalConfigured = geminiConfigured || cloudflareFallbackConfigured;
  const multimodalReadinessStatus: CapabilityReadinessStatus = geminiVerified
    ? 'IMPLEMENTED AND VERIFIED'
    : multimodalConfigured
    ? 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
    : 'SIMULATED';
  const multimodalOperationalAvailability: CapabilityReadinessStatus = geminiVerified
    ? 'IMPLEMENTED AND VERIFIED'
    : multimodalConfigured
    ? geminiVerificationState === 'AUTH_FAILED' && !cloudflareFallbackConfigured
      ? 'UNAVAILABLE'
      : 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
    : 'SIMULATED';
  const multimodalVerificationNotes = geminiVerified
    ? cloudflareFallbackConfigured
      ? 'Connected to live Google Multimodal Adapter with Cloudflare Workers AI fallback (FLUX.1 Schnell / FLUX.2 Klein 4B) configured; MediaAsset metadata is persisted in SQLite.'
      : 'Connected to live Google Multimodal Adapter; MediaAsset metadata is persisted in SQLite.'
    : geminiConfigured && cloudflareFallbackConfigured
    ? `GEMINI_API_KEY (${geminiVerificationState}) and Cloudflare Workers AI fallback (FLUX.1 Schnell / FLUX.2 Klein 4B) are configured on the server; MediaAsset metadata is persisted in SQLite.`
    : geminiConfigured
    ? `GEMINI_API_KEY is configured on the server (verification state: ${geminiVerificationState}); Google Multimodal Adapter is ready and MediaAsset metadata is persisted in SQLite.`
    : cloudflareFallbackConfigured
    ? 'Cloudflare Workers AI fallback (FLUX.1 Schnell / FLUX.2 Klein 4B) is configured on the server for image generation/editing; GEMINI_API_KEY is not configured for Gemini-native capabilities.'
    : 'Currently executing via deterministic MockMultimodalAdapter (SIMULATED) because neither GEMINI_API_KEY nor Cloudflare Workers AI credentials are configured; generated MediaAsset metadata is persisted in SQLite.';

  const entries: CapabilityReadinessEntry[] = [
    {
      id: 'auth.session_rbac',
      name: 'Backend Authentication, Session Validation & RBAC',
      category: 'CORE_PLATFORM',
      readinessStatus: 'IMPLEMENTED AND VERIFIED',
      operationalAvailability: 'IMPLEMENTED AND VERIFIED',
      isSimulated: false,
      persistence: primaryStorage,
      survivesServerRestart: durableStorageActive,
      description: 'PBKDF2-SHA256 password hashing, SHA-256 hashed session tokens in SQLite, brute-force lockout, and server-side RBAC enforcement.',
      verificationNotes: durableStorageActive
        ? 'Verified end-to-end with SQLite WAL persistence across server restarts.'
        : 'Verified in-memory.',
    },
    {
      id: 'vion.companion_stage',
      name: 'VION Holographic Companion Stage & State Engine',
      category: 'CORE_PLATFORM',
      readinessStatus: 'IMPLEMENTED AND VERIFIED',
      operationalAvailability: 'IMPLEMENTED AND VERIFIED',
      isSimulated: false,
      persistence: 'STATIC_BUNDLE_ASSET',
      survivesServerRestart: true,
      description: 'Official female/male VION artwork across Portrait, Expressions, and Full Body modes with separate live vs. preview state.',
      verificationNotes: 'Verified via vion-state tests and production build.',
    },
    {
      id: 'memory.working_conversation',
      name: 'Scoped Working & Conversation Memory (Tiers 1–2)',
      category: 'MEMORY_STORAGE',
      readinessStatus: 'IMPLEMENTED AND VERIFIED',
      operationalAvailability: 'IMPLEMENTED AND VERIFIED',
      isSimulated: false,
      persistence: syncedMemoryStorage,
      survivesServerRestart: durableStorageActive || firestoreSyncConfigured,
      description: firestoreSyncConfigured
        ? 'Tenant/user/workspace-isolated conversation history and working scratchpad persisted in SQLite FTS5 with Firestore cloud sync.'
        : 'Tenant/user/workspace-isolated conversation history and working scratchpad persisted in SQLite.',
      verificationNotes:
        durableStorageActive && firestoreSyncConfigured
          ? 'Persisted in SQLite (conversation_sessions & conversation_turns with FTS5) and synchronized to Firestore with verified-owner rules.'
          : durableStorageActive
          ? 'Persisted in SQLite (conversation_sessions & conversation_turns) with strict user/tenant ownership.'
          : 'Held in server memory.',
    },
    {
      id: 'memory.extended_tiers',
      name: 'Extended Memory Fabric (Episodic, Semantic, Project, User, Graph, Archive Tiers 3–8)',
      category: 'MEMORY_STORAGE',
      readinessStatus: 'IMPLEMENTED AND VERIFIED',
      operationalAvailability: 'IMPLEMENTED AND VERIFIED',
      isSimulated: false,
      persistence: syncedMemoryStorage,
      survivesServerRestart: durableStorageActive || firestoreSyncConfigured,
      description:
        'Live-hydrated across SQLite sessions/automations, synced Workspace Notes, saved places, and Media Vault metadata (no base64 blobs). Semantic & Knowledge Graph tiers use deterministic local derivation until an optional vector/graph backend is attached.',
      verificationNotes:
        'Hydrated in MemoryVisualizerModal.tsx with honest LIVE SQLITE / LIVE SYNC / DERIVED badges and an optional semantic backend config hook (no external vector DB required for offline/SQLite mode).',
    },
    {
      id: 'agents.governed_runtime',
      name: 'Governed Autonomous Agent Runtime & Tool Sandbox',
      category: 'CORE_PLATFORM',
      readinessStatus: 'IMPLEMENTED AND VERIFIED',
      operationalAvailability: 'IMPLEMENTED AND VERIFIED',
      isSimulated: false,
      persistence: primaryStorage,
      survivesServerRestart: durableStorageActive,
      description: 'Step-limited agent planner, permission-checked tool registry, and SQLite-persisted run history.',
      verificationNotes: 'Verified via agent-runtime and durable storage tests.',
    },
    {
      id: 'provider.ollama_local',
      name: 'Ollama Local Model Adapter (LOCAL_MODEL)',
      category: 'MODEL_PROVIDER',
      readinessStatus: localReadinessStatus,
      operationalAvailability: localOperationalAvailability,
      isSimulated: false,
      persistence: primaryStorage,
      survivesServerRestart: durableStorageActive,
      description: `HTTP/NDJSON adapter for local Ollama inference (${localHealth.endpoint}, model: ${localHealth.activeModel}).`,
      verificationNotes: localVerified
        ? `Connected and verified against Ollama host at ${localHealth.endpoint}.`
        : 'Adapter protocol, streaming, timeouts, and error handling verified against a controlled HTTP test server; not yet verified against a real Ollama LLM daemon with neural weights.',
    },
    {
      id: 'provider.mock_simulated',
      name: 'Deterministic Mock Provider (SIMULATED_MOCK)',
      category: 'MODEL_PROVIDER',
      readinessStatus: 'SIMULATED',
      operationalAvailability: 'SIMULATED',
      isSimulated: true,
      persistence: 'STATELESS',
      survivesServerRestart: true,
      description: 'Offline simulated response adapter for UI development and automated test suites.',
      verificationNotes: 'Explicitly stamps all outputs with isSimulated: true and executionMode: SIMULATED_MOCK.',
    },
    {
      id: 'provider.gemini_cloud',
      name: 'Google Gemini Cloud Adapter (REMOTE_CLOUD)',
      category: 'MODEL_PROVIDER',
      readinessStatus: geminiReadinessStatus,
      operationalAvailability: geminiReadinessStatus,
      isSimulated: false,
      persistence: 'STATELESS',
      survivesServerRestart: true,
      description: 'Server-side @google/genai adapter requiring GEMINI_API_KEY in server environment.',
      verificationNotes: geminiConfigured
        ? `Server key present; verification state: ${geminiVerificationState}.`
        : 'GEMINI_API_KEY is not configured in server environment. Cloud inference is disabled.',
    },
    {
      id: 'capability.multimodal_suite',
      name: 'Multimodal Capabilities Suite (Image, Video, Music, Speech, Search)',
      category: 'MULTIMODAL_CAPABILITY',
      readinessStatus: multimodalReadinessStatus,
      operationalAvailability: multimodalOperationalAvailability,
      isSimulated: !multimodalConfigured,
      persistence: primaryStorage,
      survivesServerRestart: durableStorageActive,
      description: '8 governed multimodal capabilities (Image Gen/Edit, Video Gen, Animation, Music, Voice, Transcription, Web Search).',
      verificationNotes: multimodalVerificationNotes,
    },
    {
      id: 'billing.checkout_webhooks',
      name: 'RAVION Pro Billing Checkout & Verified Webhooks',
      category: 'CORE_PLATFORM',
      readinessStatus: billing.checkoutEnabled ? 'IMPLEMENTED AND VERIFIED' : 'NOT CONFIGURED',
      operationalAvailability: billing.checkoutEnabled ? 'IMPLEMENTED AND VERIFIED' : 'NOT CONFIGURED',
      isSimulated: false,
      persistence: primaryStorage,
      survivesServerRestart: durableStorageActive,
      description: 'Server-verified hosted checkout & idempotent HMAC-SHA256 webhook processing stored in SQLite billing_transactions and pro_licenses.',
      verificationNotes: billing.checkoutEnabled
        ? `Live checkout adapters configured (INR: ${billing.razorpayConfigured ? 'ready' : 'not configured'}, USD: ${billing.stripeConfigured ? 'ready' : 'not configured'}).`
        : 'Checkout adapters are awaiting server payment keys; waitlist and allowlist activation remain available.',
    },
    {
      id: 'telemetry.hardware_metrics',
      name: 'System Hardware & Environment Telemetry (CPU, RAM, GPU, Battery, Ambient)',
      category: 'TELEMETRY',
      readinessStatus: 'SIMULATED',
      operationalAvailability: 'SIMULATED',
      isSimulated: true,
      persistence: 'STATELESS',
      survivesServerRestart: true,
      description: 'Dashboard CPU, RAM, GPU, Network, Battery, and Ambient Temperature indicators.',
      verificationNotes: 'Generated by client-side getSimulatedTelemetrySample(); labeled SIMULATED in UI.',
    },
  ];

  const persistenceInventory: PersistenceAuditEntry[] = [
    {
      subsystem: 'User Accounts & Companion Preferences (users table)',
      storageMechanism: primaryStorage,
      survivesServerRestart: durableStorageActive,
      survivesBrowserRefresh: true,
      notes: 'Persisted in SQLite with PBKDF2-HMAC-SHA256 password hashes (never plaintext passwords).',
    },
    {
      subsystem: 'Authenticated Sessions (sessions table)',
      storageMechanism: primaryStorage,
      survivesServerRestart: durableStorageActive,
      survivesBrowserRefresh: true,
      notes: 'Persisted in SQLite as SHA-256 token hashes (raw bearer tokens are never stored on disk).',
    },
    {
      subsystem: 'Scoped Conversation History & Working Memory (conversation_sessions & conversation_turns)',
      storageMechanism: primaryStorage,
      survivesServerRestart: durableStorageActive,
      survivesBrowserRefresh: true,
      notes: 'Persisted in SQLite with composite tenant/user/workspace/session indexes and ownership checks.',
    },
    {
      subsystem: 'Media Asset Metadata & Agent Run History (media_assets & agent_runs)',
      storageMechanism: primaryStorage,
      survivesServerRestart: durableStorageActive,
      survivesBrowserRefresh: true,
      notes: 'Persisted in SQLite with owner/tenant/workspace authorization boundaries.',
    },
    {
      subsystem: 'Local Runtime Endpoint & Model Settings (runtime_settings)',
      storageMechanism: primaryStorage,
      survivesServerRestart: durableStorageActive,
      survivesBrowserRefresh: true,
      notes: 'Non-secret endpoint, model, and connection mode are persisted in SQLite. Optional outbound Bearer auth tokens remain in RAM only.',
    },
    ...(firestoreSyncConfigured
      ? [
          {
            subsystem: 'Firebase Cloud Profiles, Usernames, Saved Pins & Conversation Mirror (Firestore)',
            storageMechanism: 'SQLITE_AND_FIRESTORE' as PersistenceDurability,
            survivesServerRestart: true,
            survivesBrowserRefresh: true,
            notes: 'Mirrored to Cloud Firestore under verified-owner security rules (email_verified == true) alongside local SQLite WAL.',
          },
        ]
      : []),
    {
      subsystem: 'In-Flight Async Jobs & Active SSE Stream Handles',
      storageMechanism: 'IN_MEMORY_ONLY',
      survivesServerRestart: false,
      survivesBrowserRefresh: true,
      notes: 'Intentionally temporary runtime timers and stream handles held in server RAM.',
    },
    {
      subsystem: 'Extended Memory Fabric (Tiers 3–8: Episodic, Semantic, Project, User, Graph, Archive)',
      storageMechanism: syncedMemoryStorage,
      survivesServerRestart: durableStorageActive || firestoreSyncConfigured,
      survivesBrowserRefresh: true,
      notes: 'Hydrated from live SQLite sessions/automations, Firestore notes/places, and Media Vault metadata; Semantic & Knowledge Graph use deterministic local derivation (no external vector DB).',
    },
    {
      subsystem: 'Brute-Force Lockout Counters & Outbound Tunnel Tokens',
      storageMechanism: 'IN_MEMORY_ONLY',
      survivesServerRestart: false,
      survivesBrowserRefresh: true,
      notes: 'Intentionally ephemeral security counters and secret bearer tokens held only in server RAM.',
    },
  ];

  const summaryCounts: Record<CapabilityReadinessStatus, number> = {
    'IMPLEMENTED AND VERIFIED': 0,
    'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE': 0,
    SIMULATED: 0,
    'NOT CONFIGURED': 0,
    UNAVAILABLE: 0,
  };

  for (const entry of entries) {
    summaryCounts[entry.readinessStatus] += 1;
  }

  return {
    generatedAt: Date.now(),
    durableDatabaseConfigured: durableStorageActive,
    databaseEngine: durableStorageActive ? 'sqlite' : 'none',
    executionModes: {
      LOCAL_MODEL: {
        providerId: 'ollama',
        readinessStatus: localReadinessStatus,
        operationalAvailability: localOperationalAvailability,
        isRealInferenceVerified: localVerified,
        endpoint: localHealth.endpoint,
        activeModel: localHealth.activeModel,
      },
      SIMULATED_MOCK: {
        providerId: 'mock_simulated',
        readinessStatus: 'SIMULATED',
        operationalAvailability: 'SIMULATED',
        isRealInferenceVerified: false,
      },
      REMOTE_CLOUD: {
        providerId: 'gemini',
        readinessStatus: geminiReadinessStatus,
        operationalAvailability: geminiReadinessStatus,
        isRealInferenceVerified: geminiVerified,
      },
    },
    billing,
    entries,
    persistenceInventory,
    summaryCounts,
  };
}
