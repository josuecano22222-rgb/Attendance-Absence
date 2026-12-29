/**
 * Attendance rules: classify a day from check-ins and flag late entry / early exit.
 * Pure: the caller converts instants to local minutes-of-day before calling.
 */
export type AttendanceStatus = 'present' | 'absent' | 'on_leave' | 'half_day' | 'work_from_home';

export interface WorkSchedule {
  /** Local start/end of the standard day, minutes since midnight. */
  startMinutes: number;
  endMinutes: number;
  standardHours: number;
  /** Working hours >= this value = Present. */
  fullDayMinHours: number;
  /** Working hours >= this value (but below full day) = Half Day. Below = Absent. */
  halfDayMinHours: number;
  graceMinutesLate: number;
  graceMinutesEarly: number;
}

export interface CheckinDay {
  /** Local minutes-since-midnight of the first IN punch of the day. */
  firstInMinutes: number | null;
  /** Local minutes-since-midnight of the last OUT punch of the day. */
  lastOutMinutes: number | null;
}

export interface DayClassification {
  status: 'present' | 'half_day' | 'absent';
  workingHours: number;
  lateEntry: boolean;
  earlyExit: boolean;
}

export const DEFAULT_SCHEDULE: WorkSchedule = {
  startMinutes: 9 * 60,
  endMinutes: 17 * 60,
  standardHours: 8,
  fullDayMinHours: 8,
  halfDayMinHours: 4,
  graceMinutesLate: 10,
  graceMinutesEarly: 10,
};

/** Working hours = last OUT - first IN (no breaks deducted; schedule can set a fixed break). */
export function classifyDay(checkins: CheckinDay, schedule: WorkSchedule): DayClassification {
  const { firstInMinutes, lastOutMinutes } = checkins;
  if (firstInMinutes === null || lastOutMinutes === null || lastOutMinutes <= firstInMinutes) {
    // Missing punch or invalid order: cannot compute hours; treat as absent for auto-attendance.
    return {
      status: 'absent',
      workingHours: 0,
      lateEntry: firstInMinutes !== null && firstInMinutes > schedule.startMinutes + schedule.graceMinutesLate,
      earlyExit: false,
    };
  }

  const workingHours = Math.round(((lastOutMinutes - firstInMinutes) / 60) * 100) / 100;
  let status: DayClassification['status'];
  if (workingHours >= schedule.fullDayMinHours) status = 'present';
  else if (workingHours >= schedule.halfDayMinHours) status = 'half_day';
  else status = 'absent';

  return {
    status,
    workingHours,
    lateEntry: firstInMinutes > schedule.startMinutes + schedule.graceMinutesLate,
    earlyExit: lastOutMinutes < schedule.endMinutes - schedule.graceMinutesEarly,
  };
}

/** Attendance status codes used in the monthly sheet. */
export const SHEET_CODE: Record<AttendanceStatus, string> = {
  present: 'P',
  absent: 'A',
  on_leave: 'L',
  half_day: 'HD',
  work_from_home: 'WFH',
};
