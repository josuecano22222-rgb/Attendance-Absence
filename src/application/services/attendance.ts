/** Check-ins, manual and bulk attendance, attendance requests, and the end-of-day attendance job. */
import { type AppContext, type Actor, localDate, localMinutes } from '../context';
import { DomainError } from '../../domain/errors';
import { canRecordAttendanceOn, type EmployeeStatus } from '../../domain/employee';
import { classifyDay } from '../../domain/attendance/rules';
import { isWorkingDay } from '../../domain/calendar';
import { compareDates, enumerateDates, type IsoDate } from '../../domain/dates';
import { AttendanceInput, BulkAttendanceInput, AttendanceRequestInput, CheckinInput } from '../../shared/schemas';
import { loadHrSettings, scheduleFrom } from '../hr-settings';
import { PeopleService } from './people';
import * as s from '../../infrastructure/db/schema';
import { eq, and, ne, lte, gte } from 'drizzle-orm';

export interface JobSummary {
  date: IsoDate;
  present: number;
  halfDay: number;
  absent: number;
  skipped: number;
  alerts: number;
}

export class AttendanceService {
  private readonly people: PeopleService;

  constructor(private readonly ctx: AppContext) {
    this.people = new PeopleService(ctx);
  }

  /** Records a punch. The attendance date is derived server-side from the instant and the configured timezone. */
  checkin(actor: Actor, raw: unknown): { attendanceDate: IsoDate } {
    const input = CheckinInput.parse(raw);
    const emp = this.ctx.employees.byId(input.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'checkin', 'create', { targetEmployee: emp });
    const instant = new Date(input.timestampUtc);
    const date = localDate(instant, this.ctx.timezone());
    if (!canRecordAttendanceOn({ status: emp.status as EmployeeStatus, joiningDate: emp.dateOfJoining, relievingDate: emp.relievingDate }, date)) {
      throw new DomainError('BEFORE_JOINING', `Check-in is not allowed on ${date} (outside employment dates)`);
    }
    return this.ctx.db.transaction(() => {
      this.ctx.attendance.insertCheckin({
        employeeId: emp.id,
        timestampUtc: instant.toISOString(),
        attendanceDate: date,
        logType: input.logType,
        source: input.source,
        notes: input.notes ?? null,
      });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'checkin', entityId: emp.id, after: { logType: input.logType, date } });
      return { attendanceDate: date };
    });
  }

  /** Manual single-employee attendance. Duplicate active rows for a date are rejected. */
  markAttendance(actor: Actor, raw: unknown): string {
    const input = AttendanceInput.parse(raw);
    const emp = this.ctx.employees.byId(input.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'attendance', 'create', { targetEmployee: emp });
    if (input.status === 'on_leave') throw new DomainError('VALIDATION', 'On Leave is set by approving a leave application');
    return this.ctx.db.transaction(() => this.insertRow(actor, emp.id, input.date, input.status, {
      workingHours: input.workingHours,
      absenceReason: input.absenceReason ?? null,
      source: 'manual',
    }));
  }

  /** Bulk marking: all-or-nothing per employee. Employees already marked are skipped and reported. */
  bulkMark(actor: Actor, raw: unknown): { created: number; skipped: { employeeId: string; reason: string }[] } {
    const input = BulkAttendanceInput.parse(raw);
    this.ctx.authorize(actor, 'attendance', 'create');
    const skipped: { employeeId: string; reason: string }[] = [];
    let created = 0;
    this.ctx.db.transaction(() => {
      for (const employeeId of input.employeeIds) {
        const emp = this.ctx.employees.byId(employeeId);
        if (!emp) {
          skipped.push({ employeeId, reason: 'Employee not found' });
          continue;
        }
        try {
          this.insertRow(actor, emp.id, input.date, input.status, { workingHours: 0, absenceReason: input.absenceReason ?? null, source: 'manual' });
          created++;
        } catch (e) {
          if (e instanceof DomainError) skipped.push({ employeeId, reason: e.message });
          else throw e;
        }
      }
    });
    return { created, skipped };
  }

  /** Inserts one attendance row after the shared rules; used by manual, bulk, and requests. */
  private insertRow(
    actor: Actor,
    employeeId: string,
    date: IsoDate,
    status: 'present' | 'absent' | 'half_day' | 'work_from_home' | 'on_leave',
    opts: { workingHours: number; absenceReason: string | null; source: 'manual' | 'request' | 'auto_checkin' | 'auto_absent' | 'leave'; leaveTypeId?: string | null; leaveApplicationId?: string | null; lateEntry?: boolean; earlyExit?: boolean },
  ): string {
    const emp = this.ctx.employees.byId(employeeId)!;
    if (!canRecordAttendanceOn({ status: emp.status as EmployeeStatus, joiningDate: emp.dateOfJoining, relievingDate: emp.relievingDate }, date)) {
      throw new DomainError('BEFORE_JOINING', `Attendance cannot be recorded on ${date} for this employee (employment dates)`);
    }
    const existing = this.ctx.attendance.activeOn(employeeId, date);
    if (existing) throw new DomainError('DUPLICATE_ATTENDANCE', `Attendance already marked (${existing.status}) on ${date}`);
    const id = this.ctx.attendance.insert({
      employeeId,
      attendanceDate: date,
      status,
      workingHours: opts.workingHours,
      absenceReason: status === 'absent' ? opts.absenceReason : null,
      source: opts.source,
      leaveTypeId: opts.leaveTypeId ?? null,
      leaveApplicationId: opts.leaveApplicationId ?? null,
      lateEntry: opts.lateEntry ?? false,
      earlyExit: opts.earlyExit ?? false,
      docstatus: 1,
    });
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'attendance', entityId: id, after: { employeeId, date, status, source: opts.source } });
    return id;
  }

  cancelAttendance(actor: Actor, id: string): void {
    const row = this.ctx.db.select().from(s.attendance).where(eq(s.attendance.id, id)).get();
    if (!row) throw new DomainError('NOT_FOUND', 'Attendance not found');
    if (row.leaveApplicationId) throw new DomainError('VALIDATION', 'Cancel the leave application instead; it reverses its attendance');
    const emp = this.ctx.employees.byId(row.employeeId);
    this.ctx.authorize(actor, 'attendance', 'write', { targetEmployee: emp });
    this.ctx.db.transaction(() => {
      this.ctx.attendance.cancel(id);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'cancel', entity: 'attendance', entityId: id, before: { status: row.status, date: row.attendanceDate } });
    });
  }

  // ---------- Attendance requests ----------
  createRequest(actor: Actor, raw: unknown): string {
    const input = AttendanceRequestInput.parse(raw);
    const emp = this.ctx.employees.byId(input.employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'attendance_request', 'create', { targetEmployee: emp });
    const approver = emp.leaveApproverUserId ?? null;
    return this.ctx.db.transaction(() => {
      const id = this.ctx.attendanceRequests.insert({
        employeeId: emp.id,
        fromDate: input.from,
        toDate: input.to,
        reason: input.reason,
        explanation: input.explanation,
        approverUserId: approver,
        status: 'open',
        docstatus: 1,
      });
      if (approver) this.ctx.notify([approver], { title: 'Attendance request', message: `${emp.firstName} ${emp.lastName} requested attendance (${input.reason}) ${input.from} to ${input.to}`, kind: 'attendance_request', link: `attendance_request:${id}` });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'submit', entity: 'attendance_request', entityId: id, after: { status: 'open' } });
      return id;
    });
  }

  decideRequest(actor: Actor, id: string, decision: 'approve' | 'reject', note?: string | null): void {
    const req = this.ctx.attendanceRequests.byId(id);
    if (!req) throw new DomainError('NOT_FOUND', 'Attendance request not found');
    if (req.status !== 'open') throw new DomainError('INVALID_STATUS_TRANSITION', `Request is already ${req.status}`);
    const emp = this.ctx.employees.byId(req.employeeId);
    const isApprover = req.approverUserId === actor.userId;
    if (!isApprover) this.ctx.authorize(actor, 'attendance_request', 'submit', { targetEmployee: emp });
    if (emp && emp.userId === actor.userId) throw new DomainError('SELF_APPROVAL', 'You cannot approve your own request');
    this.ctx.db.transaction(() => {
      if (decision === 'approve' && emp) {
        const cal = this.people.calendarFor(emp.holidayListId);
        for (const d of enumerateDates(req.fromDate, req.toDate)) {
          if (!isWorkingDay(d, cal)) continue;
          if (this.ctx.attendance.activeOn(emp.id, d)?.status === 'on_leave') continue; // leave takes precedence
          const status = req.reason === 'work_from_home' ? 'work_from_home' : 'present';
          this.ctx.attendance.deleteAutoAbsent(emp.id, d);
          if (this.ctx.attendance.activeOn(emp.id, d)) continue; // already marked by HR
          this.insertRow(actor, emp.id, d, status, { workingHours: 0, absenceReason: null, source: 'request' });
        }
      }
      this.ctx.attendanceRequests.update(id, { status: decision === 'approve' ? 'approved' : 'rejected', decisionNote: note ?? null, decidedAt: this.ctx.now().toISOString() });
      if (emp?.userId) this.ctx.notify([emp.userId], { title: `Attendance request ${decision === 'approve' ? 'approved' : 'rejected'}`, message: note ?? '', kind: 'attendance_decision', link: `attendance_request:${id}` });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'decision', entity: 'attendance_request', entityId: id, before: { status: 'open' }, after: { status: decision } });
    });
  }

  // ---------- End-of-day job ----------

  /**
   * Idempotent per date. For each active employee on a working day with no active attendance row:
   *  - check-ins present: classify from first IN / last OUT (Present / Half Day / Absent)
   *  - no check-ins: mark Absent (source auto_absent)
   * Employees on approved leave already have rows and are skipped. Raises consecutive-absence alerts.
   */
  runDailyJob(date: IsoDate): JobSummary {
    const settings = loadHrSettings(this.ctx);
    const schedule = scheduleFrom(settings);
    const tz = this.ctx.timezone();
    const summary: JobSummary = { date, present: 0, halfDay: 0, absent: 0, skipped: 0, alerts: 0 };
    const employees = this.ctx.employees.allActive();
    const absentToday: string[] = [];

    this.ctx.db.transaction(() => {
      for (const emp of employees) {
        if (!canRecordAttendanceOn({ status: emp.status as EmployeeStatus, joiningDate: emp.dateOfJoining, relievingDate: emp.relievingDate }, date)) {
          summary.skipped++;
          continue;
        }
        const cal = this.people.calendarFor(emp.holidayListId);
        if (!isWorkingDay(date, cal)) {
          summary.skipped++;
          continue;
        }
        if (this.ctx.attendance.activeOn(emp.id, date)) {
          summary.skipped++;
          continue;
        }
        const punches = this.ctx.attendance.checkinsOn(emp.id, date);
        if (punches.length > 0) {
          const ins = punches.filter((p) => p.logType === 'IN');
          const outs = punches.filter((p) => p.logType === 'OUT');
          const first = ins[0] ? localMinutes(new Date(ins[0].timestampUtc), tz) : null;
          const last = outs.length ? localMinutes(new Date(outs[outs.length - 1]!.timestampUtc), tz) : null;
          const c = classifyDay({ firstInMinutes: first, lastOutMinutes: last }, schedule);
          this.ctx.attendance.insert({
            employeeId: emp.id,
            attendanceDate: date,
            status: c.status === 'present' ? 'present' : c.status === 'half_day' ? 'half_day' : 'absent',
            workingHours: c.workingHours,
            lateEntry: c.lateEntry,
            earlyExit: c.earlyExit,
            absenceReason: null,
            source: 'auto_checkin',
            docstatus: 1,
          });
          if (c.status === 'present') summary.present++;
          else if (c.status === 'half_day') summary.halfDay++;
          else {
            summary.absent++;
            absentToday.push(emp.id);
          }
        } else {
          this.ctx.attendance.insert({ employeeId: emp.id, attendanceDate: date, status: 'absent', workingHours: 0, absenceReason: null, source: 'auto_absent', docstatus: 1 });
          summary.absent++;
          absentToday.push(emp.id);
        }
      }

      summary.alerts = this.absenceAlerts(absentToday, settings.absenceAlertThreshold);
      this.ctx.audit.record({ userId: null, username: 'system', action: 'create', entity: 'attendance_job', entityId: date, after: summary });
    });
    return summary;
  }

  /** Notifies HR when an employee reaches the consecutive-absence threshold. */
  private absenceAlerts(employeeIds: string[], threshold: number): number {
    const hr = this.ctx.users.usersWithRoles(['hr_user', 'hr_manager']).map((u) => u.id);
    let alerts = 0;
    for (const id of employeeIds) {
      const recent = this.ctx.attendance.recentStatuses(id, 60);
      let streak = 0;
      for (const r of recent) {
        if (r.status === 'absent') streak++;
        else break;
      }
      if (streak >= threshold && hr.length) {
        const emp = this.ctx.employees.byId(id)!;
        this.ctx.notify(hr, { title: 'Absence alert', message: `${emp.firstName} ${emp.lastName} has ${streak} consecutive absences`, kind: 'absence_alert', link: `employee:${id}` });
        alerts++;
      }
    }
    return alerts;
  }

  /** Helper for tests and the UI: dates in range that are working days for an employee. */
  workingDates(employeeId: string, from: IsoDate, to: IsoDate): IsoDate[] {
    const emp = this.ctx.employees.byId(employeeId);
    if (!emp) return [];
    const cal = this.people.calendarFor(emp.holidayListId);
    return enumerateDates(from, to).filter((d) => isWorkingDay(d, cal) && compareDates(d, emp.dateOfJoining) >= 0);
  }

  /** Attendance rows of an employee in a range (active only). */
  listForEmployee(actor: Actor, employeeId: string, from: IsoDate, to: IsoDate) {
    const emp = this.ctx.employees.byId(employeeId);
    if (!emp) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'attendance', 'read', { targetEmployee: emp });
    return this.ctx.db
      .select()
      .from(s.attendance)
      .where(and(eq(s.attendance.employeeId, employeeId), ne(s.attendance.docstatus, 2), gte(s.attendance.attendanceDate, from), lte(s.attendance.attendanceDate, to)))
      .all();
  }
}
