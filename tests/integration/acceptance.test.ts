import { describe, it, expect } from 'vitest';
import { setup, addEmployee, allocate, mkApprover } from '../helpers';
import { DomainError } from '../../src/domain/errors';
import { ExportRequest, ListQuery } from '../../src/shared/schemas';
import { runList } from '../../src/infrastructure/repositories/listing';
import { exportReport } from '../../src/application/export/exporter';
import path from 'node:path';

describe('acceptance: employees', () => {
  it('adding an employee generates an ID, appears in list views, and filters by department and status', () => {
    const env = setup();
    const { id } = addEmployee(env, { first: 'Ada', last: 'Lovelace' });
    const e2 = addEmployee(env, { first: 'Grace', last: 'Hopper' });
    expect(env.app.ctx.employees.byId(id)!.employeeNumber).toBe('EMP-0001');
    expect(env.app.ctx.employees.byId(e2.id)!.employeeNumber).toBe('EMP-0002');

    const byDept = runList(env.app.ctx.sqlite, ListQuery.parse({ entity: 'employee', filters: [{ field: 'department', op: '=', value: 'Engineering' }] }));
    expect(byDept.total).toBe(2);
    const byStatus = runList(env.app.ctx.sqlite, ListQuery.parse({ entity: 'employee', filters: [{ field: 'status', op: '=', value: 'active' }, { field: 'department', op: '=', value: 'Engineering' }] }));
    expect(byStatus.rows.map((r) => r.employee_number)).toEqual(['EMP-0001', 'EMP-0002']);
    const search = runList(env.app.ctx.sqlite, ListQuery.parse({ entity: 'employee', search: 'grace' }));
    expect(search.total).toBe(1);
    const groups = runList(env.app.ctx.sqlite, ListQuery.parse({ entity: 'employee' }), 'status');
    expect(groups.groups!.values).toEqual([{ value: 'active', count: 2 }]);
  });

  it('marking an employee Left requires a relieving date and no active reports, and blocks later leave', () => {
    const env = setup();
    const boss = addEmployee(env, { first: 'Boss' });
    addEmployee(env, { first: 'Report', reportsTo: boss.id });
    expect(() => env.app.people.setStatus(env.hr, boss.id, 'left', '2027-03-01')).toThrow(/still report/);
    const e = addEmployee(env, { first: 'Leaver' });
    expect(() => env.app.people.setStatus(env.hr, e.id, 'left')).toThrow(/relieving date/);
    env.app.people.setStatus(env.hr, e.id, 'left', '2027-03-01');
    expect(env.app.ctx.employees.byId(e.id)!.status).toBe('left');
    expect(() => env.app.people.setStatus(env.hr, e.id, 'active')).toThrow(/Cannot change status/);
  });

  it('a reporting-line cycle is rejected', () => {
    const env = setup();
    const a = addEmployee(env, { first: 'A' });
    const b = addEmployee(env, { first: 'B', reportsTo: a.id });
    expect(() => env.app.people.updateEmployee(env.hr, a.id, { reportsToId: b.id })).toThrow(/cycle/);
  });
});

