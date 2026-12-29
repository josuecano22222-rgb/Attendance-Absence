/** Employee lifecycle and identifiers. */
import { DomainError } from './errors';
import { type IsoDate } from './dates';

export const EMPLOYEE_STATUSES = ['active', 'inactive', 'suspended', 'left'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

const TRANSITIONS: Record<EmployeeStatus, readonly EmployeeStatus[]> = {
  active: ['inactive', 'suspended', 'left'],
  inactive: ['active', 'left'],
  suspended: ['active', 'left'],
  left: [], // terminal: keeps full history, no further changes to status
};

/** Validates a status change. Left requires a relieving date and no active reports. */
export function assertStatusTransition(
  from: EmployeeStatus,
  to: EmployeeStatus,
  ctx: { relievingDate: IsoDate | null; activeReportCount: number },
): void {
  if (from === to) return;
  if (!TRANSITIONS[from].includes(to)) {
    throw new DomainError('INVALID_STATUS_TRANSITION', `Cannot change status from ${from} to ${to}`);
  }
  if (to === 'left') {
    if (!ctx.relievingDate) {
      throw new DomainError('RELIEVING_DATE_REQUIRED', 'A relieving date is required to mark an employee as Left');
    }
    if (ctx.activeReportCount > 0) {
      throw new DomainError(
        'HAS_ACTIVE_REPORTS',
        `${ctx.activeReportCount} active employee(s) still report to this employee; reassign them first`,
      );
    }
  }
}

/** Employees with status `left` cannot receive new leave or attendance after relieving. */
export function canRecordAttendanceOn(
  e: { status: EmployeeStatus; joiningDate: IsoDate; relievingDate: IsoDate | null },
  date: IsoDate,
): boolean {
  if (e.status === 'left' && e.relievingDate && date > e.relievingDate) return false;
  if (date < e.joiningDate) return false;
  if (e.relievingDate && date > e.relievingDate) return false;
  return true;
}
