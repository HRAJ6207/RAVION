/**
 * REVION Phase 21 — Governed Model Context Protocol (MCP) Client
 *
 * Implements a secure, modular MCP client conforming to REVION's governance architecture:
 * - Explicit tool registration (no arbitrary unregistered invocations).
 * - Fine-grained parameter schema validation.
 * - Human-in-the-loop approval requirements for sensitive tools.
 * - Filesystem root confinement: strictly blocks path traversal or sensitive path access.
 * - Shell command blacklist: prevents arbitrary shell execution.
 * - Strict execution timeouts and comprehensive audit trails.
 */

import fs from 'fs';
import path from 'path';
import {
  McpAuditLogEntry,
  McpToolCallRequest,
  McpToolCallResponse,
  McpToolDefinition,
} from './types.ts';
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { ScopedMemoryIdentity } from '../memory/conversationStore.ts';
import type { IMcpAuditRepository } from '../storage/types.ts';

export type ToolHandler = (
  parameters: Record<string, unknown>,
  callerIdentity: ScopedMemoryIdentity
) => Promise<McpToolCallResponse['content']>;

interface RegisteredTool {
  definition: McpToolDefinition;
  handler: ToolHandler;
}

const DEFAULT_TIMEOUT_MS = 10000;
const DANGEROUS_COMMANDS = [
  'rm',
  'rmdir',
  'del',
  'sudo',
  'su',
  'sh',
  'bash',
  'zsh',
  'cmd.exe',
  'powershell',
  'curl',
  'wget',
  'chmod',
  'chown',
];

export class McpClientManager {
  private tools: Map<string, RegisteredTool> = new Map();
  private auditLogs: McpAuditLogEntry[] = [];
  private maxLogs = 500;
  private repository?: IMcpAuditRepository;

  constructor() {
    this.registerBuiltInTools();
  }

  setRepository(repo?: IMcpAuditRepository): void {
    this.repository = repo;
  }

  /**
   * Registers a tool with strict definition and handler.
   */
  registerTool(definition: McpToolDefinition, handler: ToolHandler): void {
    if (!definition.name || !/^[a-zA-Z0-9_-]{2,64}$/.test(definition.name)) {
      throw new Error(`Invalid MCP tool name: '${definition.name}'. Must be 2-64 alphanumeric characters.`);
    }
    this.tools.set(definition.name, { definition, handler });
  }

  listTools(): McpToolDefinition[] {
    return Array.from(this.tools.values()).map((t) => t.definition);
  }

  getTool(name: string): McpToolDefinition | undefined {
    return this.tools.get(name)?.definition;
  }

  getAuditLogs(tenantId?: string, userId?: string): McpAuditLogEntry[] {
    if (this.repository) {
      return this.repository.listAudits(tenantId, userId, this.maxLogs);
    }
    return this.auditLogs.filter((log) => {
      if (tenantId && log.caller.tenantId !== tenantId) return false;
      if (userId && log.caller.userId !== userId) return false;
      return true;
    });
  }