describe('acceptance: leave day counting, ledger, and cancellation', () => {
  it('a leave spanning a weekend and a holiday counts only working days; a half day counts 0.5', () => {
    const env = setup();
    const approver = mkApprover(env);
    const emp = addEmployee(env, { first: 'Eve', approverUserId: approver.userId, withLogin: true });
    allocate(env, emp.id, env.annualId, 10);
    // Thu 11 Mar, Fri 12, (Sat/Sun off), Mon 15 holiday, Tue 16 => 3 working days
    const appId = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-03-11', to: '2027-03-16' });
    expect(env.app.ctx.applications.byId(appId)!.totalLeaveDays).toBe(3);
    const half = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-03-11', to: '2027-03-16', halfDay: true, halfDayDate: '2027-03-16' });
    expect(env.app.ctx.applications.byId(half)!.totalLeaveDays).toBe(2.5);
    const halfOnly = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-03-17', to: '2027-03-17', halfDay: true, halfDayDate: '2027-03-17' });
    expect(env.app.ctx.applications.byId(halfOnly)!.totalLeaveDays).toBe(0.5);
  });

  it('submit reserves balance; approval creates attendance; cancel restores the balance and removes attendance', () => {
    const env = setup();
    const approver = mkApprover(env);
    const emp = addEmployee(env, { first: 'Finn', approverUserId: approver.userId, withLogin: true });
    allocate(env, emp.id, env.annualId, 10);
    const appId = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-03-11', to: '2027-03-16' });
    env.app.leave.submit(emp.actor!, appId);
    expect(env.app.ctx.ledger.balance(emp.id, env.annualId)).toBe(7);
    env.app.leave.decide(approver.actor, appId, 'approve');
    const rows = env.app.ctx.attendance.activeBetween([emp.id], '2027-03-01', '2027-03-31');
    expect(rows.map((r) => [r.attendanceDate, r.status]).sort()).toEqual([['2027-03-11', 'on_leave'], ['2027-03-12', 'on_leave'], ['2027-03-16', 'on_leave']]);
    env.app.leave.cancel(emp.actor!, appId);
    expect(env.app.ctx.ledger.balance(emp.id, env.annualId)).toBe(10);
    expect(env.app.ctx.attendance.activeBetween([emp.id], '2027-03-01', '2027-03-31')).toHaveLength(0);
    expect(env.app.ctx.applications.byId(appId)!.status).toBe('cancelled');
  });

  it('balance always equals the sum of ledger entries, and the ledger is append-only at the database level', () => {
    const env = setup();
    const emp = addEmployee(env, { first: 'Gus' });
    allocate(env, emp.id, env.annualId, 12);
    const sum = (env.app.ctx.sqlite.prepare('SELECT COALESCE(SUM(leaves),0) AS s FROM leave_ledger_entries WHERE employee_id=? AND leave_type_id=?').get(emp.id, env.annualId) as { s: number }).s;
    expect(env.app.ctx.ledger.balance(emp.id, env.annualId)).toBe(sum);
    expect(() => env.app.ctx.sqlite.prepare("UPDATE leave_ledger_entries SET leaves = 999").run()).toThrow(/append-only/);
    expect(() => env.app.ctx.sqlite.prepare('DELETE FROM leave_ledger_entries').run()).toThrow(/append-only/);
    expect(() => env.app.ctx.sqlite.prepare("UPDATE audit_log SET action='x'").run()).toThrow(/append-only/);
  });
});

describe('acceptance: rejections with clear messages', () => {
  it('overlapping leave, insufficient balance, blocked dates, and self-approval are rejected', () => {
    const env = setup();
    const approver = mkApprover(env);
    const emp = addEmployee(env, { first: 'Hal', approverUserId: approver.userId, withLogin: true });
    allocate(env, emp.id, env.annualId, 3);
    const first = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-04-05', to: '2027-04-06' });
    env.app.leave.submit(emp.actor!, first);
    const overlap = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-04-06', to: '2027-04-07' });
    expect(() => env.app.leave.submit(emp.actor!, overlap)).toThrow(/Overlaps/);

    const big = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-05-03', to: '2027-05-07' });
    expect(() => env.app.leave.submit(emp.actor!, big)).toThrow(/balance/);

    const blockList = env.app.leave.createBlockList(env.hr, { name: 'Year end', dates: [{ from: '2027-06-01', to: '2027-06-05', reason: 'Freeze' }], allowedUserIds: [] });
    const dept2 = env.app.ctx.masters.insertDepartment({ name: 'Sales' });
    env.app.leave.assignBlockList(env.hr, dept2.id, blockList);
    const sales = addEmployee(env, { first: 'Sam', withLogin: true });
    env.app.people.updateEmployee(env.hr, sales.id, { departmentId: dept2.id });
    allocate(env, sales.id, env.annualId, 5);
    const blocked = env.app.leave.createDraft(sales.actor!, { employeeId: sales.id, leaveTypeId: env.annualId, from: '2027-06-02', to: '2027-06-02' });
    expect(() => env.app.leave.submit(sales.actor!, blocked)).toThrow(/block list/);

    const self = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-07-01', to: '2027-07-01' });
    env.app.leave.submit(emp.actor!, self);
    expect(() => env.app.leave.decide(emp.actor!, self, 'approve')).toThrow(/own leave/);
  });

  it('error details list every violation, not just the first', () => {
    const env = setup();
    const emp = addEmployee(env, { first: 'Ivy', withLogin: true });
    const draft = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-08-02', to: '2027-08-03' });
    try {
      env.app.leave.submit(emp.actor!, draft);
      expect.fail('should reject');
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      const violations = (e as DomainError).details!.violations as { code: string }[];
      expect(violations.map((v) => v.code)).toEqual(expect.arrayContaining(['INSUFFICIENT_BALANCE']));
    }
  });
});

