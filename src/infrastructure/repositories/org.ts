/** Organization repositories: departments (tree), designations, branches, holiday lists, employees. */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { type Db } from '../db/client';
import * as s from '../db/schema';
import { newId, nowIso } from './base';

export class MasterRepo {
  constructor(private readonly db: Db) {}

  departments() {
    return this.db.select().from(s.departments).orderBy(asc(s.departments.name)).all();
  }
  department(id: string) {
    return this.db.select().from(s.departments).where(eq(s.departments.id, id)).get();
  }
  insertDepartment(v: { name: string; parentId?: string | null; isGroup?: boolean; leaveBlockListId?: string | null }) {
    const row = { id: newId(), name: v.name, parentId: v.parentId ?? null, isGroup: v.isGroup ?? false, leaveBlockListId: v.leaveBlockListId ?? null };
    this.db.insert(s.departments).values(row).run();
    return row;
  }
  updateDepartment(id: string, patch: Partial<typeof s.departments.$inferInsert>) {
    this.db.update(s.departments).set({ ...patch, updatedAt: nowIso() }).where(eq(s.departments.id, id)).run();
  }
  /** Ids of a department and all of its descendants (tree walk). */
  departmentSubtree(rootId: string): string[] {
    const all = this.departments();
    const out = new Set<string>([rootId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const d of all) {
        if (d.parentId && out.has(d.parentId) && !out.has(d.id)) {
          out.add(d.id);
          grew = true;
        }
      }
    }
    return [...out];
  }
  departmentHasChildren(id: string): boolean {
    return (this.db.select({ n: sql<number>`count(*)` }).from(s.departments).where(eq(s.departments.parentId, id)).get()?.n ?? 0) > 0;
  }

  designations() {
    return this.db.select().from(s.designations).orderBy(asc(s.designations.name)).all();
  }
  insertDesignation(name: string) {
    const row = { id: newId(), name };
    this.db.insert(s.designations).values(row).run();
    return row;
  }

  branches() {
    return this.db.select().from(s.branches).orderBy(asc(s.branches.name)).all();
  }
  insertBranch(name: string) {
    const row = { id: newId(), name };
    this.db.insert(s.branches).values(row).run();
    return row;
  }

  holidayLists() {
    return this.db.select().from(s.holidayLists).orderBy(asc(s.holidayLists.name)).all();
  }
  holidayList(id: string) {
    return this.db.select().from(s.holidayLists).where(eq(s.holidayLists.id, id)).get();
  }
  holidaysOf(listId: string) {
    return this.db.select().from(s.holidays).where(eq(s.holidays.holidayListId, listId)).orderBy(asc(s.holidays.holidayDate)).all();
  }
  insertHolidayList(v: { name: string; fromDate: string; toDate: string; weeklyOffs: number[] }) {
    const row = { id: newId(), name: v.name, fromDate: v.fromDate, toDate: v.toDate, weeklyOffs: JSON.stringify(v.weeklyOffs) };
    this.db.insert(s.holidayLists).values(row).run();
    return row;
  }
  insertHoliday(v: { holidayListId: string; date: string; description: string; isWeeklyOff?: boolean }) {
    const row = { id: newId(), holidayListId: v.holidayListId, holidayDate: v.date, description: v.description, isWeeklyOff: v.isWeeklyOff ?? false };
    this.db.insert(s.holidays).values(row).run();
    return row;
  }
  deleteHoliday(id: string) {
    this.db.delete(s.holidays).where(eq(s.holidays.id, id)).run();
  }
}

export type EmployeeRow = typeof s.employees.$inferSelect;

export class EmployeeRepo {
  constructor(private readonly db: Db) {}

  byId(id: string): EmployeeRow | undefined {
    return this.db.select().from(s.employees).where(eq(s.employees.id, id)).get();
  }
  byUserId(userId: string): EmployeeRow | undefined {
    return this.db.select().from(s.employees).where(eq(s.employees.userId, userId)).get();
  }
  many(ids: string[]): EmployeeRow[] {
    if (ids.length === 0) return [];
    return this.db.select().from(s.employees).where(inArray(s.employees.id, ids)).all();
  }
  allActive(): EmployeeRow[] {
    return this.db.select().from(s.employees).where(eq(s.employees.status, 'active')).all();
  }
  inDepartments(deptIds: string[]): EmployeeRow[] {
    if (deptIds.length === 0) return [];
    return this.db.select().from(s.employees).where(inArray(s.employees.departmentId, deptIds)).all();
  }
  countActiveReports(managerId: string): number {
    return this.db
      .select({ n: sql<number>`count(*)` })
      .from(s.employees)
      .where(and(eq(s.employees.reportsToId, managerId), eq(s.employees.status, 'active')))
      .get()?.n ?? 0;
  }
  numberExists(number: string, exceptId?: string): boolean {
    const cond = exceptId
      ? and(eq(s.employees.employeeNumber, number), ne(s.employees.id, exceptId))
      : eq(s.employees.employeeNumber, number);
    return !!this.db.select({ id: s.employees.id }).from(s.employees).where(cond).get();
  }
  byDevice(deviceId: string): EmployeeRow | undefined {
    return this.db.select().from(s.employees).where(eq(s.employees.attendanceDeviceId, deviceId)).get();
  }
  insert(row: typeof s.employees.$inferInsert): void {
    this.db.insert(s.employees).values(row).run();
  }
  update(id: string, patch: Partial<typeof s.employees.$inferInsert>): void {
    this.db.update(s.employees).set({ ...patch, updatedAt: nowIso() }).where(eq(s.employees.id, id)).run();
  }
  all(): EmployeeRow[] {
    return this.db.select().from(s.employees).orderBy(asc(s.employees.employeeNumber)).all();
  }
}
