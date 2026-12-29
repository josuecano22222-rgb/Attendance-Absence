/** Reports and dashboard. Every report returns one shape so grid, CSV, XLSX, and PDF always agree. */
import { type AppContext, type Actor, localDate } from '../context';
import { DomainError } from '../../domain/errors';
import { SHEET_CODE } from '../../domain/attendance/rules';
import { addDays, diffDays, enumerateDates } from '../../domain/dates';
import { type ReportQuery } from '../../shared/schemas';
import { PeopleService } from './people';
import { runList } from '../../infrastructure/repositories/listing';
import * as s from '../../infrastructure/db/schema';
import { and, eq, gte, lte, inArray } from 'drizzle-orm';

export type CellValue = string | number | boolean | null;

export interface ReportColumn {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'code';
}

export interface ReportResult {
  key: ReportQuery['report'];
  title: string;
  subtitle: string;
  columns: ReportColumn[];
  rows: Record<string, CellValue>[];
  summary: { label: string; value: CellValue }[];
  /** Optional fill colors for coded cells, keyed by "code" value. */
  palette?: Record<string, string>;
  chart?: { kind: 'bar' | 'line' | 'pie'; labelKey: string; valueKeys: string[] };
}

const STATUS_PALETTE: Record<string, string> = {
  P: '#16a34a',
  A: '#dc2626',
  L: '#2563eb',
  HD: '#eab308',
  WFH: '#0d9488',
  '': '#f5f5f5',
};

export class ReportService {
  private readonly people: PeopleService;

  constructor(private readonly ctx: AppContext) {
    this.people = new PeopleService(ctx);
  }

  private deptFilter(departmentId: string | null | undefined): Set<string> | null {
    if (!departmentId) return null;
    return new Set(this.ctx.masters.departmentSubtree(departmentId));
  }

  private employeesFiltered(departmentId?: string | null) {
    const ids = this.deptFilter(departmentId ?? null);
    return this.ctx.employees.all().filter((e) => (ids ? !!e.departmentId && ids.has(e.departmentId) : true));
  }

  private deptName(id: string | null): string {
    if (!id) return '';
    return this.ctx.masters.department(id)?.name ?? '';
  }

  private empName(e: { firstName: string; lastName: string }) {
    return `${e.firstName} ${e.lastName}`;
  }

  run(actor: Actor, q: ReportQuery): ReportResult {
    this.ctx.authorize(actor, 'report', 'read');
    switch (q.report) {
      case 'monthly_attendance':
        return this.monthly(q);
      case 'daily_attendance':
        return this.daily(q);
      case 'absence_summary':
        return this.absence(q);
      case 'late_early':
        return this.lateEarly(q);
      case 'leave_balance':
        return this.leaveBalance(q);
      case 'leave_balance_summary':
        return this.balanceSummary(q);
      case 'leave_ledger':
        return this.ledger(q);
      case 'leave_applications':
        return this.applications(q);
      case 'leave_calendar':
        return this.calendar(q);
      case 'headcount':
        return this.headcount();
      case 'employee_directory':
        return this.directory(q);
    }
  }

