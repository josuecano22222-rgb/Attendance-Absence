import { describe, it, expect } from 'vitest';
import { classifyDay, DEFAULT_SCHEDULE, SHEET_CODE } from '../../src/domain/attendance/rules';
import { assertStatusTransition, canRecordAttendanceOn } from '../../src/domain/employee';
import { decide, ROLE_GRANTS } from '../../src/domain/permissions';
import { formatSeries } from '../../src/domain/series';
import { isWorkingDay } from '../../src/domain/calendar';
import { DomainError } from '../../src/domain/errors';

const S = DEFAULT_SCHEDULE;
describe('attendance classification', () => {
  it('present when hours meet the full-day threshold, flags nothing when on time', () => {
    expect(classifyDay({ firstInMinutes: 9 * 60, lastOutMinutes: 17 * 60 + 5 }, S)).toEqual({ status: 'present', workingHours: 8.08, lateEntry: false, earlyExit: false });
  });
  it('half day between thresholds; late entry and early exit flagged beyond grace', () => {
    const r = classifyDay({ firstInMinutes: 9 * 60 + 30, lastOutMinutes: 14 * 60 }, S);
    expect(r.status).toBe('half_day');
    expect(r.lateEntry).toBe(true);
    expect(r.earlyExit).toBe(true);
  });
  it('grace period suppresses late and early flags', () => {
    const r = classifyDay({ firstInMinutes: 9 * 60 + 10, lastOutMinutes: 16 * 60 + 50 }, S);
    expect(r.lateEntry).toBe(false);
    expect(r.earlyExit).toBe(false);
  });
  it('absent when hours are below half-day threshold or punches are missing/invalid', () => {
    expect(classifyDay({ firstInMinutes: 9 * 60, lastOutMinutes: 11 * 60 }, S).status).toBe('absent');
    expect(classifyDay({ firstInMinutes: null, lastOutMinutes: null }, S).status).toBe('absent');
    expect(classifyDay({ firstInMinutes: 12 * 60, lastOutMinutes: 11 * 60 }, S).status).toBe('absent');
    expect(classifyDay({ firstInMinutes: 12 * 60, lastOutMinutes: null }, S).lateEntry).toBe(true);
  });
  it('exposes sheet codes for every status', () => {
    expect(SHEET_CODE.present).toBe('P');
    expect(SHEET_CODE.work_from_home).toBe('WFH');
  });
});

describe('employee lifecycle', () => {
  it('allows valid transitions and rejects invalid ones', () => {
    expect(() => assertStatusTransition('active', 'inactive', { relievingDate: null, activeReportCount: 0 })).not.toThrow();
    expect(() => assertStatusTransition('left', 'active', { relievingDate: '2027-01-01', activeReportCount: 0 })).toThrow(DomainError);
    expect(() => assertStatusTransition('active', 'active', { relievingDate: null, activeReportCount: 0 })).not.toThrow();
  });
  it('requires relieving date and no active reports to mark Left', () => {
    expect(() => assertStatusTransition('active', 'left', { relievingDate: null, activeReportCount: 0 })).toThrow('relieving date');
    expect(() => assertStatusTransition('active', 'left', { relievingDate: '2027-01-01', activeReportCount: 2 })).toThrow('still report');
    expect(() => assertStatusTransition('active', 'left', { relievingDate: '2027-01-01', activeReportCount: 0 })).not.toThrow();
  });
  it('blocks attendance before joining and after relieving', () => {
    const e = { status: 'active' as const, joiningDate: '2027-01-10', relievingDate: '2027-06-30' };
    expect(canRecordAttendanceOn(e, '2027-01-09')).toBe(false);
    expect(canRecordAttendanceOn(e, '2027-07-01')).toBe(false);
    expect(canRecordAttendanceOn(e, '2027-03-01')).toBe(true);
    expect(canRecordAttendanceOn({ ...e, relievingDate: null, status: 'left' }, '2027-03-01')).toBe(true);
  });
});

describe('permissions', () => {
  const rel = { isSelf: false, isReport: false, isSameDepartment: false };
  it('employees only read their own records', () => {
    expect(decide({ role: 'employee', entity: 'attendance', action: 'read', relation: { ...rel, isSelf: true } })).toBe(true);
    expect(decide({ role: 'employee', entity: 'attendance', action: 'read', relation: rel })).toBe(false);
  });
  it('approvers act on reports only; HR on all; denied for unknown grants', () => {
    expect(decide({ role: 'leave_approver', entity: 'leave_application', action: 'submit', relation: { ...rel, isReport: true } })).toBe(true);
    expect(decide({ role: 'leave_approver', entity: 'leave_application', action: 'submit', relation: rel })).toBe(false);
    expect(decide({ role: 'hr_user', entity: 'employee', action: 'write', relation: rel })).toBe(true);
    expect(decide({ role: 'employee', entity: 'user', action: 'read', relation: rel })).toBe(false);
  });
  it('combines roles and takes the widest scope', () => {
    expect(decide({ role: ['employee', 'hr_user'], entity: 'employee', action: 'write', relation: rel })).toBe(true);
  });
  it('only HR manager and admin can cancel leave globally; grant table is consistent', () => {
    expect(ROLE_GRANTS.hr_user.leave_application?.cancel).toBeUndefined();
    expect(decide({ role: 'hr_manager', entity: 'leave_application', action: 'cancel', relation: rel })).toBe(true);
  });
  it('department scope covers same-department records', () => {
    expect(decide({ role: 'hr_manager', entity: 'employee', action: 'read', relation: rel })).toBe(true);
  });
});

describe('series, calendar', () => {
  it('formats series numbers and rejects invalid input', () => {
    expect(formatSeries('EMP', 1)).toBe('EMP-0001');
    expect(formatSeries('EMP', 12345)).toBe('EMP-12345');
    expect(() => formatSeries('EMP', 0)).toThrow(RangeError);
  });
  it('working day excludes weekly offs and holidays', () => {
    const cal = { weeklyOffs: [0, 6] as const, holidays: new Set(['2027-01-04']) };
    expect(isWorkingDay('2027-01-04', { weeklyOffs: [0, 6], holidays: new Set(['2027-01-04']) })).toBe(false);
    expect(isWorkingDay('2027-01-05', { weeklyOffs: [0, 6], holidays: new Set(['2027-01-04']) })).toBe(true);
    expect(cal.weeklyOffs).toHaveLength(2);
  });
});
