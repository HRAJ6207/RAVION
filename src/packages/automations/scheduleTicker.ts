/**
 * RAVION Lightweight Automation Schedule Ticker
 *
 * Checks active `hourly`, `daily`, and `weekly` prompt workflows on a lightweight
 * server interval while the Node.js process is running, deduplicated to at most
 * once per UTC schedule window (plus in-flight locking).
 *
 * NOTE: On stateless/serverless deployments (e.g., Cloud Run scale-to-zero) or
 * during server restarts, scheduled ticks will not fire while the server sleeps.
 */
import {
  AutomationSchedule,
  AutomationWorkflowRecord,
  IAutomationRepository,
} from '../storage/types.ts';

export type RecurringSchedule = Exclude<AutomationSchedule, 'manual'>;

export interface ScheduleTickSummary {
  checked: number;
  triggered: string[];
  skipped: number;
  errors: Array<{ workflowId: string; error: string }>;
}

export interface AutomationScheduleTickerOptions {
  automations: IAutomationRepository;
  executeWorkflow: (workflow: AutomationWorkflowRecord) => Promise<void>;
  intervalMs?: number;
  initialDelayMs?: number;
}

export interface AutomationSchedulerStatus {
  active: boolean;
  pollIntervalSeconds: number;
  lastTickAt: number | null;
  totalTriggered: number;
  lastSummary: ScheduleTickSummary | null;
}

/**
 * Computes a deterministic window identifier for a recurring schedule in the
 * configured IANA timezone (defaults strictly to UTC) so workflows run at most
 * once per hour / day / ISO week window.
 */
export function getScheduleWindowKey(
  schedule: RecurringSchedule,
  timestampMs: number,
  timeZone: string = 'UTC'
): string {
  const safeTz = (() => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone });
      return timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  })();

  if (safeTz === 'UTC') {
    const date = new Date(timestampMs);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');

    if (schedule === 'hourly') {
      const hour = String(date.getUTCHours()).padStart(2, '0');
      return `${year}-${month}-${day}T${hour}`;
    }

    if (schedule === 'daily') {
      return `${year}-${month}-${day}`;
    }

    // ISO-8601 week key (UTC): Thursday determines the ISO week-year
    const utcDay = date.getUTCDay() || 7; // Mon=1..Sun=7
    const thursday = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate() + (4 - utcDay)));
    const isoYear = thursday.getUTCFullYear();
    const yearStart = new Date(Date.UTC(isoYear, 0, 1));
    const weekNumber = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(timestampMs));
  const getPart = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const y = Number(getPart('year'));
  const m = getPart('month');
  const d = getPart('day');
  const h = getPart('hour') === '24' ? '00' : getPart('hour');

  if (schedule === 'hourly') {
    return `${safeTz}:${y}-${m}-${d}T${h}`;
  }
  if (schedule === 'daily') {
    return `${safeTz}:${y}-${m}-${d}`;
  }
  const localMidnightUtc = Date.UTC(y, Number(m) - 1, Number(d));
  const localDate = new Date(localMidnightUtc);
  const dow = localDate.getUTCDay() || 7;
  const thursday = new Date(Date.UTC(y, Number(m) - 1, Number(d) + (4 - dow)));
  const isoYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${safeTz}:${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

function hasReachedScheduleTime(
  scheduleTime: string | undefined,
  nowMs: number,
  timeZone: string
): boolean {
  if (!scheduleTime || !/^\d{2}:\d{2}$/.test(scheduleTime)) return true;
  const [targetH, targetM] = scheduleTime.split(':').map(Number);
  const safeTz = (() => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone });
      return timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  })();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const curH = Number(parts.find((p) => p.type === 'hour')?.value || '0') % 24;
  const curM = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  return curH * 60 + curM >= targetH * 60 + targetM;
}

/**
 * Determines whether a scheduled workflow is due to run in the current window
 * (honoring optional `timezone` and `scheduleTime`, defaulting to UTC).
 *
 * Uses `lastRunAt ?? createdAt` as the baseline so newly created workflows wait
 * until their next window boundary (while remaining runnable immediately via Run Now)
 * and never duplicate within the same window.
 */