  /**
   * Invokes an MCP tool with full governance, schema validation, path confinement, and audit logging.
   */
  async invokeTool(request: McpToolCallRequest): Promise<McpToolCallResponse> {
    const startTime = Date.now();
    const tool = this.tools.get(request.toolName);

    if (!tool) {
      const error = `Tool '${request.toolName}' is not registered on this RAVION host.`;
      this.recordAudit(request, false, Date.now() - startTime, error);
      return {
        toolName: request.toolName,
        success: false,
        isError: true,
        error,
        content: [],
        executionTimeMs: Date.now() - startTime,
      };
    }

    // 1. Human-in-the-Loop Approval Check
    if (tool.definition.requiresApproval && !request.userApproved) {
      const error = `Tool '${request.toolName}' requires explicit human approval before execution.`;
      this.recordAudit(request, false, Date.now() - startTime, error);
      return {
        toolName: request.toolName,
        success: false,
        isError: true,
        error,
        content: [],
        executionTimeMs: Date.now() - startTime,
      };
    }

    // 2. Parameter Schema Validation
    const validationError = this.validateParameters(tool.definition, request.parameters);
    if (validationError) {
      this.recordAudit(request, false, Date.now() - startTime, validationError);
      return {
        toolName: request.toolName,
        success: false,
        isError: true,
        error: validationError,
        content: [],
        executionTimeMs: Date.now() - startTime,
      };
    }

    // 3. Security Inspection: Check for sensitive file paths and dangerous commands
    const securityCheck = this.validateSecurityConstraints(tool.definition, request.parameters);
    if (!securityCheck.allowed) {
      const error = securityCheck.error || 'Security policy violation.';
      this.recordAudit(request, false, Date.now() - startTime, error);
      return {
        toolName: request.toolName,
        success: false,
        isError: true,
        error,
        content: [],
        executionTimeMs: Date.now() - startTime,
      };
    }

    // 4. Execution with Timeout
    const timeoutMs = tool.definition.timeoutMs || DEFAULT_TIMEOUT_MS;
    try {
      const content = await Promise.race([
        tool.handler(request.parameters, request.callerIdentity),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Tool execution timed out after ${timeoutMs}ms.`)), timeoutMs)
        ),
      ]);

      const executionTimeMs = Date.now() - startTime;
      this.recordAudit(request, true, executionTimeMs);

      return {
        toolName: request.toolName,
        success: true,
        content,
        executionTimeMs,
      };
    } catch (err: unknown) {
      const error = err instanceof Error ? err.message : String(err);
      const executionTimeMs = Date.now() - startTime;
      this.recordAudit(request, false, executionTimeMs, error);

      return {
        toolName: request.toolName,
        success: false,
        isError: true,
        error,
        content: [],
        executionTimeMs,
      };
    }
  }

  private validateParameters(
    definition: McpToolDefinition,
    params: Record<string, unknown>
  ): string | null {
    const schema = definition.inputSchema;
    if (schema.required) {
      for (const requiredField of schema.required) {
        if (params[requiredField] === undefined || params[requiredField] === null) {
          return `Missing required parameter '${requiredField}' for tool '${definition.name}'.`;
        }
      }
    }

    for (const [key, value] of Object.entries(params)) {
      const propSchema = schema.properties[key];
      if (!propSchema) {
        if (schema.additionalProperties === false) {
          return `Unexpected parameter '${key}' for tool '${definition.name}'.`;
        }
        continue;
      }

      const valType = typeof value;
      if (propSchema.type === 'string' && valType !== 'string') {
        return `Parameter '${key}' must be a string, got ${valType}.`;
      }
      if (propSchema.type === 'number' && valType !== 'number') {
        return `Parameter '${key}' must be a number, got ${valType}.`;
      }
      if (propSchema.type === 'boolean' && valType !== 'boolean') {
        return `Parameter '${key}' must be a boolean, got ${valType}.`;
      }
      if (propSchema.type === 'array' && !Array.isArray(value)) {
        return `Parameter '${key}' must be an array.`;
      }
      if (propSchema.enum && typeof value === 'string' && !propSchema.enum.includes(value)) {
        return `Parameter '${key}' must be one of [${propSchema.enum.join(', ')}].`;
      }
    }

    return null;
  }

  private validateSecurityConstraints(
    definition: McpToolDefinition,
    params: Record<string, unknown>
  ): { allowed: boolean; error?: string } {
    // Check parameters for dangerous shell commands
    for (const [k, v] of Object.entries(params)) {
      if (typeof v === 'string') {
        const lower = v.toLowerCase().trim();
        for (const badCmd of DANGEROUS_COMMANDS) {
          if (new RegExp(`(^|\\s)${badCmd}(\\s|$)`, 'i').test(lower)) {
            return {
              allowed: false,
              error: `Security violation: command or argument contains prohibited token '${badCmd}'.`,
            };
          }
        }

        // Check if string parameter looks like a sensitive file path
        if (k.toLowerCase().includes('path') || k.toLowerCase().includes('file')) {
          const pathCheck = boundaryGuard.isSensitivePath(v);
          if (pathCheck.isSensitive) {
            return {
              allowed: false,
              error: `Security violation: ${pathCheck.reason}`,
            };
          }

          // If tool specifies allowedRoots, enforce root confinement
          if (definition.allowedRoots && definition.allowedRoots.length > 0) {
            const resolved = path.resolve(v);
            const isConfined = definition.allowedRoots.some((allowedRoot) => {
              const resolvedRoot = path.resolve(allowedRoot);
              return resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep);
            });
            if (!isConfined) {
              return {
                allowed: false,
                error: `Security violation: Path '${v}' escapes allowed directory roots [${definition.allowedRoots.join(', ')}].`,
              };
            }
          }
        }
      }
    }

    return { allowed: true };
  }

  private recordAudit(
    request: McpToolCallRequest,
    success: boolean,
    executionTimeMs: number,
    error?: string
  ): void {
    const entry: McpAuditLogEntry = {
      id: `mcp_log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: Date.now(),
      toolName: request.toolName,
      caller: request.callerIdentity,
      parameters: { ...request.parameters },
      success,
      executionTimeMs,
      error,
    };

    if (this.repository) {
      this.repository.recordAudit(entry);
    }
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > this.maxLogs) {
      this.auditLogs.pop();
    }
  }

  private registerBuiltInTools(): void {
    // 1. Safe Workspace Directory Listing Tool
    this.registerTool(
      {
        name: 'workspace_list_directory',
        description: 'Lists files and folders within a confined workspace directory.',
        inputSchema: {
          type: 'object',
          properties: {
            relativePath: {
              type: 'string',
              description: 'Relative directory path inside the workspace.',
            },
          },
          required: ['relativePath'],
          additionalProperties: false,
        },
        requiredPermission: 'workspace:read',
        requiresApproval: false,
        allowedRoots: [process.cwd()],
      },
      async (params) => {
        const rel = String(params.relativePath || '.');
        const rootDir = path.resolve(process.cwd());
        const targetDir = path.resolve(rootDir, rel);
        if (targetDir !== rootDir && !targetDir.startsWith(rootDir + path.sep)) {
          throw new Error(`Security violation: Path '${rel}' escapes workspace root.`);
        }
        if (!fs.existsSync(targetDir)) {
          throw new Error(`Directory not found: '${rel}'.`);
        }
        const entries = fs.readdirSync(targetDir, { withFileTypes: true });
        const list = entries.map((e) => ({
          name: e.name,
          isDirectory: e.isDirectory(),
          isFile: e.isFile(),
        }));
        return [{ type: 'json', json: { directory: rel, entries: list } }];
      }
    );

    // 2. System Clock Tool
    this.registerTool(
      {
        name: 'system_clock',
        description: 'Returns the host current UTC time and ISO timestamp.',
        inputSchema: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        requiredPermission: 'workspace:read',
        requiresApproval: false,
      },
      async () => {
        const now = new Date();
        return [
          {
            type: 'json',
            json: {
              iso: now.toISOString(),
              timestamp: now.getTime(),
              utcDate: now.toUTCString(),
            },
          },
        ];
      }
    );
  }
}

export const mcpClientManager = new McpClientManager();
