/**
 * Unified, permission-enforced service for every table in the system.
 *
 * Capabilities: catalog with counts, paginated list with sequential numbering and numeric
 * totals, individual and bulk create/edit/delete, CSV/XLSX/PDF export, CSV/XLSX import with
 * dry-run validation, and bilingual EN/AR metadata. Complex tables delegate writes to their
 * domain services so business rules, ledger integrity and audit trails are never bypassed.
 */
import type Database from 'better-sqlite3';
import { type AppContext, type Actor } from '../context';
import { DomainError } from '../../domain/errors';
import { decide, type Action, type Entity } from '../../domain/permissions';
import { isIsoDate } from '../../domain/dates';
import { runListSpec, type ListResult } from '../../infrastructure/repositories/listing';
import { newId, nowIso } from '../../infrastructure/repositories/base';
import { exportReport, type ExportOutput } from '../export/exporter';
import { LABELS_AR } from '../export/i18n-labels';
import { parseTable } from '../services/imports';
import { arabicLabels, createInputFields, editableFields, getTable, TABLE_GROUPS, TABLE_KEYS, TABLE_REGISTRY, type TableDef, type TableField } from './registry';
import { ZodError } from 'zod';
import { TableQuery, TableExportRequest, TableAddOptionInput, ListQuery, type ExportRequest, type TableImportRequest } from '../../shared/schemas';
import type { CellValue, ReportResult } from '../services/reports';

const HR_ROLES = ['hr_user', 'hr_manager', 'system_admin'];
const MAX_EXPORT_ROWS = 5000;

export interface TableCapabilities {
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
  export: boolean;
  import: boolean;
  immutable: boolean;
  readOnly: boolean;
}

export interface CatalogEntry {
  key: string;
  label: string;
  labelAr: string;
  group: string;
  total: number;
  capabilities: TableCapabilities;
  sequence: string | null;
}

export interface SelectOptionMeta {
  value: string;
  label: string;
  labelAr: string;
  sublabel?: string;
  custom?: boolean;
}

export interface FieldLinkMeta {
  table: string;
  label: string;
  labelAr: string;
  primaryField: string;
  secondaryField?: string;
  roleDefault?: string;
  canCreate: boolean;
  quickFields: string[];
}

export interface ColumnMeta {
  key: string;
  label: string;
  labelAr: string;
  type: string;
  editable: boolean;
  input: boolean;
  required: boolean;
  extensible?: boolean;
  options?: SelectOptionMeta[];
  link?: FieldLinkMeta | null;
  default?: unknown;
  hint?: string;
  hintAr?: string;
  jsonArray?: boolean;
  list: boolean;
}

export interface TableListResult extends ListResult {
  key: string;
  label: string;
  labelAr: string;
  columns: (ListResult['columns'][number] & { labelAr: string; editable: boolean; required: boolean; options?: TableField['options']; list: boolean })[];
  capabilities: TableCapabilities;
  numbering: { rowFrom: number; rowTo: number; nextValue: number | null; sequence: string | null };
  groups: ListResult['groups'];
}

export interface TableImportReport {
  table: string;
  format: 'csv' | 'xlsx';
  dryRun: boolean;
  totalRows: number;
  valid: number;
  committed: boolean;
  errors: { row: number; column?: string; message: string }[];
  preview: Record<string, unknown>[];
}

function grant(actor: Actor, entity: Entity, action: Action): boolean {
  const all = { isSelf: false, isReport: false, isSameDepartment: false };
  if (action === 'read') {
    return decide({ role: actor.roles, entity, action, relation: { isSelf: true, isReport: true, isSameDepartment: true } });
  }
  return decide({ role: actor.roles, entity, action, relation: all });
}

export interface DomainServices {
  auth: import('../services/auth').AuthService;
  people: import('../services/people').PeopleService;
  attendance: import('../services/attendance').AttendanceService;
  leave: import('../services/leave').LeaveService;
}

export class TableService {
  constructor(
    private readonly ctx: AppContext,
    private readonly services: DomainServices,
    private readonly exportFontDir = '',
  ) {}

  capabilities(actor: Actor, def: TableDef): TableCapabilities {
    const immutable = !!def.immutable;
    const readOnly = !!def.readOnly || immutable;
    const canRead = grant(actor, def.entity, 'read');
    return {
      read: canRead,
      create: canRead && !readOnly && grant(actor, def.entity, 'create'),
      update: canRead && !readOnly && def.updateMode !== 'none' && grant(actor, def.entity, 'write'),
      delete: canRead && !readOnly && def.deleteMode !== 'none' && grant(actor, def.entity, 'delete'),
      export: canRead && !!def.exportable && grant(actor, def.entity, 'export'),
      import: canRead && !readOnly && !!def.importable && grant(actor, def.entity, 'create'),
      immutable,
      readOnly,
    };
  }

  private require(actor: Actor, def: TableDef, action: 'read' | 'create' | 'update' | 'delete' | 'export' | 'import'): TableCapabilities {
    const caps = this.capabilities(actor, def);
    if (!caps.read) throw new DomainError('NOT_PERMITTED', `Not permitted: read on ${def.key}`);
    if (action !== 'read' && !caps[action]) {
      throw new DomainError('NOT_PERMITTED', `Not permitted: ${action} on ${def.key}`);
    }
    return caps;
  }

  /** Row-level SQL scoping for non-HR users (self and direct reports only). */
  private scopeFilters(actor: Actor, def: TableDef): { field: string; op: 'in'; value: string[] }[] {
    if (actor.roles.some((r) => HR_ROLES.includes(r))) return [];
    if (def.userScopeExpr) {
      return [{ field: '__scope', op: 'in', value: [actor.userId] }];
    }
    if (!def.scopeExpr) return [];
    const self = actor.employeeId;
    const ids = self ? [self, ...this.ctx.employees.all().filter((e) => e.reportsToId === self).map((e) => e.id)] : [];
    return [{ field: '__scope', op: 'in', value: ids.length ? ids : ['__none__'] }];
  }

  private effectiveDef(def: TableDef): TableDef {
    const expr = def.userScopeExpr ?? def.scopeExpr;
    if (!expr) return def;
    return { ...def, fields: { ...def.fields, __scope: { key: '__scope', label: '', labelAr: '', expr, type: 'text' } } };
  }

  private nextSequence(name: string): number {
    const row = this.ctx.sqlite.prepare('SELECT current_value FROM number_series WHERE name = ?').get(name) as { current_value: number } | undefined;
    return (row?.current_value ?? 0) + 1;
  }