export function isWorkflowDueForWindow(
  workflow: AutomationWorkflowRecord,
  nowMs: number,
  executedWindowByWorkflowId?: ReadonlyMap<string, string>
): boolean {
  if (!workflow.enabled || workflow.schedule === 'manual') {
    return false;
  }

  const tz = workflow.timezone || 'UTC';
  const currentWindow = getScheduleWindowKey(workflow.schedule, nowMs, tz);
  if (executedWindowByWorkflowId?.get(workflow.id) === currentWindow) {
    return false;
  }

  const referenceTs = workflow.lastRunAt ?? workflow.createdAt;
  if (!Number.isFinite(referenceTs)) {
    return hasReachedScheduleTime(workflow.scheduleTime, nowMs, tz);
  }

  const lastWindow = getScheduleWindowKey(workflow.schedule, referenceTs, tz);
  if (lastWindow === currentWindow || nowMs <= referenceTs) {
    return false;
  }

  return hasReachedScheduleTime(workflow.scheduleTime, nowMs, tz);
}

export class AutomationScheduleTicker {
  private readonly automations: IAutomationRepository;
  private readonly executeWorkflow: (workflow: AutomationWorkflowRecord) => Promise<void>;
  private readonly intervalMs: number;
  private readonly initialDelayMs: number;
  private readonly executedWindowByWorkflowId = new Map<string, string>();
  private readonly inFlightWorkflowIds = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTickAt: number | null = null;
  private totalTriggered = 0;
  private lastSummary: ScheduleTickSummary | null = null;

  constructor(options: AutomationScheduleTickerOptions) {
    this.automations = options.automations;
    this.executeWorkflow = options.executeWorkflow;
    this.intervalMs = Math.max(5_000, options.intervalMs ?? 60_000);
    this.initialDelayMs = Math.max(0, options.initialDelayMs ?? 5_000);
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  getPollIntervalMs(): number {
    return this.intervalMs;
  }

  getStatus(): AutomationSchedulerStatus {
    return {
      active: this.isRunning(),
      pollIntervalSeconds: Math.round(this.intervalMs / 1000),
      lastTickAt: this.lastTickAt,
      totalTriggered: this.totalTriggered,
      lastSummary: this.lastSummary,
    };
  }

  /**
   * Marks a workflow as already executed in the current UTC schedule window
   * (for example, when triggered manually via Run Now) so the background ticker
   * never duplicates a run in the same window.
   */
  markExecuted(
    workflowId: string,
    schedule: AutomationSchedule,
    nowMs: number = Date.now(),
    timeZone: string = 'UTC'
  ): void {
    if (schedule === 'manual') return;
    this.executedWindowByWorkflowId.set(
      workflowId,
      getScheduleWindowKey(schedule, nowMs, timeZone)
    );
  }

  start(): void {
    if (this.timer) return;
    if (this.initialDelayMs > 0) {
      this.initialTimer = setTimeout(() => {
        this.initialTimer = null;
        void this.tick();
      }, this.initialDelayMs);
      this.initialTimer.unref?.();
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(nowMs: number = Date.now()): Promise<ScheduleTickSummary> {
    const candidates = this.automations.listScheduledEnabledAutomations();
    const summary: ScheduleTickSummary = {
      checked: candidates.length,
      triggered: [],
      skipped: 0,
      errors: [],
    };

    for (const wf of candidates) {
      if (wf.schedule === 'manual') {
        summary.skipped += 1;
        continue;
      }

      if (this.inFlightWorkflowIds.has(wf.id)) {
        summary.skipped += 1;
        continue;
      }

      if (!isWorkflowDueForWindow(wf, nowMs, this.executedWindowByWorkflowId)) {
        summary.skipped += 1;
        continue;
      }

      const windowKey = getScheduleWindowKey(wf.schedule, nowMs, wf.timezone || 'UTC');
      this.inFlightWorkflowIds.add(wf.id);
      this.executedWindowByWorkflowId.set(wf.id, windowKey);

      try {
        await this.executeWorkflow(wf);
        summary.triggered.push(wf.id);
        this.totalTriggered += 1;
      } catch (err) {
        summary.errors.push({
          workflowId: wf.id,
          error: err instanceof Error ? err.message : 'Scheduled workflow execution failed.',
        });
      } finally {
        this.inFlightWorkflowIds.delete(wf.id);
      }
    }

    this.lastTickAt = nowMs;
    this.lastSummary = summary;
    return summary;
  }
}
