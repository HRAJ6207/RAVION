/**
 * RAVION Desktop Companion — Modular Safe Device-Control Contracts
 *
 * Browser tabs on ravion.ai.studio are sandboxed from OS-level mouse, keyboard,
 * and filesystem automation. These contracts define the governed bridge paired
 * with an optional local-first Tauri or Electron sidecar companion.
 */

export type DesktopSidecarRuntime = 'tauri' | 'electron' | 'browser_sandbox';

export type DesktopCapabilityMode = 'browser_sandbox' | 'sidecar_live';

export type DesktopExecutionBadge = 'LIVE' | 'FALLBACK' | 'SIMULATED' | 'BLOCKED';

export type DesktopActionRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type DesktopActionType =
  | 'read_screen'
  | 'focus_window'
  | 'click'
  | 'type_text'
  | 'send_message'
  | 'delete_item'
  | 'purchase'
  | 'shell_exec'
  | 'file_write';

export type DesktopApprovalStatus = 'AUTO_ALLOWED' | 'PENDING_APPROVAL' | 'APPROVED' | 'DENIED' | 'KILLED';

export interface DesktopContextFrame {
  captureId: string;
  sourceType: 'screen' | 'window' | 'browser_tab';
  appName: string;
  windowTitle: string;
  isRecording: boolean;
  permissionGranted: boolean;
  capturedAt: number;
  width?: number;
  height?: number;
}

export interface DesktopActionIntent {
  actionType: DesktopActionType;
  targetSummary: string;
  appName?: string;
  windowTitle?: string;
  payloadSummary?: string;
  sessionId?: string;
  sidecarRuntime?: DesktopSidecarRuntime;
  capabilityMode?: DesktopCapabilityMode;
}

export interface DesktopActionAuditRecord {
  id: string;
  userId: string;
  tenantId: string;
  workspaceId: string;
  sessionId: string;
  actionType: DesktopActionType;
  targetSummary: string;
  riskLevel: DesktopActionRiskLevel;
  requiresApproval: boolean;
  approvalStatus: DesktopApprovalStatus;
  executionBadge: DesktopExecutionBadge;
  killSwitchTriggered: boolean;
  appName?: string;
  windowTitle?: string;
  details: Record<string, unknown>;
  createdAt: number;
}

export interface DesktopPairedDeviceInfo {
  deviceId: string;
  deviceName: string;
  runtime: Exclude<DesktopSidecarRuntime, 'browser_sandbox'>;
  capabilityMode: DesktopCapabilityMode;
  capabilities: string[];
  pairedAt: number;
  lastHeartbeatAt: number;
  captureActive: boolean;
  activeAppName?: string;
  activeWindowTitle?: string;
  sessionId: string;
}

export interface DesktopPairingInitResponse {
  pairingCode: string;
  expiresAt: number;
  loopbackEndpoint: string;
  userId: string;
  sessionId: string;
}

export interface DesktopCompanionStatus {
  sidecarRuntime: DesktopSidecarRuntime;
  capabilityMode: DesktopCapabilityMode;
  sidecarConnected: boolean;
  osInputAvailable: boolean;
  captureSupportedInBrowser: boolean;
  captureActive: boolean;
  activeAppName?: string;
  activeWindowTitle?: string;
  pairedDevice: DesktopPairedDeviceInfo | null;
  pendingActionCount: number;
  killSwitchActive: boolean;
  killSwitchHotkey: string;
  lastAbortAt?: number;
  cloudKeysReady: {
    cloudIntelligence: boolean;
    highSpeedImages: boolean;
    mapsPlatform: boolean;
  };
  notice: string;
}

export const DESKTOP_ACTION_TYPES: readonly DesktopActionType[] = [
  'read_screen',
  'focus_window',
  'click',
  'type_text',
  'send_message',
  'delete_item',
  'purchase',
  'shell_exec',
  'file_write',
] as const;

export const HIGH_RISK_ACTION_TYPES: ReadonlySet<DesktopActionType> = new Set([
  'send_message',
  'delete_item',
  'purchase',
  'shell_exec',
  'file_write',
]);

export const DESKTOP_KILL_SWITCH_HOTKEY = 'Double-Esc (Escape ×2 within 600ms)';
export const DESKTOP_SIDECAR_TOKEN_HEADER = 'x-ravion-sidecar-token';
export const DESKTOP_PAIRING_TTL_MS = 5 * 60 * 1000;
export const DESKTOP_SIDECAR_HEARTBEAT_TIMEOUT_MS = 90 * 1000;
