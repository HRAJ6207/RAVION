/**
 * REVION Capability Registry — Governed Capabilities & Audit Log
 * 
 * NOTE: Explicitly marked as SIMULATED / PROTOTYPE REGISTRY for Phase 1.
 */
import { CapabilityDefinition, AuditEvent } from './types.ts';

export const REGISTERED_CAPABILITIES: CapabilityDefinition[] = [
  {
    id: 'workspace.scan',
    name: 'Workspace File Inspector',
    version: '1.0.0',
    description: 'Scans directory trees and indexes file metadata within active project root.',
    scope: 'workspace.read',
    approvalPolicy: 'AUTOMATIC',
    timeoutMs: 15000,
    memoryLimitMb: 128,
    isSimulated: true,
  },
  {
    id: 'docs.read',
    name: 'Document & Knowledge Parser',
    version: '1.2.0',
    description: 'Extracts formatted text and markdown from workspace documentation files.',
    scope: 'workspace.read',
    approvalPolicy: 'AUTOMATIC',
    timeoutMs: 10000,
    memoryLimitMb: 256,
    isSimulated: true,
  },
  {
    id: 'web.search',
    name: 'External Grounding Search',
    version: '1.0.0',
    description: 'Executes sandboxed external web lookups with domain filtering and content sanitization.',
    scope: 'network.outbound',
    approvalPolicy: 'AUTOMATIC',
    timeoutMs: 12000,
    memoryLimitMb: 128,
    isSimulated: true,
  },
  {
    id: 'code.execute',
    name: 'Sandboxed Code Evaluator',
    version: '0.9.0',
    description: 'Executes algorithmic scripts inside isolated worker sandbox with zero ambient socket access.',
    scope: 'code.execute',
    approvalPolicy: 'USER_APPROVAL_REQUIRED',
    timeoutMs: 15000,
    memoryLimitMb: 256,
    isSimulated: true,
  },
  {
    id: 'workspace.write',
    name: 'Project File Mutation',
    version: '1.0.0',
    description: 'Modifies or writes files to the active project tree with diff verification.',
    scope: 'workspace.write',
    approvalPolicy: 'USER_APPROVAL_REQUIRED',
    timeoutMs: 10000,
    memoryLimitMb: 64,
    isSimulated: true,
  },
];

export const INITIAL_AUDIT_LOGS: AuditEvent[] = [
  {
    auditId: 'aud_8192',
    timestamp: Date.now() - 360000,
    capabilityId: 'workspace.scan',
    agentId: 'agent_core_orchestrator',
    action: 'Scan project directory structure',
    status: 'ALLOWED',
    executionDurationMs: 412,
    inputHash: 'sha256:8f2a...c01e',
    exitCode: 0,
    isSimulated: true,
  },
  {
    auditId: 'aud_8193',
    timestamp: Date.now() - 180000,
    capabilityId: 'docs.read',
    agentId: 'agent_memory_consolidator',
    action: 'Parse architecture markdown spec',
    status: 'ALLOWED',
    executionDurationMs: 220,
    inputHash: 'sha256:3b19...9a4f',
    exitCode: 0,
    isSimulated: true,
  },
  {
    auditId: 'aud_8194',
    timestamp: Date.now() - 45000,
    capabilityId: 'code.execute',
    agentId: 'agent_verification_tester',
    action: 'Execute test suite verification',
    status: 'ALLOWED',
    executionDurationMs: 780,
    inputHash: 'sha256:ef44...119b',
    exitCode: 0,
    isSimulated: true,
  },
];
