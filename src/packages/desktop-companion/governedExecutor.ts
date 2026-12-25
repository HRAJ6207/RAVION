/**
 * RAVION Desktop Companion — Governed Action Executor & Instant Kill Switch
 *
 * Extends Governed Agent Studio's HITL approval policy to desktop/device actions:
 * - High-risk actions (send_message, delete_item, purchase, shell_exec, file_write)
 *   ALWAYS pause for explicit user confirmation.
 * - Instant per-user Kill Switch (Double-Esc global abort hotkey) immediately halts
 *   action execution and stamps audit entries as BLOCKED.
 * - Browser sandbox never claims OS input succeeded; executes as SIMULATED unless
 *   a verified local Tauri/Electron sidecar bridge is attached.
 */
import crypto from 'node:crypto';
import {
  DESKTOP_ACTION_TYPES,
  DESKTOP_PAIRING_TTL_MS,
  DESKTOP_SIDECAR_HEARTBEAT_TIMEOUT_MS,
  DesktopActionAuditRecord,
  DesktopActionIntent,
  DesktopActionRiskLevel,
  DesktopActionType,
  DesktopApprovalStatus,
  DesktopCapabilityMode,
  DesktopExecutionBadge,
  DesktopPairedDeviceInfo,
  DesktopSidecarRuntime,
  HIGH_RISK_ACTION_TYPES,
} from './types.ts';

export interface DesktopRiskEvaluation {
  riskLevel: DesktopActionRiskLevel;
  requiresApproval: boolean;
  reason: string;
}

export function isValidDesktopActionType(value: unknown): value is DesktopActionType {
  return typeof value === 'string' && (DESKTOP_ACTION_TYPES as readonly string[]).includes(value);
}

export function evaluateDesktopActionRisk(actionType: DesktopActionType): DesktopRiskEvaluation {
  switch (actionType) {
    case 'purchase':
      return {
        riskLevel: 'CRITICAL',
        requiresApproval: true,
        reason: 'Financial / purchase actions always require explicit human approval.',
      };
    case 'delete_item':
      return {
        riskLevel: 'CRITICAL',
        requiresApproval: true,
        reason: 'Destructive delete actions always require explicit human approval.',
      };
    case 'shell_exec':
      return {
        riskLevel: 'CRITICAL',
        requiresApproval: true,
        reason: 'Shell command execution is strictly blocked until explicitly approved by the operator.',
      };
    case 'file_write':
      return {
        riskLevel: 'HIGH',
        requiresApproval: true,
        reason: 'Filesystem write actions require explicit confirmation before execution.',
      };
    case 'send_message':
      return {
        riskLevel: 'HIGH',
        requiresApproval: true,
        reason: 'Outbound message/send actions pause for confirmation to prevent unintended sends.',
      };
    case 'click':
    case 'type_text':
      return {
        riskLevel: 'MEDIUM',
        requiresApproval: false,
        reason: 'Interactive input action tracked in SQLite audit log and governed by the kill switch.',
      };
    case 'focus_window':
    case 'read_screen':
    default:
      return {
        riskLevel: 'LOW',
        requiresApproval: false,
        reason: 'Non-destructive observation or window focus action.',
      };
  }
}

export function resolveDesktopExecutionBadge(params: {
  killSwitchActive: boolean;
  approvalStatus: DesktopApprovalStatus;
  sidecarRuntime: DesktopSidecarRuntime;
  degradedFallback?: boolean;
}): DesktopExecutionBadge {
  if (
    params.killSwitchActive ||
    params.approvalStatus === 'DENIED' ||
    params.approvalStatus === 'KILLED'
  ) {
    return 'BLOCKED';
  }
  if (params.approvalStatus === 'PENDING_APPROVAL') {
    return params.sidecarRuntime === 'browser_sandbox' ? 'SIMULATED' : 'FALLBACK';
  }
  if (params.degradedFallback) return 'FALLBACK';
  if (params.sidecarRuntime === 'tauri' || params.sidecarRuntime === 'electron') {
    return 'LIVE';
  }
  return 'SIMULATED';
}

export interface KillSwitchState {
  active: boolean;
  lastTriggeredAt?: number;
  lastReason?: string;
}

export class DesktopKillSwitchRegistry {
  private states = new Map<string, KillSwitchState>();

  getState(userId: string): KillSwitchState {
    return this.states.get(userId) || { active: false };
  }