  /** Employee × day matrix. Cells show the recorded status code only (no inferred values), so totals match the records exactly. */
  monthly(q: ReportQuery): ReportResult {
    if (!q.month) throw new DomainError('VALIDATION', 'Month is required (YYYY-MM)');
    const [y, m] = q.month.split('-').map(Number) as [number, number];
    const from = `${q.month}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const to = `${q.month}-${String(lastDay).padStart(2, '0')}`;
    const emps = this.employeesFiltered(q.departmentId).filter((e) => e.dateOfJoining <= to && (!e.relievingDate || e.relievingDate >= from));
    const rows = this.ctx.attendance.activeBetween(emps.map((e) => e.id), from, to);
    const byEmp = new Map<string, Map<string, string>>();
    for (const r of rows) {
      const map = byEmp.get(r.employeeId) ?? new Map<string, string>();
      map.set(r.attendanceDate, SHEET_CODE[r.status]);
      byEmp.set(r.employeeId, map);
    }
    const days = Array.from({ length: lastDay }, (_, i) => `${q.month}-${String(i + 1).padStart(2, '0')}`);
    const columns: ReportColumn[] = [
      { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'name', label: 'Name', type: 'text' },
      ...days.map((d) => ({ key: `d${d.slice(8)}`, label: d.slice(8), type: 'code' as const })),
      { key: 'P', label: 'P', type: 'number' },
      { key: 'A', label: 'A', type: 'number' },
      { key: 'L', label: 'L', type: 'number' },
      { key: 'HD', label: 'HD', type: 'number' },
      { key: 'WFH', label: 'WFH', type: 'number' },
    ];
    const out: Record<string, CellValue>[] = [];
    const totals: Record<string, number> = { P: 0, A: 0, L: 0, HD: 0, WFH: 0 };
    for (const e of emps) {
      const map = byEmp.get(e.id) ?? new Map<string, string>();
      const row: Record<string, CellValue> = { employee: e.employeeNumber, name: this.empName(e) };
      const counts: Record<string, number> = { P: 0, A: 0, L: 0, HD: 0, WFH: 0 };
      days.forEach((d) => {
        const code = map.get(d) ?? '';
        row[`d${d.slice(8)}`] = code;
        if (code) counts[code] = (counts[code] ?? 0) + 1;
      });
      for (const k of Object.keys(totals)) {
        row[k] = counts[k] ?? 0;
        totals[k] = (totals[k] ?? 0) + (counts[k] ?? 0);
      }
      out.push(row);
    }
    return {
      key: 'monthly_attendance',
      title: 'Monthly Attendance Sheet',
      subtitle: q.month,
      columns,
      rows: out,
      summary: Object.entries(totals).map(([label, value]) => ({ label, value })),
      palette: STATUS_PALETTE,
    };
  }

  daily(q: ReportQuery): ReportResult {
    const date = q.from ?? this.ctx.today();
    const emps = this.employeesFiltered(q.departmentId).filter((e) => e.status === 'active' || e.status === 'left');
    const rows = this.ctx.attendance.activeForDate(date);
    const byEmp = new Map(rows.map((r) => [r.employeeId, r]));
    const out = emps.map((e) => {
      const r = byEmp.get(e.id);
      return {
        employee: e.employeeNumber,
        name: this.empName(e),
        department: this.deptName(e.departmentId),
        status: r ? r.status : 'not_marked',
        working_hours: r?.workingHours ?? 0,
        late_entry: r?.lateEntry ? 'Yes' : 'No',
        early_exit: r?.earlyExit ? 'Yes' : 'No',
        source: r?.source ?? '',
      };
    });
    const count = (st: string) => out.filter((r) => r.status === st).length;
    return {
      key: 'daily_attendance',
      title: 'Daily Attendance Report',
      subtitle: date,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'working_hours', label: 'Working hours', type: 'number' },
        { key: 'late_entry', label: 'Late', type: 'text' },
        { key: 'early_exit', label: 'Early exit', type: 'text' },
        { key: 'source', label: 'Source', type: 'text' },
      ],
      rows: out,
      summary: [
        { label: 'Present', value: count('present') },
        { label: 'Half day', value: count('half_day') },
        { label: 'Absent', value: count('absent') },
        { label: 'On leave', value: count('on_leave') },
        { label: 'Work from home', value: count('work_from_home') },
        { label: 'Not marked', value: count('not_marked') },
      ],
      chart: { kind: 'pie', labelKey: 'status', valueKeys: [] },
    };
  }

  absence(q: ReportQuery): ReportResult {
    const from = q.from ?? addDays(this.ctx.today(), -30);
    const to = q.to ?? this.ctx.today();
    const emps = this.employeesFiltered(q.departmentId);
    const rows = this.ctx.attendance.activeBetween(emps.map((e) => e.id), from, to);
    const out = emps
      .map((e) => {
        const mine = rows.filter((r) => r.employeeId === e.id);
        const absent = mine.filter((r) => r.status === 'absent').length;
        const half = mine.filter((r) => r.status === 'half_day').length;
        const leave = mine.filter((r) => r.status === 'on_leave').length;
        return { employee: e.employeeNumber, name: this.empName(e), department: this.deptName(e.departmentId), absent_days: absent, half_days: half, leave_days: leave };
      })
      .filter((r) => r.absent_days > 0 || r.half_days > 0);
    return {
      key: 'absence_summary',
      title: 'Absence Summary',
      subtitle: `${from} to ${to}`,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'absent_days', label: 'Absent days', type: 'number' },
        { key: 'half_days', label: 'Half days', type: 'number' },
        { key: 'leave_days', label: 'Leave days', type: 'number' },
      ],
      rows: out,
      summary: [
        { label: 'Employees with absences', value: out.length },
        { label: 'Total absent days', value: out.reduce((a, r) => a + r.absent_days, 0) },
      ],
      chart: { kind: 'bar', labelKey: 'name', valueKeys: ['absent_days'] },
    };
  }

  lateEarly(q: ReportQuery): ReportResult {
    const from = q.from ?? addDays(this.ctx.today(), -30);
    const to = q.to ?? this.ctx.today();
    const emps = new Map(this.employeesFiltered(q.departmentId).map((e) => [e.id, e]));
    const rows = this.ctx.attendance
      .activeBetween([...emps.keys()], from, to)
      .filter((r) => r.lateEntry || r.earlyExit)
      .sort((a, b) => (a.attendanceDate < b.attendanceDate ? -1 : 1));
    const out = rows.map((r) => {
      const e = emps.get(r.employeeId)!;
      return { date: r.attendanceDate, employee: e.employeeNumber, name: this.empName(e), late_entry: r.lateEntry ? 'Yes' : 'No', early_exit: r.earlyExit ? 'Yes' : 'No', working_hours: r.workingHours };
    });
    return {
      key: 'late_early',
      title: 'Late Entry & Early Exit',
      subtitle: `${from} to ${to}`,
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'late_entry', label: 'Late entry', type: 'text' },
        { key: 'early_exit', label: 'Early exit', type: 'text' },
        { key: 'working_hours', label: 'Working hours', type: 'number' },
      ],
      rows: out,
      summary: [
        { label: 'Late entries', value: out.filter((r) => r.late_entry === 'Yes').length },
        { label: 'Early exits', value: out.filter((r) => r.early_exit === 'Yes').length },
      ],
    };
  }

  leaveBalance(q: ReportQuery): ReportResult {
    const emps = this.employeesFiltered(q.departmentId).filter((e) => e.status !== 'left');
    const types = this.ctx.leaveTypes.all().filter((t) => !q.leaveTypeId || t.id === q.leaveTypeId);
    const ledger = this.ctx.ledger.all();
    const out: Record<string, CellValue>[] = [];
    for (const e of emps) {
      for (const t of types) {
        const mine = ledger.filter((l) => l.employeeId === e.id && l.leaveTypeId === t.id);
        if (mine.length === 0) continue;
        const sum = (pred: (l: (typeof mine)[number]) => boolean) => mine.filter(pred).reduce((a, l) => a + l.leaves, 0);
        const allocated = sum((l) => l.transactionType === 'allocation' || l.transactionType === 'carry_forward');
        const taken = -sum((l) => l.transactionType === 'application');
        const expired = -sum((l) => l.transactionType === 'expiry');
        const balance = sum(() => true);
        out.push({ employee: e.employeeNumber, name: this.empName(e), leave_type: t.name, allocated, taken, expired, balance: Math.round(balance * 100) / 100 });
      }
    }
    return {
      key: 'leave_balance',
      title: 'Employee Leave Balance',
      subtitle: `As of ${this.ctx.today()}`,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'leave_type', label: 'Leave type', type: 'text' },
        { key: 'allocated', label: 'Allocated', type: 'number' },
        { key: 'taken', label: 'Taken', type: 'number' },
        { key: 'expired', label: 'Expired', type: 'number' },
        { key: 'balance', label: 'Balance', type: 'number' },
      ],
      rows: out,
      summary: [{ label: 'Total balance', value: Math.round(out.reduce((a, r) => a + Number(r.balance), 0) * 100) / 100 }],
    };
  }

  balanceSummary(q: ReportQuery): ReportResult {
    const emps = this.employeesFiltered(q.departmentId).filter((e) => e.status !== 'left');
    const types = this.ctx.leaveTypes.all();
    const ledger = this.ctx.ledger.all();
    const agg = new Map<string, { department: string; leave_type: string; employees: Set<string>; balance: number }>();
    for (const e of emps) {
      for (const l of ledger.filter((x) => x.employeeId === e.id)) {
        const t = types.find((x) => x.id === l.leaveTypeId);
        if (!t) continue;
        const dept = this.deptName(e.departmentId) || '—';
        const key = `${dept}|${t.name}`;
        const cur = agg.get(key) ?? { department: dept, leave_type: t.name, employees: new Set<string>(), balance: 0 };
        cur.employees.add(e.id);
        cur.balance += l.leaves;
        agg.set(key, cur);
      }
    }
    const out = [...agg.values()].map((a) => ({ department: a.department, leave_type: a.leave_type, employees: a.employees.size, balance: Math.round(a.balance * 100) / 100 }));
    return {
      key: 'leave_balance_summary',
      title: 'Leave Balance Summary',
      subtitle: `As of ${this.ctx.today()}`,
      columns: [
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'leave_type', label: 'Leave type', type: 'text' },
        { key: 'employees', label: 'Employees', type: 'number' },
        { key: 'balance', label: 'Total balance', type: 'number' },
      ],
      rows: out,
      summary: [{ label: 'Total balance', value: Math.round(out.reduce((a, r) => a + r.balance, 0) * 100) / 100 }],
      chart: { kind: 'bar', labelKey: 'department', valueKeys: ['balance'] },
    };
  }

  ledger(q: ReportQuery): ReportResult {
    const from = q.from ?? '0000-01-01';
    const to = q.to ?? '9999-12-31';
    const { rows } = runList(
      this.ctx.sqlite,
      { entity: 'leave_ledger', filters: [{ field: 'from_date', op: '>=', value: from }, { field: 'from_date', op: '<=', value: to }], sortBy: 'from_date', sortDir: 'asc', page: 1, pageSize: 500, search: undefined },
      undefined,
      { all: true },
    );
    const out = rows.map((r) => ({
      employee: String(r.employee_number),
      leave_type: String(r.leave_type),
      transaction: String(r.transaction_type),
      leaves: Number(r.leaves),
      from_date: String(r.from_date),
      expires_on: String(r.expires_on ?? ''),
      reference: `${r.reference_type}:${String(r.reference_id).slice(0, 8)}`,
    }));
    return {
      key: 'leave_ledger',
      title: 'Leave Ledger',
      subtitle: `${from === '0000-01-01' ? 'All' : from} to ${to === '9999-12-31' ? 'all' : to}`,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'leave_type', label: 'Leave type', type: 'text' },
        { key: 'transaction', label: 'Transaction', type: 'text' },
        { key: 'leaves', label: 'Leaves', type: 'number' },
        { key: 'from_date', label: 'From', type: 'date' },
        { key: 'expires_on', label: 'Expires on', type: 'date' },
        { key: 'reference', label: 'Reference', type: 'text' },
      ],
      rows: out,
      summary: [{ label: 'Net leaves', value: Math.round(out.reduce((a, r) => a + r.leaves, 0) * 100) / 100 }],
    };
  }

  applications(q: ReportQuery): ReportResult {
    const filters: { field: string; op: '>=' | '<=' | '='; value: string }[] = [];
    if (q.from) filters.push({ field: 'from_date', op: '>=', value: q.from });
    if (q.to) filters.push({ field: 'to_date', op: '<=', value: q.to });
    if (q.status) filters.push({ field: 'status', op: '=', value: q.status });
    const { rows } = runList(this.ctx.sqlite, { entity: 'leave_application', filters, sortBy: 'from_date', sortDir: 'desc', page: 1, pageSize: 500, search: undefined }, undefined, { all: true });
    const dept = q.departmentId ? this.deptName(q.departmentId) : null;
    const filtered = rows.filter((r) => !dept || r.department === dept);
    const out = filtered.map((r) => ({
      employee: String(r.employee_number),
      name: String(r.employee_name),
      department: String(r.department),
      leave_type: String(r.leave_type),
      from_date: String(r.from_date),
      to_date: String(r.to_date),
      days: Number(r.total_leave_days),
      status: String(r.status),
    }));
    return {
      key: 'leave_applications',
      title: 'Leave Applications',
      subtitle: `${q.from ?? 'all'} to ${q.to ?? 'all'}`,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'leave_type', label: 'Leave type', type: 'text' },
        { key: 'from_date', label: 'From', type: 'date' },
        { key: 'to_date', label: 'To', type: 'date' },
        { key: 'days', label: 'Days', type: 'number' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: out,
      summary: [
        { label: 'Applications', value: out.length },
        { label: 'Approved days', value: out.filter((r) => r.status === 'approved').reduce((a, r) => a + r.days, 0) },
      ],
      chart: { kind: 'bar', labelKey: 'leave_type', valueKeys: ['days'] },
    };
  }

  /** Month view of approved leave, one column per day, cells carry the leave-type code and color. */
  calendar(q: ReportQuery): ReportResult {
    if (!q.month) throw new DomainError('VALIDATION', 'Month is required (YYYY-MM)');
    const [y, m] = q.month.split('-').map(Number) as [number, number];
    const from = `${q.month}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const to = `${q.month}-${String(lastDay).padStart(2, '0')}`;
    const types = this.ctx.leaveTypes.all();
    const emps = this.employeesFiltered(q.departmentId);
    const apps = emps.length
      ? this.ctx.db
          .select()
          .from(s.leaveApplications)
          .where(and(inArray(s.leaveApplications.employeeId, emps.map((e) => e.id)), eq(s.leaveApplications.status, 'approved'), lte(s.leaveApplications.fromDate, to), gte(s.leaveApplications.toDate, from)))
          .all()
      : [];
    const palette: Record<string, string> = {};
    const codeOf = (typeName: string) => typeName.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
    const days = Array.from({ length: lastDay }, (_, i) => `${q.month}-${String(i + 1).padStart(2, '0')}`);
    const columns: ReportColumn[] = [
      { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'name', label: 'Name', type: 'text' },
      ...days.map((d) => ({ key: `d${d.slice(8)}`, label: d.slice(8), type: 'code' as const })),
    ];
    const out = emps
      .map((e) => {
        const row: Record<string, CellValue> = { employee: e.employeeNumber, name: this.empName(e) };
        days.forEach((d) => (row[`d${d.slice(8)}`] = ''));
        let any = false;
        for (const a of apps.filter((x) => x.employeeId === e.id)) {
          const t = types.find((x) => x.id === a.leaveTypeId);
          if (!t) continue;
          const code = codeOf(t.name);
          palette[code] = t.color;
          for (const d of enumerateDates(a.fromDate, a.toDate)) {
            if (d < from || d > to) continue;
            row[`d${d.slice(8)}`] = code;
            any = true;
          }
        }
        return any ? row : null;
      })
      .filter((r): r is Record<string, CellValue> => r !== null);
    return {
      key: 'leave_calendar',
      title: 'Employees on Leave',
      subtitle: q.month,
      columns,
      rows: out,
      summary: [{ label: 'Employees on leave', value: out.length }],
      palette,
    };
  }

