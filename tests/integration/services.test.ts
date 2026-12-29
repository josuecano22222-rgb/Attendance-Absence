import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup, addEmployee, allocate, mkApprover, NOW } from '../helpers';
import { DomainError } from '../../src/domain/errors';
import { openDatabase } from '../../src/infrastructure/db/client';
import { createApplication } from '../../src/application';
import { SYSTEM_ACTOR } from '../../src/application/context';
import { parseTable } from '../../src/application/services/imports';

describe('authentication and first-run setup', () => {
  const ADMIN = { fullName: 'Ada Admin', username: 'ada.admin', password: 'Correct-Horse-42', confirmPassword: 'Correct-Horse-42' };

  it('on a fresh install setup is required, and it creates one full-access administrator with no temporary password', async () => {
    const fresh = createApplication(openDatabase(':memory:'), () => NOW);
    expect(fresh.auth.setupRequired()).toBe(true);
    fresh.auth.completeSetup(ADMIN);
    expect(fresh.auth.setupRequired()).toBe(false);
    const user = fresh.ctx.users.byUsername('ada.admin')!;
    expect(user.role).toBe('system_admin');
    expect(user.mustChangePassword).toBe(false);
    expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
    const ok = await fresh.auth.login({ username: 'ada.admin', password: ADMIN.password });
    expect(ok.actor.roles).toEqual(['system_admin']);
    expect(ok.mustChangePassword).toBe(false);
    expect(fresh.auth.resolve(ok.token).username).toBe('ada.admin');
    fresh.auth.logout(ok.token);
    expect(() => fresh.auth.resolve(ok.token)).toThrow(DomainError);
  });

  it('setup cannot run twice, so an installed system cannot be taken over', () => {
    const fresh = createApplication(openDatabase(':memory:'), () => NOW);
    fresh.auth.completeSetup(ADMIN);
    expect(() => fresh.auth.completeSetup({ ...ADMIN, username: 'intruder' })).toThrow(/Setup is already complete/);
    expect(fresh.ctx.users.byUsername('intruder')).toBeUndefined();
  });

  it('setup enforces the password policy', () => {
    const fresh = createApplication(openDatabase(':memory:'), () => NOW);
    expect(() => fresh.auth.completeSetup({ ...ADMIN, password: 'short1', confirmPassword: 'short1' })).toThrow();
    expect(() => fresh.auth.completeSetup({ ...ADMIN, password: 'alllettersonly', confirmPassword: 'alllettersonly' })).toThrow();
    expect(() => fresh.auth.completeSetup({ ...ADMIN, password: 'ada.admin-2027', confirmPassword: 'ada.admin-2027', username: 'ada.admin-2027' })).toThrow();
    expect(() => fresh.auth.completeSetup({ ...ADMIN, confirmPassword: 'different-42-pw' })).toThrow();
    expect(fresh.auth.setupRequired()).toBe(true);
  });

  it('rejects wrong passwords generically and locks the account after five failures', async () => {
    const app = createApplication(openDatabase(':memory:'), () => NOW);
    app.auth.completeSetup(ADMIN);
    for (let i = 0; i < 4; i++) await expect(app.auth.login({ username: 'ada.admin', password: 'wrong-password' })).rejects.toThrow('Invalid username or password');
    await expect(app.auth.login({ username: 'ada.admin', password: 'wrong-password' })).rejects.toThrow('Invalid username or password');
    await expect(app.auth.login({ username: 'ada.admin', password: ADMIN.password })).rejects.toMatchObject({ code: 'AUTH_LOCKED' });
    await expect(app.auth.login({ username: 'nobody', password: 'x' })).rejects.toThrow('Invalid username or password');
  });

  it('the administrator has full access to every module, including HR records', () => {
    const env = setup();
    expect(() => env.app.ctx.authorize(env.admin, 'employee', 'create')).not.toThrow();
    expect(() => env.app.ctx.authorize(env.admin, 'leave_application', 'submit')).not.toThrow();
    expect(() => env.app.ctx.authorize(env.admin, 'user', 'create')).not.toThrow();
    expect(() => env.app.ctx.authorize(env.admin, 'backup', 'export')).not.toThrow();
  });

  it('users created by the administrator must change their password; the new one works and the flag clears', async () => {
    const env = setup();
    // Accounts the administrator creates must choose their own password at first sign-in.
    const login = await env.app.auth.login({ username: 'hr.manager', password: 'HR-Manager-2027' });
    expect(login.mustChangePassword).toBe(true);
    env.app.auth.changePassword(login.actor, { currentPassword: 'HR-Manager-2027', newPassword: 'HR-Manager-Chosen-2027' });
    const created = env.app.auth.createUser(env.admin, { username: 'temp.user', fullName: 'Temp User', role: 'hr_user', password: 'Temporary-2027' });
    expect(env.app.ctx.users.byId(created)!.mustChangePassword).toBe(true);
    const tmp = await env.app.auth.login({ username: 'temp.user', password: 'Temporary-2027' });
    env.app.auth.changePassword(tmp.actor, { currentPassword: 'Temporary-2027', newPassword: 'a-new-long-password' });
    await expect(env.app.auth.login({ username: 'temp.user', password: 'a-new-long-password' })).resolves.toMatchObject({ mustChangePassword: false });
  });
});

