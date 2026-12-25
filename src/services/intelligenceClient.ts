/**
 * RAVION Client Intelligence Service (Phase 10)
 *
 * Interacts with the RAVION server-side gateway:
 * - Server-Sent Events (SSE) streaming with timeout & AbortController cancellation
 * - Input validation and structured error propagation
 * - Health and provider readiness checks
 * - Scoped in-memory session conversation synchronization
 */
import { vionEngine } from '../packages/vion/stateEngine.ts';
import { VionState } from '../packages/vion/types.ts';
import { ReasoningActivity } from '../packages/intelligence/types.ts';
import {
  ExecutionMode,
  ModelResponse,
  ProviderId,
  ProviderProfile,
  StreamChunk,
} from '../packages/providers/types.ts';
import { MAX_PROMPT_CHARACTERS } from '../shared/constants.ts';
import { ConversationTurn, ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';
import type { ProductReadinessReport } from '../packages/core-runtime/capabilityReadiness.ts';

import {
  LocalHealthCheckResult,
  LocalRuntimeStatus,
  ConnectionMode,
} from '../packages/providers/localModelRuntime.ts';
import {
  McpAuditLogEntry,
  McpToolCallResponse,
  McpToolDefinition,
} from '../packages/mcp/types.ts';

export interface HealthStatusResponse {
  status: string;
  platform: string;
  architecture?: string;
  version: string;
  timestamp: number;
  auth?: {
    status: string;
    backendRbacEnabled: boolean;
    requiresCloudApiKey: boolean;
    persistence?: string;
  };
  storage?: {
    engine: string;
    healthy: boolean;
    appliedMigrations?: Array<{ version: number; name: string; appliedAt: number }>;
  };
  localRuntime?: {
    status: LocalRuntimeStatus;
    hostStatus?: 'LOCAL_HOST_AVAILABLE' | 'LOCAL_HOST_UNREACHABLE';
    modelStatus?: 'LOCAL_MODEL_AVAILABLE' | 'LOCAL_MODEL_MISSING' | 'NOT_CHECKED';
    endpoint: string;
    activeModel: string;
    installedModels: string[];
    isAvailable: boolean;
    isHostReachable?: boolean;
    connectionMode?: ConnectionMode;
    isRemote?: boolean;
    hasAuthToken?: boolean;
    appAvailability?: 'ONLINE';
    inferenceAvailability?: 'AVAILABLE' | 'UNAVAILABLE';
    message: string;
    setupInstructions: string[];
    offlineCapable: boolean;
  };
  providers: {
    gemini?: {
      status: string;
      verificationState?: string;
      lastError?: string;
      model?: string;
      fallbackModel?: string;
      planningModel?: string;
      isReal: boolean;
      isCloud?: boolean;
    };
    mock_simulated: {
      status: string;
      model?: string;
      isReal: boolean;
      isEmulated?: boolean;
    };
    ollama: {
      status: string;
      isReal: boolean;
      endpoint?: string;
      isLocal?: boolean;
      isAvailable?: boolean;
    };
    cloudflareFallback?: {
      configured: boolean;
      status: string;
      imageModel: string;
      editModel: string;
      dailyFreeNeurons: number;
      resetUtc: string;
    };
  };
}

export interface ClientAutomationWorkflow {
  id: string;
  userId: string;
  tenantId: string;
  workspaceId: string;
  name: string;
  prompt: string;
  schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
  enabled: boolean;
  runCount: number;
  lastRunAt?: number;
  lastResultPreview?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HardwareProfileResponse {
  timestamp: number;
  host: {
    platform: string;
    arch: string;
    release: string;
    cpuModel: string;
    cpuCores: number;
    nodeVersion: string;
    uptimeSeconds: number;
  };
  cpu: {
    usagePercentage: number;
    loadAverage1m: number;
    cores: number;
    model: string;
    measurementSource: 'ACTUAL_OS_METRICS';
  };
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    totalGb: number;
    freeGb: number;
    usedGb: number;
    usagePercentage: number;
    measurementSource: 'ACTUAL_OS_METRICS';
  };
  accelerator: {
    status: 'UNAVAILABLE';
    detected: boolean;
    gpuModel: null;
    vramBytes: null;
    detectionMethod: 'NONE';
    message: string;
  };
  capacity: {
    tier: string;
    maxRecommendedModelParamBillions: number;
    warnings: string[];
  };
}

export interface EnvironmentWeatherResponse {
  temperatureC: number;
  humidity: number | null;
  windKmh: number | null;
  weatherCode: number;
  condition: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  observedAt: string;
  source: 'OPEN_METEO';
}

export interface DailyBriefingNoteItem {
  id: string;
  title: string;
  contentPreview: string;
  tags: string[];
  updatedAtMs: number;
}

export interface DailyBriefingAutomationItem {
  id: string;
  name: string;
  schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
  scheduleTime?: string;
  timezone: string;
  scheduleLabel: string;
  isDueNow: boolean;
  runCount: number;
  lastRunAt?: number;
}

export interface DailyBriefingResponse {
  generatedAt: number;
  timezone: string;
  notes: DailyBriefingNoteItem[];
  notesSource: 'firestore' | 'unavailable';
  notesMessage?: string;
  automations: {
    totalEnabled: number;
    dueTodayCount: number;
    dueNowCount: number;
    dueToday: DailyBriefingAutomationItem[];
  };
  memoryHighlights: {
    sessionCount: number;
    mediaMetadataCount: number;
    latestSessionPrompt?: string;
    topTopics: string[];
    semanticBackendLabel: string;
    knowledgeGraphBackendLabel: string;
    semanticMode: string;
  };
  summaryPrompt: string;
}

export interface ImageAttachmentPayload {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64: string;
}

export interface StreamEventCallbacks {
  onActivity?: (activity: ReasoningActivity) => void;
  onAction?: (action: Record<string, unknown>) => void;
  onDelta?: (deltaText: string, chunk: StreamChunk) => void;
  onVionState?: (state: VionState) => void;
  onDone?: (
    fullText: string,
    sessionTurns?: ConversationTurn[],
    finalResponse?: ModelResponse
  ) => void;
  onError?: (err: {
    code: string;
    message: string;
    providerId?: string;
    retryable?: boolean;
  }) => void;
}

export class IntelligenceClient {
  private activeAbortController: AbortController | null = null;
  private activeTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private getRequestHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return authProvider.getAuthHeaders({
      'Content-Type': 'application/json',
      ...extra,
    });
  }

  private getAuthOnlyHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return authProvider.getAuthHeaders(extra);
  }

  private handleIfUnauthorized(res: Response): void {
    if (res.status === 401) {
      authProvider.handleUnauthorizedResponse();
    }
  }

  async checkHealth(): Promise<HealthStatusResponse> {
    try {
      const res = await fetch('/api/health', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      if (!res.ok) throw new Error(`Health HTTP ${res.status}`);
      return await res.json();
    } catch {
      return {
        status: 'ONLINE',
        platform: 'RAVION',
        architecture: 'LOCAL_FIRST_API_INDEPENDENT',
        version: '1.4.0-local-first',
        timestamp: Date.now(),
        auth: {
          status: 'ACTIVE',
          backendRbacEnabled: true,
          requiresCloudApiKey: false,
        },
        localRuntime: {
          status: 'LOCAL_HOST_UNREACHABLE',
          hostStatus: 'LOCAL_HOST_UNREACHABLE',
          modelStatus: 'LOCAL_MODEL_MISSING',
          endpoint: 'http://127.0.0.1:11434',
          activeModel: 'llama3.2:3b',
          installedModels: [],
          isAvailable: false,
          isHostReachable: false,
          connectionMode: 'LOCAL_LOOPBACK',
          isRemote: false,
          hasAuthToken: false,
          appAvailability: 'ONLINE',
          inferenceAvailability: 'UNAVAILABLE',
          message: 'Local Ollama daemon not reachable at http://127.0.0.1:11434',
          setupInstructions: [
            '1. Phone-Friendly Workflow: RAVION is running and manageable on your phone.',
            '2. Laptop Inference: Turn on your laptop and start Ollama.',
            '3. Tailscale/VPN: Connect via your laptop Tailscale IP (e.g. http://100.x.y.z:11434).',
          ],
          offlineCapable: true,
        },
        providers: {
          gemini: { status: 'NOT_CONFIGURED', isReal: true },
          mock_simulated: { status: 'EMULATED', model: 'ravion-simulated-v1', isReal: false },
          ollama: { status: 'LOCAL_HOST_UNREACHABLE', isReal: true, isLocal: true },
        },
      };
    }
  }

  async getLocalRuntimeStatus(): Promise<LocalHealthCheckResult | null> {
    try {
      const res = await fetch('/api/local-runtime/status', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      if (!res.ok) throw new Error('Status failed');
      return await res.json();
    } catch {
      return null;
    }
  }

  async getLocalCatalog() {
    try {
      const res = await fetch('/api/local-runtime/catalog', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      if (!res.ok) throw new Error('Catalog failed');
      return await res.json();
    } catch {
      return { catalog: [], installed: [], connectionMode: 'LOCAL_LOOPBACK', isRemote: false };
    }
  }

  async configureLocalRuntime(
    endpoint?: string,
    defaultModel?: string,
    authToken?: string,
    connectionMode?: ConnectionMode
  ) {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/local-runtime/configure', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ endpoint, defaultModel, authToken, connectionMode }),
      });
      this.handleIfUnauthorized(res);
      return await res.json();
    } catch {
      return null;
    }
  }

  async testLocalConnection(
    endpoint?: string,
    authToken?: string,
    model?: string,
    connectionMode?: ConnectionMode,
    ephemeral: boolean = true
  ): Promise<{ success: boolean; health: LocalHealthCheckResult } | null> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/local-runtime/test-connection', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ endpoint, authToken, model, connectionMode, ephemeral }),
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      return null;
    }
  }

  async getProviders(): Promise<ProviderProfile[]> {
    try {
      const res = await fetch('/api/providers', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return data.profiles || [];
    } catch {
      return [];
    }
  }

  async getReadiness(): Promise<ProductReadinessReport | null> {
    try {
      const res = await fetch('/api/readiness', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      if (!res.ok) return null;
      return (await res.json()) as ProductReadinessReport;
    } catch {
      return null;
    }
  }

  async getDailyBriefing(timezone?: string): Promise<{
    data?: DailyBriefingResponse;
    status: number;
    error?: string;
  }> {
    try {
      const qs = timezone ? `?timezone=${encodeURIComponent(timezone)}` : '';
      const res = await fetch(`/api/briefing/daily${qs}`, {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return {
          status: res.status,
          error: body.error || `Daily Briefing unavailable (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as DailyBriefingResponse;
      return { data, status: res.status };
    } catch {
      return { status: 0, error: 'Unable to reach Daily Briefing service.' };
    }
  }

  async getHardwareProfile(): Promise<HardwareProfileResponse | null> {
    try {
      const res = await fetch('/api/hardware/profile', {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return null;
      return (await res.json()) as HardwareProfileResponse;
    } catch {
      return null;
    }
  }

  async getEnvironmentWeather(params: {
    lat?: number;
    lon?: number;
    city?: string;
  }): Promise<{ data?: EnvironmentWeatherResponse; error?: string }> {
    try {
      const search = new URLSearchParams();
      if (typeof params.lat === 'number' && typeof params.lon === 'number') {
        search.set('lat', String(params.lat));
        search.set('lon', String(params.lon));
      } else if (params.city && params.city.trim()) {
        search.set('city', params.city.trim());
      } else {
        return { error: 'Provide either coordinates or a city name.' };
      }

      const res = await fetch(`/api/environment/weather?${search.toString()}`, {
        credentials: 'include',
        headers: this.getAuthOnlyHeaders(),
      });
      this.handleIfUnauthorized(res);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          error: body.error || `Weather lookup failed (HTTP ${res.status}).`,
        };
      }
      return { data: body as EnvironmentWeatherResponse };
    } catch {
      return { error: 'Unable to reach weather service.' };
    }
  }

  async downloadStorageBackup(): Promise<{
    blob: Blob;
    filename: string;
    sizeBytes: number;
    schemaVersion?: number;
  }> {
    const res = await fetch('/api/storage/backup', {
      method: 'POST',
      credentials: 'include',
      headers: this.getAuthOnlyHeaders(),
    });
    this.handleIfUnauthorized(res);

    if (!res.ok) {
      let message = `Backup request failed (HTTP ${res.status}).`;
      try {
        const errBody = await res.json();
        if (errBody?.error) message = errBody.error;
      } catch {}
      throw new Error(message);
    }

    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const filenameMatch = /filename="?([^"]+)"?/i.exec(disposition);
    const filename = filenameMatch?.[1] || `ravion-backup-${Date.now()}.sqlite`;
    const sizeHeader = Number(
      res.headers.get('X-Ravion-Backup-Size') || res.headers.get('X-Revion-Backup-Size') || blob.size
    );
    const schemaVerHeader =
      res.headers.get('X-Ravion-Schema-Version') || res.headers.get('X-Revion-Schema-Version');

    return {
      blob,
      filename,
      sizeBytes: Number.isFinite(sizeHeader) ? sizeHeader : blob.size,
      schemaVersion: schemaVerHeader ? Number(schemaVerHeader) : undefined,
    };
  }

  async getBillingStatus(): Promise<{
    planTier: 'FREE' | 'PRO';
    licensingMode?: 'ALLOWLIST_PREVIEW' | 'WAITLIST_ONLY';
    licenseActivationEnabled?: boolean;
    license: {
      id: string;
      keyPrefix: string;
      planTier: 'PRO';
      status: 'ACTIVE' | 'REVOKED';
      activatedAt: number;
      expiresAt?: number | null;
      source?: 'ALLOWLIST_KEY' | 'CHECKOUT_WEBHOOK';
    } | null;
    proActive?: boolean;
    expiresAt?: number | null;
    razorpayConfigured?: boolean;
    stripeConfigured?: boolean;
    checkoutAvailable?: boolean;
    onWaitlist: boolean;
    waitlistEntry: {
      id: string;
      email: string;
      preferredCurrency: 'INR' | 'USD';
      createdAt: number;
    } | null;
  } | null> {
    try {
      const res = await fetch('/api/billing/status', {
        credentials: 'include',
        cache: 'no-store',
        headers: this.getAuthOnlyHeaders(),
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async createBillingCheckout(
    currency: 'INR' | 'USD',
    plan: 'pro_monthly' = 'pro_monthly'
  ): Promise<{
    success: boolean;
    code?: string;
    checkoutUrl?: string;
    sessionId?: string;
    currency?: 'INR' | 'USD';
    amountMinor?: number;
    displayPrice?: string;
    error?: string;
  }> {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders(),
        body: JSON.stringify({
          currency,
          plan,
          successUrl: origin ? `${origin}/?billing=success` : undefined,
          cancelUrl: origin ? `${origin}/?billing=cancelled` : undefined,
        }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          code: data.code,
          error: data.error || `Checkout unavailable (HTTP ${res.status}).`,
        };
      }
      return {
        success: true,
        checkoutUrl: data.checkoutUrl,
        sessionId: data.sessionId,
        currency: data.currency,
        amountMinor: data.amountMinor,
        displayPrice: data.displayPrice,
      };
    } catch {
      return {
        success: false,
        error: 'Unable to reach RAVION billing service.',
      };
    }
  }

  async activateProLicense(licenseKey: string): Promise<{
    success: boolean;
    planTier?: 'PRO';
    license?: {
      id: string;
      keyPrefix: string;
      planTier: 'PRO';
      status: 'ACTIVE' | 'REVOKED';
      activatedAt: number;
      expiresAt?: number | null;
    };
    error?: string;
  }> {
    try {
      const res = await fetch('/api/billing/activate', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders(),
        body: JSON.stringify({ licenseKey }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data.error || `License activation failed (HTTP ${res.status}).`,
        };
      }
      return {
        success: true,
        planTier: data.planTier || 'PRO',
        license: data.license,
      };
    } catch {
      return {
        success: false,
        error: 'Unable to reach RAVION backend to activate license.',
      };
    }
  }

  async joinProWaitlist(payload: {
    email: string;
    preferredCurrency: 'INR' | 'USD';
    source?: string;
    notes?: string;
  }): Promise<{
    success: boolean;
    alreadyJoined?: boolean;
    entry?: {
      id: string;
      email: string;
      preferredCurrency: 'INR' | 'USD';
      createdAt: number;
    };
    error?: string;
  }> {
    try {
      const res = await fetch('/api/billing/waitlist', {
        method: 'POST',
        credentials: 'include',
        headers: this.getRequestHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data.error || `Waitlist request failed (HTTP ${res.status}).`,
        };
      }
      return {
        success: true,
        alreadyJoined: Boolean(data.alreadyJoined),
        entry: data.entry,
      };
    } catch {
      return {
        success: false,
        error: 'Unable to reach RAVION backend to save waitlist entry.',
      };
    }
  }

  async getSessionHistory(identity: ScopedMemoryIdentity): Promise<ConversationTurn[]> {
    try {
      const headers = this.getRequestHeaders();
      const params = new URLSearchParams({
        tenantId: identity.tenantId,
        userId: identity.userId,
        workspaceId: identity.workspaceId,
        sessionId: identity.sessionId,
      });
      const res = await fetch(`/api/memory/session?${params.toString()}`, {
        credentials: 'include',
        headers,
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return data.turns || [];
    } catch {
      return [];
    }
  }

  async appendSessionTurn(
    identity: ScopedMemoryIdentity,
    turn: Omit<ConversationTurn, 'id' | 'timestamp'>
  ): Promise<ConversationTurn | null> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/memory/session/turn', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ identity, turn }),
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return null;
      const data = await res.json();
      return data.turn || null;
    } catch {
      return null;
    }
  }

  async clearSessionHistory(identity: ScopedMemoryIdentity): Promise<boolean> {
    try {
      const headers = this.getRequestHeaders();
      const params = new URLSearchParams({
        tenantId: identity.tenantId,
        userId: identity.userId,
        workspaceId: identity.workspaceId,
        sessionId: identity.sessionId,
      });
      const res = await fetch(`/api/memory/session?${params.toString()}`, {
        method: 'DELETE',
        credentials: 'include',
        headers,
      });
      this.handleIfUnauthorized(res);
      return res.ok;
    } catch {
      return false;
    }
  }

  async listSessions(identity: {
    tenantId: string;
    userId: string;
    workspaceId?: string;
    searchQuery?: string;
  }): Promise<
    Array<{
      sessionId: string;
      workspaceId: string;
      createdAt: number;
      lastActiveAt: number;
      initialPrompt?: string;
      title?: string;
      lastMessageSnippet?: string;
      isPinned?: boolean;
      pinnedAt?: number;
    }>
  > {
    try {
      const headers = this.getRequestHeaders();
      const params = new URLSearchParams({
        tenantId: identity.tenantId,
        userId: identity.userId,
        ...(identity.workspaceId ? { workspaceId: identity.workspaceId } : {}),
        ...(identity.searchQuery?.trim() ? { q: identity.searchQuery.trim() } : {}),
      });
      const res = await fetch(`/api/memory/sessions?${params.toString()}`, {
        credentials: 'include',
        headers,
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return data.sessions || [];
    } catch {
      return [];
    }
  }

  async updateSessionMetadata(
    identity: ScopedMemoryIdentity,
    update: { title?: string | null; isPinned?: boolean }
  ): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    session?: {
      sessionId: string;
      workspaceId: string;
      createdAt: number;
      lastActiveAt: number;
      initialPrompt?: string;
      title?: string;
      lastMessageSnippet?: string;
      isPinned?: boolean;
      pinnedAt?: number;
    };
  }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/memory/session', {
        method: 'PATCH',
        credentials: 'include',
        headers,
        body: JSON.stringify({ identity, ...update }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data.error || 'Unable to update conversation thread.',
        };
      }
      return {
        ok: true,
        status: res.status,
        session: data.session,
      };
    } catch {
      return {
        ok: false,
        error: 'Unable to reach the RAVION backend right now.',
      };
    }
  }

  async searchMemory(
    identity: {
      tenantId: string;
      userId: string;
      workspaceId?: string;
    },
    query: string,
    limit: number = 20
  ): Promise<
    Array<{
      turnId: string;
      sessionId: string;
      workspaceId: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      snippet: string;
      rank: number;
      timestamp: number;
    }>
  > {
    const trimmed = query.trim();
    if (!trimmed) return [];
    try {
      const headers = this.getAuthOnlyHeaders();
      const params = new URLSearchParams({
        query: trimmed,
        limit: String(limit),
        tenantId: identity.tenantId,
        userId: identity.userId,
        ...(identity.workspaceId ? { workspaceId: identity.workspaceId } : {}),
      });
      const res = await fetch(`/api/memory/search?${params.toString()}`, {
        credentials: 'include',
        headers,
      });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return data.results || [];
    } catch {
      return [];
    }
  }

  cancelActiveStream(): void {
    if (this.activeTimeoutTimer) {
      clearTimeout(this.activeTimeoutTimer);
      this.activeTimeoutTimer = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
      vionEngine.setState('WARNING', 2000);
    }
  }

  async sendStreamRequest(
    prompt: string,
    identity: ScopedMemoryIdentity,
    preferredProviderId: ProviderId,
    callbacks: StreamEventCallbacks,
    model?: string,
    timeoutMs: number = 45000,
    imageAttachment?: ImageAttachmentPayload
  ): Promise<void> {
    const trimmedPrompt = (prompt || '').trim();
    if (!trimmedPrompt) {
      callbacks.onError?.({
        code: 'INVALID_REQUEST',
        message: 'Prompt cannot be empty or whitespace only.',
        providerId: preferredProviderId,
      });
      return;
    }

    if (trimmedPrompt.length > MAX_PROMPT_CHARACTERS) {
      callbacks.onError?.({
        code: 'INVALID_REQUEST',
        message: `Prompt exceeds maximum allowed length of ${MAX_PROMPT_CHARACTERS} characters.`,
        providerId: preferredProviderId,
      });
      return;
    }

    this.cancelActiveStream();
    const controller = new AbortController();
    this.activeAbortController = controller;
    let timedOut = false;
    let localTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const armInactivityTimeout = () => {
      if (localTimeoutTimer) {
        clearTimeout(localTimeoutTimer);
      }
      localTimeoutTimer = setTimeout(() => {
        if (this.activeAbortController === controller) {
          timedOut = true;
          controller.abort();
        }
      }, timeoutMs);
      this.activeTimeoutTimer = localTimeoutTimer;
    };

    armInactivityTimeout();

    vionEngine.setState('THINKING');
    callbacks.onVionState?.('THINKING');

    try {
      const headers = this.getRequestHeaders();
      const activePersona = vionEngine.getPersona();
      const rawName = (vionEngine.getCompanionName() || '').trim();
      const resolvedCompanionName =
        !rawName || ['VION', 'RIVO', 'RIVA'].includes(rawName.toUpperCase())
          ? activePersona === 'male'
            ? 'RIVO'
            : 'RIVA'
          : rawName;

      let clientTimezone = 'UTC';
      try {
        const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (typeof resolved === 'string' && resolved.trim()) {
          clientTimezone = resolved.trim();
        }
      } catch {
        clientTimezone = 'UTC';
      }

      const response = await fetch('/api/intelligence/stream', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          prompt: trimmedPrompt,
          identity,
          preferredProviderId,
          model,
          timeoutMs,
          companionName: resolvedCompanionName,
          timezone: clientTimezone,
          ...(imageAttachment
            ? {
                imageBase64: imageAttachment.dataBase64,
                imageMimeType: imageAttachment.mimeType,
              }
            : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        this.handleIfUnauthorized(response);
        let errorMsg = `Server returned HTTP ${response.status}`;
        let errorCode = 'PROVIDER_ERROR';
        try {
          const errJson = await response.json();
          errorMsg = errJson.error || errJson.message || errorMsg;
          errorCode = errJson.code || errorCode;
        } catch {}
        callbacks.onError?.({
          code: errorCode,
          message: sanitizeUserFacingModelText(errorMsg),
          providerId: preferredProviderId,
        });
        vionEngine.setState('ERROR', 3000);
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('Response body stream is unavailable.');

      const decoder = new TextDecoder();
      let buffer = '';
      let accumulatedText = '';
      let currentEvent = 'message';
      let lastChunkExecutionMode: ExecutionMode | undefined;
      let lastChunkModel: string | undefined;
      let receivedTerminalEvent = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;

          if (trimmed.startsWith('event:')) {
            currentEvent = trimmed.replace('event:', '').trim();
            continue;
          }

          if (trimmed.startsWith('data:')) {
            const jsonStr = trimmed.replace('data:', '').trim();
            try {
              const data = JSON.parse(jsonStr);

              if (currentEvent === 'activity') {
                callbacks.onActivity?.(data as ReasoningActivity);
              } else if (currentEvent === 'action') {
                armInactivityTimeout();
                callbacks.onAction?.(data as Record<string, unknown>);
              } else if (currentEvent === 'delta') {
                const chunk = data as StreamChunk;
                if (chunk.executionMode) {
                  lastChunkExecutionMode = chunk.executionMode;
                }
                if (chunk.model) {
                  lastChunkModel = chunk.model;
                }
                if (chunk.deltaText) {
                  armInactivityTimeout();
                  accumulatedText += chunk.deltaText;
                  callbacks.onDelta?.(chunk.deltaText, chunk);
                }
              } else if (currentEvent === 'vion_state') {
                const state = data.state as VionState;
                // Text stream input is THINKING/PROCESSING, not microphone LISTENING or vocal SPEAKING
                const effectiveState: VionState =
                  state === 'LISTENING'
                    ? 'THINKING'
                    : state === 'SPEAKING'
                    ? 'PROCESSING'
                    : state;
                vionEngine.setState(effectiveState);
                callbacks.onVionState?.(effectiveState);
              } else if (currentEvent === 'done') {
                receivedTerminalEvent = true;
                const finalResp = data.response as ModelResponse | undefined;
                const finalText = (accumulatedText || finalResp?.text || '').trim();
                if (!finalText) {
                  callbacks.onError?.({
                    code: 'EMPTY_RESPONSE',
                    message:
                      'The AI engine completed without returning any text. Please retry or check provider settings.',
                    providerId: finalResp?.providerId || preferredProviderId,
                    retryable: true,
                  });
                  vionEngine.setState('ERROR', 3000);
                } else {
                  callbacks.onDone?.(
                    accumulatedText || finalResp?.text || '',
                    data.session?.turns,
                    finalResp ||
                      (lastChunkExecutionMode || lastChunkModel
                        ? ({
                            providerId: preferredProviderId,
                            model: lastChunkModel || '',
                            executionMode: lastChunkExecutionMode,
                            isSimulated: lastChunkExecutionMode === 'SIMULATED_MOCK',
                          } as ModelResponse)
                        : undefined)
                  );
                }
              } else if (currentEvent === 'error') {
                receivedTerminalEvent = true;
                callbacks.onError?.({
                  ...data,
                  message: sanitizeUserFacingModelText(data?.message),
                });
              }
            } catch {
              // Ignore malformed/keep-alive partial SSE fragments to keep console clean
            }
            currentEvent = 'message';
          }
        }
      }

      if (!receivedTerminalEvent) {
        if (accumulatedText.trim()) {
          callbacks.onDone?.(accumulatedText, undefined, {
            providerId: preferredProviderId,
            model: lastChunkModel || '',
            executionMode: lastChunkExecutionMode || 'REMOTE_CLOUD',
            isSimulated: lastChunkExecutionMode === 'SIMULATED_MOCK',
          } as ModelResponse);
        } else {
          callbacks.onError?.({
            code: 'STREAM_INTERRUPTED',
            message:
              'Connection closed before the RAVION Engine sent a reply. Please retry in a moment.',
            providerId: preferredProviderId,
            retryable: true,
          });
          vionEngine.setState('ERROR', 3000);
        }
      }
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        if (timedOut) {
          callbacks.onError?.({
            code: 'TIMEOUT',
            message: 'Request timed out before receiving a reply. Please retry.',
            providerId: preferredProviderId,
            retryable: true,
          });
          vionEngine.setState('ERROR', 3000);
        }
        return;
      }
      const msg = sanitizeUserFacingModelText(
        (err as Error)?.message || 'Failed to connect to intelligence streaming endpoint.'
      );
      callbacks.onError?.({
        code: 'NETWORK_ERROR',
        message: msg,
        providerId: preferredProviderId,
      });
      vionEngine.setState('ERROR', 3000);
    } finally {
      if (localTimeoutTimer) {
        clearTimeout(localTimeoutTimer);
        if (this.activeTimeoutTimer === localTimeoutTimer) {
          this.activeTimeoutTimer = null;
        }
        localTimeoutTimer = null;
      }
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  async listAutomations(): Promise<ClientAutomationWorkflow[]> {
    try {
      const headers = this.getAuthOnlyHeaders();
      const res = await fetch('/api/automations', { headers, credentials: 'include' });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.automations) ? data.automations : [];
    } catch {
      return [];
    }
  }

  async createAutomation(input: {
    id?: string;
    name: string;
    prompt: string;
    schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
    scheduleTime?: string;
    timezone?: string;
    enabled?: boolean;
    runCount?: number;
    lastRunAt?: number;
    lastResultPreview?: string;
    createdAt?: number;
  }): Promise<{ automation?: ClientAutomationWorkflow; error?: string }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(input),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || 'Failed to create automation workflow.' };
      return { automation: data.automation };
    } catch (err) {
      return { error: (err as Error).message || 'Network error creating workflow.' };
    }
  }

  async updateAutomation(
    id: string,
    patch: Partial<Pick<ClientAutomationWorkflow, 'name' | 'prompt' | 'schedule' | 'enabled'>>
  ): Promise<{ automation?: ClientAutomationWorkflow; error?: string }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch(`/api/automations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers,
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || 'Failed to update workflow.' };
      return { automation: data.automation };
    } catch (err) {
      return { error: (err as Error).message || 'Network error updating workflow.' };
    }
  }

  async deleteAutomation(id: string): Promise<boolean> {
    try {
      const headers = this.getAuthOnlyHeaders();
      const res = await fetch(`/api/automations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
        credentials: 'include',
      });
      this.handleIfUnauthorized(res);
      return res.ok;
    } catch {
      return false;
    }
  }

  async runAutomation(
    id: string,
    providerId?: ProviderId
  ): Promise<{
    success: boolean;
    automation?: ClientAutomationWorkflow;
    outputText?: string;
    providerId?: string;
    model?: string;
    error?: string;
  }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch(`/api/automations/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ providerId }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      return {
        success: Boolean(res.ok && data.success),
        automation: data.automation,
        outputText: data.outputText,
        providerId: data.providerId,
        model: data.model,
        error: data.error || (!res.ok ? 'Failed to run automation.' : undefined),
      };
    } catch (err) {
      return { success: false, error: (err as Error).message || 'Network error running workflow.' };
    }
  }

  async listMcpTools(): Promise<McpToolDefinition[]> {
    try {
      const headers = this.getAuthOnlyHeaders();
      const res = await fetch('/api/mcp/tools', { headers, credentials: 'include' });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.tools) ? data.tools : [];
    } catch {
      return [];
    }
  }

  async invokeMcpTool(input: {
    toolName: string;
    parameters?: Record<string, unknown>;
    userApproved?: boolean;
  }): Promise<McpToolCallResponse> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/mcp/tools/invoke', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          toolName: input.toolName,
          parameters: input.parameters || {},
          userApproved: Boolean(input.userApproved),
        }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          toolName: input.toolName,
          success: false,
          content: [],
          isError: true,
          error: data.error || `Tool invocation failed (HTTP ${res.status}).`,
          executionTimeMs: Number(data.executionTimeMs || 0),
        };
      }
      return data as McpToolCallResponse;
    } catch (err) {
      return {
        toolName: input.toolName,
        success: false,
        content: [],
        isError: true,
        error: (err as Error).message || 'Network error invoking tool.',
        executionTimeMs: 0,
      };
    }
  }

  async getMcpAuditLogs(): Promise<McpAuditLogEntry[]> {
    try {
      const headers = this.getAuthOnlyHeaders();
      const res = await fetch('/api/mcp/audit', { headers, credentials: 'include' });
      this.handleIfUnauthorized(res);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.auditLogs) ? data.auditLogs : [];
    } catch {
      return [];
    }
  }

  async exportMyDataJson(): Promise<{
    ok: boolean;
    status?: number;
    data?: Record<string, unknown>;
    error?: string;
  }> {
    try {
      const headers = this.getAuthOnlyHeaders();
      const res = await fetch('/api/privacy/export', {
        method: 'GET',
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: (data as { error?: string }).error || 'Unable to export account data.',
        };
      }
      return { ok: true, status: res.status, data };
    } catch {
      return { ok: false, error: 'Unable to reach the RAVION backend right now.' };
    }
  }

  async clearAllChatHistory(): Promise<{
    ok: boolean;
    status?: number;
    deletedTurns?: number;
    deletedSessions?: number;
    error?: string;
  }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/privacy/clear-history', {
        method: 'POST',
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: (data as { error?: string }).error || 'Unable to clear chat history.',
        };
      }
      return {
        ok: true,
        status: res.status,
        deletedTurns: Number((data as { deletedTurns?: number }).deletedTurns || 0),
        deletedSessions: Number((data as { deletedSessions?: number }).deletedSessions || 0),
      };
    } catch {
      return { ok: false, error: 'Unable to reach the RAVION backend right now.' };
    }
  }

  async deleteMyAccountData(confirm: string): Promise<{
    ok: boolean;
    status?: number;
    pairingRevoked?: boolean;
    error?: string;
  }> {
    try {
      const headers = this.getRequestHeaders();
      const res = await fetch('/api/privacy/account-data', {
        method: 'DELETE',
        headers,
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ confirm }),
      });
      this.handleIfUnauthorized(res);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: (data as { error?: string }).error || 'Unable to delete account data.',
        };
      }
      return {
        ok: true,
        status: res.status,
        pairingRevoked: Boolean((data as { pairingRevoked?: boolean }).pairingRevoked),
      };
    } catch {
      return { ok: false, error: 'Unable to reach the RAVION backend right now.' };
    }
  }
}

export const intelligenceClient = new IntelligenceClient();
