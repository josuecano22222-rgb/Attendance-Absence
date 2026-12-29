import { openDatabase } from '../src/infrastructure/db/client';
import { createApplication, type Application } from '../src/application';
import { type Actor } from '../src/application/context';
import { newId } from '../src/infrastructure/repositories/base';

/** Fixed clock: 2027-03-10 12:00 UTC. Tests never depend on the wall clock. */
export const NOW = new Date('2027-03-10T12:00:00.000Z');

export interface TestEnv {
  app: Application;
  admin: Actor;
  hr: Actor;
  holidayListId: string;
  deptId: string;
  annualId: string;
  sickId: string;
  unpaidId: string;
  periodId: string;
  users: Record<string, string>;
}

/** In-memory database with real migrations, seeded with a company structure and leave masters. */
export function setup(now: Date = NOW): TestEnv {
  const app = createApplication(openDatabase(':memory:'), () => now);
  // First-run setup creates the full-access administrator (the only account the system starts with).
  app.auth.completeSetup({ fullName: 'System Administrator', username: 'admin', password: 'Setup-Pass-2027', confirmPassword: 'Setup-Pass-2027' });
  const adminId = app.ctx.users.byUsername('admin')!.id;
  const admin: Actor = app.auth.actorOf(adminId);
  const hrId = app.auth.createUser(admin, { username: 'hr.manager', fullName: 'HR Manager', role: 'hr_manager', password: 'HR-Manager-2027' });
  const hr: Actor = app.auth.actorOf(hrId);
  app.ctx.settings.set('timezone', 'Europe/Amsterdam');
  const deptId = app.ctx.masters.insertDepartment({ name: 'Engineering', isGroup: true }).id;
  const holidayListId = app.ctx.masters.insertHolidayList({ name: 'NL 2027', fromDate: '2027-01-01', toDate: '2027-12-31', weeklyOffs: [0, 6] }).id;
  app.ctx.masters.insertHoliday({ holidayListId, date: '2027-03-15', description: 'Test holiday' });
  const annualId = app.leave.createLeaveType(hr, { name: 'Annual', maxLeavesAllowed: 25, isCarryForward: true, carryForwardExpiryDays: 90, maxCarryForward: 5, isHalfDayAllowed: true });
  const sickId = app.leave.createLeaveType(hr, { name: 'Sick', isHalfDayAllowed: false });
  const unpaidId = app.leave.createLeaveType(hr, { name: 'Unpaid', isLeaveWithoutPay: true, allowNegativeBalance: true });
  const periodId = app.leave.createLeavePeriod(hr, { name: '2027', from: '2027-01-01', to: '2027-12-31', isActive: true });
  return { app, admin, hr, holidayListId, deptId, annualId, sickId, unpaidId, periodId, users: { admin: adminId, hr: hrId } };
}

/** Creates an employee, a login, and a leave approver. Returns the ids. */
export function addEmployee(env: TestEnv, opts: { first: string; last?: string; joining?: string; approverUserId?: string | null; reportsTo?: string | null; userRole?: 'employee' | 'leave_approver' | 'hr_user'; withLogin?: boolean; holiday?: boolean } ) {
  const { app, hr } = env;
  const withLogin = opts.withLogin ?? false;
  let userId: string | null = null;
  if (withLogin) {
    userId = newId();
    app.ctx.users.insert({ id: userId, username: `${opts.first.toLowerCase()}${Math.random().toString(36).slice(2, 6)}`, fullName: opts.first, email: null, passwordHash: 'x', role: opts.userRole ?? 'employee', mustChangePassword: false });
  }
  const id = app.people.createEmployee(hr, {
    firstName: opts.first,
    lastName: opts.last ?? 'Test',
    dateOfJoining: opts.joining ?? '2026-01-01',
    departmentId: env.deptId,
    holidayListId: opts.holiday === false ? null : env.holidayListId,
    leaveApproverUserId: opts.approverUserId ?? null,
    reportsToId: opts.reportsTo ?? null,
    userId,
  });
  const actor: Actor | null = userId ? app.auth.actorOf(userId) : null;
  return { id, userId, actor };
}

export function allocate(env: TestEnv, employeeId: string, leaveTypeId: string, days: number, from = '2027-01-01', to = '2027-12-31', extra: Record<string, unknown> = {}) {
  return env.app.leave.allocate(env.hr, { employeeId, leaveTypeId, from, to, newLeaves: days, carryForward: false, prorate: false, ...extra });
}

export function mkApprover(env: TestEnv) {
  const id = newId();
  env.app.ctx.users.insert({ id, username: `approver${Math.random().toString(36).slice(2, 6)}`, fullName: 'Approver', email: null, passwordHash: 'x', role: 'leave_approver', mustChangePassword: false });
  return { userId: id, actor: env.app.auth.actorOf(id) };
}