  /** Catalog of every table the actor may read, with live counts and capabilities. */
  catalog(actor: Actor): { groups: typeof TABLE_GROUPS; tables: CatalogEntry[]; localeLabels: Record<string, string> } {
    const tables: CatalogEntry[] = [];
    for (const key of TABLE_KEYS) {
      const def = TABLE_REGISTRY[key]!;
      const caps = this.capabilities(actor, def);
      if (!caps.read) continue;
      const scoped = this.effectiveDef(def);
      const filters = this.scopeFilters(actor, def);
      const where = scoped.baseWhere ? `WHERE ${scoped.baseWhere}` : '';
      const clauses: string[] = [];
      const params: (string | number)[] = [];
      if (scoped.baseWhere) clauses.push(scoped.baseWhere);
      for (const f of filters) {
        clauses.push(`${scoped.fields.__scope!.expr} IN (${f.value.map(() => '?').join(',')})`);
        params.push(...f.value);
      }
      const sqlWhere = clauses.length ? `WHERE ${clauses.join(' AND ')}` : where;
      const total = (this.ctx.sqlite.prepare(`SELECT COUNT(*) AS n ${scoped.from} ${sqlWhere}`).get(...params) as { n: number }).n;
      tables.push({
        key, label: def.label, labelAr: def.labelAr, group: def.group, total, capabilities: caps,
        sequence: def.sequence ?? null,
      });
    }
    return { groups: TABLE_GROUPS, tables, localeLabels: arabicLabels() };
  }

  private canonicalFieldKey(rawKey: string): string {
    const snake = this.fromCamel(rawKey);
    if (snake === 'scope_id') return 'department_id';
    return snake;
  }

  private fkSpec(rawKey: string): Omit<FieldLinkMeta, 'label' | 'labelAr' | 'canCreate'> | undefined {
    const key = this.canonicalFieldKey(rawKey);
    switch (key) {
      case 'department_id':
      case 'parent_id':
      case 'departments':
        return { table: 'departments', primaryField: 'name', quickFields: ['name', 'parent_id', 'is_group'] };
      case 'designation_id':
      case 'designations':
        return { table: 'designations', primaryField: 'name', quickFields: ['name'] };
      case 'branch_id':
      case 'branches':
        return { table: 'branches', primaryField: 'name', quickFields: ['name'] };
      case 'holiday_list_id':
      case 'holiday_lists':
        return { table: 'holiday_lists', primaryField: 'name', quickFields: ['name', 'from_date', 'to_date', 'weekly_offs'] };
      case 'leave_type_id':
      case 'leave_types':
        return { table: 'leave_types', primaryField: 'name', quickFields: ['name', 'max_leaves_allowed', 'is_half_day_allowed', 'color'] };
      case 'leave_period_id':
      case 'leave_periods':
        return { table: 'leave_periods', primaryField: 'name', quickFields: ['name', 'from_date', 'to_date', 'is_active'] };
      case 'policy_id':
      case 'default_leave_policy_id':
      case 'leave_policies':
        return { table: 'leave_policies', primaryField: 'name', quickFields: ['name'] };
      case 'block_list_id':
      case 'leave_block_list_id':
      case 'leave_block_lists':
        return { table: 'leave_block_lists', primaryField: 'name', quickFields: ['name'] };
      case 'employee_id':
      case 'reports_to_id':
      case 'employees':
        return {
          table: 'employees',
          primaryField: 'first_name',
          secondaryField: 'last_name',
          quickFields: ['first_name', 'last_name', 'date_of_joining', 'department_id', 'designation_id', 'branch_id'],
        };
      case 'user_id':
      case 'leave_approver_user_id':
      case 'approver_user_id':
      case 'users':
        return {
          table: 'users',
          primaryField: 'full_name',
          roleDefault: key === 'leave_approver_user_id' || key === 'approver_user_id' ? 'leave_approver' : 'employee',
          quickFields: ['full_name', 'username', 'role', 'password', 'email'],
        };
      default:
        return undefined;
    }
  }

  private linkMetaFor(actor: Actor, rawKey: string): FieldLinkMeta | null {
    const spec = this.fkSpec(rawKey);
    if (!spec) return null;
    const targetDef = TABLE_REGISTRY[spec.table];
    if (!targetDef) return null;
    const caps = this.capabilities(actor, targetDef);
    return {
      ...spec,
      label: targetDef.label,
      labelAr: targetDef.labelAr,
      canCreate: caps.create,
    };
  }

  private customOptionsStore(): Record<string, SelectOptionMeta[]> {
    return this.ctx.settings.get<Record<string, SelectOptionMeta[]>>('customFieldOptions', {});
  }

  private mergedFieldOptions(field: TableField): SelectOptionMeta[] | undefined {
    const store = this.customOptionsStore();
    const custom = store[field.key] ?? [];
    if (!field.options && !custom.length) return undefined;
    const base: SelectOptionMeta[] = (field.options ?? []).map((o) => ({ ...o }));
    const seen = new Set(base.map((o) => o.value.toLowerCase()));
    for (const c of custom) {
      if (!seen.has(c.value.toLowerCase())) {
        base.push({ ...c, custom: true });
        seen.add(c.value.toLowerCase());
      }
    }
    return base;
  }

