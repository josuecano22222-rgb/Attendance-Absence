/**
 * Generic, server-side list engine. Every entity is described by a registry entry that
 * maps FIELD NAMES to SQL expressions. Filters and sorts can only reference registered
 * fields, so user input is never interpolated into SQL (values are always bound).
 */
import type Database from 'better-sqlite3';
import { type ListQuery } from '../../shared/schemas';

export interface ListEntity {
  from: string;
  /** field -> SQL expression (must be a literal from this registry). */
  fields: Record<string, { expr: string; label: string; type: string }>;
  /** Fields that the free-text search box matches (LIKE). */
  searchable: string[];
  /** Default sort. */
  defaultSort: { field: string; dir: 'asc' | 'desc' };
  /** Fields that can be used as group-by in the sidebar. */
  groupBy?: string[];
  /** Base WHERE clause, e.g. to exclude cancelled documents. */
  baseWhere?: string;
  /** Column that holds the record id. */
  idExpr: string;
}

const EMPLOYEE_JOIN = `FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN designations g ON g.id = e.designation_id
  LEFT JOIN branches b ON b.id = e.branch_id
  LEFT JOIN employees r ON r.id = e.reports_to_id`;

export const LIST_REGISTRY: Record<string, ListEntity> = {
  employee: {
    from: EMPLOYEE_JOIN,
    idExpr: 'e.id',
    fields: {
      id: { expr: 'e.id', label: 'ID', type: 'text' },
      employee_number: { expr: 'e.employee_number', label: 'Employee', type: 'text' },
      full_name: { expr: "trim(e.first_name || ' ' || coalesce(e.middle_name || ' ', '') || e.last_name)", label: 'Full name', type: 'text' },
      status: { expr: 'e.status', label: 'Status', type: 'text' },
      department: { expr: 'coalesce(d.name, \'\')', label: 'Department', type: 'text' },
      designation: { expr: 'coalesce(g.name, \'\')', label: 'Designation', type: 'text' },
      branch: { expr: 'coalesce(b.name, \'\')', label: 'Branch', type: 'text' },
      employment_type: { expr: 'e.employment_type', label: 'Employment type', type: 'text' },
      gender: { expr: "coalesce(e.gender, '')", label: 'Gender', type: 'text' },
      date_of_joining: { expr: 'e.date_of_joining', label: 'Date of joining', type: 'date' },
      relieving_date: { expr: "coalesce(e.relieving_date, '')", label: 'Relieving date', type: 'date' },
      reports_to: { expr: "coalesce(r.first_name || ' ' || r.last_name, '')", label: 'Reports to', type: 'text' },
      work_email: { expr: "coalesce(e.work_email, '')", label: 'Work email', type: 'text' },
      phone: { expr: "coalesce(e.phone, '')", label: 'Phone', type: 'text' },
    },
    searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'e.work_email'],
    defaultSort: { field: 'employee_number', dir: 'asc' },
    groupBy: ['status', 'department', 'designation', 'branch', 'employment_type'],
  },
  attendance: {
    from: `FROM attendance a
      JOIN employees e ON e.id = a.employee_id
      LEFT JOIN departments d ON d.id = e.department_id`,
    idExpr: 'a.id',
    baseWhere: 'a.docstatus != 2',
    fields: {
      id: { expr: 'a.id', label: 'ID', type: 'text' },
      attendance_date: { expr: 'a.attendance_date', label: 'Date', type: 'date' },
      employee_number: { expr: 'e.employee_number', label: 'Employee', type: 'text' },
      employee_name: { expr: "(e.first_name || ' ' || e.last_name)", label: 'Name', type: 'text' },
      department: { expr: "coalesce(d.name, '')", label: 'Department', type: 'text' },
      status: { expr: 'a.status', label: 'Status', type: 'text' },
      working_hours: { expr: 'a.working_hours', label: 'Working hours', type: 'number' },
      late_entry: { expr: 'a.late_entry', label: 'Late entry', type: 'bool' },
      early_exit: { expr: 'a.early_exit', label: 'Early exit', type: 'bool' },
      source: { expr: 'a.source', label: 'Source', type: 'text' },
      absence_reason: { expr: "coalesce(a.absence_reason, '')", label: 'Absence reason', type: 'text' },
    },
    searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)"],
    defaultSort: { field: 'attendance_date', dir: 'desc' },
    groupBy: ['status', 'department', 'source'],
  },
  leave_application: {
    from: `FROM leave_applications la
      JOIN employees e ON e.id = la.employee_id
      JOIN leave_types lt ON lt.id = la.leave_type_id
      LEFT JOIN departments d ON d.id = e.department_id`,
    idExpr: 'la.id',
    fields: {
      id: { expr: 'la.id', label: 'ID', type: 'text' },
      employee_number: { expr: 'e.employee_number', label: 'Employee', type: 'text' },
      employee_name: { expr: "(e.first_name || ' ' || e.last_name)", label: 'Name', type: 'text' },
      department: { expr: "coalesce(d.name, '')", label: 'Department', type: 'text' },
      leave_type: { expr: 'lt.name', label: 'Leave type', type: 'text' },
      from_date: { expr: 'la.from_date', label: 'From', type: 'date' },
      to_date: { expr: 'la.to_date', label: 'To', type: 'date' },
      total_leave_days: { expr: 'la.total_leave_days', label: 'Days', type: 'number' },
      half_day: { expr: 'la.half_day', label: 'Half day', type: 'bool' },
      status: { expr: 'la.status', label: 'Status', type: 'text' },
      posting_date: { expr: 'la.posting_date', label: 'Posting date', type: 'date' },
      docstatus: { expr: 'la.docstatus', label: 'Docstatus', type: 'number' },
    },
    searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'lt.name'],
    defaultSort: { field: 'posting_date', dir: 'desc' },
    groupBy: ['status', 'leave_type', 'department'],
  },
  leave_ledger: {
    from: `FROM leave_ledger_entries l
      JOIN employees e ON e.id = l.employee_id
      JOIN leave_types lt ON lt.id = l.leave_type_id`,
    idExpr: 'l.id',
    fields: {
      id: { expr: 'l.id', label: 'ID', type: 'text' },
      employee_number: { expr: 'e.employee_number', label: 'Employee', type: 'text' },
      leave_type: { expr: 'lt.name', label: 'Leave type', type: 'text' },
      transaction_type: { expr: 'l.transaction_type', label: 'Transaction', type: 'text' },
      leaves: { expr: 'l.leaves', label: 'Leaves', type: 'number' },
      from_date: { expr: 'l.from_date', label: 'From', type: 'date' },
      expires_on: { expr: "coalesce(l.expires_on, '')", label: 'Expires on', type: 'date' },
      reference_type: { expr: 'l.reference_type', label: 'Reference', type: 'text' },
      reference_id: { expr: 'l.reference_id', label: 'Reference ID', type: 'text' },
      created_at: { expr: 'l.created_at', label: 'Created at', type: 'date' },
    },
    searchable: ['e.employee_number', 'lt.name'],
    defaultSort: { field: 'created_at', dir: 'desc' },
    groupBy: ['transaction_type', 'leave_type'],
  },
  leave_allocation: {
    from: `FROM leave_allocations a
      JOIN employees e ON e.id = a.employee_id
      JOIN leave_types lt ON lt.id = a.leave_type_id`,
    idExpr: 'a.id',
    fields: {
      id: { expr: 'a.id', label: 'ID', type: 'text' },
      employee_number: { expr: 'e.employee_number', label: 'Employee', type: 'text' },
      leave_type: { expr: 'lt.name', label: 'Leave type', type: 'text' },
      from_date: { expr: 'a.from_date', label: 'From', type: 'date' },
      to_date: { expr: 'a.to_date', label: 'To', type: 'date' },
      new_leaves: { expr: 'a.new_leaves', label: 'New leaves', type: 'number' },
      carry_forwarded_leaves: { expr: 'a.carry_forwarded_leaves', label: 'Carried forward', type: 'number' },
      total_leaves: { expr: 'a.total_leaves', label: 'Total', type: 'number' },
    },
    searchable: ['e.employee_number', 'lt.name'],
    defaultSort: { field: 'from_date', dir: 'desc' },
    groupBy: ['leave_type'],
  },
  department: {
    from: 'FROM departments d LEFT JOIN departments p ON p.id = d.parent_id',
    idExpr: 'd.id',
    fields: {
      id: { expr: 'd.id', label: 'ID', type: 'text' },
      name: { expr: 'd.name', label: 'Department', type: 'text' },
      parent: { expr: "coalesce(p.name, '')", label: 'Parent', type: 'text' },
      is_group: { expr: 'd.is_group', label: 'Is group', type: 'bool' },
    },
    searchable: ['d.name'],
    defaultSort: { field: 'name', dir: 'asc' },
  },
};

