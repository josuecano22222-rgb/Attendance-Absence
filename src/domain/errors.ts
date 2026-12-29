/** Typed domain error. Every business-rule violation carries a stable code. */
export type DomainErrorCode =
  | 'INVALID_DATE'
  | 'INVALID_RANGE'
  | 'HALF_DAY_NOT_ALLOWED'
  | 'HALF_DAY_DATE_OUT_OF_RANGE'
  | 'ZERO_LEAVE_DAYS'
  | 'EMPLOYEE_INACTIVE'
  | 'BEFORE_JOINING'
  | 'AFTER_RELIEVING'
  | 'APPLICABLE_AFTER'
  | 'OVERLAP'
  | 'PRESENT_ATTENDANCE_CONFLICT'
  | 'INSUFFICIENT_BALANCE'
  | 'MAX_CONTINUOUS_EXCEEDED'
  | 'BLOCKED_DATE'
  | 'OUTSIDE_LEAVE_PERIOD'
  | 'SELF_APPROVAL'
  | 'INVALID_STATUS_TRANSITION'
  | 'RELIEVING_DATE_REQUIRED'
  | 'HAS_ACTIVE_REPORTS'
  | 'NOT_PERMITTED'
  | 'DUPLICATE_ATTENDANCE'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'AUTH_FAILED'
  | 'AUTH_LOCKED';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}

/** A list of rule violations collected in one pass (used for validation reports). */
export interface RuleViolation {
  code: DomainErrorCode;
  message: string;
}