  trigger(userId: string, reason = 'Operator activated instant abort (Double-Esc).'): KillSwitchState {
    const next: KillSwitchState = {
      active: true,
      lastTriggeredAt: Date.now(),
      lastReason: reason.slice(0, 200),
    };
    this.states.set(userId, next);
    return next;
  }

  reset(userId: string): KillSwitchState {
    const next: KillSwitchState = {
      active: false,
      lastTriggeredAt: this.states.get(userId)?.lastTriggeredAt,
      lastReason: undefined,
    };
    this.states.set(userId, next);
    return next;
  }
}

export const desktopKillSwitch = new DesktopKillSwitchRegistry();

export function planDesktopActionRecord(params: {
  userId: string;
  tenantId: string;
  workspaceId: string;
  intent: DesktopActionIntent;
  killSwitchActive: boolean;
}): DesktopActionAuditRecord {
  const sidecarRuntime: DesktopSidecarRuntime = params.intent.sidecarRuntime || 'browser_sandbox';
  const risk = evaluateDesktopActionRisk(params.intent.actionType);
  const now = Date.now();
  const id = `desk_${crypto.randomBytes(6).toString('hex')}`;
  const isHighRisk = HIGH_RISK_ACTION_TYPES.has(params.intent.actionType);

  let approvalStatus: DesktopApprovalStatus;
  if (params.killSwitchActive) {
    approvalStatus = 'KILLED';
  } else if (risk.requiresApproval || isHighRisk) {
    approvalStatus = 'PENDING_APPROVAL';
  } else {
    approvalStatus = 'AUTO_ALLOWED';
  }

  const executionBadge = resolveDesktopExecutionBadge({
    killSwitchActive: params.killSwitchActive,
    approvalStatus,
    sidecarRuntime,
  });

  return {
    id,
    userId: params.userId,
    tenantId: params.tenantId,
    workspaceId: params.workspaceId,
    sessionId: (params.intent.sessionId || 'desktop_companion').slice(0, 80),
    actionType: params.intent.actionType,
    targetSummary: String(params.intent.targetSummary || '').trim().slice(0, 240),
    riskLevel: risk.riskLevel,
    requiresApproval: risk.requiresApproval,
    approvalStatus,
    executionBadge,
    killSwitchTriggered: params.killSwitchActive,
    appName: params.intent.appName ? String(params.intent.appName).trim().slice(0, 100) : undefined,
    windowTitle: params.intent.windowTitle
      ? String(params.intent.windowTitle).trim().slice(0, 160)
      : undefined,
    details: {
      reason: risk.reason,
      sidecarRuntime,
      payloadSummary: params.intent.payloadSummary
        ? String(params.intent.payloadSummary).trim().slice(0, 240)
        : undefined,
      capabilityMode:
        sidecarRuntime === 'tauri' || sidecarRuntime === 'electron'
          ? 'sidecar_live'
          : 'browser_sandbox',
      browserSandboxNotice:
        sidecarRuntime === 'browser_sandbox'
          ? 'Browser tab is sandboxed from OS input. Pair the Tauri/Electron sidecar for LIVE execution.'
          : undefined,
    },
    createdAt: now,
  };
}

// ---------------------------------------------------------------------------
// Loopback Pairing Handshake, Per-User Session Binding & Mode Negotiation
// ---------------------------------------------------------------------------

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function generatePairingCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Strict loopback-only check based on the actual TCP socket remoteAddress.
 * Never trusts spoofable proxy headers such as X-Forwarded-For.
 */
