import { describe, it, expect } from 'vitest';
import { addDays, diffDays, enumerateDates, isIsoDate, weekdayOf, hhmmToMinutes, minutesToHHMM, overlaps } from '../../src/domain/dates';

describe('dates', () => {
  it('validates ISO calendar dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('26-01-01')).toBe(false);
  });
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('is DST-safe: day difference across EU DST change is exact', () => {
    expect(diffDays('2026-03-28', '2026-03-30')).toBe(2);
    expect(diffDays('2026-10-24', '2026-10-26')).toBe(2);
  });
  it('computes weekdays (0 = Sunday)', () => {
    expect(weekdayOf('2026-12-27')).toBe(0); // Sunday
    expect(weekdayOf('2026-12-28')).toBe(1);
  });
  it('enumerates inclusive ranges and returns empty for reversed ranges', () => {
    expect(enumerateDates('2026-01-01', '2026-01-03')).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
    expect(enumerateDates('2026-01-03', '2026-01-01')).toEqual([]);
  });
  it('detects overlap of inclusive ranges', () => {
    expect(overlaps('2026-01-01', '2026-01-05', '2026-01-05', '2026-01-09')).toBe(true);
    expect(overlaps('2026-01-01', '2026-01-04', '2026-01-05', '2026-01-09')).toBe(false);
  });
  it('converts HH:MM both ways and rejects malformed times', () => {
    expect(hhmmToMinutes('09:30')).toBe(570);
    expect(minutesToHHMM(570)).toBe('09:30');
    expect(() => hhmmToMinutes('9:30')).toThrow();
    expect(() => hhmmToMinutes('24:00')).toThrow();
  });
});
