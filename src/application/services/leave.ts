/** Leave: types, periods, policies, allocations, applications (draft/submit/approve/reject/cancel), block lists, compensatory, expiry. */
import { eq, and } from 'drizzle-orm';
import { type AppContext, type Actor } from '../context';
import { DomainError, type RuleViolation } from '../../domain/errors';
import { countLeaveDays, leaveDates } from '../../domain/leave/calc';
import { validateLeaveApplication, type LeaveValidationContext } from '../../domain/leave/validate';
import { planExpiries, type LedgerEntry } from '../../domain/leave/ledger';
import { planCarryForward, proRataAllocation } from '../../domain/leave/allocation';
import { type IsoDate, addDays, enumerateDates, compareDates } from '../../domain/dates';
import { canRecordAttendanceOn, type EmployeeStatus } from '../../domain/employee';
import { LeaveTypeInput, LeavePeriodInput, LeavePolicyInput, AllocationInput, BulkAllocationInput, LeaveApplicationInput, LeaveBlockListInput, CompensatoryInput } from '../../shared/schemas';
import { PeopleService } from './people';
import { nowIso } from '../../infrastructure/repositories/base';
import * as s from '../../infrastructure/db/schema';
import { loadHrSettings } from '../hr-settings';

export interface SubmitResult {
  id: string;
  totalLeaveDays: number;
}

export class LeaveService {
  private readonly people: PeopleService;

  constructor(private readonly ctx: AppContext) {
    this.people = new PeopleService(ctx);
  }