export interface ListSummary {
  /** Number of rows matching the filters across all pages. */
  total: number;
  /** Sum of every numeric column across all matching rows (not just the current page). */
  numericTotals: Record<string, number>;
}

export interface ListResult {
  columns: { key: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** 1-based index of the first row on this page (0 when empty). */
  rowFrom: number;
  /** 1-based index of the last row on this page. */
  rowTo: number;
  groups: { field: string; values: { value: string; count: number }[] } | null;
  summary: ListSummary;
}

/**
 * Executes a query against a registry entry. Field names and SQL expressions come only from
 * the registry; values are always bound, so user input is never interpolated into SQL.
 */
export function runListSpec(sqlite: Database.Database, entity: ListEntity, q: ListQuery, name: string, groupField?: string, opts: { all?: boolean; maxRows?: number } = {}): ListResult {
  const fieldOf = (specField: string) => {
    const f = entity.fields[specField];
    if (!f) throw new Error(`Unknown field "${specField}" for ${name}`);
    return f;
  };

  const where: string[] = [];
  if (entity.baseWhere) where.push(entity.baseWhere);
  const params: (string | number)[] = [];

  if (q.search && q.search.trim() && entity.searchable.length) {
    const term = `%${q.search.trim()}%`;
    where.push(`(${entity.searchable.map((c) => `${c} LIKE ?`).join(' OR ')})`);
    for (let i = 0; i < entity.searchable.length; i++) params.push(term);
  }

  for (const f of q.filters) {
    const def = fieldOf(f.field);
    const col = def.expr;
    switch (f.op) {
      case 'is_set':
        where.push(`(${col} IS NOT NULL AND ${col} != '')`);
        break;
      case 'in': {
        const arr = Array.isArray(f.value) ? f.value : [String(f.value ?? '')];
        if (arr.length === 0) where.push('0');
        else {
          where.push(`${col} IN (${arr.map(() => '?').join(',')})`);
          params.push(...arr);
        }
        break;
      }
      case 'between': {
        const arr = Array.isArray(f.value) ? f.value : [];
        if (arr.length !== 2) throw new Error('between needs two values');
        where.push(`${col} BETWEEN ? AND ?`);
        params.push(arr[0]!, arr[1]!);
        break;
      }
      case 'like':
        where.push(`${col} LIKE ?`);
        params.push(`%${String(f.value ?? '')}%`);
        break;
      default: {
        const op = f.op;
        where.push(`${col} ${op} ?`);
        const v = f.value;
        params.push(typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number));
      }
    }
  }

