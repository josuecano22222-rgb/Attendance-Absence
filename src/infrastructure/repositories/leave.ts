/** Leave repositories: types, periods, policies, allocations, applications, ledger, block lists, compensatory. */
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { type Db } from '../db/client';
import * as s from '../db/schema';
import { type LedgerEntry, balanceOf } from '../../domain/leave/ledger';
import { newId, nowIso } from './base';

export type LeaveTypeRow = typeof s.leaveTypes.$inferSelect;
export type LeaveAppRow = typeof s.leaveApplications.$inferSelect;

export class LeaveTypeRepo {
  constructor(private readonly db: Db) {}
  all() {
    return this.db.select().from(s.leaveTypes).orderBy(asc(s.leaveTypes.name)).all();
  }
  byId(id: string): LeaveTypeRow | undefined {
    return this.db.select().from(s.leaveTypes).where(eq(s.leaveTypes.id, id)).get();
  }
  compensatory(): LeaveTypeRow | undefined {
    return this.db.select().from(s.leaveTypes).where(eq(s.leaveTypes.isCompensatory, true)).get();
  }
  insert(v: Omit<typeof s.leaveTypes.$inferInsert, 'id'>) {
    const id = newId();
    this.db.insert(s.leaveTypes).values({ ...v, id }).run();
    return id;
  }
  update(id: string, patch: Partial<typeof s.leaveTypes.$inferInsert>) {
    this.db.update(s.leaveTypes).set({ ...patch, updatedAt: nowIso() }).where(eq(s.leaveTypes.id, id)).run();
  }
}

export class LeavePeriodRepo {
  constructor(private readonly db: Db) {}
  all() {
    return this.db.select().from(s.leavePeriods).orderBy(asc(s.leavePeriods.fromDate)).all();
  }
  /** Active period that fully covers the range, or undefined. */
  covering(from: string, to: string) {
    return this.db
      .select()
      .from(s.leavePeriods)
      .where(and(eq(s.leavePeriods.isActive, true), lte(s.leavePeriods.fromDate, from), gte(s.leavePeriods.toDate, to)))
      .get();
  }
  insert(v: { name: string; from: string; to: string; isActive: boolean }) {
    const id = newId();
    this.db.insert(s.leavePeriods).values({ id, name: v.name, fromDate: v.from, toDate: v.to, isActive: v.isActive }).run();
    return id;
  }
}

export class LeavePolicyRepo {
  constructor(private readonly db: Db) {}
  all() {
    return this.db.select().from(s.leavePolicies).orderBy(asc(s.leavePolicies.name)).all();
  }
  details(policyId: string) {
    return this.db.select().from(s.leavePolicyDetails).where(eq(s.leavePolicyDetails.policyId, policyId)).all();
  }
  byId(id: string) {
    return this.db.select().from(s.leavePolicies).where(eq(s.leavePolicies.id, id)).get();
  }
  insert(name: string, details: { leaveTypeId: string; annualAllocation: number }[]) {
    const id = newId();
    this.db.insert(s.leavePolicies).values({ id, name }).run();
    if (details.length) {
      this.db
        .insert(s.leavePolicyDetails)
        .values(details.map((d) => ({ id: newId(), policyId: id, leaveTypeId: d.leaveTypeId, annualAllocation: d.annualAllocation })))
        .run();
    }
    return id;
  }
}

export class LedgerRepo {
  constructor(private readonly db: Db) {}

  forEmployeeType(employeeId: string, leaveTypeId: string): LedgerEntry[] {
    return this.db
      .select()
      .from(s.leaveLedgerEntries)
      .where(and(eq(s.leaveLedgerEntries.employeeId, employeeId), eq(s.leaveLedgerEntries.leaveTypeId, leaveTypeId)))
      .orderBy(asc(s.leaveLedgerEntries.createdAt))
      .all()
      .map(toEntry);
  }

  balance(employeeId: string, leaveTypeId: string): number {
    return balanceOf(this.forEmployeeType(employeeId, leaveTypeId));
  }

  /** Balances for many employees and types in one query. Key = `${employeeId}|${leaveTypeId}`. */
  balances(employeeIds: string[]): Map<string, number> {
    const out = new Map<string, number>();
    if (employeeIds.length === 0) return out;
    const rows = this.db
      .select({
        employeeId: s.leaveLedgerEntries.employeeId,
        leaveTypeId: s.leaveLedgerEntries.leaveTypeId,
        total: sql<number>`sum(${s.leaveLedgerEntries.leaves})`,
      })
      .from(s.leaveLedgerEntries)
      .where(inArray(s.leaveLedgerEntries.employeeId, employeeIds))
      .groupBy(s.leaveLedgerEntries.employeeId, s.leaveLedgerEntries.leaveTypeId)
      .all();
    for (const r of rows) out.set(`${r.employeeId}|${r.leaveTypeId}`, Math.round(r.total * 100) / 100);
    return out;
  }

  all(): LedgerEntry[] {
    return this.db.select().from(s.leaveLedgerEntries).orderBy(asc(s.leaveLedgerEntries.createdAt)).all().map(toEntry);
  }

  append(entries: Omit<LedgerEntry, 'id' | 'createdAt'>[]): void {
    if (entries.length === 0) return;
    this.db
      .insert(s.leaveLedgerEntries)
      .values(
        entries.map((e) => ({
          id: newId(),
          employeeId: e.employeeId,
          leaveTypeId: e.leaveTypeId,
          transactionType: e.transactionType,
          leaves: e.leaves,
          fromDate: e.fromDate,
          toDate: e.toDate,
          expiresOn: e.expiresOn,
          referenceType: e.referenceType,
          referenceId: e.referenceId,
        })),
      )
      .run();
  }
}

