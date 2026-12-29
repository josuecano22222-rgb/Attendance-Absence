/** Working-day rules. Weekly offs and holidays are DATA supplied by the caller. */
import { type IsoDate, weekdayOf } from './dates';

export interface WorkCalendar {
  /** Weekdays that are weekly offs, e.g. [0, 6] for Sunday + Saturday. */
  weeklyOffs: readonly number[];
  /** Holiday dates from the employee's holiday list. */
  holidays: ReadonlySet<IsoDate>;
}

export function isWeeklyOff(date: IsoDate, cal: WorkCalendar): boolean {
  return cal.weeklyOffs.includes(weekdayOf(date));
}

export function isHoliday(date: IsoDate, cal: WorkCalendar): boolean {
  return cal.holidays.has(date);
}

/** A working day is neither a weekly off nor a holiday. */
export function isWorkingDay(date: IsoDate, cal: WorkCalendar): boolean {
  return !isWeeklyOff(date, cal) && !isHoliday(date, cal);
}