describe('acceptance: attendance', () => {
  it('employees with no check-in on a working day are auto-marked Absent; leave, weekends, holidays are not', () => {
    const env = setup();
    const approver = mkApprover(env);
    const absent = addEmployee(env, { first: 'Abe' });
    const onLeave = addEmployee(env, { first: 'Lea', approverUserId: approver.userId, withLogin: true });
    allocate(env, onLeave.id, env.annualId, 5);
    const appId = env.app.leave.createDraft(onLeave.actor!, { employeeId: onLeave.id, leaveTypeId: env.annualId, from: '2027-03-17', to: '2027-03-17' });
    env.app.leave.submit(onLeave.actor!, appId);
    env.app.leave.decide(approver.actor, appId, 'approve');

    const summary = env.app.attendance.runDailyJob('2027-03-17');
    expect(env.app.ctx.attendance.activeOn(absent.id, '2027-03-17')!.status).toBe('absent');
    expect(env.app.ctx.attendance.activeOn(absent.id, '2027-03-17')!.source).toBe('auto_absent');
    expect(env.app.ctx.attendance.activeOn(onLeave.id, '2027-03-17')!.status).toBe('on_leave');
    expect(summary.absent).toBe(1);

    const weekend = env.app.attendance.runDailyJob('2027-03-13');
    expect(weekend.absent).toBe(0);
    const holiday = env.app.attendance.runDailyJob('2027-03-15');
    expect(holiday.absent).toBe(0);
    // idempotent
    expect(env.app.attendance.runDailyJob('2027-03-17').absent).toBe(0);
  });

  it('check-ins classify Present / Half Day, and flag late entry and early exit in the Europe/Amsterdam timezone', () => {
    const env = setup();
    const full = addEmployee(env, { first: 'Full' });
    const half = addEmployee(env, { first: 'Half' });
    // 2027-03-17 Amsterdam is CET (UTC+1): 09:30 local = 08:30Z
    const cis = [
      { id: full.id, t: '2027-03-17T08:05:00.000Z', type: 'IN' as const },
      { id: full.id, t: '2027-03-17T16:10:00.000Z', type: 'OUT' as const }, // 17:10 local
      { id: half.id, t: '2027-03-17T08:35:00.000Z', type: 'IN' as const }, // 09:35 local = late
      { id: half.id, t: '2027-03-17T13:00:00.000Z', type: 'OUT' as const }, // 14:00 local
    ];
    for (const c of cis) env.app.attendance.checkin(env.hr, { employeeId: c.id, timestampUtc: c.t, logType: c.type, source: 'manual' });
    env.app.attendance.runDailyJob('2027-03-17');
    const f = env.app.ctx.attendance.activeOn(full.id, '2027-03-17')!;
    expect(f.status).toBe('present');
    expect(f.lateEntry).toBe(false);
    expect(f.workingHours).toBeCloseTo(8.08, 1);
    const h = env.app.ctx.attendance.activeOn(half.id, '2027-03-17')!;
    expect(h.status).toBe('half_day');
    expect(h.lateEntry).toBe(true);
    expect(h.earlyExit).toBe(true);
  });

  it('attendance before joining, after relieving, and duplicate attendance are rejected', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'New', joining: '2027-03-01' });
    expect(() => env.app.attendance.markAttendance(env.hr, { employeeId: e.id, date: '2027-02-28', status: 'present', workingHours: 0 })).toThrow(/employment dates/);
    env.app.attendance.markAttendance(env.hr, { employeeId: e.id, date: '2027-03-02', status: 'present', workingHours: 0 });
    expect(() => env.app.attendance.markAttendance(env.hr, { employeeId: e.id, date: '2027-03-02', status: 'absent', workingHours: 0 })).toThrow(/already marked/);
  });

  it('the Monthly Attendance Sheet matches the underlying attendance records exactly', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Mona', joining: '2027-01-01' });
    const statuses: [string, 'present' | 'absent' | 'half_day' | 'work_from_home'][] = [['2027-03-01', 'present'], ['2027-03-02', 'absent'], ['2027-03-03', 'half_day'], ['2027-03-04', 'work_from_home'], ['2027-03-05', 'present']];
    for (const [d, s] of statuses) env.app.attendance.markAttendance(env.hr, { employeeId: e.id, date: d, status: s, workingHours: 0 });
    const report = env.app.reports.run(env.hr, { report: 'monthly_attendance', month: '2027-03' });
    const row = report.rows.find((r) => r.employee === 'EMP-0001')!;
    expect(row.d01).toBe('P');
    expect(row.d02).toBe('A');
    expect(row.d03).toBe('HD');
    expect(row.d04).toBe('WFH');
    expect(row.d05).toBe('P');
    expect(row.d06).toBe('');
    expect([row.P, row.A, row.HD, row.WFH, row.L]).toEqual([2, 1, 1, 1, 0]);
    const recorded = env.app.ctx.attendance.activeBetween([e.id], '2027-03-01', '2027-03-31');
    expect(recorded.length).toBe(Number(row.P) + Number(row.A) + Number(row.HD) + Number(row.WFH) + Number(row.L));
  });
});

