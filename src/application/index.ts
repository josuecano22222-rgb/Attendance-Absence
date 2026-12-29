/** Composition root: builds the application services over one database connection. */
import { AppContext, type Actor, SYSTEM_ACTOR } from './context';
import { type OpenedDatabase, runMigrations } from '../infrastructure/db/client';
import { AuthService } from './services/auth';
import { PeopleService } from './services/people';
import { AttendanceService } from './services/attendance';
import { LeaveService } from './services/leave';
import { ReportService } from './services/reports';
import { SystemService } from './services/system';
import { ImportService } from './services/imports';
import { addDays } from '../domain/dates';

export interface Application {
  ctx: AppContext;
  auth: AuthService;
  people: PeopleService;
  attendance: AttendanceService;
  leave: LeaveService;
  reports: ReportService;
  system: SystemService;
  imports: ImportService;
  runJobs(today?: string): JobRunSummary;
}

export interface JobRunSummary {
  date: string;
  attendance?: ReturnType<AttendanceService['runDailyJob']>;
  expiry?: { postings: number };
  reminders?: number;
}

export function createApplication(opened: OpenedDatabase, clock?: () => Date): Application {
  runMigrations(opened);
  const ctx = new AppContext(opened, clock);
  const app: Application = {
    ctx,
    auth: new AuthService(ctx),
    people: new PeopleService(ctx),
    attendance: new AttendanceService(ctx),
    leave: new LeaveService(ctx),
    reports: new ReportService(ctx),
    system: new SystemService(ctx),
    imports: new ImportService(ctx),
    runJobs(today?: string): JobRunSummary {
      const d = today ?? ctx.today();
      const yesterday = addDays(d, -1);
      const attendance = new AttendanceService(ctx);
      const leave = new LeaveService(ctx);
      // The previous day is finalized once; the job is idempotent so repeated runs are safe.
      const summary: JobRunSummary = { date: d };
      summary.attendance = attendance.runDailyJob(yesterday);
      summary.expiry = leave.runExpiryJob(d);
      summary.reminders = leave.expiryReminders(d);
      ctx.settings.set('lastJobRun', { date: d, at: ctx.now().toISOString() });
      return summary;
    },
  };
  return app;
}

export { SYSTEM_ACTOR };
export type { Actor };