function toEntry(r: typeof s.leaveLedgerEntries.$inferSelect): LedgerEntry {
  return {
    id: r.id,
    employeeId: r.employeeId,
    leaveTypeId: r.leaveTypeId,
    transactionType: r.transactionType === 'compensatory' ? 'allocation' : r.transactionType,
    leaves: r.leaves,
    fromDate: r.fromDate,
    toDate: r.toDate,
    expiresOn: r.expiresOn,
    referenceType: r.referenceType,
    referenceId: r.referenceId,
    createdAt: r.createdAt,
  };
}

export class AllocationRepo {
  constructor(private readonly db: Db) {}
  byId(id: string) {
    return this.db.select().from(s.leaveAllocations).where(eq(s.leaveAllocations.id, id)).get();
  }
  overlapping(employeeId: string, leaveTypeId: string, from: string, to: string) {
    return this.db
      .select()
      .from(s.leaveAllocations)
      .where(
        and(
          eq(s.leaveAllocations.employeeId, employeeId),
          eq(s.leaveAllocations.leaveTypeId, leaveTypeId),
          lte(s.leaveAllocations.fromDate, to),
          gte(s.leaveAllocations.toDate, from),
          eq(s.leaveAllocations.docstatus, 1),
        ),
      )
      .get();
  }
  insert(row: typeof s.leaveAllocations.$inferInsert): string {
    const id = row.id ?? newId();
    this.db.insert(s.leaveAllocations).values({ ...row, id }).run();
    return id;
  }
}

export class ApplicationRepo {
  constructor(private readonly db: Db) {}

  byId(id: string): LeaveAppRow | undefined {
    return this.db.select().from(s.leaveApplications).where(eq(s.leaveApplications.id, id)).get();
  }

  /** Open or approved applications for an employee (for overlap checks). */
  activeFor(employeeId: string) {
    return this.db
      .select()
      .from(s.leaveApplications)
      .where(and(eq(s.leaveApplications.employeeId, employeeId), eq(s.leaveApplications.docstatus, 1), inArray(s.leaveApplications.status, ['open', 'approved'])))
      .all();
  }

  insert(row: typeof s.leaveApplications.$inferInsert): string {
    const id = row.id ?? newId();
    this.db.insert(s.leaveApplications).values({ ...row, id }).run();
    return id;
  }

  update(id: string, patch: Partial<typeof s.leaveApplications.$inferInsert>) {
    this.db.update(s.leaveApplications).set({ ...patch, updatedAt: nowIso() }).where(eq(s.leaveApplications.id, id)).run();
  }

  /** Submitted applications whose status is still open and whose approver is `approverUserId`. */
  openFor(approverUserId: string) {
    return this.db
      .select()
      .from(s.leaveApplications)
      .where(and(eq(s.leaveApplications.leaveApproverUserId, approverUserId), eq(s.leaveApplications.status, 'open'), eq(s.leaveApplications.docstatus, 1)))
      .all();
  }

  countByStatus(status: 'open' | 'approved' | 'rejected' | 'cancelled') {
    return this.db
      .select({ n: sql<number>`count(*)` })
      .from(s.leaveApplications)
      .where(and(eq(s.leaveApplications.status, status), ne(s.leaveApplications.docstatus, 0)))
      .get()?.n ?? 0;
  }
}

export class BlockListRepo {
  constructor(private readonly db: Db) {}

  all() {
    return this.db.select().from(s.leaveBlockLists).orderBy(asc(s.leaveBlockLists.name)).all();
  }
  byId(id: string) {
    return this.db.select().from(s.leaveBlockLists).where(eq(s.leaveBlockLists.id, id)).get();
  }
  dates(blockListId: string) {
    return this.db.select().from(s.leaveBlockDates).where(eq(s.leaveBlockDates.blockListId, blockListId)).all();
  }
  allowedUsers(blockListId: string): string[] {
    return this.db
      .select({ userId: s.leaveBlockAllowedUsers.userId })
      .from(s.leaveBlockAllowedUsers)
      .where(eq(s.leaveBlockAllowedUsers.blockListId, blockListId))
      .all()
      .map((r) => r.userId);
  }
  insert(v: { name: string; dates: { from: string; to: string; reason: string }[]; allowedUserIds: string[] }) {
    const id = newId();
    this.db.insert(s.leaveBlockLists).values({ id, name: v.name }).run();
    if (v.dates.length) {
      this.db
        .insert(s.leaveBlockDates)
        .values(v.dates.map((d) => ({ id: newId(), blockListId: id, fromDate: d.from, toDate: d.to, reason: d.reason })))
        .run();
    }
    if (v.allowedUserIds.length) {
      this.db
        .insert(s.leaveBlockAllowedUsers)
        .values(v.allowedUserIds.map((u) => ({ blockListId: id, userId: u })))
        .run();
    }
    return id;
  }
}

export class CompensatoryRepo {
  constructor(private readonly db: Db) {}
  byId(id: string) {
    return this.db.select().from(s.compensatoryRequests).where(eq(s.compensatoryRequests.id, id)).get();
  }
  insert(row: typeof s.compensatoryRequests.$inferInsert): string {
    const id = row.id ?? newId();
    this.db.insert(s.compensatoryRequests).values({ ...row, id }).run();
    return id;
  }
  update(id: string, patch: Partial<typeof s.compensatoryRequests.$inferInsert>) {
    this.db.update(s.compensatoryRequests).set({ ...patch }).where(eq(s.compensatoryRequests.id, id)).run();
  }
}