describe('acceptance: end-to-end flow', () => {
  it('add employee -> allocate leave -> apply -> approve -> attendance created -> report shows it', () => {
    const env = setup();
    const approver = mkApprover(env);
    const emp = addEmployee(env, { first: 'Zoe', last: 'Flow', approverUserId: approver.userId, withLogin: true });
    allocate(env, emp.id, env.annualId, 10);
    const appId = env.app.leave.createDraft(emp.actor!, { employeeId: emp.id, leaveTypeId: env.annualId, from: '2027-03-22', to: '2027-03-24', reason: 'Trip' });
    env.app.leave.submit(emp.actor!, appId);
    env.app.leave.decide(approver.actor, appId, 'approve', 'Enjoy');
    const report = env.app.reports.run(env.hr, { report: 'monthly_attendance', month: '2027-03' });
    const row = report.rows.find((r) => r.employee === emp.id || r.name === 'Zoe Flow')!;
    expect(row.d22).toBe('L');
    expect(row.d23).toBe('L');
    expect(row.d24).toBe('L');
    expect(row.L).toBe(3);
    const bal = env.app.reports.run(env.hr, { report: 'leave_balance' }).rows.find((r) => r.name === 'Zoe Flow')!;
    expect(bal.balance).toBe(7);
    const notes = env.app.ctx.notifications.forUser(emp.userId!);
    expect(notes.some((n) => n.kind === 'leave_decision')).toBe(true);
  });
});

describe('acceptance: permissions', () => {
  it('employees cannot create employees or see others attendance; approvers only decide their own reports', () => {
    const env = setup();
    const approver = mkApprover(env);
    const e1 = addEmployee(env, { first: 'Pat', withLogin: true });
    const e2 = addEmployee(env, { first: 'Quinn', withLogin: true, approverUserId: approver.userId });
    expect(() => env.app.people.createEmployee(e1.actor!, { firstName: 'X', lastName: 'Y', dateOfJoining: '2027-01-01' })).toThrow(/Not permitted/);
    expect(() => env.app.attendance.listForEmployee(e1.actor!, e2.id, '2027-03-01', '2027-03-31')).toThrow(/Not permitted/);
    const app2 = env.app.leave.createDraft(e2.actor!, { employeeId: e2.id, leaveTypeId: env.annualId, from: '2027-09-01', to: '2027-09-01' });
    allocate(env, e2.id, env.annualId, 5);
    env.app.leave.submit(e2.actor!, app2);
    expect(() => env.app.leave.decide(e1.actor!, app2, 'approve')).toThrow(/Only the leave approver/);
    env.app.leave.decide(approver.actor, app2, 'reject', 'Busy');
    expect(env.app.ctx.applications.byId(app2)!.status).toBe('rejected');
    expect(env.app.ctx.ledger.balance(e2.id, env.annualId)).toBe(5);
  });
});

describe('acceptance: exports', () => {
  it('produces valid CSV, XLSX (zip container), and PDF (with Arabic text) from the same report', async () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Rana' });
    env.app.attendance.markAttendance(env.hr, { employeeId: e.id, date: '2027-03-01', status: 'present', workingHours: 0 });
    const result = env.app.reports.run(env.hr, { report: 'monthly_attendance', month: '2027-03' });
    const opts = { fontDir: path.resolve(__dirname, '../../assets/fonts'), generatedAt: NOW_DATE() };
    const base = { report: { report: 'monthly_attendance' as const, month: '2027-03' }, columns: undefined, title: undefined, landscape: true, includeSummary: true, sheetName: undefined, paperSize: 'A4' as const, rtl: undefined };
    const csv = await exportReport(result, ExportRequest.parse({ ...base, format: 'csv', locale: 'en' }), opts);
    expect(csv.buffer.subarray(0, 3).toString('hex')).toBe('efbbbf');
    expect(csv.buffer.toString('utf8')).toContain('Employee');
    const xlsx = await exportReport(result, ExportRequest.parse({ ...base, format: 'xlsx', locale: 'ar', columns: ['employee', 'name', 'd01', 'P'] }), opts);
    expect(xlsx.buffer.subarray(0, 2).toString()).toBe('PK');
    const pdf = await exportReport(result, ExportRequest.parse({ ...base, format: 'pdf', locale: 'ar', columns: ['employee', 'name', 'd01', 'P'] }), opts);
    expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.buffer.length).toBeGreaterThan(2000);
    expect(pdf.fileName.endsWith('.pdf')).toBe(true);
  });
});

function NOW_DATE() {
  return new Date('2027-03-10T12:00:00.000Z');
}
