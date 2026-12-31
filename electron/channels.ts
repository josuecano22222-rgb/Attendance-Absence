/**
 * The only operations the renderer may request. Each entry names the service method it calls.
 * Every call is authorized inside the service layer; `auth` is required for everything except login.
 * Unknown channels are rejected before any work happens.
 */
import fs from 'node:fs';
import { updateStatus, checkForUpdates, installReadyUpdate } from './updater';
import path from 'node:path';
import { type Application } from '../src/application';
import { type Actor } from '../src/application/context';
import { DomainError } from '../src/domain/errors';
import { decide, type Entity } from '../src/domain/permissions';
import { ListQuery, ReportQuery } from '../src/shared/schemas';
import { runList } from '../src/infrastructure/repositories/listing';
import { exportReport } from '../src/application/export/exporter';
import { ExportRequest, BackupRestoreInput, TableExportRequest, TableImportRequest } from '../src/shared/schemas';
import { IMPORT_TEMPLATES, type ImportKind } from '../src/application/services/imports';
import { appliedMigrationCount } from '../src/infrastructure/db/client';

export interface CallContext {
  app: Application;
  actor: Actor;
  /** Session token held only by the main process. */
  sessionToken: string;
  /** Opens a native save dialog and returns the chosen path, or null if cancelled. Provided by main. */
  saveFile: (defaultName: string, filters: { name: string; extensions: string[] }[]) => Promise<string | null>;
  /** Opens a native directory picker. */
  pickDirectory: () => Promise<string | null>;
  /** Reads a file the user picked in a native dialog (main-process only, never from renderer paths). */
  pickFile: (filters: { name: string; extensions: string[] }[]) => Promise<{ name: string; path: string } | null>;
  exportFontDir: string;
  dataDir: string;
  backupDir: string;
}

type Handler = (c: CallContext, args: unknown[]) => unknown;

const A = (args: unknown[], i: number): any => args[i];

const HR_ROLES: string[] = ['hr_user', 'hr_manager', 'system_admin'];

function requireSystemAdmin(c: CallContext): void {
  if (!c.actor.roles.includes('system_admin')) throw new DomainError('NOT_PERMITTED', 'Only a system administrator can manage updates');
}

/** Entities whose rows are narrowed for non-HR users, and the list field that identifies the employee. */
const SCOPED_ENTITIES: Record<string, 'id' | 'employee_number'> = {
  employee: 'id',
  attendance: 'employee_number',
  leave_application: 'employee_number',
  leave_ledger: 'employee_number',
  leave_allocation: 'employee_number',
};

/**
 * Authorized list read. HR roles read every row their permission allows. Everyone else is narrowed,
 * in the server, to themselves and their direct reports. The UI can't widen this.
 */
function listRead(c: CallContext, q: unknown, groupField?: string) {
  const parsed = ListQuery.parse(q);
  const entity = parsed.entity;
  const scopeField = SCOPED_ENTITIES[entity];
  const isHr = c.actor.roles.some((r) => HR_ROLES.includes(r));
  if (isHr || !scopeField) {
    c.app.ctx.authorize(c.actor, entity as never, 'read');
    return runList(c.app.ctx.sqlite, parsed, groupField);
  }
  if (!decide({ role: c.actor.roles, entity: entity as never, action: 'read', relation: { isSelf: true, isReport: false, isSameDepartment: false } })) {
    throw new DomainError('NOT_PERMITTED', `Not permitted: read on ${entity}`);
  }
  const self = c.actor.employeeId;
  const reportIds = self ? c.app.ctx.employees.all().filter((e) => e.reportsToId === self).map((e) => e.id) : [];
  const ids = [...(self ? [self] : []), ...reportIds];
  const values = scopeField === 'id' ? ids : c.app.ctx.employees.many(ids).map((e) => e.employeeNumber);
  const scoped = { ...parsed, filters: [...parsed.filters, { field: scopeField, op: 'in' as const, value: values.length ? values : ['__none__'] }] };
  return runList(c.app.ctx.sqlite, scoped, groupField);
}

