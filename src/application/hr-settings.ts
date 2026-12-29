/** Typed HR Settings (HR Settings equivalent). Stored as one JSON document in `settings`. */
import { type AppContext } from './context';
import { type Weekday } from '../domain/dates';
import { type WorkSchedule } from '../domain/attendance/rules';

export interface HrSettings {
  leaveApproverMandatory: boolean;
  defaultLeavePeriodFromMonth: number;
  workStart: string;
  workEnd: string;
  standardHours: number;
  fullDayMinHours: number;
  halfDayMinHours: number;
  graceMinutesLate: number;
  graceMinutesEarly: number;
  absenceAlertThreshold: number;
  employeeIdPrefix: string;
  weeklyOffs: Weekday[];
  notifyDesktop: boolean;
  notifyEmail: boolean;
  locale: 'en' | 'ar';
}

export const DEFAULT_HR_SETTINGS: HrSettings = {
  leaveApproverMandatory: false,
  defaultLeavePeriodFromMonth: 1,
  workStart: '09:00',
  workEnd: '17:00',
  standardHours: 8,
  fullDayMinHours: 8,
  halfDayMinHours: 4,
  graceMinutesLate: 10,
  graceMinutesEarly: 10,
  absenceAlertThreshold: 3,
  employeeIdPrefix: 'EMP',
  weeklyOffs: [0, 6],
  notifyDesktop: true,
  notifyEmail: false,
  locale: 'en',
};

export function loadHrSettings(ctx: AppContext): HrSettings {
  return { ...DEFAULT_HR_SETTINGS, ...ctx.settings.get<Partial<HrSettings>>('hrSettings', {}) };
}

export function scheduleFrom(s: HrSettings): WorkSchedule {
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    return h * 60 + m;
  };
  return {
    startMinutes: toMin(s.workStart),
    endMinutes: toMin(s.workEnd),
    standardHours: s.standardHours,
    fullDayMinHours: s.fullDayMinHours,
    halfDayMinHours: s.halfDayMinHours,
    graceMinutesLate: s.graceMinutesLate,
    graceMinutesEarly: s.graceMinutesEarly,
  };
}
