/**
 * REVION Intelligence — Cognitive Contracts & Reasoning Activity
 * 
 * STRICT INVARIANT:
 * Raw model chain-of-thought is NEVER exposed to users, stored as application
 * memory, or persisted in audit logs.
 * Only high-level observable activities, decisions, capabilities, and progress
 * are exposed through the Reasoning Activity trace.
 */

export type ActivityStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export type ActivityCategory = 
  | 'PERCEPTION' 
  | 'MEMORY_RETRIEVAL' 
  | 'PLANNING' 
  | 'CAPABILITY_EXECUTION' 
  | 'VERIFICATION' 
  | 'SYNTHESIS';

export interface ReasoningActivity {
  id: string;
  stepNumber: number;
  title: string;
  category: ActivityCategory;
  status: ActivityStatus;
  progressPercent: number;
  durationMs?: number;
  timestamp: number;
  details: string;
  capabilityUsed?: string;
  resultSummary?: string;
  error?: string;
  isSimulated: boolean;
}

export interface ExecutionTrace {
  traceId: string;
  userPrompt: string;
  startTime: number;
  endTime?: number;
  totalDurationMs?: number;
  overallStatus: 'ACTIVE' | 'SUCCESS' | 'FAILED';
  activities: ReasoningActivity[];
  activeCapability?: string;
  finalResponseText?: string;
}

export interface IIntelligencePipeline {
  executeTask(prompt: string, onUpdate: (trace: ExecutionTrace) => void): Promise<ExecutionTrace>;
  cancelTask(traceId: string): void;
}
