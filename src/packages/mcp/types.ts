/**
 * REVION Phase 21 — Model Context Protocol (MCP) Client Types
 *
 * Provides structured types for governing tool execution:
 * - Explicit tool registration with schemas
 * - Permission and scope requirements
 * - Human-in-the-loop approval flags
 * - Confinement roots for filesystem tools
 * - Audit logs for tracking tool invocations
 */

import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import { RavionPermission } from '../auth/serverAuthManager.ts';

export interface McpToolSchemaProperty {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: string[];
}

export interface McpToolInputSchema {
  type: 'object';
  properties: Record<string, McpToolSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: McpToolInputSchema;
  requiredPermission: RavionPermission;
  requiresApproval: boolean;
  allowedRoots?: string[];
  timeoutMs?: number;
}

export interface McpToolCallRequest {
  toolName: string;
  parameters: Record<string, unknown>;
  callerIdentity: ScopedMemoryIdentity;
  userApproved?: boolean;
}

export interface McpToolCallResponse {
  toolName: string;
  success: boolean;
  content: Array<{
    type: 'text' | 'json';
    text?: string;
    json?: unknown;
  }>;
  isError?: boolean;
  error?: string;
  executionTimeMs: number;
}

export interface McpAuditLogEntry {
  id: string;
  timestamp: number;
  toolName: string;
  caller: ScopedMemoryIdentity;
  parameters: Record<string, unknown>;
  success: boolean;
  executionTimeMs: number;
  error?: string;
}
