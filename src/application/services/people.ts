/** Employee master, organization masters (departments tree, designations, branches), holiday lists. */
import { type AppContext, type Actor } from '../context';
import { DomainError } from '../../domain/errors';
import { assertStatusTransition, type EmployeeStatus } from '../../domain/employee';
import { formatSeries } from '../../domain/series';
import { assertIsoDate, compareDates, enumerateDates } from '../../domain/dates';
import { EmployeeInput, EmployeeUpdate, DepartmentInput, HolidayListInput, HolidayInput, NamedMasterInput } from '../../shared/schemas';
import { newId, nowIso } from '../../infrastructure/repositories/base';
import { type EmployeeRow } from '../../infrastructure/repositories/org';
import { type WorkCalendar } from '../../domain/calendar';
import { loadHrSettings } from '../hr-settings';
import { type Weekday } from '../../domain/dates';

export interface OrgNode {
  id: string;
  employeeNumber: string;
  name: string;
  status: string;
  department: string;
  designation: string;
  branch: string;
  reports: OrgNode[];
}

export interface EmployeeView extends EmployeeRow {
  fullName: string;
  departmentName: string | null;
  designationName: string | null;
  branchName: string | null;
  reportsToName: string | null;
}

export class PeopleService {
  constructor(private readonly ctx: AppContext) {}

