/**
 * REVION Time-Aware Local Greeting & Device Clock Utility
 * 
 * Strict specifications:
 * 1. Derives time-aware greeting strictly from device-local time using JavaScript Date APIs:
 *    - 05:00–11:59: "Good morning"
 *    - 12:00–16:59: "Good afternoon"
 *    - 17:00–20:59: "Good evening"
 *    - 21:00–04:59: "Good night"
 * 2. Updates when time boundaries pass, when page regains visibility (visibilitychange),
 *    and when window regains focus.
 * 3. Formats live clock in consistent 12-hour format with AM/PM.
 * 4. Zero rapid/wasteful polling for greetings; exact boundary scheduling with cleanup.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';

export type TimeGreeting =
  | 'Good morning'
  | 'Good afternoon'
  | 'Good evening'
  | 'Good night';

/**
 * Derives the greeting from a given Date object based on device-local hour and minute.
 */
export function getLocalTimeGreeting(date: Date = new Date()): TimeGreeting {
  const hours = date.getHours();

  // 05:00–11:59: Good morning
  if (hours >= 5 && hours < 12) {
    return 'Good morning';
  }
  // 12:00–16:59: Good afternoon
  if (hours >= 12 && hours < 17) {
    return 'Good afternoon';
  }
  // 17:00–20:59: Good evening
  if (hours >= 17 && hours < 21) {
    return 'Good evening';
  }
  // 21:00–04:59: Good night
  return 'Good night';
}

/**
 * Calculates milliseconds until the next greeting boundary:
 * Boundaries are 05:00, 12:00, 17:00, 21:00 in device local time.
 */
export function getMillisecondsToNextGreetingBoundary(date: Date = new Date()): number {
  const boundaryHours = [5, 12, 17, 21];
  const nowMs = date.getTime();

  // Check each boundary today
  for (const h of boundaryHours) {
    const candidate = new Date(date);
    candidate.setHours(h, 0, 0, 0);
    if (candidate.getTime() > nowMs) {
      return candidate.getTime() - nowMs + 100; // 100ms safety cushion
    }
  }

  // Next boundary is tomorrow at 05:00 AM
  const tomorrowMorning = new Date(date);
  tomorrowMorning.setDate(tomorrowMorning.getDate() + 1);
  tomorrowMorning.setHours(5, 0, 0, 0);
  return tomorrowMorning.getTime() - nowMs + 100;
}

/**
 * Formats a Date into consistent 12-hour format with AM/PM.
 * Examples: "8:35 PM", "12:05 AM", "08:35:20 PM"
 */
export function format12HourTime(
  date: Date = new Date(),
  options: { includeSeconds?: boolean; padZeroHours?: boolean } = {}
): string {
  let hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const isPm = hours >= 12;

  // Convert to 12-hour format: 0 becomes 12, 13 becomes 1, etc.
  hours = hours % 12;
  if (hours === 0) hours = 12;

  const hoursStr = options.padZeroHours ? String(hours).padStart(2, '0') : String(hours);
  const minutesStr = String(minutes).padStart(2, '0');
  const ampm = isPm ? 'PM' : 'AM';

  if (options.includeSeconds) {
    const secondsStr = String(seconds).padStart(2, '0');
    return `${hoursStr}:${minutesStr}:${secondsStr} ${ampm}`;
  }

  return `${hoursStr}:${minutesStr} ${ampm}`;
}

/**
 * Resolves local timezone identifier and short name/offset.
 */
export function getDeviceTimezoneInfo(): {
  timeZone: string;
  shortLabel: string;
} {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    // Attempt short abbreviation like PDT, EST, GMT+X
    const dateStr = new Date().toLocaleTimeString('en-US', { timeZoneName: 'short' });
    const parts = dateStr.split(' ');
    const shortLabel = parts[parts.length - 1] || timeZone;
    return { timeZone, shortLabel };
  } catch {
    return { timeZone: 'Local', shortLabel: 'Local' };
  }
}

export interface TimeAwareGreetingState {
  greeting: TimeGreeting;
  clockFormatted: string;
  clockWithSeconds: string;
  timeZone: string;
  timeZoneShort: string;
  rawDate: Date;
}

/**
 * React hook that manages time-aware greeting and live clock:
 * - Updates greeting exactly when crossing 05:00, 12:00, 17:00, 21:00
 * - Recomputes on document visibilitychange and window focus
 * - Ticks live 12-hour clock every 1 second
 * - Properly cleans up all intervals and event listeners on unmount
 */
export function useTimeAwareGreeting(): TimeAwareGreetingState {
  const [now, setNow] = useState<Date>(() => new Date());
  const [greeting, setGreeting] = useState<TimeGreeting>(() => getLocalTimeGreeting(new Date()));

  const syncGreeting = useCallback(() => {
    const currentDate = new Date();
    setNow(currentDate);
    setGreeting(getLocalTimeGreeting(currentDate));
  }, []);

  // 1. Boundary-aligned timer for greeting changes
  useEffect(() => {
    let boundaryTimeout: ReturnType<typeof setTimeout> | null = null;

    const scheduleNextBoundary = () => {
      const ms = getMillisecondsToNextGreetingBoundary(new Date());
      boundaryTimeout = setTimeout(() => {
        syncGreeting();
        scheduleNextBoundary();
      }, ms);
    };

    scheduleNextBoundary();

    return () => {
      if (boundaryTimeout) clearTimeout(boundaryTimeout);
    };
  }, [syncGreeting]);

  // 2. Refresh immediately on document visibility or window focus
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncGreeting();
      }
    };

    const handleFocus = () => {
      syncGreeting();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
    };
  }, [syncGreeting]);

  // 3. 1-second live clock ticker
  useEffect(() => {
    const clockTimer = setInterval(() => {
      setNow(new Date());
    }, 1000);

    return () => clearInterval(clockTimer);
  }, []);

  const tzInfo = useMemo(() => getDeviceTimezoneInfo(), []);

  return {
    greeting,
    clockFormatted: format12HourTime(now, { includeSeconds: false }),
    clockWithSeconds: format12HourTime(now, { includeSeconds: true }),
    timeZone: tzInfo.timeZone,
    timeZoneShort: tzInfo.shortLabel,
    rawDate: now,
  };
}