  // ---------- Masters ----------
  createLeaveType(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'leave_type', 'create');
    const v = LeaveTypeInput.parse(raw);
    if (v.isCompensatory && this.ctx.leaveTypes.compensatory()) throw new DomainError('CONFLICT', 'A compensatory leave type already exists');
    return this.ctx.db.transaction(() => {
      try {
        const id = this.ctx.leaveTypes.insert({
          name: v.name,
          maxLeavesAllowed: v.maxLeavesAllowed ?? null,
          maxContinuousDays: v.maxContinuousDays ?? null,
          isCarryForward: v.isCarryForward,
          carryForwardExpiryDays: v.carryForwardExpiryDays ?? null,
          maxCarryForward: v.maxCarryForward ?? null,
          isLeaveWithoutPay: v.isLeaveWithoutPay,
          allowNegativeBalance: v.allowNegativeBalance,
          includeHolidays: v.includeHolidays,
          isHalfDayAllowed: v.isHalfDayAllowed,
          applicableAfterDays: v.applicableAfterDays,
          allowOverApplication: v.allowOverApplication,
          isCompensatory: v.isCompensatory,
          color: v.color,
        });
        this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'leave_type', entityId: id, after: v });
        return id;
      } catch (e) {
        if (String(e).includes('UNIQUE')) throw new DomainError('CONFLICT', `Leave type "${v.name}" already exists`);
        throw e;
      }
    });
  }

  createLeavePeriod(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'leave_period', 'create');
    const v = LeavePeriodInput.parse(raw);
    return this.ctx.db.transaction(() => {
      const id = this.ctx.leavePeriods.insert({ name: v.name, from: v.from, to: v.to, isActive: v.isActive });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'leave_period', entityId: id, after: v });
      return id;
    });
  }

  createPolicy(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'leave_policy', 'create');
    const v = LeavePolicyInput.parse(raw);
    for (const d of v.details) if (!this.ctx.leaveTypes.byId(d.leaveTypeId)) throw new DomainError('NOT_FOUND', 'Leave type not found in policy');
    return this.ctx.db.transaction(() => {
      try {
        const id = this.ctx.leavePolicies.insert(v.name, v.details);
        this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'leave_policy', entityId: id, after: v });
        return id;
      } catch (e) {
        if (String(e).includes('UNIQUE')) throw new DomainError('CONFLICT', `Policy "${v.name}" already exists`);
        throw e;
      }
    });
  }

  // ---------- Allocations ----------

  /**
   * Creates one allocation and its ledger credits atomically.
   * With carryForward: the employee's unused balance expires (negative entry), and at most
   * maxCarryForward (or the whole balance) is credited as a carry-forward batch with an expiry.
   */
  allocate(actor: Actor, raw: unknown): string {
    const v = AllocationInput.parse(raw);
    this.ctx.authorize(actor, 'leave_allocation', 'create');
    return this.allocateChecked(actor, v);
  }

  /** Creates the allocation after the caller has already authorized the operation (e.g. an approval). */
  private allocateChecked(actor: Actor, v: ReturnType<typeof AllocationInput.parse>): string {
    const emp = this.ctx.employees.byId(v.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    const lt = this.ctx.leaveTypes.byId(v.leaveTypeId);
    if (!lt) throw new DomainError('NOT_FOUND', 'Leave type not found');
    const period = { from: v.from, to: v.to };
    return this.ctx.db.transaction(() => {
      if (this.ctx.allocations.overlapping(emp.id, lt.id, v.from, v.to)) {
        throw new DomainError('CONFLICT', `${lt.name} is already allocated for an overlapping period`);
      }
      const newLeaves = v.prorate ? proRataAllocation(v.newLeaves, period, emp.dateOfJoining) : v.newLeaves;
      if (newLeaves <= 0) throw new DomainError('VALIDATION', 'Allocation is zero for this employee and period');

      const balanceBefore = this.ctx.ledger.balance(emp.id, lt.id);
      const plan = v.carryForward
        ? planCarryForward(
            balanceBefore,
            { isCarryForward: lt.isCarryForward, maxCarryForward: lt.maxCarryForward, expiryDays: lt.carryForwardExpiryDays },
            v.from,
            addDays,
          )
        : { carriedForward: 0, expiresOn: null };

      const allocationId = this.ctx.allocations.insert({
        employeeId: emp.id,
        leaveTypeId: lt.id,
        fromDate: v.from,
        toDate: v.to,
        newLeaves,
        carryForwardedLeaves: plan.carriedForward,
        totalLeaves: newLeaves + plan.carriedForward,
        docstatus: 1,
      });

      const entries: Omit<LedgerEntry, 'id' | 'createdAt'>[] = [];
      if (v.carryForward && balanceBefore > 0) {
        entries.push({ employeeId: emp.id, leaveTypeId: lt.id, transactionType: 'expiry', leaves: -balanceBefore, fromDate: v.from, toDate: null, expiresOn: null, referenceType: 'carry_forward_close', referenceId: allocationId });
      }
      entries.push({ employeeId: emp.id, leaveTypeId: lt.id, transactionType: 'allocation', leaves: newLeaves, fromDate: v.from, toDate: v.to, expiresOn: null, referenceType: 'leave_allocation', referenceId: allocationId });
      if (plan.carriedForward > 0) {
        entries.push({ employeeId: emp.id, leaveTypeId: lt.id, transactionType: 'carry_forward', leaves: plan.carriedForward, fromDate: v.from, toDate: null, expiresOn: plan.expiresOn, referenceType: 'leave_allocation', referenceId: allocationId });
      }
      this.ctx.ledger.append(entries);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'allocation', entity: 'leave_allocation', entityId: allocationId, after: { employeeId: emp.id, leaveTypeId: lt.id, newLeaves, carriedForward: plan.carriedForward } });
      return allocationId;
    });
  }

  /** Bulk allocation for all employees, a department subtree, or the employees of a policy. */
  bulkAllocate(actor: Actor, raw: unknown): { created: number; skipped: { employeeId: string; reason: string }[] } {
    const v = BulkAllocationInput.parse(raw);
    this.ctx.authorize(actor, 'leave_allocation', 'create');
    let employees = this.ctx.employees.allActive();
    if (v.scope === 'department') {
      if (!v.scopeId) throw new DomainError('VALIDATION', 'Choose a department');
      const ids = new Set(this.ctx.masters.departmentSubtree(v.scopeId));
      employees = employees.filter((e) => e.departmentId && ids.has(e.departmentId));
    }
    if (v.scope === 'policy') {
      if (!v.scopeId) throw new DomainError('VALIDATION', 'Choose a leave policy');
      employees = employees.filter((e) => e.defaultLeavePolicyId === v.scopeId);
    }
    const skipped: { employeeId: string; reason: string }[] = [];
    let created = 0;
    this.ctx.db.transaction(() => {
      for (const emp of employees) {
        const jobs: { leaveTypeId: string; annual: number }[] = [];
        if (v.scope === 'policy') {
          for (const d of this.ctx.leavePolicies.details(v.scopeId!)) {
            if (v.leaveTypeId && d.leaveTypeId !== v.leaveTypeId) continue;
            jobs.push({ leaveTypeId: d.leaveTypeId, annual: d.annualAllocation });
          }
        } else {
          if (!v.leaveTypeId || !v.newLeaves) throw new DomainError('VALIDATION', 'Leave type and new leaves are required');
          jobs.push({ leaveTypeId: v.leaveTypeId, annual: v.newLeaves });
        }
        for (const j of jobs) {
          try {
            this.allocate(actor, {
              employeeId: emp.id,
              leaveTypeId: j.leaveTypeId,
              from: v.from,
              to: v.to,
              newLeaves: j.annual,
              carryForward: v.carryForward,
              prorate: v.prorate,
            });
            created++;
          } catch (e) {
            if (e instanceof DomainError) skipped.push({ employeeId: emp.id, reason: e.message });
            else throw e;
          }
        }
      }
    });
    return { created, skipped };
  }

  // ---------- Balances ----------
  balanceOf(actor: Actor, employeeId: string, leaveTypeId: string): number {
    const emp = this.ctx.employees.byId(employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'leave_ledger', 'read', { targetEmployee: emp });
    return this.ctx.ledger.balance(employeeId, leaveTypeId);
  }

  balanceSummary(actor: Actor, employeeId: string) {
    const emp = this.ctx.employees.byId(employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'leave_ledger', 'read', { targetEmployee: emp });
    return this.ctx.leaveTypes.all().map((t) => ({ leaveTypeId: t.id, leaveType: t.name, balance: this.ctx.ledger.balance(employeeId, t.id) }));
  }

  // ---------- Applications ----------

  /** Draft: computes total leave days; no ledger effect. Throws on invalid day ranges. */
  createDraft(actor: Actor, raw: unknown): string {
    const v = LeaveApplicationInput.parse(raw);
    const emp = this.ctx.employees.byId(v.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'leave_application', 'create', { targetEmployee: emp });
    const lt = this.ctx.leaveTypes.byId(v.leaveTypeId);
    if (!lt) throw new DomainError('NOT_FOUND', 'Leave type not found');
    const days = countLeaveDays({
      from: v.from,
      to: v.to,
      halfDay: v.halfDay,
      halfDayDate: v.halfDayDate ?? null,
      includeHolidays: lt.includeHolidays,
      calendar: this.people.calendarFor(emp.holidayListId),
      halfDayAllowed: lt.isHalfDayAllowed,
    });
    return this.ctx.db.transaction(() => {
      const id = this.ctx.applications.insert({
        employeeId: emp.id,
        leaveTypeId: lt.id,
        fromDate: v.from,
        toDate: v.to,
        halfDay: v.halfDay,
        halfDayDate: v.halfDay ? v.halfDayDate ?? null : null,
        totalLeaveDays: days,
        reason: v.reason,
        leaveApproverUserId: emp.leaveApproverUserId,
        status: 'open',
        postingDate: this.ctx.today(),
        docstatus: 0,
      });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'leave_application', entityId: id, after: { ...v, totalLeaveDays: days } });
      return id;
    });
  }

  /** Validates every rule; returns all violations (empty = valid). */
  validateSubmit(appId: string): RuleViolation[] {
    const app = this.ctx.applications.byId(appId);
    if (!app) throw new DomainError('NOT_FOUND', 'Leave application not found');
    const emp = this.ctx.employees.byId(app.employeeId)!;
    const lt = this.ctx.leaveTypes.byId(app.leaveTypeId)!;
    const period = this.ctx.leavePeriods.covering(app.fromDate, app.toDate);
    const block = this.blockedDatesFor(emp.departmentId);
    const blockList = block.listId ? this.ctx.blockLists.byId(block.listId) : undefined;
    const allowed = blockList ? this.ctx.blockLists.allowedUsers(blockList.id) : [];
    const applicantUser = emp.userId;
    const presentDates = new Set(
      this.ctx.attendance.activeBetween([emp.id], app.fromDate, app.toDate).filter((a) => a.status === 'present' || a.status === 'half_day' || a.status === 'work_from_home').map((a) => a.attendanceDate),
    );
    const ctx: LeaveValidationContext = {
      employee: { status: emp.status as EmployeeStatus, joiningDate: emp.dateOfJoining, relievingDate: emp.relievingDate, userId: applicantUser },
      approverUserId: emp.leaveApproverUserId,
      applicantUserId: applicantUser,
      leaveType: { maxContinuousDays: lt.maxContinuousDays, allowNegativeBalance: lt.allowNegativeBalance, applicableAfterDays: lt.applicableAfterDays, allowOverApplication: lt.allowOverApplication },
      from: app.fromDate,
      to: app.toDate,
      requestedDays: app.totalLeaveDays,
      balance: this.ctx.ledger.balance(emp.id, lt.id),
      existing: this.ctx.applications.activeFor(emp.id).filter((x) => x.id !== appId).map((x) => ({ from: x.fromDate, to: x.toDate, status: x.status === 'approved' ? 'approved' : 'open' })),
      presentDates,
      blockedDates: block.dates,
      blockOverrideAllowed: applicantUser !== null && allowed.includes(applicantUser),
      leavePeriod: period ? { from: period.fromDate, to: period.toDate } : null,
      postingDate: this.ctx.today(),
    };
    const violations = validateLeaveApplication(ctx);
    const settings = loadHrSettings(this.ctx);
    if (settings.leaveApproverMandatory && !emp.leaveApproverUserId) {
      violations.push({ code: 'VALIDATION', message: 'A leave approver is required (HR Settings)' } as RuleViolation);
    }
    return violations;
  }

  /** Blocked dates for a department (from its block list) and the list id. */
  private blockedDatesFor(departmentId: string | null): { dates: Set<IsoDate>; listId: string | null } {
    const dept = departmentId ? this.ctx.masters.department(departmentId) : undefined;
    if (!dept?.leaveBlockListId) return { dates: new Set(), listId: null };
    const dates = new Set<IsoDate>();
    for (const r of this.ctx.blockLists.dates(dept.leaveBlockListId)) {
      for (const d of enumerateDates(r.fromDate, r.toDate)) dates.add(d);
    }
    return { dates, listId: dept.leaveBlockListId };
  }

  /** Submit: validates, debits the ledger (reserves balance), status Open, notifies the approver. */
  submit(actor: Actor, appId: string): SubmitResult {
    const app = this.ctx.applications.byId(appId);
    if (!app) throw new DomainError('NOT_FOUND', 'Leave application not found');
    if (app.docstatus !== 0) throw new DomainError('INVALID_STATUS_TRANSITION', 'Only drafts can be submitted');
    const emp = this.ctx.employees.byId(app.employeeId)!;
    this.ctx.authorize(actor, 'leave_application', 'submit', { targetEmployee: emp });
    return this.ctx.db.transaction(() => {
      const violations = this.validateSubmit(appId);
      if (violations.length) {
        throw new DomainError(violations[0]!.code, violations[0]!.message, { violations });
      }
      const balanceBefore = this.ctx.ledger.balance(emp.id, app.leaveTypeId);
      this.ctx.applications.update(appId, { docstatus: 1, status: 'open', balanceBefore, postingDate: this.ctx.today() });
      this.ctx.ledger.append([{ employeeId: emp.id, leaveTypeId: app.leaveTypeId, transactionType: 'application', leaves: -app.totalLeaveDays, fromDate: app.fromDate, toDate: app.toDate, expiresOn: null, referenceType: 'leave_application', referenceId: appId }]);
      if (emp.leaveApproverUserId) {
        this.ctx.notify([emp.leaveApproverUserId], { title: 'Leave application submitted', message: `${emp.firstName} ${emp.lastName}: ${app.totalLeaveDays} day(s) from ${app.fromDate} to ${app.toDate}`, kind: 'leave_submitted', link: `leave_application:${appId}` });
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'submit', entity: 'leave_application', entityId: appId, before: { docstatus: 0 }, after: { docstatus: 1, status: 'open' } });
      return { id: appId, totalLeaveDays: app.totalLeaveDays };
    });
  }

  /** Approve or reject an Open application. Only the designated approver or HR Manager may decide. */
  decide(actor: Actor, appId: string, decision: 'approve' | 'reject', note?: string | null): void {
    const app = this.ctx.applications.byId(appId);
    if (!app) throw new DomainError('NOT_FOUND', 'Leave application not found');
    if (app.docstatus !== 1 || app.status !== 'open') throw new DomainError('INVALID_STATUS_TRANSITION', `Application is ${app.status}, not open`);
    const emp = this.ctx.employees.byId(app.employeeId)!;
    if (emp.userId === actor.userId) throw new DomainError('SELF_APPROVAL', 'You cannot approve or reject your own leave');
    const isApprover = app.leaveApproverUserId === actor.userId;
    const isHr = actor.roles.includes('hr_manager') || actor.roles.includes('system_admin');
    if (!isApprover && !isHr) throw new DomainError('NOT_PERMITTED', 'Only the leave approver or an HR Manager can decide this application');

    this.ctx.db.transaction(() => {
      if (decision === 'reject') {
        this.ctx.applications.update(appId, { status: 'rejected', decisionNote: note ?? null, decidedAt: nowIso() });
        this.ctx.ledger.append([{ employeeId: emp.id, leaveTypeId: app.leaveTypeId, transactionType: 'reversal', leaves: app.totalLeaveDays, fromDate: app.fromDate, toDate: app.toDate, expiresOn: null, referenceType: 'leave_application', referenceId: appId }]);
      } else {
        const lt = this.ctx.leaveTypes.byId(app.leaveTypeId)!;
        const dates = leaveDates({
          from: app.fromDate,
          to: app.toDate,
          halfDay: app.halfDay,
          halfDayDate: app.halfDayDate,
          includeHolidays: lt.includeHolidays,
          calendar: this.people.calendarFor(emp.holidayListId),
          halfDayAllowed: lt.isHalfDayAllowed,
        });
        for (const d of dates) {
          if (!canRecordAttendanceOn({ status: emp.status as EmployeeStatus, joiningDate: emp.dateOfJoining, relievingDate: emp.relievingDate }, d)) continue;
          const existing = this.ctx.attendance.activeOn(emp.id, d);
          if (existing && existing.source !== 'auto_absent') {
            throw new DomainError('PRESENT_ATTENDANCE_CONFLICT', `Attendance already recorded (${existing.status}) on ${d}`);
          }
          if (existing) this.ctx.attendance.cancel(existing.id);
          const status = app.halfDay && d === app.halfDayDate ? 'half_day' : 'on_leave';
          this.ctx.attendance.insert({
            employeeId: emp.id,
            attendanceDate: d,
            status,
            leaveTypeId: lt.id,
            leaveApplicationId: appId,
            workingHours: 0,
            source: 'leave',
            docstatus: 1,
          });
        }
        this.ctx.applications.update(appId, { status: 'approved', decisionNote: note ?? null, decidedAt: nowIso() });
      }
      if (emp.userId) {
        this.ctx.notify([emp.userId], { title: `Leave ${decision === 'approve' ? 'approved' : 'rejected'}`, message: `${app.fromDate} to ${app.toDate}${note ? `: ${note}` : ''}`, kind: 'leave_decision', link: `leave_application:${appId}` });
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'decision', entity: 'leave_application', entityId: appId, before: { status: 'open' }, after: { status: decision === 'approve' ? 'approved' : 'rejected' } });
    });
  }

  /**
   * Cancel: reverses the ledger (if still reserved) and removes linked attendance.
   * Rejected or already-cancelled applications cannot be cancelled again.
   */
  cancel(actor: Actor, appId: string): void {
    const app = this.ctx.applications.byId(appId);
    if (!app) throw new DomainError('NOT_FOUND', 'Leave application not found');
    if (app.docstatus === 2) throw new DomainError('INVALID_STATUS_TRANSITION', 'Already cancelled');
    const emp = this.ctx.employees.byId(app.employeeId)!;
    this.ctx.authorize(actor, 'leave_application', 'cancel', { targetEmployee: emp });
    this.ctx.db.transaction(() => {
      if (app.docstatus === 1 && (app.status === 'open' || app.status === 'approved')) {
        this.ctx.ledger.append([{ employeeId: emp.id, leaveTypeId: app.leaveTypeId, transactionType: 'reversal', leaves: app.totalLeaveDays, fromDate: app.fromDate, toDate: app.toDate, expiresOn: null, referenceType: 'leave_application', referenceId: appId }]);
      }
      this.ctx.attendance.cancelForLeave(appId);
      this.ctx.applications.update(appId, { docstatus: 2, status: 'cancelled' });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'cancel', entity: 'leave_application', entityId: appId, before: { status: app.status, docstatus: app.docstatus }, after: { status: 'cancelled', docstatus: 2 } });
    });
  }

  // ---------- Block lists ----------
  createBlockList(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'leave_block_list', 'create');
    const v = LeaveBlockListInput.parse(raw);
    for (const d of v.dates) if (compareDates(d.from, d.to) > 0) throw new DomainError('INVALID_RANGE', 'Block range is reversed');
    return this.ctx.db.transaction(() => {
      try {
        const id = this.ctx.blockLists.insert({ name: v.name, dates: v.dates.map((d) => ({ from: d.from, to: d.to, reason: d.reason })), allowedUserIds: v.allowedUserIds });
        this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'leave_block_list', entityId: id, after: v });
        return id;
      } catch (e) {
        if (String(e).includes('UNIQUE')) throw new DomainError('CONFLICT', `Block list "${v.name}" already exists`);
        throw e;
      }
    });
  }

  assignBlockList(actor: Actor, departmentId: string, blockListId: string | null): void {
    this.ctx.authorize(actor, 'department', 'write');
    if (!this.ctx.masters.department(departmentId)) throw new DomainError('NOT_FOUND', 'Department not found');
    if (blockListId && !this.ctx.blockLists.byId(blockListId)) throw new DomainError('NOT_FOUND', 'Block list not found');
    this.ctx.db.transaction(() => {
      this.ctx.masters.updateDepartment(departmentId, { leaveBlockListId: blockListId });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'update', entity: 'department', entityId: departmentId, after: { leaveBlockListId: blockListId } });
    });
  }

  // ---------- Compensatory ----------
  requestCompensatory(actor: Actor, raw: unknown): string {
    const v = CompensatoryInput.parse(raw);
    const emp = this.ctx.employees.byId(v.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'compensatory_request', 'create', { targetEmployee: emp });
    if (!this.ctx.leaveTypes.compensatory()) throw new DomainError('VALIDATION', 'No compensatory leave type is configured');
    const id = this.ctx.compensatory.insert({
      employeeId: emp.id,
      workedOnDate: v.workedOnDate,
      leaveDays: v.leaveDays,
      reason: v.reason,
      leaveApproverUserId: emp.leaveApproverUserId,
      status: 'open',
      docstatus: 1,
    });
    if (emp.leaveApproverUserId) this.ctx.notify([emp.leaveApproverUserId], { title: 'Compensatory leave request', message: `${emp.firstName} ${emp.lastName} worked on ${v.workedOnDate}`, kind: 'compensatory_request', link: `compensatory:${id}` });
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'submit', entity: 'compensatory_request', entityId: id, after: v });
    return id;
  }

  /** Approve: creates a compensatory allocation (valid 90 days from the worked date) with its ledger credit. */
  decideCompensatory(actor: Actor, id: string, decision: 'approve' | 'reject'): void {
    const req = this.ctx.compensatory.byId(id);
    if (!req) throw new DomainError('NOT_FOUND', 'Compensatory request not found');
    if (req.status !== 'open') throw new DomainError('INVALID_STATUS_TRANSITION', `Request is ${req.status}`);
    const emp = this.ctx.employees.byId(req.employeeId)!;
    if (emp.userId === actor.userId) throw new DomainError('SELF_APPROVAL', 'You cannot decide your own request');
    if (req.leaveApproverUserId !== actor.userId && !actor.roles.includes('hr_manager') && !actor.roles.includes('system_admin')) {
      throw new DomainError('NOT_PERMITTED', 'Only the approver or HR Manager can decide');
    }
    this.ctx.db.transaction(() => {
      if (decision === 'reject') {
        this.ctx.compensatory.update(id, { status: 'rejected', decidedAt: nowIso() });
      } else {
        const lt = this.ctx.leaveTypes.compensatory()!;
        const allocationId = this.allocateChecked(actor, {
          employeeId: emp.id,
          leaveTypeId: lt.id,
          from: req.workedOnDate,
          to: addDays(req.workedOnDate, 90),
          newLeaves: req.leaveDays,
          carryForward: false,
          prorate: false,
        });
        this.ctx.compensatory.update(id, { status: 'approved', allocationId, decidedAt: nowIso() });
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'decision', entity: 'compensatory_request', entityId: id, after: { status: decision } });
    });
  }

  // ---------- Scheduled: expiry & reminders ----------

  /** Posts expiry entries for carry-forward batches whose date has passed (idempotent). */
  runExpiryJob(asOf: IsoDate): { postings: number } {
    const all = this.ctx.ledger.all();
    const groups = new Map<string, LedgerEntry[]>();
    for (const e of all) {
      const key = `${e.employeeId}|${e.leaveTypeId}`;
      const list = groups.get(key) ?? [];
      list.push(e);
      groups.set(key, list);
    }
    let postings = 0;
    this.ctx.db.transaction(() => {
      for (const entries of groups.values()) {
        const plan = planExpiries(entries, asOf);
        for (const p of plan) {
          this.ctx.ledger.append([{ employeeId: p.employeeId, leaveTypeId: p.leaveTypeId, transactionType: 'expiry', leaves: p.leaves, fromDate: p.fromDate, toDate: null, expiresOn: p.expiresOn, referenceType: 'leave_ledger_entry', referenceId: p.referenceId }]);
          postings++;
        }
      }
    });
    return { postings };
  }

  /** Notifies employees whose carry-forward credit expires within `days` days. */
  expiryReminders(asOf: IsoDate, days = 14): number {
    const horizon = addDays(asOf, days);
    let n = 0;
    const rows = this.ctx.ledger.all().filter((e) => e.transactionType === 'carry_forward' && e.expiresOn && e.expiresOn >= asOf && e.expiresOn <= horizon);
    for (const r of rows) {
      const emp = this.ctx.employees.byId(r.employeeId);
      if (emp?.userId) {
        this.ctx.notify([emp.userId], { title: 'Leave balance expiring', message: `${r.leaves} carried-forward day(s) expire on ${r.expiresOn}`, kind: 'leave_expiry', link: null });
        n++;
      }
    }
    return n;
  }

  // ---------- Listing helpers ----------
  listLeaveTypes() {
    return this.ctx.leaveTypes.all();
  }

  listPeriods() {
    return this.ctx.leavePeriods.all();
  }

  listPolicies() {
    return this.ctx.leavePolicies.all().map((p) => ({ ...p, details: this.ctx.leavePolicies.details(p.id) }));
  }

  listBlockLists() {
    return this.ctx.blockLists.all().map((b) => ({ ...b, dates: this.ctx.blockLists.dates(b.id), allowedUserIds: this.ctx.blockLists.allowedUsers(b.id) }));
  }

  /** Approvals inbox for the actor: open applications where the actor is the approver (or all for HR Manager). */
  approvalsInbox(actor: Actor) {
    const rows = actor.roles.includes('hr_manager')
      ? this.ctx.db.select().from(s.leaveApplications).where(and(eq(s.leaveApplications.status, 'open'), eq(s.leaveApplications.docstatus, 1))).all()
      : this.ctx.applications.openFor(actor.userId);
    return rows;
  }
}
