import { describe, it, expect } from 'vitest';
import { countLeaveDays, leaveDates } from '../../src/domain/leave/calc';
import { DomainError } from '../../src/domain/errors';

const cal = { weeklyOffs: [0, 6] as const, holidays: new Set(['2027-01-01']) };
const base = { includeHolidays: false, calendar: { weeklyOffs: [0, 6], holidays: new Set(['2027-01-01']) }, halfDayAllowed: true, halfDay: false };

describe('countLeaveDays', () => {
  it('excludes weekend and holiday: Fri 2026-12-31 to Tue 2027-01-05 is 3 working days (Jan 1 holiday, Sat/Sun off)', () => {
    // 2026-12-31 Thu, 2027-01-01 Fri (holiday), 02 Sat, 03 Sun, 04 Mon, 05 Tue => Thu, Mon, Tue = 3
    expect(countLeaveDays({ ...base, from: '2026-12-31', to: '2027-01-05' })).toBe(3);
  });
  it('a weekend-only range has zero days and is rejected', () => {
    expect(() => countLeaveDays({ ...base, from: '2027-01-02', to: '2027-01-03' })).toThrow(DomainError);
  });
  it('counts holidays when the leave type includes them', () => {
    expect(countLeaveDays({ ...base, includeHolidays: true, from: '2027-01-01', to: '2027-01-03' })).toBe(3);
  });
  it('half day counts 0.5 on a working half-day date', () => {
    expect(countLeaveDays({ ...base, halfDay: true, halfDayDate: '2027-01-04', from: '2027-01-04', to: '2027-01-04' })).toBe(0.5);
  });
  it('half day on a non-counted date does not reduce the total', () => {
    expect(countLeaveDays({ ...base, halfDay: true, halfDayDate: '2027-01-02', from: '2027-01-02', to: '2027-01-04' })).toBe(1);
  });
  it('rejects half day when not allowed, missing date, or out of range', () => {
    expect(() => countLeaveDays({ ...base, halfDayAllowed: false, halfDay: true, halfDayDate: '2027-01-04', from: '2027-01-04', to: '2027-01-04' })).toThrow('does not allow');
    expect(() => countLeaveDays({ ...base, halfDay: true, halfDayDate: null, from: '2027-01-04', to: '2027-01-04' })).toThrow('required');
    expect(() => countLeaveDays({ ...base, halfDay: true, halfDayDate: '2027-01-09', from: '2027-01-04', to: '2027-01-05' })).toThrow('within');
  });
  it('rejects reversed range and invalid dates', () => {
    expect(() => countLeaveDays({ ...base, from: '2027-01-05', to: '2027-01-04' })).toThrow('on or before');
    expect(() => countLeaveDays({ ...base, from: 'bad', to: '2027-01-04' })).toThrow('Invalid');
  });
  it('leaveDates lists the concrete dates that carry leave', () => {
    expect(leaveDates({ ...base, from: '2026-12-31', to: '2027-01-05' })).toEqual(['2026-12-31', '2027-01-04', '2027-01-05']);
    expect(cal.weeklyOffs.length).toBe(2);
  });
});