  // ---------- Organization ----------
  /**
   * Reporting structure: every employee who has not left, nested under their manager.
   * Employees whose manager has left (or who have none) are roots. Cycles are rejected on write.
   */
  orgChart(actor: Actor): OrgNode[] {
    this.ctx.authorize(actor, 'employee', 'read');
    const rows = this.ctx.sqlite
      .prepare(
        `SELECT e.id AS id, e.employee_number AS employeeNumber,
                trim(e.first_name || ' ' || coalesce(e.middle_name || ' ', '') || e.last_name) AS name,
                e.status AS status, e.reports_to_id AS reportsToId,
                coalesce(d.name, '') AS department, coalesce(g.name, '') AS designation, coalesce(b.name, '') AS branch
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN designations g ON g.id = e.designation_id
         LEFT JOIN branches b ON b.id = e.branch_id
         WHERE e.status != 'left'
         ORDER BY e.employee_number`,
      )
      .all() as (Omit<OrgNode, 'reports'> & { reportsToId: string | null })[];
    const byId = new Map<string, OrgNode & { reportsToId: string | null }>(rows.map((r) => [r.id, { ...r, reports: [] }]));
    // Effective parent per node: managers that left or are unknown make the node a root.
    const parentOf = new Map<string, string | null>();
    for (const r of rows) {
      const p = r.reportsToId && r.reportsToId !== r.id && byId.has(r.reportsToId) ? r.reportsToId : null;
      parentOf.set(r.id, p);
    }
    // Cycle guard: walk up from each node; if the walk revisits a node on the current path,
    // cut the link at that node so it becomes a root and the loop stays visible.
    const settled = new Set<string>();
    for (const start of byId.keys()) {
      const path = new Set<string>();
      let cur: string | null = start;
      while (cur !== null && !settled.has(cur)) {
        if (path.has(cur)) {
          parentOf.set(cur, null);
          break;
        }
        path.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
      for (const id of path) settled.add(id);
    }
    const roots: OrgNode[] = [];
    for (const node of byId.values()) {
      const parent = parentOf.get(node.id);
      if (parent) byId.get(parent)!.reports.push(node);
      else roots.push(node);
    }
    return roots;
  }

  listDepartments(actor: Actor) {
    this.ctx.authorize(actor, 'department', 'read');
    return this.ctx.masters.departments();
  }

  createDepartment(actor: Actor, raw: unknown) {
    this.ctx.authorize(actor, 'department', 'create');
    const v = DepartmentInput.parse(raw);
    if (v.parentId) {
      const parent = this.ctx.masters.department(v.parentId);
      if (!parent) throw new DomainError('NOT_FOUND', 'Parent department not found');
      if (!parent.isGroup) throw new DomainError('VALIDATION', 'Parent department must be a group ("Is Group")');
    }
    return this.ctx.db.transaction(() => {
      const row = this.ctx.masters.insertDepartment(v);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'department', entityId: row.id, after: row });
      return row.id;
    });
  }

  createDesignation(actor: Actor, raw: unknown) {
    this.ctx.authorize(actor, 'designation', 'create');
    const { name } = NamedMasterInput.parse(raw);
    return this.ctx.db.transaction(() => {
      const row = this.ctx.masters.insertDesignation(name);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'designation', entityId: row.id, after: row });
      return row.id;
    });
  }

  createBranch(actor: Actor, raw: unknown) {
    this.ctx.authorize(actor, 'branch', 'create');
    const { name } = NamedMasterInput.parse(raw);
    return this.ctx.db.transaction(() => {
      const row = this.ctx.masters.insertBranch(name);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'branch', entityId: row.id, after: row });
      return row.id;
    });
  }

  listMasters(actor: Actor) {
    this.ctx.authorize(actor, 'department', 'read');
    return {
      departments: this.ctx.masters.departments(),
      designations: this.ctx.masters.designations(),
      branches: this.ctx.masters.branches(),
      holidayLists: this.ctx.masters.holidayLists(),
      leaveTypes: this.ctx.leaveTypes.all(),
    };
  }

  // ---------- Holiday lists ----------
  createHolidayList(actor: Actor, raw: unknown) {
    this.ctx.authorize(actor, 'holiday_list', 'create');
    const v = HolidayListInput.parse(raw);
    return this.ctx.db.transaction(() => {
      const row = this.ctx.masters.insertHolidayList({ name: v.name, fromDate: v.from, toDate: v.to, weeklyOffs: v.weeklyOffs });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'holiday_list', entityId: row.id, after: row });
      return row.id;
    });
  }

  addHoliday(actor: Actor, raw: unknown) {
    this.ctx.authorize(actor, 'holiday_list', 'write');
    const v = HolidayInput.parse(raw);
    const list = this.ctx.masters.holidayList(v.holidayListId);
    if (!list) throw new DomainError('NOT_FOUND', 'Holiday list not found');
    if (compareDates(v.date, list.fromDate) < 0 || compareDates(v.date, list.toDate) > 0) {
      throw new DomainError('VALIDATION', 'Holiday must fall within the holiday list period');
    }
    return this.ctx.db.transaction(() => {
      try {
        const row = this.ctx.masters.insertHoliday({ holidayListId: v.holidayListId, date: v.date, description: v.description });
        this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'holiday', entityId: row.id, after: row });
        return row.id;
      } catch (e) {
        if (String(e).includes('UNIQUE')) throw new DomainError('CONFLICT', `${v.date} is already a holiday in this list`);
        throw e;
      }
    });
  }

  /** Working calendar for an employee: weekly offs from the list (or Sun/Sat default) plus holidays. */
  calendarFor(holidayListId: string | null | undefined): WorkCalendar {
    if (!holidayListId) return { weeklyOffs: [0, 6] as Weekday[], holidays: new Set<string>() };
    const list = this.ctx.masters.holidayList(holidayListId);
    if (!list) return { weeklyOffs: [0, 6] as Weekday[], holidays: new Set<string>() };
    const weeklyOffs = JSON.parse(list.weeklyOffs) as Weekday[];
    const holidays = new Set(this.ctx.masters.holidaysOf(holidayListId).map((h) => h.holidayDate));
    return { weeklyOffs, holidays };
  }

  // ---------- Employees ----------
  private view(e: EmployeeRow): EmployeeView {
    const dept = e.departmentId ? this.ctx.masters.department(e.departmentId) : undefined;
    const desig = e.designationId ? this.ctx.masters.designations().find((d) => d.id === e.designationId) : undefined;
    const branch = e.branchId ? this.ctx.masters.branches().find((b) => b.id === e.branchId) : undefined;
    const mgr = e.reportsToId ? this.ctx.employees.byId(e.reportsToId) : undefined;
    return {
      ...e,
      fullName: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '),
      departmentName: dept?.name ?? null,
      designationName: desig?.name ?? null,
      branchName: branch?.name ?? null,
      reportsToName: mgr ? [mgr.firstName, mgr.lastName].join(' ') : null,
    };
  }

  getEmployee(actor: Actor, id: string): EmployeeView {
    const e = this.ctx.employees.byId(id);
    if (!e) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'employee', 'read', { targetEmployee: e });
    return this.view(e);
  }

  /** Connections panel: counts of linked documents for an employee. */
  connections(actor: Actor, id: string) {
    const e = this.ctx.employees.byId(id);
    if (!e) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'employee', 'read', { targetEmployee: e });
    const count = (sql: string) => (this.ctx.sqlite.prepare(sql).get(id) as { n: number }).n;
    return {
      attendance: count("SELECT COUNT(*) AS n FROM attendance WHERE employee_id = ? AND docstatus != 2"),
      leaveApplications: count("SELECT COUNT(*) AS n FROM leave_applications WHERE employee_id = ? AND docstatus != 0"),
      leaveAllocations: count("SELECT COUNT(*) AS n FROM leave_allocations WHERE employee_id = ?"),
      checkins: count("SELECT COUNT(*) AS n FROM employee_checkins WHERE employee_id = ?"),
      directReports: count("SELECT COUNT(*) AS n FROM employees WHERE reports_to_id = ? AND status = 'active'"),
    };
  }

  /** Validates the business rules shared by create and update; returns the normalized row values. */
  private prepare(input: EmployeeInput, selfId: string | null): Omit<typeof import('../../infrastructure/db/schema').employees.$inferInsert, 'id' | 'employeeNumber'> {
    assertIsoDate(input.dateOfJoining, 'date of joining');
    if (input.dateOfBirth) assertIsoDate(input.dateOfBirth, 'date of birth');
    if (input.relievingDate) assertIsoDate(input.relievingDate, 'relieving date');
    if (input.relievingDate && compareDates(input.relievingDate, input.dateOfJoining) < 0) {
      throw new DomainError('VALIDATION', 'Relieving date cannot be before the date of joining');
    }
    if (input.departmentId && !this.ctx.masters.department(input.departmentId)) throw new DomainError('NOT_FOUND', 'Department not found');
    if (input.reportsToId) {
      if (input.reportsToId === selfId) throw new DomainError('VALIDATION', 'An employee cannot report to themselves');
      if (!this.ctx.employees.byId(input.reportsToId)) throw new DomainError('NOT_FOUND', 'Reports-to employee not found');
      if (selfId && this.wouldCycle(selfId, input.reportsToId)) throw new DomainError('VALIDATION', 'Reporting line would create a cycle');
    }
    if (input.leaveApproverUserId && !this.ctx.users.byId(input.leaveApproverUserId)) throw new DomainError('NOT_FOUND', 'Leave approver user not found');
    if (input.holidayListId && !this.ctx.masters.holidayList(input.holidayListId)) throw new DomainError('NOT_FOUND', 'Holiday list not found');
    if (loadHrSettings(this.ctx).leaveApproverMandatory && !input.leaveApproverUserId) {
      throw new DomainError('VALIDATION', 'Leave approver is mandatory (HR Settings)');
    }
    if (input.status === 'left' && !input.relievingDate) {
      throw new DomainError('RELIEVING_DATE_REQUIRED', 'A relieving date is required to mark an employee as Left');
    }
    return {
      firstName: input.firstName,
      middleName: input.middleName ?? null,
      lastName: input.lastName,
      gender: input.gender ?? null,
      dateOfBirth: input.dateOfBirth ?? null,
      dateOfJoining: input.dateOfJoining,
      status: input.status,
      relievingDate: input.relievingDate ?? null,
      departmentId: input.departmentId ?? null,
      designationId: input.designationId ?? null,
      branchId: input.branchId ?? null,
      employmentType: input.employmentType,
      reportsToId: input.reportsToId ?? null,
      userId: input.userId ?? null,
      leaveApproverUserId: input.leaveApproverUserId ?? null,
      holidayListId: input.holidayListId ?? null,
      defaultLeavePolicyId: input.defaultLeavePolicyId ?? null,
      workEmail: input.workEmail || null,
      phone: input.phone ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
      address: input.address ?? null,
      attendanceDeviceId: input.attendanceDeviceId || null,
    };
  }

  /** True when `candidateManager` already reports (directly or indirectly) to `employeeId`. */
  private wouldCycle(employeeId: string, candidateManager: string): boolean {
    let cur: string | null = candidateManager;
    for (let i = 0; cur && i < 100; i++) {
      if (cur === employeeId) return true;
      cur = this.ctx.employees.byId(cur)?.reportsToId ?? null;
    }
    return false;
  }

  createEmployee(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'employee', 'create');
    const input = EmployeeInput.parse(raw);
    return this.ctx.db.transaction(() => {
      const values = this.prepare(input, null);
      const number = formatSeries(loadHrSettings(this.ctx).employeeIdPrefix, this.ctx.series.next('employee'));
      const id = newId();
      try {
        this.ctx.employees.insert({ id, employeeNumber: number, ...values, createdAt: nowIso(), updatedAt: nowIso() });
      } catch (e) {
        if (String(e).includes('UNIQUE') && String(e).includes('device')) throw new DomainError('CONFLICT', 'Attendance device ID is already assigned');
        throw e;
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'employee', entityId: id, after: { employeeNumber: number, ...values } });
      return id;
    });
  }

  updateEmployee(actor: Actor, id: string, raw: unknown): void {
    const current = this.ctx.employees.byId(id);
    if (!current) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'employee', 'write', { targetEmployee: current });
    const patch = EmployeeUpdate.parse(raw);
    const merged = { ...this.toInput(current), ...stripUndefined(patch) } as EmployeeInput;
    const values = this.prepare(merged, id);
    this.ctx.db.transaction(() => {
      if (values.status !== current.status) {
        assertStatusTransition(current.status as EmployeeStatus, values.status as EmployeeStatus, {
          relievingDate: values.relievingDate ?? null,
          activeReportCount: this.ctx.employees.countActiveReports(id),
        });
      }
      const before = { ...current };
      this.ctx.employees.update(id, { ...values });
      this.syncLinkedUser(id, values.status ?? current.status);
      const after = this.ctx.employees.byId(id);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: values.status !== current.status ? 'status_change' : 'update', entity: 'employee', entityId: id, before, after });
    });
  }

  /** Sets Active/Inactive/Suspended/Left with the lifecycle rules. */
  setStatus(actor: Actor, id: string, status: EmployeeStatus, relievingDate?: string | null): void {
    const current = this.ctx.employees.byId(id);
    if (!current) throw new DomainError('NOT_FOUND', 'Employee not found');
    this.ctx.authorize(actor, 'employee', 'write', { targetEmployee: current });
    const rel = relievingDate ?? current.relievingDate ?? null;
    if (rel) assertIsoDate(rel, 'relieving date');
    this.ctx.db.transaction(() => {
      assertStatusTransition(current.status as EmployeeStatus, status, { relievingDate: rel, activeReportCount: this.ctx.employees.countActiveReports(id) });
      this.ctx.employees.update(id, { status, relievingDate: status === 'active' ? null : rel });
      this.syncLinkedUser(id, status);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'status_change', entity: 'employee', entityId: id, before: { status: current.status }, after: { status } });
    });
  }

  /** Bulk deactivate: all-or-nothing. */
  bulkSetStatus(actor: Actor, ids: string[], status: EmployeeStatus): { updated: number } {
    this.ctx.db.transaction(() => {
      for (const id of ids) this.setStatus(actor, id, status);
    });
    return { updated: ids.length };
  }

  /** Disables the linked login when an employee leaves Active; re-enables when returned to Active. */
  private syncLinkedUser(employeeId: string, status: string): void {
    const e = this.ctx.employees.byId(employeeId);
    if (!e?.userId) return;
    this.ctx.users.update(e.userId, { isActive: status === 'active' });
  }

  private toInput(e: EmployeeRow): EmployeeInput {
    return {
      firstName: e.firstName,
      middleName: e.middleName,
      lastName: e.lastName,
      gender: (e.gender as EmployeeInput['gender']) ?? null,
      dateOfBirth: e.dateOfBirth,
      dateOfJoining: e.dateOfJoining,
      status: e.status,
      relievingDate: e.relievingDate,
      departmentId: e.departmentId,
      designationId: e.designationId,
      branchId: e.branchId,
      employmentType: e.employmentType,
      reportsToId: e.reportsToId,
      userId: e.userId,
      leaveApproverUserId: e.leaveApproverUserId,
      holidayListId: e.holidayListId,
      defaultLeavePolicyId: e.defaultLeavePolicyId,
      workEmail: e.workEmail,
      phone: e.phone,
      emergencyContactName: e.emergencyContactName,
      emergencyContactPhone: e.emergencyContactPhone,
      address: e.address,
      attendanceDeviceId: e.attendanceDeviceId,
    };
  }

  /** Holiday-day count for the employee's list, used by attendance and reports. */
  holidaysBetween(holidayListId: string | null, from: string, to: string): string[] {
    const cal = this.calendarFor(holidayListId);
    return enumerateDates(from, to).filter((d) => cal.holidays.has(d));
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