export const CHANNELS: Record<string, Handler> = {
  // ---- session
  'auth.me': (c) => ({ userId: c.actor.userId, username: c.actor.username, fullName: c.app.ctx.users.byUsername(c.actor.username)?.fullName ?? c.actor.username, roles: c.actor.roles, employeeId: c.actor.employeeId ?? null }),
  'auth.logout': (c) => c.app.auth.logout(c.sessionToken),
  'auth.changePassword': (c, a) => c.app.auth.changePassword(c.actor, A(a, 0)),
  'auth.listUsers': (c) => c.app.auth.listUsers(c.actor),
  /** Minimal login directory for HR pickers (approvers): active accounts only, no roles, no credentials. */
  'org.approvers': (c) => {
    c.app.ctx.authorize(c.actor, 'employee', 'write');
    return c.app.ctx.users
      .list()
      .filter((u) => u.isActive)
      .map((u) => ({ id: u.id, fullName: u.fullName, username: u.username }));
  },
  'auth.createUser': (c, a) => c.app.auth.createUser(c.actor, A(a, 0)),
  'auth.setActive': (c, a) => c.app.auth.setActive(c.actor, A(a, 0), A(a, 1)),

  // ---- organization and masters
  'org.listMasters': (c) => c.app.people.listMasters(c.actor),
  'org.hierarchy': (c) => c.app.people.orgChart(c.actor),
  'org.listDepartments': (c) => c.app.people.listDepartments(c.actor),
  'org.createDepartment': (c, a) => c.app.people.createDepartment(c.actor, A(a, 0)),
  'org.createDesignation': (c, a) => c.app.people.createDesignation(c.actor, A(a, 0)),
  'org.createBranch': (c, a) => c.app.people.createBranch(c.actor, A(a, 0)),
  'org.createHolidayList': (c, a) => c.app.people.createHolidayList(c.actor, A(a, 0)),
  'org.addHoliday': (c, a) => c.app.people.addHoliday(c.actor, A(a, 0)),
  'org.holidays': (c, a) => {
    c.app.ctx.authorize(c.actor, 'holiday_list', 'read');
    return c.app.ctx.masters.holidaysOf(String(A(a, 0)));
  },

  // ---- employees
  'people.getEmployee': (c, a) => c.app.people.getEmployee(c.actor, A(a, 0)),
  'people.connections': (c, a) => c.app.people.connections(c.actor, A(a, 0)),
  'people.createEmployee': (c, a) => c.app.people.createEmployee(c.actor, A(a, 0)),
  'people.updateEmployee': (c, a) => c.app.people.updateEmployee(c.actor, A(a, 0), A(a, 1)),
  'people.setStatus': (c, a) => c.app.people.setStatus(c.actor, A(a, 0), A(a, 1), A(a, 2) ?? null),
  'people.bulkSetStatus': (c, a) => c.app.people.bulkSetStatus(c.actor, A(a, 0), A(a, 1)),

  // ---- generic list engine (authorized per entity)
  'list.run': (c, a) => listRead(c, A(a, 0), A(a, 1) ?? undefined),

  // ---- attendance
  'attendance.checkin': (c, a) => c.app.attendance.checkin(c.actor, A(a, 0)),
  'attendance.mark': (c, a) => c.app.attendance.markAttendance(c.actor, A(a, 0)),
  'attendance.bulkMark': (c, a) => c.app.attendance.bulkMark(c.actor, A(a, 0)),
  'attendance.cancel': (c, a) => c.app.attendance.cancelAttendance(c.actor, A(a, 0)),
  'attendance.createRequest': (c, a) => c.app.attendance.createRequest(c.actor, A(a, 0)),
  'attendance.decideRequest': (c, a) => c.app.attendance.decideRequest(c.actor, A(a, 0), A(a, 1), A(a, 2) ?? null),
  'attendance.forEmployee': (c, a) => c.app.attendance.listForEmployee(c.actor, A(a, 0), A(a, 1), A(a, 2)),

  // ---- leave
  'leave.listTypes': (c) => c.app.leave.listLeaveTypes(),
  'leave.listPeriods': (c) => c.app.leave.listPeriods(),
  'leave.listPolicies': (c) => c.app.leave.listPolicies(),
  'leave.listBlockLists': (c) => c.app.leave.listBlockLists(),
  'leave.createType': (c, a) => c.app.leave.createLeaveType(c.actor, A(a, 0)),
  'leave.createPeriod': (c, a) => c.app.leave.createLeavePeriod(c.actor, A(a, 0)),
  'leave.createPolicy': (c, a) => c.app.leave.createPolicy(c.actor, A(a, 0)),
  'leave.allocate': (c, a) => c.app.leave.allocate(c.actor, A(a, 0)),
  'leave.bulkAllocate': (c, a) => c.app.leave.bulkAllocate(c.actor, A(a, 0)),
  'leave.balanceSummary': (c, a) => c.app.leave.balanceSummary(c.actor, A(a, 0)),
  'leave.createDraft': (c, a) => c.app.leave.createDraft(c.actor, A(a, 0)),
  'leave.submit': (c, a) => c.app.leave.submit(c.actor, A(a, 0)),
  'leave.decide': (c, a) => c.app.leave.decide(c.actor, A(a, 0), A(a, 1), A(a, 2) ?? null),
  'leave.cancel': (c, a) => c.app.leave.cancel(c.actor, A(a, 0)),
  'leave.createBlockList': (c, a) => c.app.leave.createBlockList(c.actor, A(a, 0)),
  'leave.assignBlockList': (c, a) => c.app.leave.assignBlockList(c.actor, A(a, 0), A(a, 1)),
  'leave.requestCompensatory': (c, a) => c.app.leave.requestCompensatory(c.actor, A(a, 0)),
  'leave.decideCompensatory': (c, a) => c.app.leave.decideCompensatory(c.actor, A(a, 0), A(a, 1)),
  'leave.approvalsInbox': (c) => c.app.leave.approvalsInbox(c.actor),

  // ---- reports and dashboard
  'reports.run': (c, a) => c.app.reports.run(c.actor, ReportQuery.parse(A(a, 0))),
  'reports.dashboard': (c) => c.app.reports.dashboard(c.actor),
  'reports.export': async (c, a) => {
    const req = ExportRequest.parse(A(a, 0));
    const result = c.app.reports.run(c.actor, req.report);
    const out = await exportReport(result, req, { fontDir: c.exportFontDir, generatedAt: c.app.ctx.now() });
    const ext = req.format === 'xlsx' ? 'xlsx' : req.format;
    const filters = [{ name: req.format.toUpperCase(), extensions: [ext] }];
    const target = await c.saveFile(out.fileName, filters);
    if (!target) return { saved: false };
    fs.writeFileSync(target, out.buffer);
    c.app.ctx.audit.record({ userId: c.actor.userId, username: c.actor.username, action: 'export', entity: 'report', entityId: req.report.report, before: null, after: { format: req.format, rows: result.rows.length } });
    return { saved: true, path: path.basename(target), rows: result.rows.length };
  },

  // ---- imports (file picked natively)
  'imports.pickAndRun': async (c, a) => {
    const kind = A(a, 0) as 'employees' | 'attendance' | 'leave_allocations';
    const dry = A(a, 1) === true;
    const picked = await c.pickFile([{ name: 'Spreadsheet or CSV', extensions: ['csv', 'xlsx'] }]);
    if (!picked) return { cancelled: true };
    const isXlsx = picked.path.toLowerCase().endsWith('.xlsx');
    const data = fs.readFileSync(picked.path, isXlsx ? 'base64' : 'utf8');
    return c.app.imports.run(c.actor, kind, isXlsx ? 'xlsx' : 'csv', data, dry);
  },
  'imports.templateCsv': (_c, a) => {
    const kind = A(a, 0) as ImportKind;
    const cols = IMPORT_TEMPLATES[kind];
    if (!cols) throw new DomainError('VALIDATION', `Unknown import kind: ${String(kind)}`);
    return { fileName: `${kind}-template.csv`, content: `${cols.join(',')}\n` };
  },

  // ---- unified table workspace (every table: CRUD, bulk, numbering, counts, search, export, import, i18n)
  'tables.catalog': (c) => c.app.tables.catalog(c.actor),
  'tables.columns': (c, a) => c.app.tables.columns(c.actor, String(A(a, 0))),
  'tables.linkOptions': (c, a) => c.app.tables.linkOptions(c.actor, String(A(a, 0)), a[1] ? String(A(a, 1)) : undefined),
  'tables.addOption': (c, a) => c.app.tables.addFieldOption(c.actor, A(a, 0)),
  'tables.list': (c, a) => c.app.tables.list(c.actor, A(a, 0)),
  'tables.get': (c, a) => c.app.tables.get(c.actor, String(A(a, 0)), String(A(a, 1))),
  'tables.create': (c, a) => c.app.tables.create(c.actor, String(A(a, 0)), A(a, 1)),
  'tables.update': (c, a) => c.app.tables.update(c.actor, String(A(a, 0)), String(A(a, 1)), A(a, 2)),
  'tables.delete': (c, a) => c.app.tables.delete(c.actor, String(A(a, 0)), String(A(a, 1))),
  'tables.bulkDelete': (c, a) => c.app.tables.bulkDelete(c.actor, String(A(a, 0)), A(a, 1) as string[]),
  'tables.bulkUpdate': (c, a) => c.app.tables.bulkUpdate(c.actor, String(A(a, 0)), A(a, 1) as string[], A(a, 2)),
  'tables.action': (c, a) => c.app.tables.rowAction(c.actor, String(A(a, 0)), A(a, 1) as string[], String(A(a, 2)), (A(a, 3) as string | null | undefined) ?? null),
  'tables.numbering': (c, a) => c.app.tables.numbering(c.actor, String(A(a, 0))),
  'tables.translations': (c) => c.app.tables.translations(),
  'tables.savedFilters': (c, a) => c.app.tables.savedFilters(c.actor, String(A(a, 0))),
  'tables.saveFilter': (c, a) => c.app.tables.saveFilter(c.actor, String(A(a, 0)), String(A(a, 1)), A(a, 2) as unknown[]),
  'tables.deleteSavedFilter': (c, a) => c.app.tables.deleteSavedFilter(c.actor, String(A(a, 0))),
  'tables.template': (c, a) => c.app.tables.template(String(A(a, 0))),
  'tables.import': (c, a) => c.app.tables.import(c.actor, TableImportRequest.parse(A(a, 0))),
  'tables.pickAndImport': async (c, a) => {
    const table = String(A(a, 0));
    const dry = A(a, 1) !== false;
    const picked = await c.pickFile([{ name: 'Spreadsheet or CSV', extensions: ['csv', 'xlsx'] }]);
    if (!picked) return { cancelled: true };
    const isXlsx = picked.path.toLowerCase().endsWith('.xlsx');
    const data = fs.readFileSync(picked.path, isXlsx ? 'base64' : 'utf8');
    return { cancelled: false, ...(await c.app.tables.import(c.actor, { table, format: isXlsx ? 'xlsx' : 'csv', data, dryRun: dry })) };
  },
  'tables.export': async (c, a) => {
    const req = TableExportRequest.parse(A(a, 0));
    const out = await c.app.tables.export(c.actor, req, { fontDir: c.exportFontDir });
    const ext = out.extension;
    const target = await c.saveFile(out.fileName, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (!target) return { saved: false };
    fs.writeFileSync(target, out.buffer);
    c.app.ctx.audit.record({ userId: c.actor.userId, username: c.actor.username, action: 'export', entity: 'report', entityId: req.query.table, after: { format: req.format, rows: out.buffer.length } });
    return { saved: true, path: path.basename(target) };
  },

  // ---- system, settings, notifications, audit
  'system.getSettings': (c) => c.app.system.getSettings(c.actor),
  // ---- updates (system administrators only)
  'updates.status': (c) => {
    requireSystemAdmin(c);
    return updateStatus();
  },
  'updates.check': async (c) => {
    requireSystemAdmin(c);
    return checkForUpdates();
  },
  'updates.install': (c) => {
    requireSystemAdmin(c);
    c.app.ctx.audit.record({ userId: c.actor.userId, username: c.actor.username, action: 'update', entity: 'settings', entityId: 'updates', after: { event: 'install_update_requested' } });
    return { started: installReadyUpdate() };
  },
  'system.updateSettings': (c, a) => c.app.system.updateSettings(c.actor, A(a, 0)),
  'system.setTimezone': (c, a) => c.app.system.setTimezone(c.actor, A(a, 0)),
  'system.notifications': (c) => c.app.system.notifications(c.actor),
  'system.markNotificationsRead': (c) => c.app.system.markNotificationsRead(c.actor),
  'system.timeline': (c, a) => c.app.system.timeline(c.actor, A(a, 0), A(a, 1)),
  'system.addComment': (c, a) => c.app.system.addComment(c.actor, A(a, 0), A(a, 1), A(a, 2)),
  'system.auditLog': (c, a) => c.app.system.auditLog(c.actor, A(a, 0) ?? 200),
  'system.search': (c, a) => c.app.system.search(c.actor, A(a, 0)),
  'system.backup': (c) => c.app.system.backup(c.actor, c.backupDir),
  'system.verifyBackup': (c, a) => c.app.system.verifyBackup(BackupRestoreInput.parse(A(a, 0)).path, appliedMigrationCount(c.app.ctx.sqlite)),
  /** Picks a backup file natively, verifies it, and stages it. Applied on next launch, before the DB opens. */
  'system.stageRestore': async (c) => {
    const picked = await c.pickFile([{ name: 'HRMS backup', extensions: ['sqlite'] }]);
    if (!picked) return { cancelled: true };
    const r = c.app.system.stageRestore(c.actor, picked.path, c.dataDir, appliedMigrationCount(c.app.ctx.sqlite));
    return { cancelled: false, pending: path.basename(r.pending), backupCreatedAt: r.manifest.createdAt };
  },
  'system.pickBackupDirectory': async (c) => ({ path: await c.pickDirectory() }),

  /** Saves renderer-generated text (e.g. an import template) through a native save dialog. */
  'files.saveText': async (c, a) => {
    const name = String(A(a, 0) ?? 'file.txt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
    const content = String(A(a, 1) ?? '');
    if (content.length > 5_000_000) throw new DomainError('VALIDATION', 'File is too large');
    const ext = name.includes('.') ? name.split('.').pop()! : 'txt';
    const target = await c.saveFile(name, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (!target) return { saved: false };
    fs.writeFileSync(target, content, 'utf8');
    return { saved: true };
  },
};

/** Channel names visible to the renderer, used by the preload allowlist and tests. */
export const CHANNEL_NAMES = Object.keys(CHANNELS);
