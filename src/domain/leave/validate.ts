/**
 * Leave-application validation. Collects EVERY violation so the UI can show a full
 * report, instead of stopping at the first problem.
 */
import { type DomainErrorCode, type RuleViolation } from '../errors';
import { type IsoDate, compareDates, diffDays, overlaps } from '../dates';

export interface ExistingRange {
  from: IsoDate;
  to: IsoDate;
  /** Only approved/open applications count as overlap. */
  status: 'open' | 'approved';
}

export interface LeaveTypeRules {
  maxContinuousDays: number | null;
  allowNegativeBalance: boolean;
  applicableAfterDays: number;
  allowOverApplication: boolean;
}

export interface LeaveValidationContext {
  employee: {
    status: 'active' | 'inactive' | 'suspended' | 'left';
    joiningDate: IsoDate;
    relievingDate: IsoDate | null;
    userId: string | null;
  };
  approverUserId: string | null;
  applicantUserId: string | null;
  leaveType: LeaveTypeRules;
  from: IsoDate;
  to: IsoDate;
  requestedDays: number;
  /** Ledger balance for this leave type (sum of entries). */
  balance: number;
  existing: ExistingRange[];
  /** Dates on which the employee is already marked Present. */
  presentDates: ReadonlySet<IsoDate>;
  /** Dates blocked by a leave block list that apply to this employee. */
  blockedDates: ReadonlySet<IsoDate>;
  /** True when the applicant is on the block list's allow-list. */
  blockOverrideAllowed: boolean;
  /** Dates of the leave period covering the request; null means no period covers it. */
  leavePeriod: { from: IsoDate; to: IsoDate } | null;
  /** Date of the application (posting date). */
  postingDate: IsoDate;
}

function violation(code: DomainErrorCode, message: string): RuleViolation {
  return { code, message };
}

/** Walks the inclusive range and returns the blocked dates inside it. */
function blockedWithin(from: IsoDate, to: IsoDate, blocked: ReadonlySet<IsoDate>): IsoDate[] {
  const hits: IsoDate[] = [];
  for (let d = from; compareDates(d, to) <= 0; d = nextDay(d)) {
    if (blocked.has(d)) hits.push(d);
  }
  return hits;
}

function nextDay(d: IsoDate): IsoDate {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, day + 1));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function validateLeaveApplication(ctx: LeaveValidationContext): RuleViolation[] {
  const v: RuleViolation[] = [];
  const { employee, leaveType: lt } = ctx;

  if (employee.status !== 'active') {
    v.push(violation('EMPLOYEE_INACTIVE', `Employee is ${employee.status} and cannot apply for leave`));
  }
  if (employee.relievingDate && compareDates(ctx.from, employee.relievingDate) > 0) {
    v.push(violation('AFTER_RELIEVING', 'Leave cannot start after the relieving date'));
  }
  if (compareDates(ctx.from, employee.joiningDate) < 0) {
    v.push(violation('BEFORE_JOINING', 'Leave cannot start before the joining date'));
  }

  const serviceDays = diffDays(employee.joiningDate, ctx.from);
  if (serviceDays < lt.applicableAfterDays) {
    v.push(violation('APPLICABLE_AFTER', `Leave type applies after ${lt.applicableAfterDays} days of service`));
  }

  if (ctx.leavePeriod === null || compareDates(ctx.from, ctx.leavePeriod.from) < 0 || compareDates(ctx.to, ctx.leavePeriod.to) > 0) {
    v.push(violation('OUTSIDE_LEAVE_PERIOD', 'Dates must fall within an active leave period'));
  }

  if (lt.maxContinuousDays !== null && ctx.requestedDays > lt.maxContinuousDays) {
    v.push(
      violation('MAX_CONTINUOUS_EXCEEDED', `Requested ${ctx.requestedDays} days exceeds the maximum of ${lt.maxContinuousDays} continuous days`),
    );
  }

  const overlapping = ctx.existing.filter(
    (r) => (r.status === 'open' || r.status === 'approved') && overlaps(r.from, r.to, ctx.from, ctx.to),
  );
  if (overlapping.length > 0) {
    v.push(violation('OVERLAP', `Overlaps an existing ${overlapping[0]!.status} leave (${overlapping[0]!.from} to ${overlapping[0]!.to})`));
  }

  const presentHits = [...ctx.presentDates].filter((d) => compareDates(d, ctx.from) >= 0 && compareDates(d, ctx.to) <= 0);
  if (presentHits.length > 0) {
    v.push(violation('PRESENT_ATTENDANCE_CONFLICT', `Attendance is already marked Present on ${presentHits.sort()[0]}`));
  }

  if (!lt.allowNegativeBalance && !lt.allowOverApplication && ctx.requestedDays > ctx.balance) {
    v.push(
      violation('INSUFFICIENT_BALANCE', `Requested ${ctx.requestedDays} days but the balance is ${ctx.balance}`),
    );
  }

  const blockedHits = blockedWithin(ctx.from, ctx.to, ctx.blockedDates);
  if (blockedHits.length > 0 && !ctx.blockOverrideAllowed) {
    v.push(violation('BLOCKED_DATE', `Leave is blocked on ${blockedHits[0]} by the leave block list`));
  }

  if (ctx.approverUserId !== null && ctx.approverUserId === ctx.applicantUserId) {
    v.push(violation('SELF_APPROVAL', 'You cannot be your own leave approver'));
  }

  return v;
}

/** Throws-style helper used by services: returns first violation or null. */
export function firstViolation(vs: RuleViolation[]): RuleViolation | null {
  return vs[0] ?? null;
}
