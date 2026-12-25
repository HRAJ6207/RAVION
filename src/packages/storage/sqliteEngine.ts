/**
 * REVION Phase 16 — SQLite Durable Storage Engine & Repositories
 *
 * Uses Node.js built-in `node:sqlite` (DatabaseSync) for local-first ACID persistence:
 * - Atomic schema migrations tracked in `schema_migrations`
 * - WAL journal mode + foreign key enforcement
 * - Transactions (`BEGIN IMMEDIATE` / `SAVEPOINT`) with rollback on interrupted writes
 * - SHA-256 session token hashing (raw bearer tokens are never persisted on disk)
 * - Strict tenant/user/workspace ownership checks on every repository read & write
 * - Verified single-file SQLite backup (`VACUUM INTO`) and integrity-checked restore
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { getServerConfig, getServerConfigOverrides } from '../../server/config.ts';
import { validateIanaTimezone } from '../capabilities/chatIntentDetector.ts';
import {
  escapeSqlLikePattern,
  normalizeThreadTitle,
} from '../memory/threadManagement.ts';
import { sanitizeUserFacingModelText } from '../../shared/ravionBrandSanitizer.ts';
import type {
  DesktopActionAuditRecord,
  DesktopActionRiskLevel,
  DesktopActionType,
  DesktopApprovalStatus,
  DesktopExecutionBadge,
} from '../desktop-companion/types.ts';
import {
  AutomationSchedule,
  AutomationWorkflowRecord,
  BackupMetadata,
  BillingCurrency,
  DurableSessionRecord,
  DurableUserRecord,
  FreeMediaQuotaKind,
  IAgentRunRepository,
  IAsyncJobRepository,
  IAutomationRepository,
  IBillingRepository,
  IConversationRepository,
  IDurableStorageEngine,
  IFreeMediaUsageRepository,
  IGovernanceAuditRepository,
  IMcpAuditRepository,
  IMediaAssetRepository,
  IRuntimeConfigRepository,
  ISessionRepository,
  IUserRepository,
  BillingProvider,
  BillingTransactionRecord,
  MemorySearchResult,
  PersistedRuntimeSettings,
  ProLicenseRecord,
  ProLicenseSource,
  ProWaitlistEntry,
  SchemaMigrationRecord,
} from './types.ts';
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
  MediaAssetPermission,
  MediaType,
} from '../capabilities/types.ts';
import { AgentRun } from '../agents/types.ts';
import { ConnectionMode } from '../providers/localModelRuntime.ts';
import { ExecutionMode } from '../providers/types.ts';
import { McpAuditLogEntry } from '../mcp/types.ts';

export function hashSessionToken(rawToken: string): string {
  const clean = rawToken.replace(/^Bearer\s+/i, '').trim();
  return crypto.createHash('sha256').update(clean, 'utf8').digest('hex');
}

interface MigrationDefinition {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: MigrationDefinition[] = [
  {
    version: 1,
    name: '001_initial_durable_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default_tenant',
        salt_hex TEXT NOT NULL,
        hash_hex TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'researcher')),
        companion_preferences_json TEXT NOT NULL,
        onboarding_completed INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default_tenant',
        expires_at INTEGER NOT NULL,
        mode TEXT NOT NULL DEFAULT 'local_sovereign_vault',
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS conversation_sessions (
        session_key TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        working_memory_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conv_sessions_scope
        ON conversation_sessions(tenant_id, user_id, workspace_id, session_id);

      CREATE TABLE IF NOT EXISTS conversation_turns (
        seq_id INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        session_key TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        provider_id TEXT,
        model TEXT,
        token_count INTEGER,
        is_simulated INTEGER,
        execution_mode TEXT,
        FOREIGN KEY (session_key) REFERENCES conversation_sessions(session_key) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_conv_turns_session
        ON conversation_turns(session_key, seq_id);
      CREATE INDEX IF NOT EXISTS idx_conv_turns_scope
        ON conversation_turns(tenant_id, user_id, workspace_id, session_id);

      CREATE TABLE IF NOT EXISTS media_assets (
        asset_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        model_or_service TEXT NOT NULL,
        status TEXT NOT NULL,
        storage_location TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size_bytes INTEGER,
        dimensions_json TEXT,
        duration_seconds REAL,
        permissions TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        is_simulated INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_media_scope
        ON media_assets(tenant_id, workspace_id, owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_runs (
        run_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        run_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_runs_scope
        ON agent_runs(tenant_id, workspace_id, user_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: '002_runtime_config_table',
    sql: `
      CREATE TABLE IF NOT EXISTS runtime_settings (
        setting_key TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL,
        default_model TEXT NOT NULL,
        connection_mode TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        updated_by_user_id TEXT
      );
    `,
  },
  {
    version: 3,
    name: '003_fts5_memory_search',
    sql: `
      CREATE VIRTUAL TABLE IF NOT EXISTS conversation_turns_fts USING fts5(
        turn_id UNINDEXED,
        session_key UNINDEXED,
        tenant_id UNINDEXED,
        user_id UNINDEXED,
        workspace_id UNINDEXED,
        session_id UNINDEXED,
        role UNINDEXED,
        content,
        tokenize = 'porter unicode61'
      );

      INSERT INTO conversation_turns_fts (
        turn_id, session_key, tenant_id, user_id, workspace_id, session_id, role, content
      )
      SELECT id, session_key, tenant_id, user_id, workspace_id, session_id, role, content
      FROM conversation_turns;

      CREATE TRIGGER IF NOT EXISTS trg_conv_turns_ai AFTER INSERT ON conversation_turns
      BEGIN
        INSERT INTO conversation_turns_fts (
          turn_id, session_key, tenant_id, user_id, workspace_id, session_id, role, content
        ) VALUES (
          new.id, new.session_key, new.tenant_id, new.user_id, new.workspace_id, new.session_id, new.role, new.content
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_conv_turns_ad AFTER DELETE ON conversation_turns
      BEGIN
        DELETE FROM conversation_turns_fts WHERE turn_id = old.id;
      END;
    `,
  },
  {
    version: 4,
    name: '004_async_jobs_and_audit_logs',
    sql: `
      CREATE TABLE IF NOT EXISTS async_jobs (
        job_id TEXT PRIMARY KEY,
        capability_id TEXT NOT NULL,
        status TEXT NOT NULL,
        progress_percent INTEGER NOT NULL DEFAULT 0,
        current_stage TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_or_service TEXT NOT NULL,
        is_simulated INTEGER NOT NULL DEFAULT 0,
        job_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_async_jobs_scope
        ON async_jobs(tenant_id, workspace_id, user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS capability_audit_logs (
        audit_id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        capability_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        model_used TEXT,
        asset_id_generated TEXT,
        is_simulated INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_cap_audit_tenant_ts
        ON capability_audit_logs(tenant_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS mcp_audit_logs (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        tool_name TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        success INTEGER NOT NULL,
        execution_time_ms INTEGER NOT NULL,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_mcp_audit_scope_ts
        ON mcp_audit_logs(tenant_id, user_id, timestamp DESC);
    `,
  },
  {
    version: 5,
    name: '005_pro_billing_and_waitlist',
    sql: `
      CREATE TABLE IF NOT EXISTS pro_waitlist (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        user_id TEXT,
        preferred_currency TEXT NOT NULL DEFAULT 'INR',
        source TEXT NOT NULL DEFAULT 'upgrade_modal',
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pro_waitlist_user
        ON pro_waitlist(user_id);

      CREATE TABLE IF NOT EXISTS pro_licenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        license_key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        plan_tier TEXT NOT NULL DEFAULT 'PRO',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        activated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 6,
    name: '006_prompt_automations',
    sql: `
      CREATE TABLE IF NOT EXISTS prompt_automations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default_tenant',
        workspace_id TEXT NOT NULL DEFAULT 'ravion_main',
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        schedule TEXT NOT NULL DEFAULT 'manual',
        enabled INTEGER NOT NULL DEFAULT 1,
        run_count INTEGER NOT NULL DEFAULT 0,
        last_run_at INTEGER,
        last_result_preview TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_prompt_automations_user
        ON prompt_automations(user_id, updated_at DESC);
    `,
  },
  {
    version: 7,
    name: '007_free_media_usage',
    sql: `
      CREATE TABLE IF NOT EXISTS free_media_usage (
        user_id TEXT NOT NULL,
        usage_date_utc TEXT NOT NULL,
        video_count INTEGER NOT NULL DEFAULT 0,
        animation_count INTEGER NOT NULL DEFAULT 0,
        music_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, usage_date_utc)
      );

      CREATE INDEX IF NOT EXISTS idx_free_media_usage_date
        ON free_media_usage(usage_date_utc, user_id);
    `,
  },
  {
    version: 8,
    name: '008_conversation_turn_metadata',
    sql: `
      ALTER TABLE conversation_turns ADD COLUMN metadata_json TEXT;
    `,
  },
  {
    version: 9,
    name: '009_desktop_action_audit_logs',
    sql: `
      CREATE TABLE IF NOT EXISTS desktop_action_audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default_tenant',
        workspace_id TEXT NOT NULL DEFAULT 'ravion_main',
        session_id TEXT NOT NULL DEFAULT 'desktop_companion',
        action_type TEXT NOT NULL,
        target_summary TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        requires_approval INTEGER NOT NULL DEFAULT 0,
        approval_status TEXT NOT NULL,
        execution_badge TEXT NOT NULL,
        kill_switch_triggered INTEGER NOT NULL DEFAULT 0,
        app_name TEXT,
        window_title TEXT,
        details_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_desktop_audit_user_time
        ON desktop_action_audit_logs(user_id, created_at DESC);
    `,
  },
  {
    version: 10,
    name: '010_billing_transactions',
    sql: `
      CREATE TABLE IF NOT EXISTS billing_transactions (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_event_id TEXT NOT NULL UNIQUE,
        provider_payment_id TEXT,
        user_id TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE,
        plan TEXT NOT NULL DEFAULT 'pro_monthly',
        currency TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'VERIFIED',
        period_start_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        verified_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_billing_tx_user
        ON billing_transactions(user_id, verified_at DESC);

      CREATE INDEX IF NOT EXISTS idx_billing_tx_email
        ON billing_transactions(email, verified_at DESC);

      CREATE TABLE IF NOT EXISTS pro_licenses_v2 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        email TEXT COLLATE NOCASE,
        license_key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        plan_tier TEXT NOT NULL DEFAULT 'PRO',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        source TEXT NOT NULL DEFAULT 'ALLOWLIST_KEY',
        provider TEXT,
        provider_event_id TEXT,
        activated_at INTEGER NOT NULL,
        expires_at INTEGER
      );

      INSERT INTO pro_licenses_v2 (
        id, user_id, license_key_hash, key_prefix, plan_tier, status, source, activated_at
      )
      SELECT id, user_id, license_key_hash, key_prefix, plan_tier, status, 'ALLOWLIST_KEY', activated_at
      FROM pro_licenses;

      DROP TABLE pro_licenses;
      ALTER TABLE pro_licenses_v2 RENAME TO pro_licenses;
    `,
  },
  {
    version: 11,
    name: '011_automation_timezone',
    sql: `
      ALTER TABLE prompt_automations ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';
      ALTER TABLE prompt_automations ADD COLUMN schedule_time TEXT;
    `,
  },
  {
    version: 12,
    name: '012_conversation_thread_metadata',
    sql: `
      ALTER TABLE conversation_sessions ADD COLUMN title TEXT;
      ALTER TABLE conversation_sessions ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE conversation_sessions ADD COLUMN pinned_at INTEGER;

      CREATE INDEX IF NOT EXISTS idx_conv_sessions_pin_active
        ON conversation_sessions(tenant_id, user_id, workspace_id, is_pinned DESC, last_active_at DESC);
    `,
  },
];

function enforceScopeOwnership(
  target: ScopedMemoryIdentity,
  caller?: ScopedMemoryIdentity
): void {
  if (!caller) return;
  if (caller.tenantId !== target.tenantId) {
    throw new Error(
      `Cross-tenant scope violation: caller tenant '${caller.tenantId}' cannot access tenant '${target.tenantId}'.`
    );
  }
  if (caller.userId !== target.userId) {
    throw new Error(
      `Cross-user scope violation: caller user '${caller.userId}' cannot access user '${target.userId}'.`
    );
  }
  if (caller.workspaceId && target.workspaceId && caller.workspaceId !== target.workspaceId) {
    throw new Error(
      `Cross-workspace scope violation: caller workspace '${caller.workspaceId}' cannot access workspace '${target.workspaceId}'.`
    );
  }
}

export class SqliteDurableStorageEngine implements IDurableStorageEngine {
  readonly engineType = 'sqlite' as const;
  readonly dbPath: string;
  private db: DatabaseSync;
  private txDepth = 0;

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
  readonly desktopActions: {
    record(entry: DesktopActionAuditRecord): DesktopActionAuditRecord;
    listByUser(userId: string, limit?: number): DesktopActionAuditRecord[];
    getById(id: string, userId: string): DesktopActionAuditRecord | null;
    countPendingByUser(userId: string): number;
    cancelPendingByUser(userId: string, reason: string): number;
    updateDecision(params: {
      id: string;
      userId: string;
      approvalStatus: DesktopApprovalStatus;
      executionBadge: DesktopExecutionBadge;
      decisionNote?: string;
    }): DesktopActionAuditRecord | null;
  };

  constructor(customDbPath?: string) {
    const defaultDir = path.resolve(process.cwd(), 'data');
    const defaultRavionPath = path.resolve(process.cwd(), getServerConfig().sqlitePath);
    const legacyRevionPath = path.resolve(defaultDir, 'revion-local.sqlite');

    const configDbPath = getServerConfigOverrides().sqlitePath;
    const resolvedPath = customDbPath || configDbPath || defaultRavionPath;

    this.dbPath = resolvedPath;
    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

      // Automatically migrate legacy data/revion-local.sqlite -> data/ravion-local.sqlite
      // when using the default database location so zero existing conversations or accounts are lost.
      if (
        !customDbPath &&
        !configDbPath &&
        resolvedPath === defaultRavionPath &&
        !fs.existsSync(defaultRavionPath) &&
        fs.existsSync(legacyRevionPath)
      ) {
        try {
          fs.renameSync(legacyRevionPath, defaultRavionPath);
          for (const suffix of ['-wal', '-shm']) {
            const legacyCompanion = `${legacyRevionPath}${suffix}`;
            const newCompanion = `${defaultRavionPath}${suffix}`;
            if (fs.existsSync(legacyCompanion) && !fs.existsSync(newCompanion)) {
              fs.renameSync(legacyCompanion, newCompanion);
            }
          }
          console.log(
            '[RAVION Storage] Automatically migrated legacy database data/revion-local.sqlite -> data/ravion-local.sqlite'
          );
        } catch (err) {
          console.error('[RAVION Storage] Failed to migrate legacy SQLite database:', err);
        }
      }
    }

    this.db = new DatabaseSync(resolvedPath);
    this.configurePragmas();
    this.runMigrations();

    this.users = this.createUserRepository();
    this.sessions = this.createSessionRepository();
    this.conversations = this.createConversationRepository();
    this.mediaAssets = this.createMediaAssetRepository();
    this.agentRuns = this.createAgentRunRepository();
    this.runtimeConfig = this.createRuntimeConfigRepository();
    this.asyncJobs = this.createAsyncJobRepository();
    this.governanceAudits = this.createGovernanceAuditRepository();
    this.mcpAudits = this.createMcpAuditRepository();
    this.billing = this.createBillingRepository();
    this.automations = this.createAutomationRepository();
    this.freeMediaUsage = this.createFreeMediaUsageRepository();
    this.desktopActions = this.createDesktopActionRepository();
  }

  private configurePragmas(): void {
    // Set busy_timeout first so concurrent Cloud Run / multi-request opens wait rather than throwing SQLITE_BUSY
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
    `);
  }

  public getConcurrencyPragmas(): {
    journalMode: string;
    busyTimeout: number;
    synchronous: number;
    foreignKeys: number;
  } {
    const jm = this.db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    const bt = this.db.prepare('PRAGMA busy_timeout').get() as { timeout?: number; busy_timeout?: number } | undefined;
    const sync = this.db.prepare('PRAGMA synchronous').get() as { synchronous?: number } | undefined;
    const fk = this.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
    return {
      journalMode: String(jm?.journal_mode || '').toLowerCase(),
      busyTimeout: Number(bt?.timeout ?? bt?.busy_timeout ?? 0),
      synchronous: Number(sync?.synchronous ?? -1),
      foreignKeys: Number(fk?.foreign_keys ?? 0),
    };
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    const appliedSet = new Set(appliedRows.map((r) => Number(r.version)));

    for (const migration of MIGRATIONS) {
      if (appliedSet.has(migration.version)) continue;

      this.withTransaction(() => {
        this.db.exec(migration.sql);
        this.db
          .prepare(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
          )
          .run(migration.version, migration.name, Date.now());
      });
    }
  }

  /**
   * Executes custom migration SQL inside an atomic transaction (used for migration testing)
   */
  applyCustomMigration(version: number, name: string, sql: string): void {
    this.withTransaction(() => {
      this.db.exec(sql);
      this.db
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(version, name, Date.now());
    });
  }

  isHealthy(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  getAppliedMigrations(): SchemaMigrationRecord[] {
    const rows = this.db
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string; applied_at: number }>;

    return rows.map((r) => ({
      version: Number(r.version),
      name: String(r.name),
      appliedAt: Number(r.applied_at),
    }));
  }

  withTransaction<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    const savepointName = `sp_ravion_${this.txDepth}`;
    this.txDepth += 1;

    if (isOuter) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT ${savepointName}`);
    }

    try {
      const result = fn();
      if (isOuter) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
      return result;
    } catch (err) {
      try {
        if (isOuter) {
          this.db.exec('ROLLBACK');
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          this.db.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
      } catch {
        // Ignore secondary rollback errors
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  createBackup(destinationPath: string): BackupMetadata {
    const resolvedDest = path.resolve(destinationPath);
    fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
    if (fs.existsSync(resolvedDest)) {
      fs.unlinkSync(resolvedDest);
    }

    // Verify source integrity first
    const check = this.db.prepare('PRAGMA integrity_check').get() as
      | { integrity_check?: string }
      | undefined;
    if (check?.integrity_check !== 'ok') {
      throw new Error(`Source database failed integrity_check: ${JSON.stringify(check)}`);
    }

    // Flush WAL and create atomic consistent backup via VACUUM INTO
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const escapedPath = resolvedDest.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escapedPath}'`);

    // Verify the generated backup file can be opened and passes integrity_check
    const verifyDb = new DatabaseSync(resolvedDest);
    let integrityOk = false;
    let schemaVersion = 0;
    try {
      const backupCheck = verifyDb.prepare('PRAGMA integrity_check').get() as
        | { integrity_check?: string }
        | undefined;
      integrityOk = backupCheck?.integrity_check === 'ok';
      const maxVerRow = verifyDb
        .prepare('SELECT MAX(version) AS maxVer FROM schema_migrations')
        .get() as { maxVer?: number } | undefined;
      schemaVersion = Number(maxVerRow?.maxVer || 0);
    } finally {
      verifyDb.close();
    }

    if (!integrityOk) {
      throw new Error('Generated SQLite backup failed integrity check.');
    }

    const stat = fs.statSync(resolvedDest);
    return {
      backupPath: resolvedDest,
      sizeBytes: stat.size,
      createdAt: Date.now(),
      schemaVersion,
      integrityVerified: true,
    };
  }

  restoreFromBackup(sourcePath: string): void {
    const resolvedSrc = path.resolve(sourcePath);
    if (!fs.existsSync(resolvedSrc)) {
      throw new Error(`Backup file not found at ${resolvedSrc}`);
    }

    // Validate backup file before touching active database
    const verifyDb = new DatabaseSync(resolvedSrc);
    try {
      const check = verifyDb.prepare('PRAGMA integrity_check').get() as
        | { integrity_check?: string }
        | undefined;
      if (check?.integrity_check !== 'ok') {
        throw new Error('Backup file failed SQLite integrity check.');
      }
      const migrationsTable = verifyDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
        )
        .get() as { name?: string } | undefined;
      if (!migrationsTable?.name) {
        throw new Error('Invalid backup file: missing schema_migrations table.');
      }
    } finally {
      verifyDb.close();
    }

    if (this.dbPath === ':memory:') {
      throw new Error('Cannot restore file backup directly into an :memory: database.');
    }

    this.db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${this.dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
    fs.copyFileSync(resolvedSrc, this.dbPath);

    this.db = new DatabaseSync(this.dbPath);
    this.configurePragmas();
    this.runMigrations();
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  private mapRowToUser(row: Record<string, any>): DurableUserRecord {
    let prefs: CompanionPreferences = {
      companionName: 'RIVA',
      persona: 'female',
      archetype: 'analytical_sentinel',
      reducedMotion: false,
      soundEffects: true,
      communicationStyle: 'balanced',
      audioFeedback: true,
    };
    try {
      prefs = JSON.parse(String(row.companion_preferences_json));
    } catch {
      // fallback default prefs
    }
    return {
      id: String(row.id),
      username: String(row.username),
      email: String(row.email),
      displayName: String(row.display_name),
      tenantId: String(row.tenant_id || 'default_tenant'),
      saltHex: String(row.salt_hex),
      hashHex: String(row.hash_hex),
      role: row.role as 'admin' | 'operator' | 'researcher',
      companionPreferences: prefs,
      onboardingCompleted: Boolean(row.onboarding_completed),
      createdAt: Number(row.created_at),
      lastLoginAt: Number(row.last_login_at),
    };
  }

  private toUserProfile(record: DurableUserRecord): UserProfile {
    return {
      id: record.id,
      username: record.username,
      email: record.email,
      displayName: record.displayName,
      createdAt: record.createdAt,
      lastLoginAt: record.lastLoginAt,
      role: record.role,
      companionPreferences: { ...record.companionPreferences },
      onboardingCompleted: record.onboardingCompleted,
      hasCompletedOnboarding: record.onboardingCompleted,
    };
  }

  private createUserRepository(): IUserRepository {
    return {
      findById: (id: string): DurableUserRecord | undefined => {
        const row = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(id) as Record<string, any> | undefined;
        return row ? this.mapRowToUser(row) : undefined;
      },

      findByUsernameOrEmail: (usernameOrEmail: string): DurableUserRecord | undefined => {
        const normalized = (usernameOrEmail || '').trim().toLowerCase();
        const row = this.db
          .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?')
          .get(normalized, normalized) as Record<string, any> | undefined;
        return row ? this.mapRowToUser(row) : undefined;
      },

      listAll: (): DurableUserRecord[] => {
        const rows = this.db
          .prepare('SELECT * FROM users ORDER BY created_at ASC')
          .all() as Array<Record<string, any>>;
        return rows.map((r) => this.mapRowToUser(r));
      },

      createUser: (record: DurableUserRecord): DurableUserRecord => {
        return this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT INTO users (
                id, username, email, display_name, tenant_id,
                salt_hex, hash_hex, role, companion_preferences_json,
                onboarding_completed, created_at, last_login_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              record.id,
              record.username.toLowerCase(),
              record.email.toLowerCase(),
              record.displayName,
              record.tenantId || 'default_tenant',
              record.saltHex,
              record.hashHex,
              record.role,
              JSON.stringify(record.companionPreferences),
              record.onboardingCompleted ? 1 : 0,
              record.createdAt,
              record.lastLoginAt
            );
          return record;
        });
      },

      updateLastLogin: (userId: string, timestamp: number): void => {
        this.db
          .prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
          .run(timestamp, userId);
      },

      updateCompanionPreferences: (
        userId: string,
        prefs: CompanionPreferences,
        onboardingCompleted: boolean
      ): DurableUserRecord | undefined => {
        return this.withTransaction(() => {
          const result = this.db
            .prepare(
              'UPDATE users SET companion_preferences_json = ?, onboarding_completed = ? WHERE id = ?'
            )
            .run(JSON.stringify(prefs), onboardingCompleted ? 1 : 0, userId);
          if (result.changes === 0) return undefined;
          const updatedRow = this.db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(userId) as Record<string, any> | undefined;
          return updatedRow ? this.mapRowToUser(updatedRow) : undefined;
        });
      },
    };
  }

  private createSessionRepository(): ISessionRepository {
    return {
      createSession: (
        rawToken: string,
        userId: string,
        tenantId: string,
        expiresAt: number,
        mode: 'local_sovereign_vault' = 'local_sovereign_vault'
      ): void => {
        const tokenHash = hashSessionToken(rawToken);
        this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO sessions (
                token_hash, user_id, tenant_id, expires_at, mode, created_at
              ) VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(tokenHash, userId, tenantId || 'default_tenant', expiresAt, mode, Date.now());
        });
      },

      findValidSessionByToken: (
        rawToken: string,
        now: number = Date.now()
      ): DurableSessionRecord | undefined => {
        if (!rawToken || !rawToken.trim()) return undefined;
        const tokenHash = hashSessionToken(rawToken);
        const row = this.db
          .prepare('SELECT * FROM sessions WHERE token_hash = ?')
          .get(tokenHash) as Record<string, any> | undefined;

        if (!row) return undefined;

        const expiresAt = Number(row.expires_at);
        if (expiresAt <= now) {
          this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
          return undefined;
        }

        const userRow = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(String(row.user_id)) as Record<string, any> | undefined;

        if (!userRow) {
          this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
          return undefined;
        }

        const userRecord = this.mapRowToUser(userRow);
        return {
          tokenHash,
          userId: userRecord.id,
          tenantId: userRecord.tenantId,
          expiresAt,
          mode: 'local_sovereign_vault',
          createdAt: Number(row.created_at),
          user: this.toUserProfile(userRecord),
        };
      },

      updateSessionExpiry: (rawToken: string, expiresAt: number): boolean => {
        if (!rawToken || !rawToken.trim()) return false;
        const tokenHash = hashSessionToken(rawToken);
        const res = this.db
          .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
          .run(expiresAt, tokenHash);
        return Number(res.changes) > 0;
      },

      revokeSessionByToken: (rawToken: string): boolean => {
        if (!rawToken || !rawToken.trim()) return false;
        const tokenHash = hashSessionToken(rawToken);
        const res = this.db
          .prepare('DELETE FROM sessions WHERE token_hash = ?')
          .run(tokenHash);
        return Number(res.changes) > 0;
      },

      revokeAllUserSessions: (userId: string): number => {
        const res = this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
        return Number(res.changes);
      },

      purgeExpiredSessions: (now: number = Date.now()): number => {
        const res = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
        return Number(res.changes);
      },
    };
  }

  private buildSessionKey(identity: ScopedMemoryIdentity): {
    key: string;
    normalized: ScopedMemoryIdentity;
  } {
    const normalized: ScopedMemoryIdentity = {
      tenantId: identity.tenantId || 'default_tenant',
      userId: identity.userId || 'default_user',
      workspaceId: identity.workspaceId || 'default_workspace',
      sessionId: identity.sessionId || 'default_session',
    };
    const key = `${normalized.tenantId}:::${normalized.userId}:::${normalized.workspaceId}:::${normalized.sessionId}`;
    return { key, normalized };
  }

  private mapTurnRow(row: Record<string, any>): ConversationTurn {
    let metadata: ConversationTurn['metadata'];
    if (row.metadata_json) {
      try {
        metadata = JSON.parse(String(row.metadata_json));
      } catch {
        metadata = undefined;
      }
    }
    return {
      id: String(row.id),
      role: row.role as 'user' | 'assistant' | 'system',
      content: String(row.content),
      timestamp: Number(row.timestamp),
      providerId: row.provider_id ? String(row.provider_id) : undefined,
      model: row.model ? String(row.model) : undefined,
      tokenCount: row.token_count !== null && row.token_count !== undefined ? Number(row.token_count) : undefined,
      isSimulated:
        row.is_simulated !== null && row.is_simulated !== undefined
          ? Boolean(row.is_simulated)
          : undefined,
      executionMode: row.execution_mode ? (String(row.execution_mode) as ExecutionMode) : undefined,
      metadata,
    };
  }

  private createConversationRepository(): IConversationRepository {
    return {
      getOrCreateSession: (
        identity: ScopedMemoryIdentity,
        callerIdentity?: ScopedMemoryIdentity
      ): ScopedSessionMemory => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);
        return this.withTransaction(() => {
          let sessRow = this.db
            .prepare('SELECT * FROM conversation_sessions WHERE session_key = ?')
            .get(key) as Record<string, any> | undefined;

          if (!sessRow) {
            const now = Date.now();
            const initialWorking: WorkingMemoryState = {
              scratchpadNotes: [],
              lastUpdated: now,
            };
            this.db
              .prepare(
                `INSERT INTO conversation_sessions (
                  session_key, tenant_id, user_id, workspace_id, session_id,
                  working_memory_json, created_at, last_active_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                key,
                normalized.tenantId,
                normalized.userId,
                normalized.workspaceId,
                normalized.sessionId,
                JSON.stringify(initialWorking),
                now,
                now
              );
            sessRow = this.db
              .prepare('SELECT * FROM conversation_sessions WHERE session_key = ?')
              .get(key) as Record<string, any>;
          }

          const turnRows = this.db
            .prepare(
              'SELECT * FROM conversation_turns WHERE session_key = ? AND tenant_id = ? AND user_id = ? ORDER BY seq_id ASC'
            )
            .all(key, normalized.tenantId, normalized.userId) as Array<Record<string, any>>;

          let workingMemory: WorkingMemoryState = {
            scratchpadNotes: [],
            lastUpdated: Number(sessRow.last_active_at),
          };
          try {
            workingMemory = JSON.parse(String(sessRow.working_memory_json));
          } catch {
            // fallback
          }

          return {
            identity: normalized,
            createdAt: Number(sessRow.created_at),
            lastActiveAt: Number(sessRow.last_active_at),
            turns: turnRows.map((r) => this.mapTurnRow(r)),
            workingMemory,
          };
        });
      },

      appendTurn: (
        identity: ScopedMemoryIdentity,
        turn: Omit<ConversationTurn, 'id' | 'timestamp'>,
        callerIdentity?: ScopedMemoryIdentity
      ): ConversationTurn => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);

        return this.withTransaction(() => {
          // Ensure session exists
          this.conversations.getOrCreateSession(normalized, callerIdentity);

          const now = Date.now();
          const newTurn: ConversationTurn = {
            ...turn,
            id: `turn_${now}_${Math.random().toString(36).substring(2, 7)}`,
            timestamp: now,
            tokenCount: turn.tokenCount || Math.ceil(turn.content.length / 4),
          };

          this.db
            .prepare(
              `INSERT INTO conversation_turns (
                id, session_key, tenant_id, user_id, workspace_id, session_id,
                role, content, timestamp, provider_id, model, token_count,
                is_simulated, execution_mode, metadata_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newTurn.id,
              key,
              normalized.tenantId,
              normalized.userId,
              normalized.workspaceId,
              normalized.sessionId,
              newTurn.role,
              newTurn.content,
              newTurn.timestamp,
              newTurn.providerId ?? null,
              newTurn.model ?? null,
              newTurn.tokenCount ?? null,
              newTurn.isSimulated !== undefined ? (newTurn.isSimulated ? 1 : 0) : null,
              newTurn.executionMode ?? null,
              newTurn.metadata ? JSON.stringify(newTurn.metadata) : null
            );

          this.db
            .prepare('UPDATE conversation_sessions SET last_active_at = ? WHERE session_key = ?')
            .run(now, key);

          return newTurn;
        });
      },

      getRecentTurns: (
        identity: ScopedMemoryIdentity,
        maxTurns: number = 20,
        callerIdentity?: ScopedMemoryIdentity
      ): ConversationTurn[] => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);
        this.conversations.getOrCreateSession(normalized, callerIdentity);

        const rows = this.db
          .prepare(
            `SELECT * FROM (
              SELECT * FROM conversation_turns
              WHERE session_key = ? AND tenant_id = ? AND user_id = ?
              ORDER BY seq_id DESC
              LIMIT ?
            ) ORDER BY seq_id ASC`
          )
          .all(key, normalized.tenantId, normalized.userId, maxTurns) as Array<Record<string, any>>;

        return rows.map((r) => this.mapTurnRow(r));
      },

      updateWorkingMemory: (
        identity: ScopedMemoryIdentity,
        update: Partial<WorkingMemoryState>,
        callerIdentity?: ScopedMemoryIdentity
      ): WorkingMemoryState => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);

        return this.withTransaction(() => {
          const session = this.conversations.getOrCreateSession(normalized, callerIdentity);
          const now = Date.now();
          const updatedWorking: WorkingMemoryState = {
            ...session.workingMemory,
            ...update,
            lastUpdated: now,
          };

          this.db
            .prepare(
              'UPDATE conversation_sessions SET working_memory_json = ?, last_active_at = ? WHERE session_key = ? AND tenant_id = ? AND user_id = ?'
            )
            .run(
              JSON.stringify(updatedWorking),
              now,
              key,
              normalized.tenantId,
              normalized.userId
            );

          return updatedWorking;
        });
      },

      getWorkingMemory: (
        identity: ScopedMemoryIdentity,
        callerIdentity?: ScopedMemoryIdentity
      ): WorkingMemoryState => {
        const { normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);
        return this.conversations.getOrCreateSession(normalized, callerIdentity).workingMemory;
      },

      clearSession: (
        identity: ScopedMemoryIdentity,
        callerIdentity?: ScopedMemoryIdentity
      ): void => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);
        this.withTransaction(() => {
          this.db
            .prepare(
              'DELETE FROM conversation_turns WHERE session_key = ? AND tenant_id = ? AND user_id = ?'
            )
            .run(key, normalized.tenantId, normalized.userId);
          this.db
            .prepare(
              'DELETE FROM conversation_sessions WHERE session_key = ? AND tenant_id = ? AND user_id = ?'
            )
            .run(key, normalized.tenantId, normalized.userId);
        });
      },

      listSessions: (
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
      }> => {
        const conditions = ['s.tenant_id = ?', 's.user_id = ?'];
        const params: Array<string | number> = [tenantId, userId];

        if (workspaceId) {
          conditions.push('s.workspace_id = ?');
          params.push(workspaceId);
        }

        const trimmedQuery = (searchQuery || '').trim();
        if (trimmedQuery) {
          const likePattern = `%${escapeSqlLikePattern(trimmedQuery)}%`;
          conditions.push(`(
            LOWER(COALESCE(s.title, '')) LIKE LOWER(?) ESCAPE '\\'
            OR EXISTS (
              SELECT 1 FROM conversation_turns q
              WHERE q.session_key = s.session_key
                AND q.tenant_id = s.tenant_id
                AND q.user_id = s.user_id
                AND LOWER(q.content) LIKE LOWER(?) ESCAPE '\\'
            )
          )`);
          params.push(likePattern, likePattern);
        }

        const query = `
          SELECT
            s.session_id,
            s.workspace_id,
            s.created_at,
            s.last_active_at,
            s.title,
            s.is_pinned,
            s.pinned_at,
            (SELECT content FROM conversation_turns t WHERE t.session_key = s.session_key AND t.role = 'user' ORDER BY t.seq_id ASC LIMIT 1) as initial_prompt,
            (SELECT content FROM conversation_turns t WHERE t.session_key = s.session_key ORDER BY t.seq_id DESC LIMIT 1) as last_message_snippet
          FROM conversation_sessions s
          WHERE ${conditions.join(' AND ')}
          ORDER BY s.is_pinned DESC, COALESCE(s.pinned_at, 0) DESC, s.last_active_at DESC
          LIMIT 100
        `;

        const rows = this.db.prepare(query).all(...params) as Array<Record<string, any>>;

        return rows.map((r) => ({
          sessionId: String(r.session_id),
          workspaceId: String(r.workspace_id),
          createdAt: Number(r.created_at),
          lastActiveAt: Number(r.last_active_at),
          initialPrompt: r.initial_prompt ? String(r.initial_prompt) : undefined,
          title: r.title ? String(r.title) : undefined,
          lastMessageSnippet: r.last_message_snippet
            ? String(r.last_message_snippet).slice(0, 160)
            : undefined,
          isPinned: Number(r.is_pinned) === 1,
          pinnedAt: r.pinned_at !== null && r.pinned_at !== undefined ? Number(r.pinned_at) : undefined,
        }));
      },

      updateSessionMetadata: (
        identity: ScopedMemoryIdentity,
        update: { title?: string | null; isPinned?: boolean },
        callerIdentity?: ScopedMemoryIdentity
      ) => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);

        return this.withTransaction(() => {
          const existing = this.db
            .prepare(
              'SELECT * FROM conversation_sessions WHERE session_key = ? AND tenant_id = ? AND user_id = ?'
            )
            .get(key, normalized.tenantId, normalized.userId) as Record<string, any> | undefined;

          if (!existing) {
            return null;
          }

          let nextTitle: string | null = existing.title ? String(existing.title) : null;
          if (update.title !== undefined) {
            if (update.title === null) {
              nextTitle = null;
            } else {
              const cleaned = normalizeThreadTitle(update.title);
              nextTitle = cleaned || null;
            }
          }

          let nextIsPinned = Number(existing.is_pinned) === 1 ? 1 : 0;
          let nextPinnedAt: number | null =
            existing.pinned_at !== null && existing.pinned_at !== undefined
              ? Number(existing.pinned_at)
              : null;

          if (update.isPinned !== undefined) {
            nextIsPinned = update.isPinned ? 1 : 0;
            nextPinnedAt = update.isPinned ? Date.now() : null;
          }

          this.db
            .prepare(
              `UPDATE conversation_sessions
               SET title = ?, is_pinned = ?, pinned_at = ?
               WHERE session_key = ? AND tenant_id = ? AND user_id = ?`
            )
            .run(
              nextTitle,
              nextIsPinned,
              nextPinnedAt,
              key,
              normalized.tenantId,
              normalized.userId
            );

          const updated = this.db
            .prepare(
              `SELECT
                 s.session_id,
                 s.workspace_id,
                 s.created_at,
                 s.last_active_at,
                 s.title,
                 s.is_pinned,
                 s.pinned_at,
                 (SELECT content FROM conversation_turns t WHERE t.session_key = s.session_key AND t.role = 'user' ORDER BY t.seq_id ASC LIMIT 1) as initial_prompt,
                 (SELECT content FROM conversation_turns t WHERE t.session_key = s.session_key ORDER BY t.seq_id DESC LIMIT 1) as last_message_snippet
               FROM conversation_sessions s
               WHERE s.session_key = ? AND s.tenant_id = ? AND s.user_id = ?`
            )
            .get(key, normalized.tenantId, normalized.userId) as Record<string, any> | undefined;

          if (!updated) return null;

          return {
            sessionId: String(updated.session_id),
            workspaceId: String(updated.workspace_id),
            createdAt: Number(updated.created_at),
            lastActiveAt: Number(updated.last_active_at),
            initialPrompt: updated.initial_prompt ? String(updated.initial_prompt) : undefined,
            title: updated.title ? String(updated.title) : undefined,
            lastMessageSnippet: updated.last_message_snippet
              ? String(updated.last_message_snippet).slice(0, 160)
              : undefined,
            isPinned: Number(updated.is_pinned) === 1,
            pinnedAt:
              updated.pinned_at !== null && updated.pinned_at !== undefined
                ? Number(updated.pinned_at)
                : undefined,
          };
        });
      },

      deleteSession: (
        identity: ScopedMemoryIdentity,
        callerIdentity?: ScopedMemoryIdentity
      ): boolean => {
        const { key, normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);
        return this.withTransaction(() => {
          this.db
            .prepare(
              `DELETE FROM conversation_turns
               WHERE tenant_id = ? AND user_id = ?
                 AND (session_key = ? OR (workspace_id = ? AND session_id = ?))`
            )
            .run(
              normalized.tenantId,
              normalized.userId,
              key,
              normalized.workspaceId,
              normalized.sessionId
            );
          const result = this.db
            .prepare(
              `DELETE FROM conversation_sessions
               WHERE tenant_id = ? AND user_id = ?
                 AND (session_key = ? OR (workspace_id = ? AND session_id = ?))`
            )
            .run(
              normalized.tenantId,
              normalized.userId,
              key,
              normalized.workspaceId,
              normalized.sessionId
            );
          return Number(result.changes || 0) > 0;
        });
      },

      searchMemory: (
        identity: ScopedMemoryIdentity,
        query: string,
        limit: number = 20,
        callerIdentity?: ScopedMemoryIdentity
      ): MemorySearchResult[] => {
        const { normalized } = this.buildSessionKey(identity);
        enforceScopeOwnership(normalized, callerIdentity);

        const sanitizedQuery = (query || '')
          .replace(/[^\p{L}\p{N}\s_"-]/gu, ' ')
          .trim();
        if (!sanitizedQuery) return [];

        const terms = sanitizedQuery.split(/\s+/).filter(Boolean);
        if (terms.length === 0) return [];
        const ftsQuery = terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' ');

        try {
          const sql = `
            SELECT
              t.id AS turn_id,
              t.session_id,
              t.workspace_id,
              t.role,
              t.content,
              t.timestamp,
              bm25(conversation_turns_fts) AS rank,
              snippet(conversation_turns_fts, -1, '<b>', '</b>', '...', 16) AS match_snippet
            FROM conversation_turns_fts f
            JOIN conversation_turns t ON f.turn_id = t.id
            WHERE conversation_turns_fts MATCH ?
              AND t.tenant_id = ?
              AND t.user_id = ?
              AND (t.workspace_id = ? OR ? = '')
            ORDER BY rank ASC
            LIMIT ?
          `;
          const rows = this.db
            .prepare(sql)
            .all(
              ftsQuery,
              normalized.tenantId,
              normalized.userId,
              normalized.workspaceId,
              normalized.workspaceId,
              Math.min(Math.max(limit, 1), 100)
            ) as Array<Record<string, any>>;

          return rows.map((r) => ({
            turnId: String(r.turn_id),
            sessionId: String(r.session_id),
            workspaceId: String(r.workspace_id),
            role: r.role as 'user' | 'assistant' | 'system',
            content: String(r.content),
            timestamp: Number(r.timestamp),
            rank: Number(r.rank),
            snippet: r.match_snippet ? String(r.match_snippet) : undefined,
          }));
        } catch {
          return [];
        }
      },
    };
  }

  private mapMediaRow(row: Record<string, any>): MediaAsset {
    let dimensions: MediaAsset['dimensions'] | undefined;
    if (row.dimensions_json) {
      try {
        dimensions = JSON.parse(String(row.dimensions_json));
      } catch {
        dimensions = undefined;
      }
    }
    let metadata: Record<string, unknown> = {};
    if (row.metadata_json) {
      try {
        metadata = JSON.parse(String(row.metadata_json));
      } catch {
        metadata = {};
      }
    }

    return {
      assetId: String(row.asset_id),
      ownerId: String(row.owner_id),
      workspaceId: String(row.workspace_id),
      tenantId: String(row.tenant_id),
      type: row.type as MediaType,
      title: String(row.title),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      providerId: String(row.provider_id),
      modelOrService: String(row.model_or_service),
      status: row.status as MediaAsset['status'],
      storageLocation: String(row.storage_location),
      mimeType: String(row.mime_type),
      fileSizeBytes:
        row.file_size_bytes !== null && row.file_size_bytes !== undefined
          ? Number(row.file_size_bytes)
          : undefined,
      dimensions,
      durationSeconds:
        row.duration_seconds !== null && row.duration_seconds !== undefined
          ? Number(row.duration_seconds)
          : undefined,
      permissions: row.permissions as MediaAssetPermission,
      metadata,
      isSimulated: Boolean(row.is_simulated),
    };
  }

  private createMediaAssetRepository(): IMediaAssetRepository {
    return {
      saveAsset: (
        asset: MediaAsset,
        requestingUserId?: string,
        isAdmin = false
      ): MediaAsset => {
        return this.withTransaction(() => {
          const existingRow = this.db
            .prepare('SELECT * FROM media_assets WHERE asset_id = ?')
            .get(asset.assetId) as Record<string, any> | undefined;

          if (existingRow && !isAdmin) {
            if (String(existingRow.tenant_id) !== asset.tenantId) {
              throw new Error(
                `Permission denied: Cross-tenant overwrite of asset '${asset.assetId}' is forbidden.`
              );
            }
            if (requestingUserId && String(existingRow.owner_id) !== requestingUserId) {
              throw new Error(
                `Permission denied: User '${requestingUserId}' cannot overwrite asset '${asset.assetId}' owned by '${existingRow.owner_id}'.`
              );
            }
          }

          const updatedAt = Date.now();
          const savedAsset: MediaAsset = {
            ...asset,
            updatedAt,
          };

          this.db
            .prepare(
              `INSERT OR REPLACE INTO media_assets (
                asset_id, owner_id, workspace_id, tenant_id, type, title,
                created_at, updated_at, provider_id, model_or_service, status,
                storage_location, mime_type, file_size_bytes, dimensions_json,
                duration_seconds, permissions, metadata_json, is_simulated
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              savedAsset.assetId,
              savedAsset.ownerId,
              savedAsset.workspaceId,
              savedAsset.tenantId,
              savedAsset.type,
              savedAsset.title,
              savedAsset.createdAt,
              savedAsset.updatedAt,
              savedAsset.providerId,
              savedAsset.modelOrService,
              savedAsset.status,
              savedAsset.storageLocation,
              savedAsset.mimeType,
              savedAsset.fileSizeBytes ?? null,
              savedAsset.dimensions ? JSON.stringify(savedAsset.dimensions) : null,
              savedAsset.durationSeconds ?? null,
              savedAsset.permissions,
              JSON.stringify(savedAsset.metadata || {}),
              savedAsset.isSimulated ? 1 : 0
            );

          return savedAsset;
        });
      },

      getAsset: (
        assetId: string,
        tenantId?: string,
        workspaceId?: string,
        requestingUserId?: string,
        isAdmin = false
      ): MediaAsset | undefined => {
        const row = this.db
          .prepare('SELECT * FROM media_assets WHERE asset_id = ?')
          .get(assetId) as Record<string, any> | undefined;
        if (!row) return undefined;

        const asset = this.mapMediaRow(row);
        if (tenantId && asset.tenantId !== tenantId && asset.ownerId !== 'system') {
          return undefined;
        }
        if (
          workspaceId &&
          asset.workspaceId !== workspaceId &&
          asset.permissions !== 'WORKSPACE_SHARED' &&
          asset.ownerId !== 'system'
        ) {
          return undefined;
        }
        if (
          requestingUserId &&
          !isAdmin &&
          asset.ownerId !== requestingUserId &&
          asset.ownerId !== 'system' &&
          asset.permissions !== 'WORKSPACE_SHARED'
        ) {
          return undefined;
        }
        return asset;
      },

      listAssets: (filter): MediaAsset[] => {
        const rows = this.db
          .prepare('SELECT * FROM media_assets ORDER BY created_at DESC')
          .all() as Array<Record<string, any>>;

        return rows
          .map((r) => this.mapMediaRow(r))
          .filter((asset) => {
            if (asset.tenantId !== filter.tenantId && asset.ownerId !== 'system') return false;
            if (
              asset.workspaceId !== filter.workspaceId &&
              asset.permissions !== 'WORKSPACE_SHARED' &&
              asset.ownerId !== 'system'
            ) {
              return false;
            }
            if (
              filter.userId &&
              !filter.isAdmin &&
              asset.ownerId !== filter.userId &&
              asset.ownerId !== 'system' &&
              asset.permissions !== 'WORKSPACE_SHARED'
            ) {
              return false;
            }
            if (filter.type && asset.type !== filter.type) return false;
            if (filter.status && asset.status !== filter.status) return false;
            return true;
          });
      },

      deleteAsset: (
        assetId: string,
        userId: string,
        isAdmin = false,
        tenantId?: string
      ): boolean => {
        return this.withTransaction(() => {
          const row = this.db
            .prepare('SELECT * FROM media_assets WHERE asset_id = ?')
            .get(assetId) as Record<string, any> | undefined;
          if (!row) return false;

          if (!isAdmin) {
            if (tenantId && String(row.tenant_id) !== tenantId) {
              throw new Error('Permission denied: Cross-tenant asset deletion is forbidden.');
            }
            if (String(row.owner_id) !== userId) {
              throw new Error('Permission denied: Only the asset owner can delete this asset.');
            }
          }

          const res = this.db
            .prepare('DELETE FROM media_assets WHERE asset_id = ?')
            .run(assetId);
          return Number(res.changes) > 0;
        });
      },
    };
  }

  private createAgentRunRepository(): IAgentRunRepository {
    return {
      saveRun: (run: AgentRun): void => {
        this.withTransaction(() => {
          const existing = this.db
            .prepare('SELECT tenant_id, user_id, workspace_id FROM agent_runs WHERE run_id = ?')
            .get(run.runId) as
            | { tenant_id: string; user_id: string; workspace_id: string }
            | undefined;

          if (
            existing &&
            (String(existing.tenant_id) !== run.identity.tenantId ||
              String(existing.user_id) !== run.identity.userId ||
              String(existing.workspace_id) !== run.identity.workspaceId)
          ) {
            throw new Error(
              `Permission denied: Cannot overwrite agent run '${run.runId}' belonging to another user or tenant.`
            );
          }

          this.db
            .prepare(
              `INSERT OR REPLACE INTO agent_runs (
                run_id, tenant_id, user_id, workspace_id, session_id,
                agent_id, status, created_at, completed_at, run_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              run.runId,
              run.identity.tenantId,
              run.identity.userId,
              run.identity.workspaceId,
              run.identity.sessionId,
              run.agentId,
              run.status,
              run.createdAt,
              run.completedAt ?? null,
              JSON.stringify(run)
            );
        });
      },

      getRun: (runId: string, callerIdentity?: ScopedMemoryIdentity): AgentRun | undefined => {
        const row = this.db
          .prepare('SELECT * FROM agent_runs WHERE run_id = ?')
          .get(runId) as Record<string, any> | undefined;
        if (!row) return undefined;

        const run = JSON.parse(String(row.run_json)) as AgentRun;
        if (callerIdentity) {
          if (
            run.identity.tenantId !== callerIdentity.tenantId ||
            run.identity.workspaceId !== callerIdentity.workspaceId ||
            run.identity.userId !== callerIdentity.userId
          ) {
            throw new Error(
              `Unauthorized: Caller from tenant '${callerIdentity.tenantId}' / workspace '${callerIdentity.workspaceId}' / user '${callerIdentity.userId}' cannot access run belonging to tenant '${run.identity.tenantId}' / workspace '${run.identity.workspaceId}' / user '${run.identity.userId}'.`
            );
          }
        }
        return run;
      },

      listRuns: (callerIdentity: ScopedMemoryIdentity, limit = 20): AgentRun[] => {
        const rows = this.db
          .prepare(
            `SELECT * FROM agent_runs
             WHERE tenant_id = ? AND workspace_id = ? AND user_id = ?
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .all(
            callerIdentity.tenantId,
            callerIdentity.workspaceId,
            callerIdentity.userId,
            limit
          ) as Array<Record<string, any>>;

        return rows.map((r) => JSON.parse(String(r.run_json)) as AgentRun);
      },

      deleteRun: (runId: string, callerIdentity?: ScopedMemoryIdentity): boolean => {
        return this.withTransaction(() => {
          const run = this.agentRuns.getRun(runId, callerIdentity);
          if (!run) return false;
          const res = this.db.prepare('DELETE FROM agent_runs WHERE run_id = ?').run(runId);
          return Number(res.changes) > 0;
        });
      },

      clear: (): void => {
        this.db.exec('DELETE FROM agent_runs');
      },
    };
  }

  private createRuntimeConfigRepository(): IRuntimeConfigRepository {
    return {
      getSettings: (): PersistedRuntimeSettings | undefined => {
        const row = this.db
          .prepare("SELECT * FROM runtime_settings WHERE setting_key = 'local_runtime'")
          .get() as Record<string, any> | undefined;
        if (!row) return undefined;
        return {
          endpoint: String(row.endpoint),
          defaultModel: String(row.default_model),
          connectionMode: String(row.connection_mode) as ConnectionMode,
          updatedAt: Number(row.updated_at),
          updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : undefined,
        };
      },

      saveSettings: (settings: PersistedRuntimeSettings): void => {
        this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO runtime_settings (
                setting_key, endpoint, default_model, connection_mode, updated_at, updated_by_user_id
              ) VALUES ('local_runtime', ?, ?, ?, ?, ?)`
            )
            .run(
              settings.endpoint,
              settings.defaultModel,
              settings.connectionMode,
              settings.updatedAt,
              settings.updatedByUserId ?? null
            );
        });
      },
    };
  }

  private createAsyncJobRepository(): IAsyncJobRepository {
    return {
      saveJob: (job: AsyncJob<MediaAsset>): void => {
        this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO async_jobs (
                job_id, capability_id, status, progress_percent, current_stage,
                created_at, updated_at, completed_at, tenant_id, user_id, workspace_id,
                provider_id, model_or_service, is_simulated, job_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              job.jobId,
              job.capabilityId,
              job.status,
              Math.round(job.progressPercent),
              job.currentStage,
              job.createdAt,
              job.updatedAt,
              job.completedAt ?? null,
              job.tenantId,
              job.userId,
              job.workspaceId,
              job.providerId,
              job.modelOrService,
              job.isSimulated ? 1 : 0,
              JSON.stringify(job)
            );
        });
      },

      getJob: (jobId: string): AsyncJob<MediaAsset> | undefined => {
        const row = this.db
          .prepare('SELECT job_json FROM async_jobs WHERE job_id = ?')
          .get(jobId) as { job_json?: string } | undefined;
        if (!row?.job_json) return undefined;
        try {
          return JSON.parse(String(row.job_json)) as AsyncJob<MediaAsset>;
        } catch {
          return undefined;
        }
      },

      listJobs: (filter): AsyncJob<MediaAsset>[] => {
        const clauses: string[] = [];
        const params: Array<string | number> = [];

        if (filter.tenantId) {
          clauses.push('tenant_id = ?');
          params.push(filter.tenantId);
        }
        if (filter.workspaceId) {
          clauses.push('workspace_id = ?');
          params.push(filter.workspaceId);
        }
        if (filter.userId) {
          clauses.push('user_id = ?');
          params.push(filter.userId);
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
        params.push(limit);

        const rows = this.db
          .prepare(`SELECT job_json FROM async_jobs ${whereSql} ORDER BY created_at DESC LIMIT ?`)
          .all(...params) as Array<{ job_json: string }>;

        const parsed: AsyncJob<MediaAsset>[] = [];
        for (const r of rows) {
          try {
            parsed.push(JSON.parse(String(r.job_json)) as AsyncJob<MediaAsset>);
          } catch {
            // skip malformed row
          }
        }
        return parsed;
      },
    };
  }

  private createGovernanceAuditRepository(): IGovernanceAuditRepository {
    return {
      recordAudit: (record: CapabilityAuditRecord): void => {
        this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO capability_audit_logs (
                audit_id, timestamp, capability_id, tenant_id, user_id, workspace_id,
                session_id, action, status, duration_ms, provider_id, model_used,
                asset_id_generated, is_simulated
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              record.auditId,
              record.timestamp,
              record.capabilityId,
              record.callerIdentity.tenantId,
              record.callerIdentity.userId,
              record.callerIdentity.workspaceId,
              record.callerIdentity.sessionId ?? null,
              record.action,
              record.status,
              record.durationMs,
              record.providerId,
              record.modelUsed ?? null,
              record.assetIdGenerated ?? null,
              record.isSimulated ? 1 : 0
            );
        });
      },

      listAudits: (tenantId?: string, limit = 200): CapabilityAuditRecord[] => {
        const safeLimit = Math.min(Math.max(limit, 1), 500);
        const rows = tenantId
          ? (this.db
              .prepare(
                `SELECT * FROM capability_audit_logs
                 WHERE tenant_id = ?
                 ORDER BY timestamp DESC
                 LIMIT ?`
              )
              .all(tenantId, safeLimit) as Array<Record<string, any>>)
          : (this.db
              .prepare(
                `SELECT * FROM capability_audit_logs
                 ORDER BY timestamp DESC
                 LIMIT ?`
              )
              .all(safeLimit) as Array<Record<string, any>>);

        return rows.map((r) => ({
          auditId: String(r.audit_id),
          timestamp: Number(r.timestamp),
          capabilityId: String(r.capability_id),
          callerIdentity: {
            tenantId: String(r.tenant_id),
            userId: String(r.user_id),
            workspaceId: String(r.workspace_id),
            sessionId: r.session_id ? String(r.session_id) : undefined,
          },
          action: String(r.action),
          status: r.status as CapabilityAuditRecord['status'],
          durationMs: Number(r.duration_ms),
          providerId: String(r.provider_id),
          modelUsed: r.model_used ? String(r.model_used) : undefined,
          assetIdGenerated: r.asset_id_generated ? String(r.asset_id_generated) : undefined,
          isSimulated: Boolean(r.is_simulated),
        }));
      },
    };
  }

  private createMcpAuditRepository(): IMcpAuditRepository {
    return {
      recordAudit: (entry: McpAuditLogEntry): void => {
        this.withTransaction(() => {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO mcp_audit_logs (
                id, timestamp, tool_name, tenant_id, user_id, workspace_id,
                session_id, parameters_json, success, execution_time_ms, error
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              entry.id,
              entry.timestamp,
              entry.toolName,
              entry.caller.tenantId,
              entry.caller.userId,
              entry.caller.workspaceId,
              entry.caller.sessionId,
              JSON.stringify(entry.parameters || {}),
              entry.success ? 1 : 0,
              entry.executionTimeMs,
              entry.error ?? null
            );
        });
      },

      listAudits: (tenantId?: string, userId?: string, limit = 500): McpAuditLogEntry[] => {
        const clauses: string[] = [];
        const params: Array<string | number> = [];

        if (tenantId) {
          clauses.push('tenant_id = ?');
          params.push(tenantId);
        }
        if (userId) {
          clauses.push('user_id = ?');
          params.push(userId);
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        const safeLimit = Math.min(Math.max(limit, 1), 500);
        params.push(safeLimit);

        const rows = this.db
          .prepare(`SELECT * FROM mcp_audit_logs ${whereSql} ORDER BY timestamp DESC LIMIT ?`)
          .all(...params) as Array<Record<string, any>>;

        return rows.map((r) => {
          let parsedParams: Record<string, unknown> = {};
          try {
            parsedParams = JSON.parse(String(r.parameters_json || '{}'));
          } catch {
            parsedParams = {};
          }
          return {
            id: String(r.id),
            timestamp: Number(r.timestamp),
            toolName: String(r.tool_name),
            caller: {
              tenantId: String(r.tenant_id),
              userId: String(r.user_id),
              workspaceId: String(r.workspace_id),
              sessionId: String(r.session_id),
            },
            parameters: parsedParams,
            success: Boolean(r.success),
            executionTimeMs: Number(r.execution_time_ms),
            error: r.error ? String(r.error) : undefined,
          };
        });
      },
    };
  }

  private createBillingRepository(): IBillingRepository {
    const hashLicenseKey = (rawKey: string): string =>
      crypto.createHash('sha256').update(rawKey.trim().toUpperCase()).digest('hex');

    const mapWaitlistRow = (row: Record<string, any>): ProWaitlistEntry => ({
      id: String(row.id),
      email: String(row.email),
      userId: row.user_id ? String(row.user_id) : undefined,
      preferredCurrency: (row.preferred_currency === 'USD' ? 'USD' : 'INR') as BillingCurrency,
      source: String(row.source || 'upgrade_modal'),
      notes: row.notes ? String(row.notes) : undefined,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    });

    const mapLicenseRow = (row: Record<string, any>): ProLicenseRecord => ({
      id: String(row.id),
      userId: String(row.user_id),
      email: row.email ? String(row.email) : undefined,
      keyPrefix: String(row.key_prefix),
      planTier: 'PRO',
      status: row.status === 'REVOKED' ? 'REVOKED' : 'ACTIVE',
      source: row.source ? (String(row.source) as ProLicenseSource) : 'ALLOWLIST_KEY',
      provider: row.provider ? (String(row.provider) as BillingProvider) : undefined,
      providerEventId: row.provider_event_id ? String(row.provider_event_id) : undefined,
      activatedAt: Number(row.activated_at),
      expiresAt: row.expires_at !== null && row.expires_at !== undefined ? Number(row.expires_at) : undefined,
    });

    const mapTransactionRow = (row: Record<string, any>): BillingTransactionRecord => ({
      id: String(row.id),
      provider: String(row.provider) as BillingProvider,
      providerEventId: String(row.provider_event_id),
      providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : undefined,
      userId: String(row.user_id),
      email: String(row.email),
      plan: 'pro_monthly',
      currency: (row.currency === 'USD' ? 'USD' : 'INR') as BillingCurrency,
      amountMinor: Number(row.amount_minor),
      status:
        row.status === 'FAILED' || row.status === 'REFUNDED' ? row.status : 'VERIFIED',
      periodStartAt: Number(row.period_start_at),
      expiresAt: Number(row.expires_at),
      eventType: String(row.event_type),
      verifiedAt: Number(row.verified_at),
    });

    return {
      joinWaitlist: (input) => {
        const normalizedEmail = input.email.trim().toLowerCase();
        const currency: BillingCurrency = input.preferredCurrency === 'USD' ? 'USD' : 'INR';
        const source = (input.source || 'upgrade_modal').trim().slice(0, 64);
        const notes = input.notes ? input.notes.trim().slice(0, 280) : null;
        const now = Date.now();

        return this.withTransaction(() => {
          const existing = this.db
            .prepare('SELECT * FROM pro_waitlist WHERE email = ? COLLATE NOCASE')
            .get(normalizedEmail) as Record<string, any> | undefined;

          if (existing) {
            this.db
              .prepare(
                `UPDATE pro_waitlist
                 SET user_id = COALESCE(?, user_id),
                     preferred_currency = ?,
                     source = ?,
                     notes = COALESCE(?, notes),
                     updated_at = ?
                 WHERE id = ?`
              )
              .run(
                input.userId ?? null,
                currency,
                source,
                notes,
                now,
                String(existing.id)
              );

            const refreshed = this.db
              .prepare('SELECT * FROM pro_waitlist WHERE id = ?')
              .get(String(existing.id)) as Record<string, any>;

            return {
              entry: mapWaitlistRow(refreshed),
              alreadyJoined: true,
            };
          }

          const id = `wl_${crypto.randomUUID()}`;
          this.db
            .prepare(
              `INSERT INTO pro_waitlist (
                id, email, user_id, preferred_currency, source, notes, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              id,
              normalizedEmail,
              input.userId ?? null,
              currency,
              source,
              notes,
              now,
              now
            );

          const inserted = this.db
            .prepare('SELECT * FROM pro_waitlist WHERE id = ?')
            .get(id) as Record<string, any>;

          return {
            entry: mapWaitlistRow(inserted),
            alreadyJoined: false,
          };
        });
      },

      getWaitlistEntryByEmail: (email: string) => {
        const row = this.db
          .prepare('SELECT * FROM pro_waitlist WHERE email = ? COLLATE NOCASE')
          .get(email.trim().toLowerCase()) as Record<string, any> | undefined;
        return row ? mapWaitlistRow(row) : undefined;
      },

      getWaitlistEntryByUserId: (userId: string) => {
        const row = this.db
          .prepare('SELECT * FROM pro_waitlist WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1')
          .get(userId) as Record<string, any> | undefined;
        return row ? mapWaitlistRow(row) : undefined;
      },

      countWaitlistEntries: () => {
        const row = this.db
          .prepare('SELECT COUNT(*) AS count FROM pro_waitlist')
          .get() as { count?: number } | undefined;
        return Number(row?.count ?? 0);
      },

      activateLicense: (input) => {
        const keyHash = hashLicenseKey(input.rawKey);
        const now = Date.now();

        return this.withTransaction(() => {
          const existingByKey = this.db
            .prepare('SELECT * FROM pro_licenses WHERE license_key_hash = ?')
            .get(keyHash) as Record<string, any> | undefined;

          if (existingByKey && String(existingByKey.user_id) !== input.userId) {
            return { success: false as const, reason: 'ALREADY_CLAIMED' as const };
          }

          const existingByUser = this.db
            .prepare('SELECT * FROM pro_licenses WHERE user_id = ?')
            .get(input.userId) as Record<string, any> | undefined;

          if (existingByUser) {
            this.db
              .prepare(
                `UPDATE pro_licenses
                 SET email = COALESCE(?, email),
                     license_key_hash = ?,
                     key_prefix = ?,
                     plan_tier = ?,
                     status = 'ACTIVE',
                     source = 'ALLOWLIST_KEY',
                     provider = NULL,
                     provider_event_id = NULL,
                     activated_at = ?,
                     expires_at = NULL
                 WHERE user_id = ?`
              )
              .run(
                input.email ? input.email.trim().toLowerCase() : null,
                keyHash,
                input.keyPrefix,
                input.planTier || 'PRO',
                now,
                input.userId
              );
          } else {
            const id = `lic_${crypto.randomUUID()}`;
            this.db
              .prepare(
                `INSERT INTO pro_licenses (
                  id, user_id, email, license_key_hash, key_prefix, plan_tier, status, source, activated_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 'ALLOWLIST_KEY', ?, NULL)`
              )
              .run(
                id,
                input.userId,
                input.email ? input.email.trim().toLowerCase() : null,
                keyHash,
                input.keyPrefix,
                input.planTier || 'PRO',
                now
              );
          }

          const saved = this.db
            .prepare('SELECT * FROM pro_licenses WHERE user_id = ?')
            .get(input.userId) as Record<string, any>;

          return {
            success: true as const,
            license: mapLicenseRow(saved),
          };
        });
      },

      getUserLicense: (userId: string) => {
        const now = Date.now();
        const row = this.db
          .prepare(
            `SELECT * FROM pro_licenses
             WHERE user_id = ?
               AND status = 'ACTIVE'
               AND (expires_at IS NULL OR expires_at > ?)`
          )
          .get(userId, now) as Record<string, any> | undefined;
        return row ? mapLicenseRow(row) : undefined;
      },

      recordVerifiedTransactionAndGrantPro: (input) => {
        const normalizedEmail = input.email.trim().toLowerCase();
        const durationDays = Math.max(1, Math.min(366, input.durationDays || 30));
        const durationMs = durationDays * 24 * 60 * 60 * 1000;
        const now = Date.now();

        return this.withTransaction(() => {
          const existingTx = this.db
            .prepare('SELECT * FROM billing_transactions WHERE provider_event_id = ?')
            .get(input.providerEventId) as Record<string, any> | undefined;

          if (existingTx) {
            const tx = mapTransactionRow(existingTx);
            const existingLic = this.db
              .prepare('SELECT * FROM pro_licenses WHERE user_id = ?')
              .get(tx.userId) as Record<string, any> | undefined;

            const license = existingLic
              ? mapLicenseRow(existingLic)
              : {
                  id: `lic_${crypto.randomUUID()}`,
                  userId: tx.userId,
                  email: tx.email,
                  keyPrefix: `RAVION-${tx.provider.toUpperCase()}`,
                  planTier: 'PRO' as const,
                  status: 'ACTIVE' as const,
                  source: 'CHECKOUT_WEBHOOK' as const,
                  provider: tx.provider,
                  providerEventId: tx.providerEventId,
                  activatedAt: tx.verifiedAt,
                  expiresAt: tx.expiresAt,
                };

            return {
              duplicate: true,
              transaction: tx,
              license,
            };
          }

          const currentLic = this.db
            .prepare('SELECT * FROM pro_licenses WHERE user_id = ? AND status = ?')
            .get(input.userId, 'ACTIVE') as Record<string, any> | undefined;
          const currentExpiry =
            currentLic && currentLic.expires_at !== null && currentLic.expires_at !== undefined
              ? Number(currentLic.expires_at)
              : 0;
          const periodStartAt = currentExpiry > now ? currentExpiry : now;
          const expiresAt = periodStartAt + durationMs;

          const txId = `btx_${crypto.randomUUID()}`;
          this.db
            .prepare(
              `INSERT INTO billing_transactions (
                id, provider, provider_event_id, provider_payment_id, user_id, email,
                plan, currency, amount_minor, status, period_start_at, expires_at,
                event_type, verified_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'VERIFIED', ?, ?, ?, ?)`
            )
            .run(
              txId,
              input.provider,
              input.providerEventId,
              input.providerPaymentId ?? null,
              input.userId,
              normalizedEmail,
              input.plan || 'pro_monthly',
              input.currency,
              Math.round(input.amountMinor),
              periodStartAt,
              expiresAt,
              input.eventType,
              now
            );

          const syntheticKeyHash = hashLicenseKey(`TX:${input.provider}:${input.providerEventId}`);
          const tail = (input.providerPaymentId || input.providerEventId).slice(-4).toUpperCase();
          const keyPrefix = `RAVION-PRO-TX-${tail}`;

          if (currentLic) {
            // Preserve non-expiring allowlist licenses unless updating a checkout-backed license
            const nextExpires =
              currentLic.source === 'ALLOWLIST_KEY' &&
              (currentLic.expires_at === null || currentLic.expires_at === undefined)
                ? null
                : expiresAt;
            this.db
              .prepare(
                `UPDATE pro_licenses
                 SET email = ?,
                     key_prefix = CASE WHEN source = 'ALLOWLIST_KEY' THEN key_prefix ELSE ? END,
                     status = 'ACTIVE',
                     source = CASE WHEN source = 'ALLOWLIST_KEY' THEN source ELSE 'CHECKOUT_WEBHOOK' END,
                     provider = ?,
                     provider_event_id = ?,
                     activated_at = ?,
                     expires_at = ?
                 WHERE user_id = ?`
              )
              .run(
                normalizedEmail,
                keyPrefix,
                input.provider,
                input.providerEventId,
                now,
                nextExpires,
                input.userId
              );
          } else {
            const anyLicForUser = this.db
              .prepare('SELECT id FROM pro_licenses WHERE user_id = ?')
              .get(input.userId) as { id: string } | undefined;
            if (anyLicForUser) {
              this.db
                .prepare(
                  `UPDATE pro_licenses
                   SET email = ?, license_key_hash = ?, key_prefix = ?, plan_tier = 'PRO',
                       status = 'ACTIVE', source = 'CHECKOUT_WEBHOOK', provider = ?,
                       provider_event_id = ?, activated_at = ?, expires_at = ?
                   WHERE user_id = ?`
                )
                .run(
                  normalizedEmail,
                  syntheticKeyHash,
                  keyPrefix,
                  input.provider,
                  input.providerEventId,
                  now,
                  expiresAt,
                  input.userId
                );
            } else {
              this.db
                .prepare(
                  `INSERT INTO pro_licenses (
                    id, user_id, email, license_key_hash, key_prefix, plan_tier,
                    status, source, provider, provider_event_id, activated_at, expires_at
                  ) VALUES (?, ?, ?, ?, ?, 'PRO', 'ACTIVE', 'CHECKOUT_WEBHOOK', ?, ?, ?, ?)`
                )
                .run(
                  `lic_${crypto.randomUUID()}`,
                  input.userId,
                  normalizedEmail,
                  syntheticKeyHash,
                  keyPrefix,
                  input.provider,
                  input.providerEventId,
                  now,
                  expiresAt
                );
            }
          }

          const insertedTx = this.db
            .prepare('SELECT * FROM billing_transactions WHERE id = ?')
            .get(txId) as Record<string, any>;
          const savedLic = this.db
            .prepare('SELECT * FROM pro_licenses WHERE user_id = ?')
            .get(input.userId) as Record<string, any>;

          return {
            duplicate: false,
            transaction: mapTransactionRow(insertedTx),
            license: mapLicenseRow(savedLic),
          };
        });
      },

      getVerifiedTransaction: (lookup) => {
        if (lookup.transactionId) {
          const row = this.db
            .prepare(
              `SELECT * FROM billing_transactions
               WHERE id = ? AND user_id = ? AND status = 'VERIFIED'`
            )
            .get(lookup.transactionId, lookup.userId) as Record<string, any> | undefined;
          return row ? mapTransactionRow(row) : undefined;
        }
        if (lookup.providerEventId) {
          const row = this.db
            .prepare(
              `SELECT * FROM billing_transactions
               WHERE provider_event_id = ? AND user_id = ? AND status = 'VERIFIED'`
            )
            .get(lookup.providerEventId, lookup.userId) as Record<string, any> | undefined;
          return row ? mapTransactionRow(row) : undefined;
        }
        return undefined;
      },

      listUserTransactions: (userId: string, limit = 20) => {
        const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
        const rows = this.db
          .prepare(
            `SELECT * FROM billing_transactions
             WHERE user_id = ?
             ORDER BY verified_at DESC
             LIMIT ?`
          )
          .all(userId, safeLimit) as Array<Record<string, any>>;
        return rows.map(mapTransactionRow);
      },

      grantProFromTransaction: (input) => {
        const now = Date.now();
        return this.withTransaction(() => {
          let row: Record<string, any> | undefined;
          if (input.transactionId) {
            row = this.db
              .prepare(
                `SELECT * FROM billing_transactions WHERE id = ? AND status = 'VERIFIED'`
              )
              .get(input.transactionId) as Record<string, any> | undefined;
          } else if (input.providerEventId) {
            row = this.db
              .prepare(
                `SELECT * FROM billing_transactions WHERE provider_event_id = ? AND status = 'VERIFIED'`
              )
              .get(input.providerEventId) as Record<string, any> | undefined;
          }

          if (!row) {
            return { success: false as const, reason: 'NOT_FOUND' as const };
          }
          const tx = mapTransactionRow(row);
          if (tx.userId !== input.userId) {
            return { success: false as const, reason: 'FORBIDDEN' as const };
          }

          const syntheticKeyHash = hashLicenseKey(`TX:${tx.provider}:${tx.providerEventId}`);
          const tail = (tx.providerPaymentId || tx.providerEventId).slice(-4).toUpperCase();
          const keyPrefix = `RAVION-PRO-TX-${tail}`;
          const existingLic = this.db
            .prepare('SELECT id FROM pro_licenses WHERE user_id = ?')
            .get(input.userId) as { id: string } | undefined;

          if (existingLic) {
            this.db
              .prepare(
                `UPDATE pro_licenses
                 SET email = ?, license_key_hash = ?, key_prefix = ?, plan_tier = 'PRO',
                     status = 'ACTIVE', source = 'CHECKOUT_WEBHOOK', provider = ?,
                     provider_event_id = ?, activated_at = ?, expires_at = ?
                 WHERE user_id = ?`
              )
              .run(
                (input.email || tx.email).trim().toLowerCase(),
                syntheticKeyHash,
                keyPrefix,
                tx.provider,
                tx.providerEventId,
                now,
                tx.expiresAt,
                input.userId
              );
          } else {
            this.db
              .prepare(
                `INSERT INTO pro_licenses (
                  id, user_id, email, license_key_hash, key_prefix, plan_tier,
                  status, source, provider, provider_event_id, activated_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, 'PRO', 'ACTIVE', 'CHECKOUT_WEBHOOK', ?, ?, ?, ?)`
              )
              .run(
                `lic_${crypto.randomUUID()}`,
                input.userId,
                (input.email || tx.email).trim().toLowerCase(),
                syntheticKeyHash,
                keyPrefix,
                tx.provider,
                tx.providerEventId,
                now,
                tx.expiresAt
              );
          }

          const saved = this.db
            .prepare('SELECT * FROM pro_licenses WHERE user_id = ?')
            .get(input.userId) as Record<string, any>;

          return {
            success: true as const,
            license: mapLicenseRow(saved),
            transaction: tx,
          };
        });
      },
    };
  }

  private createAutomationRepository(): IAutomationRepository {
    const validSchedules = new Set<AutomationSchedule>(['manual', 'hourly', 'daily', 'weekly']);
    const normalizeSchedule = (raw?: string): AutomationSchedule =>
      raw && validSchedules.has(raw as AutomationSchedule) ? (raw as AutomationSchedule) : 'manual';

    const normalizeScheduleTime = (raw?: string | null): string | undefined => {
      if (typeof raw !== 'string') return undefined;
      const trimmed = raw.trim();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return undefined;
      return trimmed;
    };

    const mapRow = (row: Record<string, any>): AutomationWorkflowRecord => ({
      id: String(row.id),
      userId: String(row.user_id),
      tenantId: String(row.tenant_id || 'default_tenant'),
      workspaceId: String(row.workspace_id || 'ravion_main'),
      name: String(row.name),
      prompt: String(row.prompt),
      schedule: normalizeSchedule(String(row.schedule || 'manual')),
      scheduleTime: normalizeScheduleTime(row.schedule_time),
      timezone: validateIanaTimezone(row.timezone ? String(row.timezone) : 'UTC'),
      enabled: Number(row.enabled) === 1,
      runCount: Number(row.run_count ?? 0),
      lastRunAt: row.last_run_at != null ? Number(row.last_run_at) : undefined,
      lastResultPreview: row.last_result_preview ? String(row.last_result_preview) : undefined,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    });

    return {
      listAutomations: (userId: string) => {
        const rows = this.db
          .prepare('SELECT * FROM prompt_automations WHERE user_id = ? ORDER BY updated_at DESC')
          .all(userId) as Record<string, any>[];
        return rows.map(mapRow);
      },

      listScheduledEnabledAutomations: () => {
        const rows = this.db
          .prepare(
            `SELECT * FROM prompt_automations
             WHERE enabled = 1 AND schedule IN ('hourly', 'daily', 'weekly')
             ORDER BY updated_at ASC`
          )
          .all() as Record<string, any>[];
        return rows.map(mapRow);
      },

      getAutomation: (id: string, userId: string) => {
        const row = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
          .get(id, userId) as Record<string, any> | undefined;
        return row ? mapRow(row) : undefined;
      },

      createAutomation: (input) => {
        const now = Date.now();
        const requestedId =
          typeof input.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id.trim())
            ? input.id.trim()
            : null;

        if (requestedId) {
          const existingOwned = this.db
            .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
            .get(requestedId, input.userId) as Record<string, any> | undefined;
          if (existingOwned) {
            return mapRow(existingOwned);
          }
        }

        const existingCollision = requestedId
          ? (this.db
              .prepare('SELECT id FROM prompt_automations WHERE id = ?')
              .get(requestedId) as Record<string, any> | undefined)
          : undefined;

        const id = requestedId && !existingCollision ? requestedId : `auto_${crypto.randomUUID()}`;
        const name = input.name.trim().slice(0, 120);
        const prompt = input.prompt.trim().slice(0, 4000);
        const schedule = normalizeSchedule(input.schedule);
        const scheduleTime = normalizeScheduleTime(input.scheduleTime) ?? null;
        const timezone = validateIanaTimezone(input.timezone);
        const enabled = input.enabled !== false ? 1 : 0;
        const runCount =
          typeof input.runCount === 'number' && Number.isFinite(input.runCount) && input.runCount >= 0
            ? Math.min(1_000_000, Math.round(input.runCount))
            : 0;
        const lastRunAt =
          typeof input.lastRunAt === 'number' && Number.isFinite(input.lastRunAt) && input.lastRunAt > 0
            ? Math.round(input.lastRunAt)
            : null;
        const lastResultPreview =
          typeof input.lastResultPreview === 'string' && input.lastResultPreview.trim()
            ? input.lastResultPreview.trim().slice(0, 600)
            : null;
        const createdAt =
          typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) && input.createdAt > 0
            ? Math.round(input.createdAt)
            : now;

        this.db
          .prepare(
            `INSERT INTO prompt_automations (
              id, user_id, tenant_id, workspace_id, name, prompt, schedule, schedule_time, timezone,
              enabled, run_count, last_run_at, last_result_preview, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.userId,
            input.tenantId || 'default_tenant',
            input.workspaceId || 'ravion_main',
            name,
            prompt,
            schedule,
            scheduleTime,
            timezone,
            enabled,
            runCount,
            lastRunAt,
            lastResultPreview,
            createdAt,
            now
          );

        const row = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ?')
          .get(id) as Record<string, any>;
        return mapRow(row);
      },

      updateAutomation: (id, userId, patch) => {
        const existing = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
          .get(id, userId) as Record<string, any> | undefined;
        if (!existing) return undefined;

        const nextName =
          typeof patch.name === 'string' && patch.name.trim()
            ? patch.name.trim().slice(0, 120)
            : String(existing.name);
        const nextPrompt =
          typeof patch.prompt === 'string' && patch.prompt.trim()
            ? patch.prompt.trim().slice(0, 4000)
            : String(existing.prompt);
        const nextSchedule =
          patch.schedule !== undefined
            ? normalizeSchedule(patch.schedule)
            : normalizeSchedule(String(existing.schedule));
        const nextScheduleTime =
          patch.scheduleTime !== undefined
            ? (normalizeScheduleTime(patch.scheduleTime) ?? null)
            : (normalizeScheduleTime(existing.schedule_time) ?? null);
        const nextTimezone =
          patch.timezone !== undefined
            ? validateIanaTimezone(patch.timezone)
            : validateIanaTimezone(existing.timezone ? String(existing.timezone) : 'UTC');
        const nextEnabled =
          typeof patch.enabled === 'boolean' ? (patch.enabled ? 1 : 0) : Number(existing.enabled);
        const now = Date.now();

        this.db
          .prepare(
            `UPDATE prompt_automations
             SET name = ?, prompt = ?, schedule = ?, schedule_time = ?, timezone = ?, enabled = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(nextName, nextPrompt, nextSchedule, nextScheduleTime, nextTimezone, nextEnabled, now, id, userId);

        const updated = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
          .get(id, userId) as Record<string, any>;
        return mapRow(updated);
      },

      recordRun: (id, userId, resultPreview) => {
        const existing = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
          .get(id, userId) as Record<string, any> | undefined;
        if (!existing) return undefined;

        const now = Date.now();
        const preview = resultPreview.trim().slice(0, 600);
        this.db
          .prepare(
            `UPDATE prompt_automations
             SET run_count = run_count + 1, last_run_at = ?, last_result_preview = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(now, preview, now, id, userId);

        const updated = this.db
          .prepare('SELECT * FROM prompt_automations WHERE id = ? AND user_id = ?')
          .get(id, userId) as Record<string, any>;
        return mapRow(updated);
      },

      deleteAutomation: (id, userId) => {
        const info = this.db
          .prepare('DELETE FROM prompt_automations WHERE id = ? AND user_id = ?')
          .run(id, userId);
        return Number(info.changes ?? 0) > 0;
      },
    };
  }

  private createFreeMediaUsageRepository(): IFreeMediaUsageRepository {
    const resolveDateUtc = (dateUtc?: string): string => {
      if (dateUtc && /^\d{4}-\d{2}-\d{2}$/.test(dateUtc)) return dateUtc;
      return new Date().toISOString().slice(0, 10);
    };

    const columnForKind = (kind: FreeMediaQuotaKind): string => {
      switch (kind) {
        case 'video':
          return 'video_count';
        case 'animation':
          return 'animation_count';
        case 'music':
          return 'music_count';
      }
    };

    return {
      getDailyUsage: (userId: string, dateUtc?: string) => {
        const day = resolveDateUtc(dateUtc);
        const row = this.db
          .prepare(
            `SELECT video_count, animation_count, music_count
             FROM free_media_usage
             WHERE user_id = ? AND usage_date_utc = ?`
          )
          .get(userId, day) as Record<string, any> | undefined;

        return {
          userId,
          dateUtc: day,
          video: row ? Number(row.video_count || 0) : 0,
          animation: row ? Number(row.animation_count || 0) : 0,
          music: row ? Number(row.music_count || 0) : 0,
        };
      },

      consumeDailyCredit: (
        userId: string,
        kind: FreeMediaQuotaKind,
        limit = 2,
        dateUtc?: string
      ) => {
        const day = resolveDateUtc(dateUtc);
        const col = columnForKind(kind);

        return this.withTransaction(() => {
          const now = Date.now();
          this.db
            .prepare(
              `INSERT OR IGNORE INTO free_media_usage (
                user_id, usage_date_utc, video_count, animation_count, music_count, updated_at
              ) VALUES (?, ?, 0, 0, 0, ?)`
            )
            .run(userId, day, now);

          const current = this.db
            .prepare(
              `SELECT video_count, animation_count, music_count
               FROM free_media_usage
               WHERE user_id = ? AND usage_date_utc = ?`
            )
            .get(userId, day) as Record<string, any>;

          const currentCount = Number(current?.[col] || 0);
          if (currentCount >= limit) {
            return {
              allowed: false,
              used: currentCount,
              limit,
              remaining: 0,
              dateUtc: day,
            };
          }

          const nextCount = currentCount + 1;
          this.db
            .prepare(
              `UPDATE free_media_usage
               SET ${col} = ?, updated_at = ?
               WHERE user_id = ? AND usage_date_utc = ?`
            )
            .run(nextCount, now, userId, day);

          return {
            allowed: true,
            used: nextCount,
            limit,
            remaining: Math.max(0, limit - nextCount),
            dateUtc: day,
          };
        });
      },
    };
  }

  private createDesktopActionRepository() {
    const mapRow = (row: Record<string, any>): DesktopActionAuditRecord => {
      let details: Record<string, unknown> = {};
      if (typeof row.details_json === 'string' && row.details_json.trim()) {
        try {
          const parsed = JSON.parse(row.details_json);
          if (parsed && typeof parsed === 'object') {
            details = parsed as Record<string, unknown>;
          }
        } catch {}
      }
      return {
        id: String(row.id),
        userId: String(row.user_id),
        tenantId: String(row.tenant_id || 'default_tenant'),
        workspaceId: String(row.workspace_id || 'ravion_main'),
        sessionId: String(row.session_id || 'desktop_companion'),
        actionType: String(row.action_type) as DesktopActionType,
        targetSummary: String(row.target_summary || ''),
        riskLevel: String(row.risk_level || 'LOW') as DesktopActionRiskLevel,
        requiresApproval: Boolean(row.requires_approval),
        approvalStatus: String(row.approval_status || 'AUTO_ALLOWED') as DesktopApprovalStatus,
        executionBadge: String(row.execution_badge || 'SIMULATED') as DesktopExecutionBadge,
        killSwitchTriggered: Boolean(row.kill_switch_triggered),
        appName: row.app_name ? String(row.app_name) : undefined,
        windowTitle: row.window_title ? String(row.window_title) : undefined,
        details,
        createdAt: Number(row.created_at || Date.now()),
      };
    };

    return {
      record: (entry: DesktopActionAuditRecord): DesktopActionAuditRecord => {
        this.db
          .prepare(
            `INSERT INTO desktop_action_audit_logs (
              id, user_id, tenant_id, workspace_id, session_id,
              action_type, target_summary, risk_level, requires_approval,
              approval_status, execution_badge, kill_switch_triggered,
              app_name, window_title, details_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            entry.id,
            entry.userId,
            entry.tenantId,
            entry.workspaceId,
            entry.sessionId,
            entry.actionType,
            entry.targetSummary,
            entry.riskLevel,
            entry.requiresApproval ? 1 : 0,
            entry.approvalStatus,
            entry.executionBadge,
            entry.killSwitchTriggered ? 1 : 0,
            entry.appName ?? null,
            entry.windowTitle ?? null,
            JSON.stringify(entry.details || {}),
            entry.createdAt
          );
        return entry;
      },
      listByUser: (userId: string, limit = 50): DesktopActionAuditRecord[] => {
        const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
        const rows = this.db
          .prepare(
            `SELECT * FROM desktop_action_audit_logs
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .all(userId, safeLimit) as Array<Record<string, any>>;
        return rows.map(mapRow);
      },
      getById: (id: string, userId: string): DesktopActionAuditRecord | null => {
        const row = this.db
          .prepare(
            `SELECT * FROM desktop_action_audit_logs
             WHERE id = ? AND user_id = ?
             LIMIT 1`
          )
          .get(id, userId) as Record<string, any> | undefined;
        return row ? mapRow(row) : null;
      },
      countPendingByUser: (userId: string): number => {
        const row = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM desktop_action_audit_logs
             WHERE user_id = ? AND approval_status = 'PENDING_APPROVAL'`
          )
          .get(userId) as { cnt?: number } | undefined;
        return Number(row?.cnt || 0);
      },
      cancelPendingByUser: (userId: string, reason: string): number => {
        return this.withTransaction(() => {
          const pendingRows = this.db
            .prepare(
              `SELECT id, details_json FROM desktop_action_audit_logs
               WHERE user_id = ? AND approval_status = 'PENDING_APPROVAL'`
            )
            .all(userId) as Array<{ id: string; details_json: string | null }>;

          if (pendingRows.length === 0) return 0;

          const updateStmt = this.db.prepare(
            `UPDATE desktop_action_audit_logs
             SET approval_status = 'KILLED',
                 execution_badge = 'BLOCKED',
                 kill_switch_triggered = 1,
                 details_json = ?
             WHERE id = ? AND user_id = ? AND approval_status = 'PENDING_APPROVAL'`
          );

          let cancelled = 0;
          const now = Date.now();
          const safeReason = reason.slice(0, 200);

          for (const row of pendingRows) {
            let details: Record<string, unknown> = {};
            if (typeof row.details_json === 'string' && row.details_json.trim()) {
              try {
                const parsed = JSON.parse(row.details_json);
                if (parsed && typeof parsed === 'object') details = parsed;
              } catch {}
            }
            details.killedAt = now;
            details.decisionNote = `Cancelled by instant kill switch: ${safeReason}`;

            const res = updateStmt.run(JSON.stringify(details), row.id, userId);
            cancelled += Number(res.changes || 0);
          }

          return cancelled;
        });
      },
      updateDecision: (params: {
        id: string;
        userId: string;
        approvalStatus: DesktopApprovalStatus;
        executionBadge: DesktopExecutionBadge;
        decisionNote?: string;
      }): DesktopActionAuditRecord | null => {
        const existing = this.db
          .prepare(
            `SELECT * FROM desktop_action_audit_logs
             WHERE id = ? AND user_id = ?
             LIMIT 1`
          )
          .get(params.id, params.userId) as Record<string, any> | undefined;
        if (!existing) return null;

        let details: Record<string, unknown> = {};
        if (typeof existing.details_json === 'string' && existing.details_json.trim()) {
          try {
            const parsed = JSON.parse(existing.details_json);
            if (parsed && typeof parsed === 'object') details = parsed;
          } catch {}
        }
        if (params.decisionNote) {
          details.decisionNote = params.decisionNote.slice(0, 200);
        }
        details.decidedAt = Date.now();

        this.db
          .prepare(
            `UPDATE desktop_action_audit_logs
             SET approval_status = ?, execution_badge = ?, details_json = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(
            params.approvalStatus,
            params.executionBadge,
            JSON.stringify(details),
            params.id,
            params.userId
          );

        const updated = this.db
          .prepare(
            `SELECT * FROM desktop_action_audit_logs
             WHERE id = ? AND user_id = ?
             LIMIT 1`
          )
          .get(params.id, params.userId) as Record<string, any> | undefined;
        return updated ? mapRow(updated) : null;
      },
    };
  }

  /**
   * Exports all personal data owned by `(tenantId, userId)` in a sanitized JSON
   * structure excluding password hashes, session token hashes, and raw binary blobs.
   */
  exportUserData(tenantId: string, userId: string): Record<string, unknown> {
    const userRow = this.db
      .prepare(
        `SELECT id, username, email, display_name, role, created_at, last_login_at, companion_preferences_json
         FROM users WHERE id = ? LIMIT 1`
      )
      .get(userId) as Record<string, any> | undefined;

    const sessions = this.db
      .prepare(
        `SELECT session_id, workspace_id, title, is_pinned, pinned_at, created_at, last_active_at
         FROM conversation_sessions
         WHERE tenant_id = ? AND user_id = ?
         ORDER BY is_pinned DESC, last_active_at DESC`
      )
      .all(tenantId, userId) as Array<Record<string, any>>;

    const turns = this.db
      .prepare(
        `SELECT id, session_id, workspace_id, role, content, timestamp, provider_id, model, execution_mode, is_simulated
         FROM conversation_turns
         WHERE tenant_id = ? AND user_id = ?
         ORDER BY timestamp ASC`
      )
      .all(tenantId, userId) as Array<Record<string, any>>;

    const mediaAssets = this.db
      .prepare(
        `SELECT asset_id, workspace_id, type, title, created_at, updated_at, provider_id, status, mime_type, file_size_bytes, duration_seconds, permissions, metadata_json, is_simulated
         FROM media_assets
         WHERE tenant_id = ? AND owner_id = ?
         ORDER BY created_at DESC`
      )
      .all(tenantId, userId) as Array<Record<string, any>>;

    const automations = this.db
      .prepare(
        `SELECT id, workspace_id, name, prompt, schedule, schedule_time, timezone, enabled, run_count, last_run_at, last_result_preview, created_at, updated_at
         FROM prompt_automations
         WHERE tenant_id = ? AND user_id = ?
         ORDER BY updated_at DESC`
      )
      .all(tenantId, userId) as Array<Record<string, any>>;

    const desktopAuditLogs = this.db
      .prepare(
        `SELECT id, workspace_id, session_id, action_type, target_summary, risk_level, approval_status, execution_badge, kill_switch_triggered, created_at
         FROM desktop_action_audit_logs
         WHERE tenant_id = ? AND user_id = ?
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .all(tenantId, userId) as Array<Record<string, any>>;

    const freeMediaUsage = this.db
      .prepare(
        `SELECT usage_date_utc, video_count, animation_count, music_count, updated_at
         FROM free_media_usage
         WHERE user_id = ?
         ORDER BY usage_date_utc DESC`
      )
      .all(userId) as Array<Record<string, any>>;

    const billingTransactions = this.db
      .prepare(
        `SELECT id, provider, plan, currency, amount_minor, status, period_start_at, expires_at, event_type, verified_at
         FROM billing_transactions
         WHERE user_id = ?
         ORDER BY verified_at DESC`
      )
      .all(userId) as Array<Record<string, any>>;

    const stripBinaryFromMetadata = (raw: unknown): Record<string, unknown> => {
      if (typeof raw !== 'string' || !raw.trim()) return {};
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (/(?:secret|token|password|api[_-]?key|signature)/i.test(k)) {
            continue;
          }
          if (typeof v === 'string' && (v.startsWith('data:') || v.length > 4000)) {
            cleaned[k] = '[BINARY_EXCLUDED]';
          } else if (typeof v === 'string') {
            cleaned[k] = sanitizeUserFacingModelText(v);
          } else {
            cleaned[k] = v;
          }
        }
        return cleaned;
      } catch {
        return {};
      }
    };

    return {
      format: 'ravion-user-data-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      scope: {
        tenantId,
        userId,
      },
      profile: userRow
        ? {
            id: String(userRow.id),
            username: String(userRow.username),
            email: String(userRow.email),
            displayName: userRow.display_name ? String(userRow.display_name) : undefined,
            role: String(userRow.role),
            createdAt: Number(userRow.created_at),
            lastLoginAt: Number(userRow.last_login_at),
          }
        : { id: userId },
      conversations: {
        sessionCount: sessions.length,
        turnCount: turns.length,
        sessions: sessions.map((s) => ({
          sessionId: String(s.session_id),
          workspaceId: String(s.workspace_id),
          title: s.title ? sanitizeUserFacingModelText(String(s.title)) : undefined,
          isPinned: Number(s.is_pinned) === 1,
          pinnedAt: s.pinned_at != null ? Number(s.pinned_at) : undefined,
          createdAt: Number(s.created_at),
          lastActiveAt: Number(s.last_active_at),
        })),
        turns: turns.map((t) => ({
          id: String(t.id),
          sessionId: String(t.session_id),
          workspaceId: String(t.workspace_id),
          role: String(t.role),
          content: sanitizeUserFacingModelText(String(t.content)),
          timestamp: Number(t.timestamp),
          executionMode: t.execution_mode ? String(t.execution_mode) : undefined,
          isSimulated: Number(t.is_simulated) === 1,
        })),
      },
      mediaVaultMetadata: mediaAssets.map((m) => ({
        assetId: String(m.asset_id),
        workspaceId: String(m.workspace_id),
        type: String(m.type),
        title: sanitizeUserFacingModelText(String(m.title)),
        mimeType: String(m.mime_type),
        fileSizeBytes: m.file_size_bytes != null ? Number(m.file_size_bytes) : undefined,
        durationSeconds: m.duration_seconds != null ? Number(m.duration_seconds) : undefined,
        status: String(m.status),
        createdAt: Number(m.created_at),
        metadata: stripBinaryFromMetadata(m.metadata_json),
      })),
      automations: automations.map((a) => ({
        id: String(a.id),
        workspaceId: String(a.workspace_id),
        name: sanitizeUserFacingModelText(String(a.name)),
        prompt: sanitizeUserFacingModelText(String(a.prompt)),
        schedule: String(a.schedule),
        scheduleTime: a.schedule_time ? String(a.schedule_time) : undefined,
        timezone: a.timezone ? String(a.timezone) : 'UTC',
        enabled: Number(a.enabled) === 1,
        runCount: Number(a.run_count),
        createdAt: Number(a.created_at),
        updatedAt: Number(a.updated_at),
      })),
      desktopAuditLogs: desktopAuditLogs.map((l) => ({
        id: String(l.id),
        actionType: String(l.action_type),
        targetSummary: sanitizeUserFacingModelText(String(l.target_summary)),
        riskLevel: String(l.risk_level),
        approvalStatus: String(l.approval_status),
        executionBadge: String(l.execution_badge),
        killSwitchTriggered: Number(l.kill_switch_triggered) === 1,
        createdAt: Number(l.created_at),
      })),
      freeMediaUsage,
      billingTransactions,
    };
  }

  /**
   * Deletes all conversation sessions and turns strictly owned by `(tenantId, userId)`.
   */
  clearUserChatHistory(
    tenantId: string,
    userId: string
  ): { deletedTurns: number; deletedSessions: number } {
    return this.withTransaction(() => {
      const turnRes = this.db
        .prepare('DELETE FROM conversation_turns WHERE tenant_id = ? AND user_id = ?')
        .run(tenantId, userId);
      const sessRes = this.db
        .prepare('DELETE FROM conversation_sessions WHERE tenant_id = ? AND user_id = ?')
        .run(tenantId, userId);
      return {
        deletedTurns: Number(turnRes.changes || 0),
        deletedSessions: Number(sessRes.changes || 0),
      };
    });
  }

  /**
   * Permanently deletes all SQLite records strictly owned by `(tenantId, userId)`.
   * Caller must also revoke active desktop companion pairing tokens and kill-switch state.
   */
  deleteUserAccountData(tenantId: string, userId: string): Record<string, number> {
    return this.withTransaction(() => {
      const deletedTurns = Number(
        this.db
          .prepare('DELETE FROM conversation_turns WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedSessions = Number(
        this.db
          .prepare('DELETE FROM conversation_sessions WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedMedia = Number(
        this.db
          .prepare('DELETE FROM media_assets WHERE tenant_id = ? AND owner_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedJobs = Number(
        this.db
          .prepare('DELETE FROM async_jobs WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedAgentRuns = Number(
        this.db
          .prepare('DELETE FROM agent_runs WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedAutomations = Number(
        this.db
          .prepare('DELETE FROM prompt_automations WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedUsage = Number(
        this.db.prepare('DELETE FROM free_media_usage WHERE user_id = ?').run(userId).changes || 0
      );
      const deletedCapabilityAudits = Number(
        this.db
          .prepare('DELETE FROM capability_audit_logs WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedMcpAudits = Number(
        this.db
          .prepare('DELETE FROM mcp_audit_logs WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedDesktopAudits = Number(
        this.db
          .prepare('DELETE FROM desktop_action_audit_logs WHERE tenant_id = ? AND user_id = ?')
          .run(tenantId, userId).changes || 0
      );
      const deletedWaitlist = Number(
        this.db.prepare('DELETE FROM pro_waitlist WHERE user_id = ?').run(userId).changes || 0
      );
      const deletedLicenses = Number(
        this.db.prepare('DELETE FROM pro_licenses WHERE user_id = ?').run(userId).changes || 0
      );
      const deletedBillingTx = Number(
        this.db.prepare('DELETE FROM billing_transactions WHERE user_id = ?').run(userId).changes ||
          0
      );
      const deletedAuthSessions = Number(
        this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes || 0
      );
      const deletedUsers = Number(
        this.db.prepare('DELETE FROM users WHERE id = ?').run(userId).changes || 0
      );

      return {
        conversationTurns: deletedTurns,
        conversationSessions: deletedSessions,
        mediaAssets: deletedMedia,
        asyncJobs: deletedJobs,
        agentRuns: deletedAgentRuns,
        automations: deletedAutomations,
        freeMediaUsage: deletedUsage,
        capabilityAuditLogs: deletedCapabilityAudits,
        mcpAuditLogs: deletedMcpAudits,
        desktopActionAuditLogs: deletedDesktopAudits,
        proWaitlist: deletedWaitlist,
        proLicenses: deletedLicenses,
        billingTransactions: deletedBillingTx,
        authSessions: deletedAuthSessions,
        users: deletedUsers,
      };
    });
  }
}

let activeStorageInstance: SqliteDurableStorageEngine | null = null;

export function getDurableStorage(): SqliteDurableStorageEngine {
  if (!activeStorageInstance || !activeStorageInstance.isHealthy()) {
    activeStorageInstance = new SqliteDurableStorageEngine();
  }
  return activeStorageInstance;
}

/**
 * Closes the current database handle and opens a fresh SqliteDurableStorageEngine
 * pointing to `customDbPath` (or the default path). Used to simulate server restarts
 * and test isolated database files.
 */
export function reopenDurableStorage(customDbPath?: string): SqliteDurableStorageEngine {
  if (activeStorageInstance) {
    activeStorageInstance.close();
  }
  activeStorageInstance = new SqliteDurableStorageEngine(customDbPath);
  return activeStorageInstance;
}
