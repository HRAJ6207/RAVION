/**
 * RAVION Free-Tier Daily Media Quota Store
 *
 * Tracks per-user daily Free Studio generations keyed by (userId, UTC YYYY-MM-DD):
 * - Video Generation: 2/day
 * - Image Animation:  2/day
 * - Music Generation: 2/day
 *
 * Pro license holders and `master` role accounts have unlimited access.
 * Backs onto SQLite `free_media_usage` in server runtime, with a safe in-memory
 * fallback for isolated unit tests.
 */
import type {
  FreeMediaDailyUsageRecord,
  FreeMediaQuotaBucket,
  FreeMediaQuotaKind,
  FreeMediaQuotaSummary,
  IFreeMediaUsageRepository,
} from '../storage/types.ts';

export const FREE_DAILY_MEDIA_LIMIT = 2;

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

class FreeMediaQuotaStore {
  private repository?: IFreeMediaUsageRepository;
  private memoryUsage: Map<string, { video: number; animation: number; music: number }> = new Map();

  setRepository(repo?: IFreeMediaUsageRepository): void {
    this.repository = repo;
  }

  resetMemory(): void {
    this.memoryUsage.clear();
  }

  private getMemoryKey(userId: string, dateUtc: string): string {
    return `${userId}::${dateUtc}`;
  }

  getDailyUsage(userId: string, dateUtc: string = getUtcDateKey()): FreeMediaDailyUsageRecord {
    if (this.repository) {
      return this.repository.getDailyUsage(userId, dateUtc);
    }
    const existing = this.memoryUsage.get(this.getMemoryKey(userId, dateUtc));
    return {
      userId,
      dateUtc,
      video: existing?.video ?? 0,
      animation: existing?.animation ?? 0,
      music: existing?.music ?? 0,
    };
  }

  getQuotaSummary(
    userId: string,
    unlimited = false,
    dateUtc: string = getUtcDateKey()
  ): FreeMediaQuotaSummary {
    const usage = this.getDailyUsage(userId, dateUtc);
    const buildBucket = (used: number): FreeMediaQuotaBucket => ({
      used,
      limit: FREE_DAILY_MEDIA_LIMIT,
      remaining: unlimited ? FREE_DAILY_MEDIA_LIMIT : Math.max(0, FREE_DAILY_MEDIA_LIMIT - used),
      unlimited,
    });

    return {
      dateUtc: usage.dateUtc,
      resetsAtUtc: '00:00 UTC',
      unlimited,
      video: buildBucket(usage.video),
      animation: buildBucket(usage.animation),
      music: buildBucket(usage.music),
    };
  }

  consumeDailyCredit(
    userId: string,
    kind: FreeMediaQuotaKind,
    unlimited = false,
    limit: number = FREE_DAILY_MEDIA_LIMIT,
    dateUtc: string = getUtcDateKey()
  ): {
    allowed: boolean;
    used: number;
    limit: number;
    remaining: number;
    unlimited: boolean;
    dateUtc: string;
  } {
    if (unlimited) {
      const usage = this.getDailyUsage(userId, dateUtc);
      return {
        allowed: true,
        used: usage[kind],
        limit,
        remaining: limit,
        unlimited: true,
        dateUtc: usage.dateUtc,
      };
    }

    if (this.repository) {
      const result = this.repository.consumeDailyCredit(userId, kind, limit, dateUtc);
      return { ...result, unlimited: false };
    }

    const key = this.getMemoryKey(userId, dateUtc);
    const current = this.memoryUsage.get(key) || { video: 0, animation: 0, music: 0 };
    if (current[kind] >= limit) {
      return {
        allowed: false,
        used: current[kind],
        limit,
        remaining: 0,
        unlimited: false,
        dateUtc,
      };
    }
    const updated = { ...current, [kind]: current[kind] + 1 };
    this.memoryUsage.set(key, updated);
    return {
      allowed: true,
      used: updated[kind],
      limit,
      remaining: Math.max(0, limit - updated[kind]),
      unlimited: false,
      dateUtc,
    };
  }
}

export const freeMediaQuotaStore = new FreeMediaQuotaStore();