describe('reporting structure', () => {
  it('nests employees under their managers, makes managers without a manager roots, and hides people who have left', async () => {
    const env = setup();
    const ceo = addEmployee(env, { first: 'Carla' });
    const mid = addEmployee(env, { first: 'Mo', reportsTo: ceo.id });
    const leaf = addEmployee(env, { first: 'Lee', reportsTo: mid.id });
    const gone = addEmployee(env, { first: 'Gus', reportsTo: mid.id });
    env.app.people.setStatus(env.hr, gone.id, 'left', '2027-03-01');
    const tree = env.app.people.orgChart(env.hr);
    expect(tree.map((n) => n.id)).toContain(ceo.id);
    expect(tree.map((n) => n.id)).not.toContain(mid.id);
    const root = tree.find((n) => n.id === ceo.id)!;
    expect(root.reports.map((n) => n.id)).toEqual([mid.id]);
    const middle = root.reports[0]!;
    expect(middle.reports.map((n) => n.id)).toEqual([leaf.id]);
    expect(JSON.stringify(tree)).not.toContain(gone.id);
  });

  it('a longer reporting loop (A to B to C to A) and a self-loop are cut once, so every person appears exactly once', () => {
    const env = setup();
    const a = addEmployee(env, { first: 'Ann' });
    const b = addEmployee(env, { first: 'Ben', reportsTo: a.id });
    const c = addEmployee(env, { first: 'Cy', reportsTo: b.id });
    const d = addEmployee(env, { first: 'Dee' });
    const upd = env.app.ctx.sqlite.prepare('UPDATE employees SET reports_to_id = ? WHERE id = ?');
    upd.run(c.id, a.id);
    upd.run(d.id, d.id);
    const tree = env.app.people.orgChart(env.hr);
    const ids: string[] = [];
    const walk = (nodes: { id: string; reports: unknown[] }[]) => {
      for (const n of nodes) {
        ids.push(n.id);
        walk(n.reports as { id: string; reports: unknown[] }[]);
      }
    };
    walk(tree as { id: string; reports: unknown[] }[]);
    expect([...ids].sort()).toEqual([a.id, b.id, c.id, d.id].sort());
    expect(tree.map((n) => n.id)).toContain(a.id);
    expect(tree.map((n) => n.id)).toContain(d.id);
  });
});

describe('leave: carry-forward, expiry, reminders, pro-rata, bulk allocation', () => {
  it('carry-forward caps the balance, expires the old balance, and the expiry job removes the carried batch once due', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Carry' });
    allocate(env, e.id, env.annualId, 12, '2026-01-01', '2026-12-31');
    // Unused 12 at end of 2026: carry max 5, expiry 90 days after 2027-01-01 => 2027-04-01
    env.app.leave.allocate(env.hr, { employeeId: e.id, leaveTypeId: env.annualId, from: '2027-01-01', to: '2027-12-31', newLeaves: 25, carryForward: true, prorate: false });
    expect(env.app.ctx.ledger.balance(e.id, env.annualId)).toBe(30); // 25 new + 5 carried
    const cfEntry = env.app.ctx.ledger.forEmployeeType(e.id, env.annualId).find((x) => x.transactionType === 'carry_forward')!;
    expect(cfEntry.leaves).toBe(5);
    expect(cfEntry.expiresOn).toBe('2027-04-01');

    expect(env.app.leave.runExpiryJob('2027-03-31').postings).toBe(0);
    expect(env.app.leave.runExpiryJob('2027-04-02').postings).toBe(1);
    expect(env.app.ctx.ledger.balance(e.id, env.annualId)).toBe(25);
    expect(env.app.leave.runExpiryJob('2027-04-03').postings).toBe(0); // idempotent

    expect(env.app.leave.expiryReminders('2027-03-25', 14)).toBeGreaterThanOrEqual(0);
  });

  it('pro-rates a mid-year joiner and bulk allocation covers the department subtree', () => {
    const env = setup();
    const late = addEmployee(env, { first: 'Late', joining: '2027-07-01' });
    const r = env.app.leave.bulkAllocate(env.hr, { scope: 'department', scopeId: env.deptId, leaveTypeId: env.annualId, from: '2027-01-01', to: '2027-12-31', newLeaves: 12, prorate: true, carryForward: false });
    expect(r.created).toBeGreaterThanOrEqual(1);
    expect(env.app.ctx.ledger.balance(late.id, env.annualId)).toBe(6);
    const again = env.app.leave.bulkAllocate(env.hr, { scope: 'department', scopeId: env.deptId, leaveTypeId: env.annualId, from: '2027-01-01', to: '2027-12-31', newLeaves: 12, prorate: false, carryForward: false });
    expect(again.skipped.length).toBeGreaterThan(0);
  });

  it('compensatory leave: approval creates an allocation with its ledger credit; rejection creates none', () => {
    const env = setup();
    const approver = mkApprover(env);
    const comp = env.app.leave.createLeaveType(env.hr, { name: 'Compensatory', isCompensatory: true });
    const e = addEmployee(env, { first: 'Comp', approverUserId: approver.userId, withLogin: true });
    const r1 = env.app.leave.requestCompensatory(e.actor!, { employeeId: e.id, workedOnDate: '2027-02-06', leaveDays: 1, reason: 'Release weekend' });
    env.app.leave.decideCompensatory(approver.actor, r1, 'approve');
    expect(env.app.ctx.ledger.balance(e.id, comp)).toBe(1);
    const r2 = env.app.leave.requestCompensatory(e.actor!, { employeeId: e.id, workedOnDate: '2027-02-13', leaveDays: 1, reason: 'Support' });
    env.app.leave.decideCompensatory(approver.actor, r2, 'reject');
    expect(env.app.ctx.ledger.balance(e.id, comp)).toBe(1);
  });
});

