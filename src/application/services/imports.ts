/**
 * Bulk import for Employees, Attendance, and Leave Allocations.
 * Pipeline: parse -> validate every row -> (dry-run report) -> one transaction for all rows.
 * Any failure rolls the whole file back. Nothing is written when validation has errors.
 */
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import { type AppContext, type Actor } from '../context';
import { DomainError } from '../../domain/errors';
import { EmployeeInput } from '../../shared/schemas';
import { PeopleService } from './people';
import { AttendanceService } from './attendance';
import { LeaveService } from './leave';
import { parseDateCell } from '../../domain/import-parse';

export type ImportKind = 'employees' | 'attendance' | 'leave_allocations';

export interface ImportReport {
  kind: ImportKind;
  dryRun: boolean;
  totalRows: number;
  valid: number;
  committed: boolean;
  errors: { row: number; column?: string; message: string }[];
  preview: Record<string, string | number | null>[];
}

const MAX_ROWS = 5000;

/** Reads the cell as the text a user typed; formulas use their result and dates become YYYY-MM-DD. */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text ?? '').trim();
    if ('hyperlink' in v) return String((v as { text?: unknown }).text ?? v.hyperlink).trim();
    return '';
  }
  return String(v).trim();
}

export async function parseTable(format: 'csv' | 'xlsx', data: string): Promise<Record<string, string>[]> {
  if (format === 'csv') {
    const res = Papa.parse<Record<string, string>>(data, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_') });
    if (res.errors.length && !res.data.length) throw new DomainError('VALIDATION', `CSV parse error: ${res.errors[0]!.message}`);
    return res.data;
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(data, 'base64') as unknown as ArrayBuffer);
  } catch {
    throw new DomainError('VALIDATION', 'The file is not a valid .xlsx workbook');
  }
  const sheet = wb.worksheets[0];
  if (!sheet) throw new DomainError('VALIDATION', 'Workbook has no sheets');
  const headers: string[] = [];
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    headers[col - 1] = cellText(cell.value).trim().toLowerCase().replace(/[\s-]+/g, '_');
  });
  const rows: Record<string, string>[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: Record<string, string> = {};
    let any = false;
    headers.forEach((h, i) => {
      if (!h) return;
      const v = cellText(row.getCell(i + 1).value);
      if (v !== '') any = true;
      record[h] = v;
    });
    if (any) rows.push(record);
  });
  return rows;
}

export class ImportService {
  private readonly people: PeopleService;
  private readonly attendance: AttendanceService;
  private readonly leave: LeaveService;

  constructor(private readonly ctx: AppContext) {
    this.people = new PeopleService(ctx);
    this.attendance = new AttendanceService(ctx);
    this.leave = new LeaveService(ctx);
  }

