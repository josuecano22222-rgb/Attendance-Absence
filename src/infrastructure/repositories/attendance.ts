/** Attendance repositories: check-ins, attendance rows, attendance requests. */
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { type Db } from '../db/client';
import * as s from '../db/schema';
import { newId, nowIso } from './base';

export type AttendanceRow = typeof s.attendance.$inferSelect;

export class AttendanceRepo {
  constructor(private readonly db: Db) {}

  checkinsOn(employeeId: string, date: string) {
    return this.db
      .select()
      .from(s.employeeCheckins)
      .where(and(eq(s.employeeCheckins.employeeId, employeeId), eq(s.employeeCheckins.attendanceDate, date)))
      .orderBy(asc(s.employeeCheckins.timestampUtc))
      .all();
  }

  insertCheckin(row: typeof s.employeeCheckins.$inferInsert) {
    this.db.insert(s.employeeCheckins).values({ ...row, id: row.id ?? newId() }).run();
  }

  /** Active (non-cancelled) attendance row for an employee on a date. */
  activeOn(employeeId: string, date: string): AttendanceRow | undefined {
    return this.db
      .select()
      .from(s.attendance)
      .where(and(eq(s.attendance.employeeId, employeeId), eq(s.attendance.attendanceDate, date), ne(s.attendance.docstatus, 2)))
      .get();
  }

  activeBetween(employeeIds: string[], from: string, to: string): AttendanceRow[] {
    if (employeeIds.length === 0) return [];
    return this.db
      .select()
      .from(s.attendance)
      .where(
        and(
          inArray(s.attendance.employeeId, employeeIds),
          gte(s.attendance.attendanceDate, from),
          lte(s.attendance.attendanceDate, to),
          ne(s.attendance.docstatus, 2),
        ),
      )
      .all();
  }

  activeForDate(date: string): AttendanceRow[] {
    return this.db
      .select()
      .from(s.attendance)
      .where(and(eq(s.attendance.attendanceDate, date), ne(s.attendance.docstatus, 2)))
      .all();
  }

  insert(row: typeof s.attendance.$inferInsert): string {
    const id = row.id ?? newId();
    this.db.insert(s.attendance).values({ ...row, id }).run();
    return id;
  }

  cancel(id: string) {
    this.db.update(s.attendance).set({ docstatus: 2, updatedAt: nowIso() }).where(eq(s.attendance.id, id)).run();
  }

  /** Cancels all active attendance rows created by a leave application. */
  cancelForLeave(leaveApplicationId: string) {
    this.db
      .update(s.attendance)
      .set({ docstatus: 2, updatedAt: nowIso() })
      .where(and(eq(s.attendance.leaveApplicationId, leaveApplicationId), ne(s.attendance.docstatus, 2)))
      .run();
  }

  /** Auto-marked absent rows on a date that may be replaced by an approved leave or request. */
  deleteAutoAbsent(employeeId: string, date: string) {
    this.db
      .delete(s.attendance)
      .where(and(eq(s.attendance.employeeId, employeeId), eq(s.attendance.attendanceDate, date), eq(s.attendance.source, 'auto_absent')))
      .run();
  }

  /** Consecutive absent days, newest first, for alerting. */
  recentStatuses(employeeId: string, limit: number) {
    return this.db
      .select({ date: s.attendance.attendanceDate, status: s.attendance.status })
      .from(s.attendance)
      .where(and(eq(s.attendance.employeeId, employeeId), ne(s.attendance.docstatus, 2)))
      .orderBy(sql`${s.attendance.attendanceDate} DESC`)
      .limit(limit)
      .all();
  }
}

export class AttendanceRequestRepo {
  constructor(private readonly db: Db) {}

  byId(id: string) {
    return this.db.select().from(s.attendanceRequests).where(eq(s.attendanceRequests.id, id)).get();
  }
  insert(row: typeof s.attendanceRequests.$inferInsert) {
    const id = row.id ?? newId();
    this.db.insert(s.attendanceRequests).values({ ...row, id }).run();
    return id;
  }
  update(id: string, patch: Partial<typeof s.attendanceRequests.$inferInsert>) {
    this.db.update(s.attendanceRequests).set({ ...patch, updatedAt: nowIso() }).where(eq(s.attendanceRequests.id, id)).run();
  }
}
