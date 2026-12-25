/**
 * REVION Phase 16 — Durable Database & Repository Contracts
 *
 * Keeps all database operations behind provider-neutral repository interfaces
 * so SQLite can be used for single-computer local-first deployments and replaced
 * or extended with another database engine later without changing business logic.
 */

import { CompanionPreferences, UserProfile } from '../auth/types.ts';
import {
  ConversationTurn,
  ScopedMemoryIdentity,
  ScopedSessionMemory,
  WorkingMemoryState,
} from '../memory/conversationStore.ts';
import {
  AsyncJob,
  CapabilityAuditRecord,
  MediaAsset,
  MediaType,
} from '../capabilities/types.ts';
import { AgentRun } from '../agents/types.ts';
import { ConnectionMode } from '../providers/localModelRuntime.ts';
import { McpAuditLogEntry } from '../mcp/types.ts';

export interface DurableUserRecord {
  id: string;
  username: string;
  email: string;
  displayName: string;
  tenantId: string;
  saltHex: string;
  hashHex: string;
  createdAt: number;
  lastLoginAt: number;
  role: 'admin' | 'operator' | 'researcher';
  companionPreferences: CompanionPreferences;
  onboardingCompleted: boolean;
}

export interface DurableSessionRecord {
  tokenHash: string;
  userId: string;
  tenantId: string;
  expiresAt: number;
  mode: 'local_sovereign_vault';
  createdAt: number;
  user: UserProfile;
}

export interface PersistedRuntimeSettings {
  endpoint: string;
  defaultModel: string;
  connectionMode: ConnectionMode;
  updatedAt: number;
  updatedByUserId?: string;
}

export interface SchemaMigrationRecord {
  version: number;
  name: string;
  appliedAt: number;
}

export interface BackupMetadata {
  backupPath: string;
  sizeBytes: number;
  createdAt: number;
  schemaVersion: number;
  integrityVerified: boolean;
}

export interface IUserRepository {
  findById(id: string): DurableUserRecord | undefined;
  findByUsernameOrEmail(usernameOrEmail: string): DurableUserRecord | undefined;
  listAll(): DurableUserRecord[];
  createUser(record: DurableUserRecord): DurableUserRecord;
  updateLastLogin(userId: string, timestamp: number): void;
  updateCompanionPreferences(
    userId: string,
    prefs: CompanionPreferences,
    onboardingCompleted: boolean
  ): DurableUserRecord | undefined;
}

export interface ISessionRepository {
  createSession(
    rawToken: string,
    userId: string,
    tenantId: string,
    expiresAt: number,
    mode?: 'local_sovereign_vault'
  ): void;
  findValidSessionByToken(rawToken: string, now?: number): DurableSessionRecord | undefined;
  updateSessionExpiry(rawToken: string, expiresAt: number): boolean;
  revokeSessionByToken(rawToken: string): boolean;
  revokeAllUserSessions(userId: string): number;
  purgeExpiredSessions(now?: number): number;
}

export interface MemorySearchResult {
  turnId: string;
  sessionId: string;
  workspaceId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  rank: number;
  snippet?: string;
}

export interface IConversationRepository {
  getOrCreateSession(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): ScopedSessionMemory;
  appendTurn(
    identity: ScopedMemoryIdentity,
    turn: Omit<ConversationTurn, 'id' | 'timestamp'>,
    callerIdentity?: ScopedMemoryIdentity
  ): ConversationTurn;
  getRecentTurns(
    identity: ScopedMemoryIdentity,
    maxTurns?: number,
    callerIdentity?: ScopedMemoryIdentity
  ): ConversationTurn[];
  updateWorkingMemory(
    identity: ScopedMemoryIdentity,
    update: Partial<WorkingMemoryState>,
    callerIdentity?: ScopedMemoryIdentity
  ): WorkingMemoryState;
  getWorkingMemory(
    identity: ScopedMemoryIdentity,
    callerIdentity?: ScopedMemoryIdentity
  ): WorkingMemoryState;
  clearSession(identity: ScopedMemoryIdentity, callerIdentity?: ScopedMemoryIdentity): void;
  listSessions?(
    tenantId: string,
    userId: string,
    workspaceId?: string,
    searchQuery?: string
  ): Array<{
    sessionId: string;
    workspaceId: string;
    createdAt: number;
    lastActiveAt: number;
    initialPrompt?: string;
    title?: string;
    lastMessageSnippet?: string;
    isPinned?: boolean;
    pinnedAt?: number;
  }>;
  updateSessionMetadata?(
    identity: ScopedMemoryIdentity,
    update: { title?: string | null; isPinned?: boolean },
    callerIdentity?: ScopedMemoryIdentity
  ): {
    sessionId: string;
    workspaceId: string;
    createdAt: number;
    lastActiveAt: number;
    initialPrompt?: string;
    title?: string;
    lastMessageSnippet?: string;
    isPinned?: boolean;
    pinnedAt?: number;
  } | null;
  deleteSession?(identity: ScopedMemoryIdentity, callerIdentity?: ScopedMemoryIdentity): boolean;
  searchMemory?(
    identity: ScopedMemoryIdentity,
    query: string,
    limit?: number,
    callerIdentity?: ScopedMemoryIdentity
  ): MemorySearchResult[];
}