export function isLoopbackAddress(remoteAddress?: string | null): boolean {
  if (!remoteAddress) return false;
  const normalized = remoteAddress.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

interface PairingChallenge {
  codeHash: string;
  userId: string;
  tenantId: string;
  workspaceId: string;
  sessionId: string;
  loopbackEndpoint: string;
  expiresAt: number;
  used: boolean;
}

export interface DesktopSidecarSessionBinding {
  tokenHash: string;
  userId: string;
  tenantId: string;
  workspaceId: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  runtime: Exclude<DesktopSidecarRuntime, 'browser_sandbox'>;
  capabilities: string[];
  pairedAt: number;
  lastHeartbeatAt: number;
  captureActive: boolean;
  activeAppName?: string;
  activeWindowTitle?: string;
}

export class DesktopSidecarPairingRegistry {
  private challenges = new Map<string, PairingChallenge>();
  private sessionsByTokenHash = new Map<string, DesktopSidecarSessionBinding>();
  private activeTokenHashByUser = new Map<string, string>();

  createPairingChallenge(params: {
    userId: string;
    tenantId: string;
    workspaceId: string;
    sessionId: string;
    loopbackEndpoint: string;
  }): { pairingCode: string; expiresAt: number; loopbackEndpoint: string } {
    const now = Date.now();
    // Prune expired challenges and invalidate any previous unclaimed code for this user
    for (const [hash, ch] of this.challenges.entries()) {
      if (ch.expiresAt <= now || ch.used || ch.userId === params.userId) {
        this.challenges.delete(hash);
      }
    }

    const pairingCode = generatePairingCode();
    const codeHash = sha256Hex(pairingCode.toUpperCase());
    const expiresAt = now + DESKTOP_PAIRING_TTL_MS;

    this.challenges.set(codeHash, {
      codeHash,
      userId: params.userId,
      tenantId: params.tenantId,
      workspaceId: params.workspaceId,
      sessionId: params.sessionId,
      loopbackEndpoint: params.loopbackEndpoint,
      expiresAt,
      used: false,
    });

    return { pairingCode, expiresAt, loopbackEndpoint: params.loopbackEndpoint };
  }

  completePairing(params: {
    pairingCode: string;
    deviceId: string;
    deviceName?: string;
    runtime?: string;
    capabilities?: unknown;
  }): { ok: true; sidecarToken: string; binding: DesktopSidecarSessionBinding } | { ok: false; error: string } {
    const normalizedCode = String(params.pairingCode || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizedCode)) {
      return { ok: false, error: 'Invalid pairing code format.' };
    }

    const deviceId = String(params.deviceId || '').trim().slice(0, 80);
    if (!deviceId) {
      return { ok: false, error: 'deviceId is required for pairing.' };
    }

    const runtime: Exclude<DesktopSidecarRuntime, 'browser_sandbox'> =
      params.runtime === 'electron' ? 'electron' : 'tauri';

    const now = Date.now();
    const candidateHash = sha256Hex(normalizedCode);
    let matched: PairingChallenge | null = null;

    for (const ch of this.challenges.values()) {
      if (timingSafeHexEqual(ch.codeHash, candidateHash)) {
        matched = ch;
        break;
      }
    }

    if (!matched || matched.used || matched.expiresAt <= now) {
      if (matched && matched.expiresAt <= now) {
        this.challenges.delete(matched.codeHash);
      }
      return { ok: false, error: 'Pairing code is invalid, expired, or already used.' };
    }

    // Consume challenge atomically (one-time use)
    matched.used = true;
    this.challenges.delete(matched.codeHash);

    // Tear down any previous sidecar session bound to this user
    this.disconnectByUser(matched.userId);

    const sidecarToken = `rav_sidecar_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = sha256Hex(sidecarToken);
    const allowedCaps = Array.isArray(params.capabilities)
      ? params.capabilities
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .map((c) => c.trim().slice(0, 40))
          .slice(0, 12)
      : ['read_screen', 'focus_window', 'click', 'type_text', 'hitl_gate', 'kill_switch'];

    const binding: DesktopSidecarSessionBinding = {
      tokenHash,
      userId: matched.userId,
      tenantId: matched.tenantId,
      workspaceId: matched.workspaceId,
      sessionId: matched.sessionId,
      deviceId,
      deviceName: String(params.deviceName || 'Ravion Desktop Companion').trim().slice(0, 80),
      runtime,
      capabilities: allowedCaps,
      pairedAt: now,
      lastHeartbeatAt: now,
      captureActive: false,
    };

    this.sessionsByTokenHash.set(tokenHash, binding);
    this.activeTokenHashByUser.set(matched.userId, tokenHash);

    return { ok: true, sidecarToken, binding };
  }

  verifySidecarToken(rawToken?: string | null, expectedUserId?: string): DesktopSidecarSessionBinding | null {
    const token = String(rawToken || '').trim();
    if (!token.startsWith('rav_sidecar_')) return null;

    const candidateHash = sha256Hex(token);
    const now = Date.now();
    for (const [storedHash, binding] of this.sessionsByTokenHash.entries()) {
      if (!timingSafeHexEqual(storedHash, candidateHash)) continue;
      if (now - binding.lastHeartbeatAt > DESKTOP_SIDECAR_HEARTBEAT_TIMEOUT_MS) {
        this.sessionsByTokenHash.delete(storedHash);
        if (this.activeTokenHashByUser.get(binding.userId) === storedHash) {
          this.activeTokenHashByUser.delete(binding.userId);
        }
        return null;
      }
      if (expectedUserId && binding.userId !== expectedUserId) {
        return null;
      }
      return binding;
    }
    return null;
  }

  getActiveSessionForUser(userId: string): DesktopSidecarSessionBinding | null {
    const tokenHash = this.activeTokenHashByUser.get(userId);
    if (!tokenHash) return null;
    const binding = this.sessionsByTokenHash.get(tokenHash);
    if (!binding) {
      this.activeTokenHashByUser.delete(userId);
      return null;
    }
    if (Date.now() - binding.lastHeartbeatAt > DESKTOP_SIDECAR_HEARTBEAT_TIMEOUT_MS) {
      this.sessionsByTokenHash.delete(tokenHash);
      this.activeTokenHashByUser.delete(userId);
      return null;
    }
    return binding;
  }

  updateHeartbeat(
    rawToken: string,
    payload: {
      captureActive?: boolean;
      activeAppName?: string;
      activeWindowTitle?: string;
    }
  ): DesktopSidecarSessionBinding | null {
    const binding = this.verifySidecarToken(rawToken);
    if (!binding) return null;
    binding.lastHeartbeatAt = Date.now();
    if (typeof payload.captureActive === 'boolean') {
      binding.captureActive = payload.captureActive;
    }
    if (typeof payload.activeAppName === 'string') {
      binding.activeAppName = payload.activeAppName.trim().slice(0, 100) || undefined;
    }
    if (typeof payload.activeWindowTitle === 'string') {
      binding.activeWindowTitle = payload.activeWindowTitle.trim().slice(0, 160) || undefined;
    }
    return binding;
  }

  clearCaptureStateForUser(userId: string): void {
    const binding = this.getActiveSessionForUser(userId);
    if (binding) {
      binding.captureActive = false;
    }
  }

  disconnectByToken(rawToken: string): DesktopSidecarSessionBinding | null {
    const binding = this.verifySidecarToken(rawToken);
    if (!binding) return null;
    binding.captureActive = false;
    this.sessionsByTokenHash.delete(binding.tokenHash);
    if (this.activeTokenHashByUser.get(binding.userId) === binding.tokenHash) {
      this.activeTokenHashByUser.delete(binding.userId);
    }
    return binding;
  }

  disconnectByUser(userId: string): boolean {
    let revoked = false;
    const activeTokenHash = this.activeTokenHashByUser.get(userId);
    if (activeTokenHash) {
      this.activeTokenHashByUser.delete(userId);
    }
    for (const [tokenHash, binding] of this.sessionsByTokenHash.entries()) {
      if (binding.userId === userId || tokenHash === activeTokenHash) {
        binding.captureActive = false;
        this.sessionsByTokenHash.delete(tokenHash);
        revoked = true;
      }
    }
    for (const [codeHash, challenge] of this.challenges.entries()) {
      if (challenge.userId === userId) {
        this.challenges.delete(codeHash);
        revoked = true;
      }
    }
    return revoked;
  }

  toPublicDeviceInfo(binding: DesktopSidecarSessionBinding | null): DesktopPairedDeviceInfo | null {
    if (!binding) return null;
    return {
      deviceId: binding.deviceId,
      deviceName: binding.deviceName,
      runtime: binding.runtime,
      capabilityMode: 'sidecar_live',
      capabilities: [...binding.capabilities],
      pairedAt: binding.pairedAt,
      lastHeartbeatAt: binding.lastHeartbeatAt,
      captureActive: binding.captureActive,
      activeAppName: binding.activeAppName,
      activeWindowTitle: binding.activeWindowTitle,
      sessionId: binding.sessionId,
    };
  }
}

export const desktopSidecarPairing = new DesktopSidecarPairingRegistry();

export function negotiateCapabilityMode(params: {
  activeSidecarSession: DesktopSidecarSessionBinding | null;
  killSwitchActive: boolean;
}): {
  capabilityMode: DesktopCapabilityMode;
  sidecarRuntime: DesktopSidecarRuntime;
  osInputAvailable: boolean;
} {
  if (!params.activeSidecarSession) {
    return {
      capabilityMode: 'browser_sandbox',
      sidecarRuntime: 'browser_sandbox',
      osInputAvailable: false,
    };
  }
  return {
    capabilityMode: 'sidecar_live',
    sidecarRuntime: params.activeSidecarSession.runtime,
    osInputAvailable: !params.killSwitchActive,
  };
}