  if (groupField) fieldOf(groupField); // validates the group field belongs to the registry

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortField = q.sortBy ? fieldOf(q.sortBy) : fieldOf(entity.defaultSort.field);
  const sortDir = q.sortBy ? q.sortDir : entity.defaultSort.dir;
  const selectCols = Object.entries(entity.fields).map(([k, def]) => `${def.expr} AS "${k}"`).join(', ');

  const total = (sqlite.prepare(`SELECT COUNT(*) AS n ${entity.from} ${whereSql}`).get(...params) as { n: number }).n;
  const offset = (q.page - 1) * q.pageSize;
  const limitSql = opts.all ? (opts.maxRows ? 'LIMIT ?' : '') : 'LIMIT ? OFFSET ?';
  const limitParams = opts.all ? (opts.maxRows ? [opts.maxRows] : []) : [q.pageSize, offset];
  const rows = sqlite
    .prepare(
      `SELECT ${entity.idExpr} AS "__id", ${selectCols} ${entity.from} ${whereSql}
       ORDER BY ${sortField.expr} ${sortDir === 'desc' ? 'DESC' : 'ASC'}, ${entity.idExpr} ASC
       ${limitSql}`,
    )
    .all(...params, ...limitParams) as Record<string, unknown>[];

  // Sequential row numbering across pages (1-based).
  const start = opts.all ? 0 : offset;
  rows.forEach((r, i) => { r.__rowNo = start + i + 1; });

  let groups: ListResult['groups'] = null;
  if (groupField) {
    const g = fieldOf(groupField);
    const grouped = sqlite
      .prepare(`SELECT ${g.expr} AS v, COUNT(*) AS c ${entity.from} ${whereSql} GROUP BY ${g.expr} ORDER BY c DESC LIMIT 100`)
      .all(...params) as { v: unknown; c: number }[];
    groups = { field: groupField, values: grouped.map((r) => ({ value: String(r.v ?? ''), count: r.c })) };
  }

  // Counts and numeric totals are computed over the entire filtered set, not just one page.
  const numericCols = Object.entries(entity.fields).filter(([, d]) => d.type === 'number');
  const numericTotals: Record<string, number> = {};
  if (numericCols.length && total > 0) {
    const sums = numericCols.map(([k, d]) => `COALESCE(SUM(${d.expr}), 0) AS "${k}"`).join(', ');
    const agg = sqlite.prepare(`SELECT ${sums} ${entity.from} ${whereSql}`).get(...params) as Record<string, number>;
    for (const [k] of numericCols) numericTotals[k] = Math.round((Number(agg[k]) || 0) * 100) / 100;
  }

  return {
    columns: Object.entries(entity.fields).map(([key, d]) => ({ key, label: d.label, type: d.type })),
    rows,
    total,
    page: q.page,
    pageSize: q.pageSize,
    pageCount: Math.max(1, Math.ceil(total / q.pageSize)),
    rowFrom: rows.length ? start + 1 : 0,
    rowTo: rows.length ? start + rows.length : 0,
    groups,
    summary: { total, numericTotals },
  };
}

export function runList(sqlite: Database.Database, q: ListQuery, groupField?: string, opts: { all?: boolean } = {}): ListResult {
  const entity = LIST_REGISTRY[q.entity];
  if (!entity) throw new Error(`Unknown list entity: ${q.entity}`);
  return runListSpec(sqlite, entity, q, q.entity, groupField, opts);
}

/** Full (unpaginated) rows for exports, same filters and sort as the list. */
export function runAllRows(sqlite: Database.Database, q: Omit<ListQuery, 'page' | 'pageSize'>): Record<string, unknown>[] {
  return runList(sqlite, { ...q, page: 1, pageSize: 20 }, undefined, { all: true }).rows;
}
