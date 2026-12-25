import { describe, it, expect } from 'vitest';
import {
  getLocalTimeGreeting,
  format12HourTime,
  getMillisecondsToNextGreetingBoundary,
} from '../src/packages/core-runtime/timeGreeting.ts';

describe('RAVION Local Time-Aware Greeting Engine', () => {
  // Helper to make a local Date with specific hour and minute
  function makeLocalDate(hour: number, minute: number, second: number = 0): Date {
    const d = new Date(2026, 9, 20, hour, minute, second);
    return d;
  }

  describe('Greeting Time Boundaries', () => {
    it('returns "Good morning" strictly between 05:00 and 11:59', () => {
      expect(getLocalTimeGreeting(makeLocalDate(5, 0))).toBe('Good morning');
      expect(getLocalTimeGreeting(makeLocalDate(7, 30))).toBe('Good morning');
      expect(getLocalTimeGreeting(makeLocalDate(11, 59, 59))).toBe('Good morning');
    });

    it('returns "Good afternoon" strictly between 12:00 and 16:59', () => {
      expect(getLocalTimeGreeting(makeLocalDate(12, 0))).toBe('Good afternoon');
      expect(getLocalTimeGreeting(makeLocalDate(14, 15))).toBe('Good afternoon');
      expect(getLocalTimeGreeting(makeLocalDate(16, 59, 59))).toBe('Good afternoon');
    });

    it('returns "Good evening" strictly between 17:00 and 20:59', () => {
      expect(getLocalTimeGreeting(makeLocalDate(17, 0))).toBe('Good evening');
      expect(getLocalTimeGreeting(makeLocalDate(19, 45))).toBe('Good evening');
      expect(getLocalTimeGreeting(makeLocalDate(20, 59, 59))).toBe('Good evening');
    });

    it('returns "Good night" strictly between 21:00 and 04:59', () => {
      expect(getLocalTimeGreeting(makeLocalDate(21, 0))).toBe('Good night');
      expect(getLocalTimeGreeting(makeLocalDate(23, 59, 59))).toBe('Good night');
      expect(getLocalTimeGreeting(makeLocalDate(0, 0))).toBe('Good night');
      expect(getLocalTimeGreeting(makeLocalDate(3, 30))).toBe('Good night');
      expect(getLocalTimeGreeting(makeLocalDate(4, 59, 59))).toBe('Good night');
    });
  });

  describe('12-Hour Clock Formatting', () => {
    it('formats midnight as 12:00 AM', () => {
      expect(format12HourTime(makeLocalDate(0, 0))).toBe('12:00 AM');
      expect(format12HourTime(makeLocalDate(0, 15))).toBe('12:15 AM');
    });

    it('formats noon as 12:00 PM', () => {
      expect(format12HourTime(makeLocalDate(12, 0))).toBe('12:00 PM');
      expect(format12HourTime(makeLocalDate(12, 45))).toBe('12:45 PM');
    });

    it('formats afternoon and evening hours correctly', () => {
      expect(format12HourTime(makeLocalDate(13, 5))).toBe('1:05 PM');
      expect(format12HourTime(makeLocalDate(20, 30))).toBe('8:30 PM');
      expect(format12HourTime(makeLocalDate(21, 9))).toBe('9:09 PM');
    });

    it('supports seconds option', () => {
      expect(format12HourTime(makeLocalDate(14, 5, 9), { includeSeconds: true })).toBe('2:05:09 PM');
      expect(format12HourTime(makeLocalDate(8, 30, 45), { includeSeconds: true })).toBe('8:30:45 AM');
    });
  });

  describe('Next Boundary Scheduling', () => {
    it('computes positive delta to next boundary', () => {
      const at10am = makeLocalDate(10, 0); // next is 12:00 (2 hours)
      const ms1 = getMillisecondsToNextGreetingBoundary(at10am);
      expect(ms1).toBeGreaterThan(0);
      expect(ms1).toBeLessThanOrEqual(2 * 60 * 60 * 1000 + 1000);

      const at22pm = makeLocalDate(22, 0); // next is tomorrow 05:00 (7 hours)
      const ms2 = getMillisecondsToNextGreetingBoundary(at22pm);
      expect(ms2).toBeGreaterThan(0);
      expect(ms2).toBeLessThanOrEqual(7 * 60 * 60 * 1000 + 1000);
    });
  });
});