  async run(actor: Actor, kind: ImportKind, format: 'csv' | 'xlsx', data: string, dryRun: boolean): Promise<ImportReport> {
    const rows = await parseTable(format, data);
    if (rows.length === 0) throw new DomainError('VALIDATION', 'The file has no data rows');
    if (rows.length > MAX_ROWS) throw new DomainError('VALIDATION', `Import is limited to ${MAX_ROWS} rows per file`);
    this.ctx.authorize(actor, kind === 'employees' ? 'employee' : kind === 'attendance' ? 'attendance' : 'leave_allocation', 'create');

    const report: ImportReport = { kind, dryRun, totalRows: rows.length, valid: 0, committed: false, errors: [], preview: [] };
    const plan = this.validate(kind, rows, report);
    if (report.errors.length > 0) return report;

    report.valid = rows.length;
    report.preview = plan.preview.slice(0, 50);
    if (dryRun) return report;

    try {
      this.ctx.db.transaction(() => {
        plan.apply(actor);
      });
      report.committed = true;
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'import', entity: kind, entityId: `import-${Date.now()}`, after: { rows: rows.length } });
    } catch (e) {
      if (e instanceof DomainError) report.errors.push({ row: 0, message: `Nothing was imported. ${e.message}` });
      else throw e;
    }
    return report;
  }

  private validate(kind: ImportKind, rows: Record<string, string>[], report: ImportReport): { preview: Record<string, string | number | null>[]; apply: (actor: Actor) => void } {
    const err = (row: number, message: string, column?: string) => report.errors.push({ row, message, column });
    const preview: Record<string, string | number | null>[] = [];

    if (kind === 'employees') {
      const deptByName = new Map(this.ctx.masters.departments().map((d) => [d.name.toLowerCase(), d.id]));
      const desigByName = new Map(this.ctx.masters.designations().map((d) => [d.name.toLowerCase(), d.id]));
      const branchByName = new Map(this.ctx.masters.branches().map((b) => [b.name.toLowerCase(), b.id]));
      const empByNumber = new Map(this.ctx.employees.all().map((e) => [e.employeeNumber, e]));
      const inputs: { row: number; number: string | null; input: unknown }[] = [];
      rows.forEach((r, i) => {
        const row = i + 2;
        const dept = r.department ? deptByName.get(r.department.toLowerCase()) : undefined;
        if (r.department && !dept) return err(row, `Unknown department "${r.department}"`, 'department');
        const desig = r.designation ? desigByName.get(r.designation.toLowerCase()) : undefined;
        if (r.designation && !desig) return err(row, `Unknown designation "${r.designation}"`, 'designation');
        const branch = r.branch ? branchByName.get(r.branch.toLowerCase()) : undefined;
        if (r.branch && !branch) return err(row, `Unknown branch "${r.branch}"`, 'branch');
        const manager = r.reports_to ? empByNumber.get(r.reports_to) : undefined;
        if (r.reports_to && !manager) return err(row, `Unknown reports_to "${r.reports_to}"`, 'reports_to');
        const joining = parseDateCell(r.date_of_joining ?? '');
        if (!joining) return err(row, 'date_of_joining must be a valid date (YYYY-MM-DD)', 'date_of_joining');
        const dob = r.date_of_birth ? parseDateCell(r.date_of_birth) : null;
        if (r.date_of_birth && !dob) return err(row, 'date_of_birth must be a valid date', 'date_of_birth');
        const parsed = EmployeeInput.safeParse({
          firstName: r.first_name,
          lastName: r.last_name,
          middleName: r.middle_name || null,
          gender: r.gender ? r.gender.toLowerCase() : null,
          dateOfBirth: dob,
          dateOfJoining: joining,
          status: r.status ? r.status.toLowerCase() : 'active',
          relievingDate: r.relieving_date ? parseDateCell(r.relieving_date) : null,
          departmentId: dept ?? null,
          designationId: desig ?? null,
          branchId: branch ?? null,
          employmentType: (r.employment_type || 'full_time').toLowerCase().replace(/[\s-]+/g, '_'),
          reportsToId: manager?.id ?? null,
          workEmail: r.work_email || null,
          phone: r.phone || null,
        });
        if (!parsed.success) return err(row, parsed.error.issues[0]?.message ?? 'Invalid row', parsed.error.issues[0]?.path.join('.'));
        const existing = r.employee_number ? empByNumber.get(r.employee_number) : undefined;
        inputs.push({ row, number: r.employee_number || null, input: { existingId: existing?.id ?? null, data: parsed.data } });
        preview.push({ row, action: existing ? 'update' : 'create', employee: r.employee_number || '(new)', name: `${r.first_name} ${r.last_name}`, department: r.department || '' });
      });
      return {
        preview,
        apply: (actor) => {
          for (const it of inputs) {
            const x = it.input as { existingId: string | null; data: Parameters<PeopleService['createEmployee']>[1] };
            if (x.existingId) this.people.updateEmployee(actor, x.existingId, x.data);
            else this.people.createEmployee(actor, x.data);
          }
        },
      };
    }

    if (kind === 'attendance') {
      const empByNumber = new Map(this.ctx.employees.all().map((e) => [e.employeeNumber, e]));
      const statuses = new Set(['present', 'absent', 'half_day', 'work_from_home']);
      const items: { employeeId: string; date: string; status: 'present' | 'absent' | 'half_day' | 'work_from_home'; hours: number }[] = [];
      rows.forEach((r, i) => {
        const row = i + 2;
        const emp = empByNumber.get(r.employee_number ?? '');
        if (!emp) return err(row, `Unknown employee "${r.employee_number ?? ''}"`, 'employee_number');
        const date = parseDateCell(r.date ?? '');
        if (!date) return err(row, 'date must be a valid date', 'date');
        const status = (r.status ?? '').toLowerCase().replace(/[\s-]+/g, '_');
        if (!statuses.has(status)) return err(row, 'status must be present, absent, half_day or work_from_home', 'status');
        const hours = r.working_hours ? Number(r.working_hours) : 0;
        if (Number.isNaN(hours) || hours < 0 || hours > 24) return err(row, 'working_hours must be between 0 and 24', 'working_hours');
        items.push({ employeeId: emp.id, date, status: status as typeof items[number]['status'], hours });
        preview.push({ row, employee: emp.employeeNumber, date, status, hours });
      });
      return {
        preview,
        apply: (actor) => {
          for (const it of items) {
            this.attendance.markAttendance(actor, { employeeId: it.employeeId, date: it.date, status: it.status, workingHours: it.hours, absenceReason: null });
          }
        },
      };
    }

    // leave_allocations
    const empByNumber = new Map(this.ctx.employees.all().map((e) => [e.employeeNumber, e]));
    const typeByName = new Map(this.ctx.leaveTypes.all().map((t) => [t.name.toLowerCase(), t.id]));
    const items: { employeeId: string; leaveTypeId: string; from: string; to: string; newLeaves: number; carryForward: boolean; prorate: boolean }[] = [];
    rows.forEach((r, i) => {
      const row = i + 2;
      const emp = empByNumber.get(r.employee_number ?? '');
      if (!emp) return err(row, `Unknown employee "${r.employee_number ?? ''}"`, 'employee_number');
      const typeId = typeByName.get((r.leave_type ?? '').toLowerCase());
      if (!typeId) return err(row, `Unknown leave type "${r.leave_type ?? ''}"`, 'leave_type');
      const from = parseDateCell(r.from ?? '');
      const to = parseDateCell(r.to ?? '');
      if (!from || !to || from > to) return err(row, 'from/to must be valid dates with from <= to', 'from');
      const n = Number(r.new_leaves);
      if (!Number.isFinite(n) || n <= 0) return err(row, 'new_leaves must be a positive number', 'new_leaves');
      const yn = (v: string | undefined) => ['yes', 'true', '1', 'y'].includes((v ?? '').toLowerCase());
      items.push({ employeeId: emp.id, leaveTypeId: typeId, from, to, newLeaves: n, carryForward: yn(r.carry_forward), prorate: yn(r.prorate) });
      preview.push({ row, employee: emp.employeeNumber, leave_type: r.leave_type ?? '', from, to, new_leaves: n });
    });
    return {
      preview,
      apply: (actor) => {
        for (const it of items) {
          this.leave.allocate(actor, { employeeId: it.employeeId, leaveTypeId: it.leaveTypeId, from: it.from, to: it.to, newLeaves: it.newLeaves, carryForward: it.carryForward, prorate: it.prorate });
        }
      },
    };
  }
}

/** Template files offered by the UI so the column names always match the importer. */
export const IMPORT_TEMPLATES: Record<ImportKind, string[]> = {
  employees: ['employee_number', 'first_name', 'middle_name', 'last_name', 'gender', 'date_of_birth', 'date_of_joining', 'status', 'relieving_date', 'department', 'designation', 'branch', 'employment_type', 'reports_to', 'work_email', 'phone'],
  attendance: ['employee_number', 'date', 'status', 'working_hours'],
  leave_allocations: ['employee_number', 'leave_type', 'from', 'to', 'new_leaves', 'carry_forward', 'prorate'],
};