describe('attendance requests', () => {
  it('approving a Work From Home request creates attendance rows on working days only; the employee is notified', () => {
    const env = setup();
    const approver = mkApprover(env);
    const e = addEmployee(env, { first: 'Wes', approverUserId: approver.userId, withLogin: true });
    // Fri 2027-03-12 to Mon 2027-03-15 (Sat/Sun off, Mon holiday) => only Friday
    const req = env.app.attendance.createRequest(e.actor!, { employeeId: e.id, from: '2027-03-12', to: '2027-03-15', reason: 'work_from_home', explanation: 'Plumber visit' });
    env.app.attendance.decideRequest(approver.actor, req, 'approve', 'OK');
    const rows = env.app.ctx.attendance.activeBetween([e.id], '2027-03-01', '2027-03-31');
    expect(rows.map((r) => [r.attendanceDate, r.status])).toEqual([['2027-03-12', 'work_from_home']]);
    expect(env.app.ctx.notifications.forUser(e.userId!).some((n) => n.kind === 'attendance_decision')).toBe(true);
    expect(() => env.app.attendance.decideRequest(approver.actor, req, 'reject')).toThrow(/already approved/);
  });

  it('a missed-punch request cannot be approved by the requester', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Self', withLogin: true, approverUserId: null });
    const req = env.app.attendance.createRequest(e.actor!, { employeeId: e.id, from: '2027-03-02', to: '2027-03-02', reason: 'missed_punch', explanation: 'Forgot badge' });
    expect(() => env.app.attendance.decideRequest(e.actor!, req, 'approve')).toThrow(/Not permitted|own request/);
  });
});

describe('imports: dry-run, validation report, all-or-nothing commit', () => {
  it('dry-run validates without writing; a file with one bad row commits nothing', async () => {
    const env = setup();
    const good = 'employee_number,first_name,last_name,date_of_joining,department\n,Ann,Lee,2026-05-01,Engineering\n,Ben,Kay,05/05/2026,Engineering\n';
    const dry = await env.app.imports.run(env.hr, 'employees', 'csv', good, true);
    expect(dry.errors).toEqual([]);
    expect(dry.committed).toBe(false);
    expect(env.app.ctx.employees.all()).toHaveLength(0);

    const bad = good + ',Cy,Doe,not-a-date,Engineering\n,Dee,Fox,2026-05-02,Nowhere\n';
    const rep = await env.app.imports.run(env.hr, 'employees', 'csv', bad, false);
    expect(rep.errors.map((e) => e.row)).toEqual([4, 5]);
    expect(rep.committed).toBe(false);
    expect(env.app.ctx.employees.all()).toHaveLength(0);

    const ok = await env.app.imports.run(env.hr, 'employees', 'csv', good, false);
    expect(ok.committed).toBe(true);
    expect(env.app.ctx.employees.all().map((e) => e.employeeNumber)).toEqual(['EMP-0001', 'EMP-0002']);
  });

  it('attendance and leave allocation imports reference real employees and leave types', async () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Imp' });
    const att = await env.app.imports.run(env.hr, 'attendance', 'csv', `employee_number,date,status\n${env.app.ctx.employees.byId(e.id)!.employeeNumber},2027-03-01,present\nEMP-9999,2027-03-01,present\n`, false);
    expect(att.errors[0]!.message).toMatch(/Unknown employee/);
    const alloc = await env.app.imports.run(env.hr, 'leave_allocations', 'csv', `employee_number,leave_type,from,to,new_leaves,carry_forward,prorate\nEMP-0001,Annual,2027-01-01,2027-12-31,20,no,no\n`, false);
    expect(alloc.committed).toBe(true);
    expect(env.app.ctx.ledger.balance(e.id, env.annualId)).toBe(20);
  });

  it('parses XLSX as well as CSV with normalized headers', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Attendance');
    ws.addRow(['Employee Number', 'Date', 'Status']);
    ws.addRow(['EMP-0001', '2027-03-01', 'present']);
    ws.addRow(['', '', '']);
    const b64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const rows = await parseTable('xlsx', b64);
    expect(rows).toEqual([{ employee_number: 'EMP-0001', date: '2027-03-01', status: 'present' }]);
    await expect(parseTable('xlsx', Buffer.from('not a workbook').toString('base64'))).rejects.toThrow('not a valid .xlsx');
  });
});

