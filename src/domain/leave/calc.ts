/**
 * Leave-day calculation.
 *
 * - Counts days from..to inclusive.
 * - Excludes weekly offs and holidays unless the leave type includes them.
 * - A half day counts 0.5 on its half-day date (only if that date is counted).
 */
import { DomainError } from '../errors';
import { type IsoDate, assertIsoDate, compareDates, enumerateDates } from '../dates';
import { type WorkCalendar, isWorkingDay } from '../calendar';

export interface LeaveDayInput {
  from: IsoDate;
  to: IsoDate;
  halfDay: boolean;
  halfDayDate?: IsoDate | null;
  includeHolidays: boolean;
  calendar: WorkCalendar;
  /** Leave type must allow half days for halfDay=true. */
  halfDayAllowed: boolean;
}

export function countLeaveDays(input: LeaveDayInput): number {
  assertIsoDate(input.from, 'from date');
  assertIsoDate(input.to, 'to date');
  if (compareDates(input.from, input.to) > 0) {
    throw new DomainError('INVALID_RANGE', 'From date must be on or before to date');
  }

  const counted = enumerateDates(input.from, input.to).filter((d) =>
    input.includeHolidays ? true : isWorkingDay(d, input.calendar),
  );
  let total = counted.length;

  if (input.halfDay) {
    if (!input.halfDayAllowed) {
      throw new DomainError('HALF_DAY_NOT_ALLOWED', 'This leave type does not allow half days');
    }
    if (!input.halfDayDate) {
      throw new DomainError('HALF_DAY_DATE_OUT_OF_RANGE', 'Half-day date is required for a half-day leave');
    }
    assertIsoDate(input.halfDayDate, 'half-day date');
    if (compareDates(input.halfDayDate, input.from) < 0 || compareDates(input.halfDayDate, input.to) > 0) {
      throw new DomainError('HALF_DAY_DATE_OUT_OF_RANGE', 'Half-day date must fall within the leave range');
    }
    if (counted.includes(input.halfDayDate)) total -= 0.5;
  }

  if (total <= 0) {
    throw new DomainError('ZERO_LEAVE_DAYS', 'The selected range contains no leave days');
  }
  return total;
}

/** The concrete dates that carry leave (used to create attendance records). */
export function leaveDates(input: LeaveDayInput): IsoDate[] {
  return enumerateDates(input.from, input.to).filter((d) =>
    input.includeHolidays ? true : isWorkingDay(d, input.calendar),
  );
}