export interface IMediaAssetRepository {
  saveAsset(asset: MediaAsset, requestingUserId?: string, isAdmin?: boolean): MediaAsset;
  getAsset(
    assetId: string,
    tenantId?: string,
    workspaceId?: string,
    requestingUserId?: string,
    isAdmin?: boolean
  ): MediaAsset | undefined;
  listAssets(filter: {
    tenantId: string;
    workspaceId: string;
    userId?: string;
    isAdmin?: boolean;
    type?: MediaType;
    status?: string;
  }): MediaAsset[];
  deleteAsset(assetId: string, userId: string, isAdmin?: boolean, tenantId?: string): boolean;
}

export interface IAgentRunRepository {
  saveRun(run: AgentRun): void;
  getRun(runId: string, callerIdentity?: ScopedMemoryIdentity): AgentRun | undefined;
  listRuns(callerIdentity: ScopedMemoryIdentity, limit?: number): AgentRun[];
  deleteRun(runId: string, callerIdentity?: ScopedMemoryIdentity): boolean;
  clear(): void;
}

export interface IRuntimeConfigRepository {
  getSettings(): PersistedRuntimeSettings | undefined;
  saveSettings(settings: PersistedRuntimeSettings): void;
}

export interface IAsyncJobRepository {
  saveJob(job: AsyncJob<MediaAsset>): void;
  getJob(jobId: string): AsyncJob<MediaAsset> | undefined;
  listJobs(filter: {
    tenantId?: string;
    workspaceId?: string;
    userId?: string;
    limit?: number;
  }): AsyncJob<MediaAsset>[];
}

export interface IGovernanceAuditRepository {
  recordAudit(record: CapabilityAuditRecord): void;
  listAudits(tenantId?: string, limit?: number): CapabilityAuditRecord[];
}

export interface IMcpAuditRepository {
  recordAudit(entry: McpAuditLogEntry): void;
  listAudits(tenantId?: string, userId?: string, limit?: number): McpAuditLogEntry[];
}

export type BillingCurrency = 'INR' | 'USD';
export type BillingProvider = 'razorpay' | 'stripe';
export type ProLicenseSource = 'ALLOWLIST_KEY' | 'CHECKOUT_WEBHOOK';