  headcount(): ReportResult {
    const emps = this.ctx.employees.all().filter((e) => e.status === 'active');
    const byDept = new Map<string, number>();
    for (const e of emps) {
      const name = this.deptName(e.departmentId) || 'Unassigned';
      byDept.set(name, (byDept.get(name) ?? 0) + 1);
    }
    const out = [...byDept.entries()].sort((a, b) => b[1] - a[1]).map(([department, headcount]) => ({ department, headcount }));
    return {
      key: 'headcount',
      title: 'Headcount by Department',
      subtitle: `Active employees as of ${this.ctx.today()}`,
      columns: [
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'headcount', label: 'Headcount', type: 'number' },
      ],
      rows: out,
      summary: [{ label: 'Total active', value: emps.length }],
      chart: { kind: 'bar', labelKey: 'department', valueKeys: ['headcount'] },
    };
  }

  directory(q: ReportQuery): ReportResult {
    const emps = this.employeesFiltered(q.departmentId);
    const out = emps.map((e) => ({
      employee: e.employeeNumber,
      name: this.empName(e),
      department: this.deptName(e.departmentId),
      designation: this.ctx.masters.designations().find((d) => d.id === e.designationId)?.name ?? '',
      status: e.status,
      date_of_joining: e.dateOfJoining,
      work_email: e.workEmail ?? '',
      phone: e.phone ?? '',
    }));
    return {
      key: 'employee_directory',
      title: 'Employee Directory',
      subtitle: `${out.length} employees`,
      columns: [
        { key: 'employee', label: 'Employee', type: 'text' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'designation', label: 'Designation', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'date_of_joining', label: 'Joined', type: 'date' },
        { key: 'work_email', label: 'Email', type: 'text' },
        { key: 'phone', label: 'Phone', type: 'text' },
      ],
      rows: out,
      summary: [{ label: 'Employees', value: out.length }],
    };
  }

  /** Home workspace data: number cards, 30-day trend, leave by type, headcount, upcoming leave. */
  dashboard(actor: Actor) {
    this.ctx.authorize(actor, 'report', 'read');
    const today = this.ctx.today();
    const active = this.ctx.employees.allActive();
    const todays = this.ctx.attendance.activeForDate(today);
    const count = (st: string) => todays.filter((r) => r.status === st).length;
    const trendFrom = addDays(today, -29);
    const trendRows = this.ctx.attendance.activeBetween(active.map((e) => e.id), trendFrom, today);
    const trend = enumerateDates(trendFrom, today).map((d) => ({
      date: d.slice(5),
      present: trendRows.filter((r) => r.attendanceDate === d && (r.status === 'present' || r.status === 'half_day' || r.status === 'work_from_home')).length,
      absent: trendRows.filter((r) => r.attendanceDate === d && r.status === 'absent').length,
    }));
    const year = today.slice(0, 4);
    const approved = this.ctx.db
      .select()
      .from(s.leaveApplications)
      .where(and(eq(s.leaveApplications.status, 'approved'), gte(s.leaveApplications.fromDate, `${year}-01-01`), lte(s.leaveApplications.toDate, `${year}-12-31`)))
      .all();
    const types = this.ctx.leaveTypes.all();
    const leaveByType = types
      .map((t) => ({ type: t.name, days: approved.filter((a) => a.leaveTypeId === t.id).reduce((acc, a) => acc + a.totalLeaveDays, 0), color: t.color }))
      .filter((x) => x.days > 0);
    const hc = this.headcount().rows.map((r) => ({ department: String(r.department), headcount: Number(r.headcount) }));
    const upcomingTo = addDays(today, 7);
    const onLeaveSoon = this.ctx.db
      .select()
      .from(s.leaveApplications)
      .where(and(eq(s.leaveApplications.status, 'approved'), lte(s.leaveApplications.fromDate, upcomingTo), gte(s.leaveApplications.toDate, today)))
      .all()
      .map((a) => {
        const e = this.ctx.employees.byId(a.employeeId);
        return { employee: e ? this.empName(e) : '', from: a.fromDate, to: a.toDate, type: types.find((t) => t.id === a.leaveTypeId)?.name ?? '' };
      });
    return {
      today,
      cards: {
        totalActiveEmployees: active.length,
        presentToday: count('present') + count('half_day') + count('work_from_home'),
        absentToday: count('absent'),
        onLeaveToday: count('on_leave'),
        pendingLeaveApplications: this.ctx.applications.countByStatus('open'),
      },
      trend,
      leaveByType,
      headcount: hc,
      onLeaveNext7Days: onLeaveSoon,
      serverDate: localDate(this.ctx.now(), this.ctx.timezone()),
      dayCount: diffDays(trendFrom, today),
    };
  }
}