  addFieldOption(actor: Actor, raw: unknown): SelectOptionMeta {
    const input = TableAddOptionInput.parse(raw);
    const def = getTable(input.table);
    const canonical = this.canonicalFieldKey(input.field);
    const field = def.fields[canonical] ?? def.fields[input.field];
    if (!field || !field.extensible) {
      throw new DomainError('VALIDATION', `Field "${input.field}" on ${def.label} does not support custom options`);
    }
    const canMutate = grant(actor, def.entity, 'create') || grant(actor, def.entity, 'write');
    if (!canMutate) throw new DomainError('NOT_PERMITTED', `Not permitted to extend options on ${def.label}`);
    const labelEn = input.label.trim();
    const labelAr = (input.labelAr?.trim() || labelEn);
    const val = (input.value?.trim() || labelEn);
    const store = this.customOptionsStore();
    const list = [...(store[field.key] ?? [])];
    const existing = [...(field.options ?? []), ...list].find(
      (o) => o.value.toLowerCase() === val.toLowerCase() || o.label.toLowerCase() === labelEn.toLowerCase() || o.labelAr === labelAr,
    );
    if (existing) return { value: existing.value, label: existing.label, labelAr: existing.labelAr };
    const created: SelectOptionMeta = { value: val, label: labelEn, labelAr, custom: true };
    list.push(created);
    this.ctx.settings.set('customFieldOptions', { ...store, [field.key]: list });
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: def.entity, entityId: `${def.key}.${field.key}`, after: created });
    return created;
  }

  private fkEntries(rawKey: string): { value: string; label: string; labelAr: string; sublabel?: string; aliases: string[] }[] | undefined {
    const fieldKey = this.canonicalFieldKey(rawKey);
    const simple = (table: string, order = 'name') =>
      (this.ctx.sqlite.prepare(`SELECT id, name FROM ${table} ORDER BY ${order}`).all() as { id: string; name: string }[])
        .map((r) => ({ value: r.id, label: r.name, labelAr: r.name, aliases: [r.id, r.name] }));
    switch (fieldKey) {
      case 'department_id':
      case 'parent_id':
      case 'departments':
        return (this.ctx.sqlite.prepare(`
          SELECT d.id, d.name, d.is_group, p.name AS parent_name
          FROM departments d LEFT JOIN departments p ON p.id = d.parent_id
          ORDER BY d.name
        `).all() as { id: string; name: string; is_group: number; parent_name: string | null }[])
          .filter((r) => fieldKey !== 'parent_id' || Boolean(r.is_group))
          .map((r) => ({
            value: r.id,
            label: r.name,
            labelAr: r.name,
            sublabel: [r.is_group ? 'Group' : '', r.parent_name ?? ''].filter(Boolean).join(' · ') || undefined,
            aliases: [r.id, r.name],
          }));
      case 'designation_id':
      case 'designations':
        return simple('designations');
      case 'branch_id':
      case 'branches':
        return simple('branches');
      case 'holiday_list_id':
      case 'holiday_lists':
        return (this.ctx.sqlite.prepare('SELECT id, name, from_date, to_date FROM holiday_lists ORDER BY name').all() as { id: string; name: string; from_date: string; to_date: string }[])
          .map((r) => ({ value: r.id, label: r.name, labelAr: r.name, sublabel: `${r.from_date} → ${r.to_date}`, aliases: [r.id, r.name] }));
      case 'leave_type_id':
      case 'leave_types':
        return (this.ctx.sqlite.prepare('SELECT id, name, max_leaves_allowed FROM leave_types ORDER BY name').all() as { id: string; name: string; max_leaves_allowed: number | null }[])
          .map((r) => ({ value: r.id, label: r.name, labelAr: r.name, sublabel: r.max_leaves_allowed !== null ? `${r.max_leaves_allowed}d` : undefined, aliases: [r.id, r.name] }));
      case 'leave_period_id':
      case 'leave_periods':
        return (this.ctx.sqlite.prepare('SELECT id, name, from_date, to_date FROM leave_periods ORDER BY from_date DESC').all() as { id: string; name: string; from_date: string; to_date: string }[])
          .map((r) => ({ value: r.id, label: r.name, labelAr: r.name, sublabel: `${r.from_date} → ${r.to_date}`, aliases: [r.id, r.name] }));
      case 'policy_id':
      case 'default_leave_policy_id':
      case 'leave_policies':
        return simple('leave_policies');
      case 'block_list_id':
      case 'leave_block_list_id':
      case 'leave_block_lists':
        return simple('leave_block_lists');
      case 'employee_id':
      case 'reports_to_id':
      case 'employees':
        return (this.ctx.sqlite.prepare(`
          SELECT e.id, e.employee_number, e.first_name, e.last_name, d.name AS dept, g.name AS desig
          FROM employees e
          LEFT JOIN departments d ON d.id = e.department_id
          LEFT JOIN designations g ON g.id = e.designation_id
          ORDER BY e.employee_number
        `).all() as { id: string; employee_number: string; first_name: string; last_name: string; dept: string | null; desig: string | null }[])
          .map((e) => {
            const full = `${e.first_name} ${e.last_name}`.trim();
            const lbl = `${e.employee_number} — ${full}`;
            return {
              value: e.id,
              label: lbl,
              labelAr: lbl,
              sublabel: [e.desig, e.dept].filter(Boolean).join(' · ') || undefined,
              aliases: [e.id, e.employee_number, full, lbl],
            };
          });
      case 'user_id':
      case 'leave_approver_user_id':
      case 'approver_user_id':
      case 'users':
        return (this.ctx.sqlite.prepare('SELECT id, username, full_name, role, is_active FROM users ORDER BY username').all() as { id: string; username: string; full_name: string; role: string; is_active: number }[])
          .filter((u) => Boolean(u.is_active))
          .map((u) => {
            const lbl = `${u.full_name} (${u.username})`;
            return { value: u.id, label: lbl, labelAr: lbl, sublabel: u.role, aliases: [u.id, u.username, u.full_name, lbl] };
          });
      default:
        return undefined;
    }
  }

  private resolveFk(fieldKey: string, val: string): string {
    const entries = this.fkEntries(fieldKey);
    if (!entries) return val;
    const needle = val.trim().toLowerCase();
    const hit = entries.find((e) => e.aliases.some((a) => a.trim().toLowerCase() === needle));
    return hit ? hit.value : val;
  }

  private buildColumnMeta(actor: Actor, f: TableField, includeLinks = true): ColumnMeta {
    const mergedOpts = this.mergedFieldOptions(f);
    const fk = (f.editable || f.input) && !mergedOpts ? this.fkEntries(f.key) : undefined;
    const options = mergedOpts ?? fk?.map(({ value, label, labelAr, sublabel }) => ({ value, label, labelAr, sublabel }));
    const link = includeLinks && (f.editable || f.input) && !mergedOpts ? this.linkMetaFor(actor, f.key) : null;
    const type = fk ? 'select' : f.type;
    return {
      key: f.key, label: f.label, labelAr: f.labelAr, type,
      editable: !!f.editable, input: !!f.input, required: !!f.required,
      extensible: !!f.extensible, options, link,
      default: Array.isArray(f.default) ? f.default.join(',') : f.default,
      hint: f.hint, hintAr: f.hintAr, jsonArray: f.jsonArray, list: !!f.list,
    };
  }

  /** Column/field metadata for forms, column chooser and translated headers. */
  columns(actor: Actor, table: string): { table: string; label: string; labelAr: string; columns: ColumnMeta[]; groups: string[]; capabilities: TableCapabilities; workflowActions: string[]; today: string } {
    const def = getTable(table);
    this.require(actor, def, 'read');
    const columns: ColumnMeta[] = Object.values(def.fields).map((f) => this.buildColumnMeta(actor, f, true));
    const workflowActions = this.workflowActions(actor, def);
    return { table, label: def.label, labelAr: def.labelAr, columns, groups: def.groupBy ?? [], capabilities: this.capabilities(actor, def), workflowActions, today: this.ctx.today() };
  }

  /**
   * Live options + target quick-create schema for any linked or extensible dropdown field
   * (accepts camelCase form field names, snake_case column keys, or target table keys).
   */
  linkOptions(actor: Actor, fieldOrTable: string, hostTable?: string): {
    options: SelectOptionMeta[];
    link: FieldLinkMeta | null;
    targetColumns: ColumnMeta[];
    extensible: boolean;
    hostTable: string | null;
    canonicalField: string;
    today: string;
  } {
    const canonical = this.canonicalFieldKey(fieldOrTable);
    const resolvedHost = hostTable && TABLE_REGISTRY[hostTable] ? hostTable : null;
    if (resolvedHost) this.require(actor, getTable(resolvedHost), 'read');

    const link = this.linkMetaFor(actor, fieldOrTable);
    if (link) {
      const targetDef = getTable(link.table);
      // Scope check: actor must be able to read target OR read/write employees/requests for approver pickers.
      const isApproverLookup = canonical === 'leave_approver_user_id' || canonical === 'approver_user_id';
      if (!this.capabilities(actor, targetDef).read && !(isApproverLookup && grant(actor, 'employee', 'read'))) {
        return { options: [], link: { ...link, canCreate: false }, targetColumns: [], extensible: false, hostTable: resolvedHost, canonicalField: canonical, today: this.ctx.today() };
      }
      let entries = this.fkEntries(fieldOrTable) ?? [];
      // Scope employee options for non-HR users to self + reports
      if (link.table === 'employees' && !actor.roles.some((r) => HR_ROLES.includes(r))) {
        const self = actor.employeeId;
        const allowed = new Set(self ? [self, ...this.ctx.employees.all().filter((e) => e.reportsToId === self).map((e) => e.id)] : []);
        entries = entries.filter((e) => allowed.has(e.value));
      }
      const targetColumns = link.canCreate
        ? Object.values(targetDef.fields).filter((tf) => tf.editable || tf.input).map((tf) => this.buildColumnMeta(actor, tf, true))
        : [];
      return {
        options: entries.map(({ value, label, labelAr, sublabel }) => ({ value, label, labelAr, sublabel })),
        link,
        targetColumns,
        extensible: false,
        hostTable: resolvedHost,
        canonicalField: canonical,
        today: this.ctx.today(),
      };
    }

    // Check extensible / static field options on explicit hostTable (or unambiguous employee fields)
    const def = resolvedHost
      ? getTable(resolvedHost)
      : canonical === 'gender' || canonical === 'employment_type'
        ? TABLE_REGISTRY.employees
        : canonical === 'absence_reason'
          ? TABLE_REGISTRY.attendance
          : undefined;
    const field = def?.fields[canonical];
    if (def && field) {
      const canExtend = !!field.extensible && (grant(actor, def.entity, 'create') || grant(actor, def.entity, 'write'));
      return {
        options: this.mergedFieldOptions(field) ?? [],
        link: null,
        targetColumns: [],
        extensible: canExtend,
        hostTable: def.key,
        canonicalField: field.key,
        today: this.ctx.today(),
      };
    }
    return { options: [], link: null, targetColumns: [], extensible: false, hostTable: resolvedHost, canonicalField: canonical, today: this.ctx.today() };
  }

  private workflowActions(actor: Actor, def: TableDef): string[] {
    const isHrOrApprover = actor.roles.some((r) => ['leave_approver', 'hr_user', 'hr_manager', 'system_admin'].includes(r));
    switch (def.key) {
      case 'attendance_requests':
        return isHrOrApprover ? ['approve', 'reject'] : [];
      case 'leave_applications': {
        const out: string[] = [];
        if (decide({ role: actor.roles, entity: 'leave_application', action: 'submit', relation: { isSelf: true, isReport: true, isSameDepartment: true } })) out.push('submit');
        if (actor.roles.some((r) => ['leave_approver', 'hr_manager', 'system_admin'].includes(r))) out.push('approve', 'reject');
        if (decide({ role: actor.roles, entity: 'leave_application', action: 'cancel', relation: { isSelf: true, isReport: true, isSameDepartment: true } })) out.push('cancel');
        return out;
      }
      case 'compensatory_requests':
        return actor.roles.some((r) => ['leave_approver', 'hr_manager', 'system_admin'].includes(r)) ? ['approve', 'reject'] : [];
      case 'notifications':
        return ['mark_read', 'mark_unread'];
      default:
        return [];
    }
  }

  list(actor: Actor, raw: unknown): TableListResult {
    const q = TableQuery.parse(raw);
    const def = getTable(q.table);
    this.require(actor, def, 'read');
    const effective = this.effectiveDef(def);
    const filters = [...q.filters, ...this.scopeFilters(actor, def)];
    const query: ListQuery = { entity: def.key, search: q.search, filters, sortBy: q.sortBy, sortDir: q.sortDir, page: q.page, pageSize: q.pageSize };
    const base: ListResult = runListSpec(this.ctx.sqlite, effective, query, def.key, q.groupBy, { all: q.all, maxRows: q.all ? MAX_EXPORT_ROWS : undefined });
    const visible = q.columns && q.columns.length ? q.columns : def.listFields;
    const requested = new Set(q.columns);
    const columns = base.columns
      .filter((c) => (q.columns ? requested.has(c.key) : def.listFields.includes(c.key)))
      .map((c) => {
        const f = def.fields[c.key]!;
        return { ...c, label: f.label, labelAr: f.labelAr, editable: !!f.editable, required: !!f.required, options: f.options, list: visible.includes(c.key) };
      });
    return {
      ...base,
      key: def.key,
      label: def.label,
      labelAr: def.labelAr,
      columns,
      capabilities: this.capabilities(actor, def),
      numbering: {
        rowFrom: base.rowFrom,
        rowTo: base.rowTo,
        nextValue: def.sequence ? this.nextSequence(def.sequence) : null,
        sequence: def.sequence ?? null,
      },
      groups: base.groups,
    };
  }

  get(actor: Actor, table: string, id: string): Record<string, unknown> {
    const def = getTable(table);
    this.require(actor, def, 'read');
    const effective = this.effectiveDef(def);
    const scoped = runListSpec(this.ctx.sqlite, { ...effective, fields: { ...effective.fields, __id: { label: '', expr: def.idExpr, type: 'text' } } },
      ListQuery.parse({ entity: def.key, filters: [...this.scopeFilters(actor, def), { field: '__id', op: '=', value: id }], page: 1, pageSize: 20 }), def.key);
    if (!scoped.rows.length) throw new DomainError('NOT_FOUND', `${def.label} record not found`);
    const idCol = def.idColumn ?? 'id';
    const base = def.writeTable && idCol
      ? (this.ctx.sqlite.prepare(`SELECT * FROM ${def.writeTable} WHERE ${idCol} = ?`).get(id) as Record<string, unknown> | undefined) ?? {}
      : {};
    const { __rowNo: _r, __id: _i, __scope: _s, ...aliased } = scoped.rows[0] as Record<string, unknown>;
    void _r; void _i; void _s;
    return { ...base, ...aliased };
  }

  // ---------- Value coercion & validation ----------

  private coerce(def: TableDef, field: TableField, raw: unknown): string | number | null {
    const label = `${field.label} (${field.key})`;
    if (raw === undefined || raw === null || raw === '') {
      if (field.required) throw new DomainError('VALIDATION', `${label} is required`);
      return null;
    }
    if (field.jsonArray) {
      const arr = Array.isArray(raw) ? raw.map(String) : String(raw).split(',').map((s) => s.trim()).filter(Boolean);
      const nums = arr.map((x) => Number(x));
      if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) throw new DomainError('VALIDATION', `${label} must contain weekday numbers 0–6`);
      return JSON.stringify([...new Set(nums)].sort((a, b) => a - b));
    }
    if (field.type === 'bool') {
      if (typeof raw === 'boolean') return raw ? 1 : 0;
      const v = String(raw).trim().toLowerCase();
      if (['1', 'true', 'yes', 'y', 'نعم'].includes(v)) return 1;
      if (['0', 'false', 'no', 'n', 'لا'].includes(v)) return 0;
      throw new DomainError('VALIDATION', `${label} must be Yes or No`);
    }
    if (field.type === 'number') {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) throw new DomainError('VALIDATION', `${label} must be a number`);
      return n;
    }
    if (field.type === 'date') {
      const s = String(raw).trim();
      if (!isIsoDate(s)) throw new DomainError('VALIDATION', `${label} must be a valid date (YYYY-MM-DD)`);
      return s;
    }
    if (field.type === 'datetime') {
      const s = String(raw).trim();
      if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?)?)?$/.test(s)) {
        throw new DomainError('VALIDATION', `${label} must be a valid date or timestamp`);
      }
      return s.replace(' ', 'T');
    }
    let s = String(raw).trim();
    const merged = this.mergedFieldOptions(field);
    if (merged) {
      const lower = s.toLowerCase();
      const matched = merged.find((o) => o.value === s || o.value.toLowerCase() === lower || o.label.toLowerCase() === lower || o.labelAr === s);
      if (matched) {
        s = matched.value;
      } else if (!field.extensible) {
        throw new DomainError('VALIDATION', `${label} must be one of: ${merged.map((o) => o.value).join(', ')}`);
      }
    } else {
      s = this.resolveFk(field.key, s);
    }
    if (field.type === 'json') {
      if (s.startsWith('{') || s.startsWith('[')) JSON.parse(s);
      return s;
    }
    return s;
  }

  /** Throws a friendly DomainError for SQLite constraint failures. */
  private constraintError(e: unknown, def: TableDef): never {
    const msg = String(e instanceof Error ? e.message : e);
    if (msg.includes('UNIQUE')) throw new DomainError('CONFLICT', `A ${def.label.toLowerCase()} record with these values already exists`);
    if (msg.includes('FOREIGN KEY')) throw new DomainError('CONFLICT', 'A linked record does not exist, or this record is still referenced by other records');
    if (msg.includes('CHECK')) throw new DomainError('VALIDATION', `Invalid value: ${msg}`);
    if (msg.includes('append-only')) throw new DomainError('VALIDATION', `${def.label} is append-only and cannot be modified or deleted`);
    throw e;
  }

  private validateDomainWrite(def: TableDef, values: Record<string, unknown>, id?: string): void {
    const get = (k: string) => values[k];
    switch (def.key) {
      case 'holiday_lists':
        if (get('from_date') && get('to_date') && String(get('from_date')) > String(get('to_date'))) {
          throw new DomainError('VALIDATION', 'From date must be on or before to date');
        }
        break;
      case 'holidays': {
        const listId = String(get('holiday_list_id') ?? '');
        const date = String(get('holiday_date') ?? '');
        const list = this.ctx.masters.holidayList(listId);
        if (!list) throw new DomainError('NOT_FOUND', 'Holiday list not found');
        if (date && (date < list.fromDate || date > list.toDate)) throw new DomainError('VALIDATION', 'Holiday must fall within the holiday list period');
        break;
      }
      case 'leave_periods':
      case 'leave_block_dates':
        if (get('from_date') && get('to_date') && String(get('from_date')) > String(get('to_date'))) {
          throw new DomainError('VALIDATION', 'From date must be on or before to date');
        }
        break;
      case 'departments': {
        const parentId = get('parent_id') ? String(get('parent_id')) : null;
        if (parentId) {
          if (parentId === id) throw new DomainError('VALIDATION', 'A department cannot be its own parent');
          const parent = this.ctx.masters.department(parentId);
          if (!parent) throw new DomainError('NOT_FOUND', 'Parent department not found');
          if (!parent.isGroup && get('is_group') !== 1) throw new DomainError('VALIDATION', 'Parent department must be a group');
        }
        break;
      }
      case 'leave_types':
        if (get('is_compensatory') === 1 && !id && this.ctx.leaveTypes.compensatory()) {
          throw new DomainError('CONFLICT', 'A compensatory leave type already exists');
        }
        break;
      case 'users':
        if (id) {
          const current = this.ctx.users.byId(id);
          if (current?.role === 'system_admin' && (get('role') && get('role') !== 'system_admin' || get('is_active') === 0)) {
            const admins = this.ctx.users.list().filter((u) => u.role === 'system_admin' && u.isActive);
            if (admins.length <= 1) throw new DomainError('VALIDATION', 'The last active system administrator cannot be disabled or demoted');
          }
        }
        break;
      case 'attendance': {
        const empId = String(get('employee_id') ?? '');
        const date = String(get('attendance_date') ?? '');
        if (empId && date) {
          const existing = this.ctx.attendance.activeOn(empId, date);
          if (existing && existing.id !== id) throw new DomainError('DUPLICATE_ATTENDANCE', `Attendance already marked (${existing.status}) on ${date}`);
        }
        if (id && !empId && !date) {
          const current = this.ctx.sqlite.prepare('SELECT employee_id, attendance_date FROM attendance WHERE id = ?').get(id) as { employee_id: string; attendance_date: string } | undefined;
          if (current) {
            const existing = this.ctx.attendance.activeOn(current.employee_id, current.attendance_date);
            if (existing && existing.id !== id) throw new DomainError('DUPLICATE_ATTENDANCE', 'Another active attendance row exists for this employee and date');
          }
        }
        break;
      }
    }
  }

  private toCamel(key: string): string {
    return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  }

  private fromCamel(key: string): string {
    return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  }

  private resolveOptionOrFk(f: TableField | undefined, key: string, v: string): string {
    if (f) {
      const merged = this.mergedFieldOptions(f);
      if (merged) {
        const s = v.trim();
        const lower = s.toLowerCase();
        const matched = merged.find((o) => o.value === s || o.value.toLowerCase() === lower || o.label.toLowerCase() === lower || o.labelAr === s);
        if (matched) return matched.value;
      }
    }
    return this.resolveFk(key, v);
  }

  private domainCreate(actor: Actor, def: TableDef, raw: Record<string, unknown>): string {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      const f = def.fields[k];
      if (f?.type === 'bool' && (v === 1 || v === 0)) normalized[k] = v === 1;
      else if (typeof v === 'string' && v.trim() !== '') normalized[k] = this.resolveOptionOrFk(f, k, v);
      else normalized[k] = v;
    }
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(normalized).map(([k, v]) => [this.toCamel(k), v]));
    if (def.key === 'attendance' && body.date === undefined && body.attendanceDate !== undefined) {
      body.date = body.attendanceDate;
    }
    if ((def.key === 'leave_allocations' || def.key === 'leave_applications') && body.from === undefined && body.fromDate !== undefined) {
      body.from = body.fromDate;
    }
    if ((def.key === 'leave_allocations' || def.key === 'leave_applications') && body.to === undefined && body.toDate !== undefined) {
      body.to = body.toDate;
    }
    try {
      switch (def.key) {
        case 'employees':
          return this.services.people.createEmployee(actor, body);
        case 'attendance':
          return this.services.attendance.markAttendance(actor, body);
        case 'leave_allocations':
          return this.services.leave.allocate(actor, body);
        case 'leave_applications': {
          const id = this.services.leave.createDraft(actor, body);
          if (raw.submit === true) this.services.leave.submit(actor, id);
          return id;
        }
        case 'compensatory_requests':
          return this.services.leave.requestCompensatory(actor, body);
        case 'users':
          return this.services.auth.createUser(actor, body);
        default:
          throw new DomainError('VALIDATION', `Domain create is not configured for ${def.key}`);
      }
    } catch (e) {
      if (e instanceof ZodError) {
        throw new DomainError('VALIDATION', e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
      }
      throw e;
    }
  }

  private domainUpdate(actor: Actor, def: TableDef, id: string, raw: Record<string, unknown>): void {
    if (def.key === 'employees') {
      const normalized: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        normalized[k] = typeof v === 'string' && v.trim() !== '' ? this.resolveOptionOrFk(def.fields[k], k, v) : v;
      }
      this.services.people.updateEmployee(actor, id, Object.fromEntries(Object.entries(normalized).map(([k, v]) => [this.toCamel(k), v])));
    }
  }

  private domainDelete(actor: Actor, def: TableDef, id: string): void {
    const row = this.ctx.sqlite.prepare(`SELECT * ${def.from} WHERE ${def.idExpr} = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) throw new DomainError('NOT_FOUND', `${def.label} record not found`);
    switch (def.deleteMode) {
      case 'void':
        if (def.key === 'attendance') this.services.attendance.cancelAttendance(actor, id);
        else if (def.key === 'leave_applications') this.services.leave.cancel(actor, id);
        else throw new DomainError('VALIDATION', `Void action is not configured for ${def.key}`);
        break;
      default:
        this.genericDelete(actor, def, id);
    }
  }

  private genericDelete(actor: Actor, def: TableDef, id: string): void {
    if (!def.writeTable) throw new DomainError('VALIDATION', `${def.label} cannot be deleted`);
    if (def.key === 'leave_block_allowed_users') {
      const [blockListId, userId] = id.split(':');
      const before = this.ctx.sqlite.prepare('SELECT * FROM leave_block_allowed_users WHERE block_list_id = ? AND user_id = ?').get(blockListId, userId);
      if (!before) throw new DomainError('NOT_FOUND', `${def.label} record not found`);
      this.ctx.sqlite.prepare('DELETE FROM leave_block_allowed_users WHERE block_list_id = ? AND user_id = ?').run(blockListId, userId);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'delete', entity: def.entity, entityId: id, before });
      return;
    }
    const idCol = def.idColumn ?? 'id';
    if (!idCol) throw new DomainError('VALIDATION', `${def.label} has no single primary key`);
    const before = this.ctx.sqlite.prepare(`SELECT * FROM ${def.writeTable} WHERE ${idCol} = ?`).get(id);
    if (!before) throw new DomainError('NOT_FOUND', `${def.label} record not found`);
    // Deleting an employee would orphan their documents (FK references); keep lifecycle via status.
    if (def.key === 'employees') throw new DomainError('VALIDATION', 'Employees cannot be deleted; change the status to Left instead to preserve history');
    try {
      this.ctx.sqlite.prepare(`DELETE FROM ${def.writeTable} WHERE ${idCol} = ?`).run(id);
    } catch (e) {
      this.constraintError(e, def);
    }
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'delete', entity: def.entity, entityId: id, before });
  }

  /** Creates one record. Returns the created id (record number for domain tables). */
  create(actor: Actor, table: string, raw: unknown): { id: string; number?: string } {
    const def = getTable(table);
    this.require(actor, def, 'create');
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    // Allow a compact `{ values: {...} }` envelope too.
    const body = input.values && typeof input.values === 'object' ? (input.values as Record<string, unknown>) : input;
    return this.ctx.db.transaction(() => {
      if (def.createMode === 'domain') {
        const id = this.domainCreate(actor, def, body);
        let number: string | undefined;
        if (def.key === 'employees') {
          number = (this.ctx.sqlite.prepare('SELECT employee_number FROM employees WHERE id = ?').get(id) as { employee_number: string } | undefined)?.employee_number;
        }
        return { id, number };
      }
      if (!def.writeTable) throw new DomainError('VALIDATION', `${def.label} cannot be created`);
      const cols: string[] = [];
      const vals: (string | number | null)[] = [];
      const record: Record<string, unknown> = {};
      for (const field of editableFields(def)) {
        if (!(field.key in body) && field.default === undefined && !field.required) continue;
        const rawVal = field.key in body ? body[field.key] : field.default;
        const v = this.coerce(def, field, rawVal);
        if (v !== null || field.required || field.key in body) {
          cols.push(field.column!);
          vals.push(v);
          record[field.key] = v;
        }
      }
      const id = def.idColumn === ''
        ? (def.key === 'leave_block_allowed_users' ? `${record.block_list_id}:${record.user_id}` : '')
        : newId();
      if (def.idColumn !== '') {
        cols.push(def.idColumn ?? 'id');
        vals.push(id);
      }
      if (def.hasTimestamps) {
        const t = nowIso();
        cols.push('created_at', 'updated_at');
        vals.push(t, t);
      }
      this.validateDomainWrite(def, record);
      const sql = `INSERT INTO ${def.writeTable} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
      try {
        this.ctx.sqlite.prepare(sql).run(...vals);
      } catch (e) {
        this.constraintError(e, def);
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: def.entity, entityId: id, after: record });
      return { id };
    });
  }

  update(actor: Actor, table: string, id: string, raw: unknown): { id: string } {
    const def = getTable(table);
    this.require(actor, def, 'update');
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const body = input.values && typeof input.values === 'object' ? (input.values as Record<string, unknown>) : input;
    return this.ctx.db.transaction(() => {
      if (def.updateMode === 'domain') {
        this.domainUpdate(actor, def, id, body);
        return { id };
      }
      if (!def.writeTable) throw new DomainError('VALIDATION', `${def.label} cannot be updated`);
      const idCol = def.idColumn ?? 'id';
      const current = idCol ? this.ctx.sqlite.prepare(`SELECT * FROM ${def.writeTable} WHERE ${idCol} = ?`).get(id) as Record<string, unknown> | undefined : undefined;
      if (idCol && !current) throw new DomainError('NOT_FOUND', `${def.label} record not found`);
      const cols: string[] = [];
      const vals: (string | number | null)[] = [];
      const record: Record<string, unknown> = {};
      for (const field of editableFields(def)) {
        if (!(field.key in body)) continue;
        const v = this.coerce(def, field, body[field.key]);
        cols.push(field.column!);
        vals.push(v);
        record[field.key] = v;
      }
      if (cols.length === 0) throw new DomainError('VALIDATION', 'No editable fields were supplied');
      if (def.hasTimestamps) {
        cols.push('updated_at');
        vals.push(nowIso());
      }
      this.validateDomainWrite(def, { ...current, ...record }, id);
      const sets = cols.map((c) => `${c} = ?`).join(', ');
      try {
        this.ctx.sqlite.prepare(`UPDATE ${def.writeTable} SET ${sets} WHERE ${idCol} = ?`).run(...vals, id);
      } catch (e) {
        this.constraintError(e, def);
      }
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'update', entity: def.entity, entityId: id, before: current, after: record });
      return { id };
    });
  }

  delete(actor: Actor, table: string, id: string): { id: string } {
    const def = getTable(table);
    this.require(actor, def, 'delete');
    return this.ctx.db.transaction(() => {
      this.domainDelete(actor, def, id);
      return { id };
    });
  }

  bulkDelete(actor: Actor, table: string, ids: string[]): { deleted: number; ids: string[] } {
    const def = getTable(table);
    this.require(actor, def, 'delete');
    const unique = [...new Set(ids)].slice(0, 5000);
    if (!unique.length) throw new DomainError('VALIDATION', 'Select at least one record');
    return this.ctx.db.transaction(() => {
      for (const id of unique) this.domainDelete(actor, def, id);
      return { deleted: unique.length, ids: unique };
    });
  }

  bulkUpdate(actor: Actor, table: string, ids: string[], values: unknown): { updated: number; ids: string[] } {
    const def = getTable(table);
    this.require(actor, def, 'update');
    const unique = [...new Set(ids)].slice(0, 5000);
    if (!unique.length) throw new DomainError('VALIDATION', 'Select at least one record');
    const body = values && typeof values === 'object' ? (values as Record<string, unknown>) : {};
    return this.ctx.db.transaction(() => {
      for (const id of unique) this.update(actor, table, id, body);
      return { updated: unique.length, ids: unique };
    });
  }

  /** Execute a domain workflow action on one or many rows atomically. */
  rowAction(actor: Actor, table: string, ids: string[], action: string, note?: string | null): { affected: number } {
    const def = getTable(table);
    this.require(actor, def, 'read');
    const unique = [...new Set(ids)].slice(0, 5000);
    if (!unique.length) throw new DomainError('VALIDATION', 'Select at least one record');
    const allowed = this.workflowActions(actor, def);
    if (!allowed.includes(action)) throw new DomainError('NOT_PERMITTED', `Action "${action}" is not permitted on ${def.label}`);
    return this.ctx.db.transaction(() => {
      for (const id of unique) {
        if (def.key === 'attendance_requests' && (action === 'approve' || action === 'reject')) {
          this.services.attendance.decideRequest(actor, id, action, note ?? null);
        } else if (def.key === 'leave_applications') {
          if (action === 'submit') this.services.leave.submit(actor, id);
          else if (action === 'approve' || action === 'reject') this.services.leave.decide(actor, id, action, note ?? null);
          else if (action === 'cancel') this.services.leave.cancel(actor, id);
        } else if (def.key === 'compensatory_requests' && (action === 'approve' || action === 'reject')) {
          this.services.leave.decideCompensatory(actor, id, action);
        } else if (def.key === 'notifications') {
          // Ensure row belongs to actor unless HR/admin
          this.get(actor, 'notifications', id);
          const ts = action === 'mark_read' ? nowIso() : null;
          this.ctx.sqlite.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(ts, id);
        }
      }
      return { affected: unique.length };
    });
  }

  /** Next generated number for tables with a number series (used for numbering hints in the UI). */
  numbering(actor: Actor, table: string): { sequence: string | null; nextValue: number | null; prefix: string | null } {
    const def = getTable(table);
    this.require(actor, def, 'read');
    if (!def.sequence) return { sequence: null, nextValue: null, prefix: null };
    const prefix = def.sequence === 'employee' ? (this.ctx.settings.get<{ employeeIdPrefix?: string }>('hrSettings', {}).employeeIdPrefix ?? 'EMP') : null;
    return { sequence: def.sequence, nextValue: this.nextSequence(def.sequence), prefix };
  }

  // ---------- Export ----------

  /** Exports the filtered table (all matching rows, not just the current page) as CSV/XLSX/PDF. */
  async export(actor: Actor, raw: unknown, opts?: { fontDir?: string; generatedAt?: Date }): Promise<ExportOutput> {
    const req = TableExportRequest.parse(raw);
    const def = getTable(req.query.table);
    this.require(actor, def, 'export');
    const locale = req.locale;
    const labelOf = (en: string, ar?: string) => (locale === 'ar' ? (ar ?? LABELS_AR[en] ?? en) : en);
    const rows = this.list(actor, { ...req.query, page: 1, pageSize: 20, all: true, columns: undefined }).rows.slice(0, MAX_EXPORT_ROWS);
    const numbered = rows.map((r, i) => ({ ...r, __rowNo: i + 1 }));
    const picked = req.columns && req.columns.length ? req.columns : ['__rowNo', ...def.listFields];
    const columns = [
      { key: '__rowNo', label: 'No.', type: 'number' },
      ...picked.filter((k) => k !== '__rowNo').map((k) => {
        const f = def.fields[k];
        if (!f) throw new DomainError('VALIDATION', `Unknown column "${k}" for ${def.key}`);
        const type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'code' ? 'code' : 'text';
        return { key: k, label: f.label, type };
      }),
    ];
    const total = this.list(actor, { ...req.query, page: 1, pageSize: 20 }).total;
    const summary: { label: string; value: unknown }[] = [{ label: 'Total rows', value: total }];
    const nums = Object.entries(this.list(actor, { ...req.query, page: 1, pageSize: 20 }).summary.numericTotals);
    for (const [k, v] of nums) if (columns.some((c) => c.key === k)) summary.push({ label: `Total ${def.fields[k]?.label ?? k}`, value: v });
    const result: ReportResult = {
      key: 'headcount',
      title: req.title ?? labelOf(def.label, def.labelAr),
      subtitle: labelOf('Table') + ': ' + labelOf(def.label, def.labelAr),
      columns: columns.map((c) => ({ ...c, label: labelOf(c.label, c.key === '__rowNo' ? 'رقم' : def.fields[c.key]?.labelAr) })) as ReportResult['columns'],
      rows: numbered as ReportResult['rows'],
      summary: summary.map((s) => ({ label: labelOf(s.label), value: s.value as CellValue })),
    };
    const exportReq = {
      report: { report: 'headcount' },
      format: req.format,
      columns: result.columns.map((c) => c.key),
      title: result.title,
      locale,
      landscape: req.landscape,
      includeSummary: req.includeSummary,
      paperSize: req.paperSize,
    } as ExportRequest;
    return exportReport(result, exportReq, { fontDir: opts?.fontDir ?? this.exportFontDir, generatedAt: opts?.generatedAt ?? this.ctx.now() });
  }

  // ---------- Import ----------

  template(table: string): { fileName: string; content: string } {
    const def = getTable(table);
    const fields = def.createMode === 'domain' ? createInputFields(def) : editableFields(def);
    if (!def.importable) throw new DomainError('VALIDATION', `Import is not supported for ${def.label}`);
    const cols = fields.map((f) => f.key);
    return { fileName: `${def.key}-template.csv`, content: `${cols.join(',')}\n` };
  }

  /** Validate every row first; commit all rows in one transaction only when all are valid. */
  async import(actor: Actor, raw: TableImportRequest): Promise<TableImportReport> {
    const def = getTable(raw.table);
    this.require(actor, def, 'import');
    const rows = await parseTable(raw.format, raw.data);
    if (!rows.length) throw new DomainError('VALIDATION', 'The file has no data rows');
    if (rows.length > 5000) throw new DomainError('VALIDATION', 'Import is limited to 5000 rows per file');

    const report: TableImportReport = {
      table: def.key, format: raw.format, dryRun: raw.dryRun, totalRows: rows.length,
      valid: 0, committed: false, errors: [], preview: [],
    };
    const fields = def.createMode === 'domain' ? createInputFields(def) : editableFields(def);
    const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const byKey = new Map(fields.map((f) => [norm(f.key), f]));
    const byLabel = new Map(fields.flatMap((f) => [[norm(f.label), f], [norm(f.labelAr), f]] as const));
    const lookup = (header: string) => {
      const h = norm(header);
      return byKey.get(h) ?? byLabel.get(h);
    };

    const plans: Record<string, unknown>[] = [];
    rows.forEach((r, i) => {
      const rowNo = i + 2;
      const body: Record<string, unknown> = {};
      for (const [header, value] of Object.entries(r)) {
        const field = lookup(header);
        if (!field) continue;
        try {
          body[field.key] = this.coerce(def, field, value);
        } catch (e) {
          report.errors.push({ row: rowNo, column: field.key, message: (e as Error).message });
        }
      }
      for (const f of fields) {
        if (f.required && !(f.key in body)) report.errors.push({ row: rowNo, column: f.key, message: `${f.label} is required` });
      }
      if (report.errors.length === 0 || !report.errors.some((e) => e.row === rowNo)) {
        plans.push(body);
        if (report.preview.length < 50) report.preview.push({ row: rowNo, ...body });
      }
    });
    if (report.errors.length) return report;
    report.valid = rows.length;
    if (raw.dryRun) return report;

    const rollback = Symbol('import-rollback');
    const failures: { row: number; column?: string; message: string }[] = [];
    try {
      this.ctx.db.transaction(() => {
        plans.forEach((body, i) => {
          try {
            this.create(actor, def.key, body);
          } catch (e) {
            if (e instanceof DomainError) {
              failures.push({ row: i + 2, message: e.message });
              throw rollback;
            }
            throw e;
          }
        });
      });
    } catch (e) {
      if (e !== rollback) throw e;
    }
    if (failures.length) {
      report.errors.push(...failures);
      return report;
    }
    report.committed = true;
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'import', entity: def.entity, entityId: `import-${Date.now()}`, after: { rows: rows.length } });
    return report;
  }

  /** Bilingual dictionary for the UI (all table names, column names and option values). */
  translations(): { en: Record<string, string>; ar: Record<string, string>; groups: typeof TABLE_GROUPS } {
    const ar = arabicLabels();
    const en: Record<string, string> = {};
    for (const def of Object.values(TABLE_REGISTRY)) {
      en[def.label] = def.label;
      for (const f of Object.values(def.fields)) {
        en[f.label] = f.label;
        for (const o of f.options ?? []) en[o.label] = o.label;
      }
    }
    return { en, ar, groups: TABLE_GROUPS };
  }

  // ---------- User-scoped saved filter presets ----------

  savedFilters(actor: Actor, table: string): { id: string; name: string; filters: unknown[] }[] {
    const def = getTable(table);
    this.require(actor, def, 'read');
    const rows = this.ctx.sqlite
      .prepare('SELECT id, name, filter_json FROM saved_filters WHERE user_id = ? AND entity = ? ORDER BY name ASC')
      .all(actor.userId, def.key) as { id: string; name: string; filter_json: string }[];
    return rows.map((r) => {
      try {
        const parsed = JSON.parse(r.filter_json);
        return { id: r.id, name: r.name, filters: Array.isArray(parsed) ? parsed : [] };
      } catch {
        return { id: r.id, name: r.name, filters: [] };
      }
    });
  }

  saveFilter(actor: Actor, table: string, name: string, filters: unknown[]): { id: string } {
    const def = getTable(table);
    this.require(actor, def, 'read');
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) throw new DomainError('VALIDATION', 'Filter name must be 1–80 characters');
    const json = JSON.stringify(Array.isArray(filters) ? filters : []);
    const existing = this.ctx.sqlite
      .prepare('SELECT id FROM saved_filters WHERE user_id = ? AND entity = ? AND name = ?')
      .get(actor.userId, def.key, trimmed) as { id: string } | undefined;
    if (existing) {
      this.ctx.sqlite.prepare('UPDATE saved_filters SET filter_json = ? WHERE id = ?').run(json, existing.id);
      return { id: existing.id };
    }
    const id = newId();
    this.ctx.sqlite
      .prepare('INSERT INTO saved_filters (id, user_id, entity, name, filter_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, actor.userId, def.key, trimmed, json, nowIso());
    return { id };
  }

  deleteSavedFilter(actor: Actor, id: string): { id: string } {
    this.ctx.sqlite.prepare('DELETE FROM saved_filters WHERE id = ? AND user_id = ?').run(id, actor.userId);
    return { id };
  }
}