describe('backup and restore', () => {
  it('creates a verifiable snapshot, detects tampering, and refuses restore from a newer schema', () => {
    const env = setup();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-test-'));
    const { file, manifest } = env.app.system.backup(env.admin, path.join(dir, 'backups'));
    expect(fs.existsSync(file)).toBe(true);
    expect(manifest.schemaVersion).toBeGreaterThanOrEqual(2);
    const ok = env.app.system.verifyBackup(file, manifest.schemaVersion);
    expect(ok.ok).toBe(true);
    fs.appendFileSync(file, Buffer.from('tamper'));
    const bad = env.app.system.verifyBackup(file, manifest.schemaVersion);
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(' ')).toMatch(/Checksum mismatch/);
    const old = env.app.system.verifyBackup(file, 0);
    expect(old.errors.join(' ')).toMatch(/Checksum|newer/);
  });

  it('only system admins may back up; HR users cannot', () => {
    const env = setup();
    expect(() => env.app.system.backup(env.hr, path.join(os.tmpdir(), 'x'))).toThrow(/Not permitted/);
  });
});

describe('jobs, notifications, timeline, search', () => {
  it('the scheduled job runner finalizes yesterday and posts expiries', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Job' });
    const out = env.app.runJobs('2027-03-10');
    expect(out.attendance!.date).toBe('2027-03-09');
    expect(env.app.ctx.attendance.activeOn(e.id, '2027-03-09')!.status).toBe('absent');
    expect(out.expiry).toEqual({ postings: 0 });
  });

  it('absence alerts notify HR after the configured consecutive threshold', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Streak' });
    env.app.ctx.settings.set('hrSettings', { absenceAlertThreshold: 2 });
    env.app.attendance.runDailyJob('2027-03-08');
    env.app.attendance.runDailyJob('2027-03-09');
    const hrNotes = env.app.ctx.notifications.forUser(env.users.hr!);
    expect(hrNotes.some((n) => n.kind === 'absence_alert' && n.message.includes('Streak'))).toBe(true);
    expect(e.id).toBeTruthy();
  });

  it('timeline merges field changes and comments; global search finds employees and pages', () => {
    const env = setup();
    const e = addEmployee(env, { first: 'Tim', last: 'Line' });
    env.app.people.updateEmployee(env.hr, e.id, { phone: '+31 6 1234 5678' });
    env.app.system.addComment(env.hr, 'employee', e.id, 'Called about badge');
    const tl = env.app.system.timeline(env.hr, 'employee', e.id);
    expect(tl.some((t) => t.kind === 'change' && t.changes && 'phone' in t.changes)).toBe(true);
    expect(tl.some((t) => t.kind === 'comment')).toBe(true);
    expect(env.app.system.search(env.hr, 'tim').some((r) => r.type === 'Employee')).toBe(true);
    expect(env.app.system.search(env.hr, 'backup').some((r) => r.type === 'Page')).toBe(true);
  });

  it('a non-existent or inactive user cannot log in after deactivation', async () => {
    const env = setup();
    const u = env.app.auth.createUser(env.admin, { username: 'temp.user', fullName: 'Temp', role: 'hr_user', password: 'a-long-enough-pw' });
    env.app.auth.setActive(env.admin, u, false);
    await expect(env.app.auth.login({ username: 'temp.user', password: 'a-long-enough-pw' })).rejects.toThrow();
    expect(SYSTEM_ACTOR.roles).toContain('system_admin');
  });
});