export interface ProWaitlistEntry {
  id: string;
  email: string;
  userId?: string;
  preferredCurrency: BillingCurrency;
  source: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProLicenseRecord {
  id: string;
  userId: string;
  email?: string;
  keyPrefix: string;
  planTier: 'PRO';
  status: 'ACTIVE' | 'REVOKED';
  source?: ProLicenseSource;
  provider?: BillingProvider;
  providerEventId?: string;
  activatedAt: number;
  expiresAt?: number;
}

export interface BillingTransactionRecord {
  id: string;
  provider: BillingProvider;
  providerEventId: string;
  providerPaymentId?: string;
  userId: string;
  email: string;
  plan: 'pro_monthly';
  currency: BillingCurrency;
  amountMinor: number;
  status: 'VERIFIED' | 'FAILED' | 'REFUNDED';
  periodStartAt: number;
  expiresAt: number;
  eventType: string;
  verifiedAt: number;
}

export interface IBillingRepository {
  joinWaitlist(input: {
    email: string;
    userId?: string;
    preferredCurrency?: BillingCurrency;
    source?: string;
    notes?: string;
  }): { entry: ProWaitlistEntry; alreadyJoined: boolean };
  getWaitlistEntryByEmail(email: string): ProWaitlistEntry | undefined;
  getWaitlistEntryByUserId(userId: string): ProWaitlistEntry | undefined;
  countWaitlistEntries(): number;
  activateLicense(input: {
    userId: string;
    email?: string;
    rawKey: string;
    keyPrefix: string;
    planTier?: 'PRO';
  }): { success: true; license: ProLicenseRecord } | { success: false; reason: 'ALREADY_CLAIMED' };
  getUserLicense(userId: string): ProLicenseRecord | undefined;
  recordVerifiedTransactionAndGrantPro(input: {
    provider: BillingProvider;
    providerEventId: string;
    providerPaymentId?: string;
    userId: string;
    email: string;
    plan?: 'pro_monthly';
    currency: BillingCurrency;
    amountMinor: number;
    eventType: string;
    durationDays?: number;
  }): {
    duplicate: boolean;
    transaction: BillingTransactionRecord;
    license: ProLicenseRecord;
  };
  getVerifiedTransaction(lookup: {
    transactionId?: string;
    providerEventId?: string;
    userId: string;
  }): BillingTransactionRecord | undefined;
  listUserTransactions(userId: string, limit?: number): BillingTransactionRecord[];
  grantProFromTransaction(input: {
    transactionId?: string;
    providerEventId?: string;
    userId: string;
    email?: string;
  }): { success: true; license: ProLicenseRecord; transaction: BillingTransactionRecord } | { success: false; reason: 'NOT_FOUND' | 'FORBIDDEN' };
}

export type AutomationSchedule = 'manual' | 'hourly' | 'daily' | 'weekly';

export interface AutomationWorkflowRecord {
  id: string;
  userId: string;
  tenantId: string;
  workspaceId: string;
  name: string;
  prompt: string;
  schedule: AutomationSchedule;
  scheduleTime?: string;
  timezone?: string;
  enabled: boolean;
  runCount: number;
  lastRunAt?: number;
  lastResultPreview?: string;
  createdAt: number;
  updatedAt: number;
}

export interface IAutomationRepository {
  listAutomations(userId: string): AutomationWorkflowRecord[];
  listScheduledEnabledAutomations(): AutomationWorkflowRecord[];
  getAutomation(id: string, userId: string): AutomationWorkflowRecord | undefined;
  createAutomation(input: {
    id?: string;
    userId: string;
    tenantId: string;
    workspaceId: string;
    name: string;
    prompt: string;
    schedule?: AutomationSchedule;
    scheduleTime?: string;
    timezone?: string;
    enabled?: boolean;
    runCount?: number;
    lastRunAt?: number;
    lastResultPreview?: string;
    createdAt?: number;
  }): AutomationWorkflowRecord;
  updateAutomation(
    id: string,
    userId: string,
    patch: Partial<
      Pick<
        AutomationWorkflowRecord,
        'name' | 'prompt' | 'schedule' | 'scheduleTime' | 'timezone' | 'enabled'
      >
    >
  ): AutomationWorkflowRecord | undefined;
  recordRun(
    id: string,
    userId: string,
    resultPreview: string
  ): AutomationWorkflowRecord | undefined;
  deleteAutomation(id: string, userId: string): boolean;
}

export type FreeMediaQuotaKind = 'video' | 'animation' | 'music';

export interface FreeMediaQuotaBucket {
  used: number;
  limit: number;
  remaining: number;
  unlimited: boolean;
}

export interface FreeMediaQuotaSummary {
  dateUtc: string;
  resetsAtUtc: string;
  unlimited: boolean;
  video: FreeMediaQuotaBucket;
  animation: FreeMediaQuotaBucket;
  music: FreeMediaQuotaBucket;
}

export interface FreeMediaDailyUsageRecord {
  userId: string;
  dateUtc: string;
  video: number;
  animation: number;
  music: number;
}

export interface IFreeMediaUsageRepository {
  getDailyUsage(userId: string, dateUtc?: string): FreeMediaDailyUsageRecord;
  consumeDailyCredit(
    userId: string,
    kind: FreeMediaQuotaKind,
    limit?: number,
    dateUtc?: string
  ): {
    allowed: boolean;
    used: number;
    limit: number;
    remaining: number;
    dateUtc: string;
  };
}

export interface IDurableStorageEngine {
  readonly engineType: 'sqlite';
  readonly dbPath: string;
  isHealthy(): boolean;
  getAppliedMigrations(): SchemaMigrationRecord[];
  withTransaction<T>(fn: () => T): T;
  createBackup(destinationPath: string): BackupMetadata;
  restoreFromBackup(sourcePath: string): void;
  close(): void;

  readonly users: IUserRepository;
  readonly sessions: ISessionRepository;
  readonly conversations: IConversationRepository;
  readonly mediaAssets: IMediaAssetRepository;
  readonly agentRuns: IAgentRunRepository;
  readonly runtimeConfig: IRuntimeConfigRepository;
  readonly asyncJobs: IAsyncJobRepository;
  readonly governanceAudits: IGovernanceAuditRepository;
  readonly mcpAudits: IMcpAuditRepository;
  readonly billing: IBillingRepository;
  readonly automations: IAutomationRepository;
  readonly freeMediaUsage: IFreeMediaUsageRepository;
}
