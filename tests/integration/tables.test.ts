import { describe, it, expect } from 'vitest';
import { setup, addEmployee, type TestEnv } from '../helpers';
import { TableService } from '../../src/application/tables/service';
import { editableFields, TABLE_KEYS, TABLE_REGISTRY, type TableField } from '../../src/application/tables/registry';
import { DomainError } from '../../src/domain/errors';
import { CHANNELS, type CallContext } from '../../electron/channels';
import { label } from '../../src/application/export/i18n-labels';
import { normalizeBilingual } from '../../src/renderer/components/LinkedSelect';

function sample(env: TestEnv, field: TableField): unknown {
  if (field.default !== undefined) return field.default;
  if (field.options?.length) return field.options[0]!.value;
  const key = field.key;
  if (key === 'user_id' || key === 'leave_approver_user_id' || key === 'approver_user_id') return env.users.admin;
  if (key === 'employee_id') return addEmployee(env, { first: `Imp${Math.random().toString(36).slice(2, 6)}` }).id;
  if (key === 'holiday_list_id') return env.holidayListId;
  if (key === 'leave_type_id') return env.annualId;
  if (key === 'department_id') return env.deptId;
  if (key === 'block_list_id') return env.app.tables.create(env.admin, 'leave_block_lists', { name: `BL ${Math.random().toString(36).slice(2, 6)}` }).id;
  if (key === 'policy_id') return env.app.tables.create(env.admin, 'leave_policies', { name: `LP ${Math.random().toString(36).slice(2, 6)}` }).id;
  if (key.endsWith('_id') && key !== 'entity_id') return '';
  if (key === 'department_id') return env.deptId;
  if (key === 'entity_id') return 'test-1';
  if (key === 'entity') return 'employee';
  if (key === 'content') return 'A test comment';
  if (field.type === 'bool') return false;
  if (field.type === 'number') return 2;
  if (field.type === 'date' || key.endsWith('_date') || key === 'from' || key === 'to') return '2027-04-01';
  if (field.type === 'datetime' || key === 'timestamp_utc') return '2027-04-01T10:00:00.000Z';
  if (field.type === 'json') return '{}';
  return `Table Test ${Math.random().toString(36).slice(2, 7)}`;
}

function ctxFor(env: ReturnType<typeof setup>, actor: CallContext['actor']): CallContext {
  return { app: env.app, actor, sessionToken: 't', saveFile: async () => null, pickDirectory: async () => null,
    pickFile: async () => null, exportFontDir: 'assets/fonts', dataDir: '', backupDir: '' };
}

async function call(c: CallContext, channel: string, ...args: unknown[]) {
  const h = CHANNELS[channel];
  if (!h) throw new Error(`no channel ${channel}`);
  return h(c, args);
}

describe('unified table workspace', () => {
  it('exposes every business table with counts, capabilities and bilingual labels', () => {
    const env = setup();
    const svc = env.app.tables;
    const cat = svc.catalog(env.admin);
    const keys = cat.tables.map((t) => t.key);
    expect(keys.length).toBe(TABLE_KEYS.length);
    expect(keys).not.toContain('sessions'); // token hashes are never exposed
    for (const key of TABLE_KEYS) {
      const entry = cat.tables.find((t) => t.key === key)!;
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.labelAr.length).toBeGreaterThan(0);
      expect(entry.capabilities.read).toBe(true);
      expect(typeof entry.total).toBe('number');
    }
    expect(cat.tables.find((t) => t.key === 'leave_ledger_entries')!.capabilities.immutable).toBe(true);
    expect(cat.tables.find((t) => t.key === 'designations')!.capabilities.create).toBe(true);
    expect(cat.tables.find((t) => t.key === 'holidays')!.total).toBeGreaterThan(0);
  });

  it('reads all 27 tables without SQL errors and translates column labels', () => {
    const env = setup();
    addEmployee(env, { first: 'Listed' });
    for (const key of TABLE_KEYS) {
      const res = env.app.tables.list(env.admin, { table: key });
      expect(Array.isArray(res.rows), key).toBe(true);
      expect(res.columns.length, key).toBeGreaterThan(0);
      for (const c of res.columns) expect(c.labelAr.length, `${key}.${c.key}`).toBeGreaterThan(0);
      expect(res.summary.total).toBe(res.total);
      expect(res.capabilities.read).toBe(true);
    }
  });

  it('numbers rows across pages, computes numeric totals over all rows, and supports search/filter/sort/group', () => {
    const env = setup();
    addEmployee(env, { first: 'Alice' });
    addEmployee(env, { first: 'Bob' });
    const svc = env.app.tables;
    const p1 = svc.list(env.admin, { table: 'employees', page: 1, pageSize: 20 });
    expect(p1.rows.map((r) => r.__rowNo)).toEqual([1, 2]);
    expect(p1.numbering.rowFrom).toBe(1);
    expect(p1.numbering.rowTo).toBe(2);
    expect(p1.numbering.sequence).toBe('employee');
    expect(p1.numbering.nextValue).toBe(3);
    const found = svc.list(env.admin, { table: 'employees', search: 'Alice' });
    expect(found.total).toBe(1);
    expect(String(found.rows[0]!.full_name)).toContain('Alice');
    const sorted = svc.list(env.admin, { table: 'employees', sortBy: 'full_name', sortDir: 'desc' });
    expect(String(sorted.rows[0]!.full_name)).toContain('Bob');
    const grouped = svc.list(env.admin, { table: 'employees', groupBy: 'status' });
    expect(grouped.groups?.values.find((g) => g.value === 'active')?.count).toBe(2);
    const selected = svc.list(env.admin, { table: 'employees', columns: ['employee_number', 'full_name'] });
    expect(selected.columns.map((c) => c.key)).toEqual(['employee_number', 'full_name']);
  });

  it('performs create, read, update and delete on EVERY generic-writable table', () => {
    const env = setup();
    const svc = env.app.tables;
    const generic = TABLE_KEYS.filter((k) => {
      const def = TABLE_REGISTRY[k]!;
      return svc.capabilities(env.admin, def).create && (def.createMode ?? 'generic') === 'generic' && def.idColumn !== '';
    });
    expect(generic.length).toBeGreaterThanOrEqual(16);
    for (const key of generic) {
      const def = TABLE_REGISTRY[key]!;
      const body: Record<string, unknown> = {};
      for (const f of editableFields(def)) {
        const v = sample(env, f);
        if (v !== '' && v !== null && v !== undefined) body[f.key] = v;
      }
      // Required fields with empty defaults must be supplied by sample().
      for (const f of editableFields(def)) if (f.required && !(f.key in body)) body[f.key] = sample(env, f);
      let created: { id: string };
      try {
        created = svc.create(env.admin, key, body);
      } catch (e) {
        throw new Error(`CREATE failed on ${key}: ${(e as Error).message} (${JSON.stringify(body)})`);
      }
      const got = svc.get(env.admin, key, created.id);
      expect(got, `GET failed on ${key}`).toBeTruthy();
      const firstEditable = editableFields(def).find((f) => !f.key.endsWith('_id') && !f.options?.length && f.type !== 'date' && f.type !== 'datetime' && f.type !== 'json') ?? editableFields(def)[0]!;
      const updateVal = firstEditable.type === 'number' ? 3 : firstEditable.type === 'bool' ? true : firstEditable.options?.length ? firstEditable.options[0]!.value : firstEditable.type === 'date' ? '2027-04-02' : `Updated ${key}`;
      try {
        svc.update(env.admin, key, created.id, { [firstEditable.key]: updateVal });
      } catch (e) {
        throw new Error(`UPDATE failed on ${key}: ${(e as Error).message}`);
      }
      const after = svc.get(env.admin, key, created.id);
      expect(String(after[firstEditable.column!]), `UPDATE did not persist on ${key}`).toContain(String(updateVal));
      if (svc.capabilities(env.admin, def).delete && def.deleteMode !== 'none') {
        svc.delete(env.admin, key, created.id);
        expect(() => svc.get(env.admin, key, created.id)).toThrow(DomainError);
      }
    }
  });

  it('delegates domain table writes so numbering, ledger, lifecycle and duplicate rules hold', () => {
    const env = setup();
    const svc = env.app.tables;
    const e1 = svc.create(env.admin, 'employees', { first_name: 'Nora', last_name: 'Khan', date_of_joining: '2026-01-01' });
    expect(e1.number).toBe('EMP-0001');
    const e2 = svc.create(env.admin, 'employees', { first_name: 'Omar', last_name: 'Ali', date_of_joining: '2026-01-01' });
    expect(e2.number).toBe('EMP-0002');
    const desig = svc.create(env.admin, 'designations', { name: 'Lead Engineer' }).id;
    svc.update(env.admin, 'employees', e1.id, { designation_id: desig });
    expect(() => svc.delete(env.admin, 'employees', e1.id)).toThrow(DomainError); // history must be preserved

    const att = svc.create(env.admin, 'attendance', { employee_id: e2.id, attendance_date: '2027-03-01', status: 'present', working_hours: 8 });
    expect(() => svc.create(env.admin, 'attendance', { employee_id: e2.id, attendance_date: '2027-03-01', status: 'absent', working_hours: 0 })).toThrow(DomainError);
    svc.delete(env.admin, 'attendance', att.id); // voids docstatus, keeps history
    const cancelled = svc.list(env.admin, { table: 'attendance', filters: [{ field: 'id', op: '=', value: att.id }] });
    expect(cancelled.total).toBe(0);

    const alloc = svc.create(env.admin, 'leave_allocations', { employee_id: e2.id, leave_type_id: env.annualId, from: '2027-01-01', to: '2027-12-31', new_leaves: 12 });
    expect(alloc.id).toBeTruthy();
    expect(() => svc.update(env.admin, 'leave_allocations', alloc.id, { new_leaves: 99 })).toThrow(DomainError);
    expect(() => svc.delete(env.admin, 'leave_allocations', alloc.id)).toThrow(DomainError);
  });

  it('protects append-only tables and supports all-or-nothing bulk actions', () => {
    const env = setup();
    const svc = env.app.tables;
    const emp = addEmployee(env, { first: 'Bulk' });
    svc.create(env.admin, 'leave_allocations', { employee_id: emp.id, leave_type_id: env.annualId, from: '2027-01-01', to: '2027-12-31', new_leaves: 5 });
    const ledger = svc.list(env.admin, { table: 'leave_ledger_entries' });
    expect(ledger.total).toBeGreaterThan(0);
    expect(() => svc.update(env.admin, 'leave_ledger_entries', String(ledger.rows[0]!.id), { leaves: 100 })).toThrow(DomainError);
    expect(() => svc.delete(env.admin, 'leave_ledger_entries', String(ledger.rows[0]!.id))).toThrow(DomainError);
    expect(() => svc.delete(env.admin, 'audit_log', String(svc.list(env.admin, { table: 'audit_log' }).rows[0]!.id))).toThrow(DomainError);

    const a = svc.create(env.admin, 'branches', { name: 'Bulk Branch A' }).id;
    const b = svc.create(env.admin, 'branches', { name: 'Bulk Branch B' }).id;
    expect(svc.bulkUpdate(env.admin, 'branches', [a], { name: 'Renamed Branch' }).updated).toBe(1);
    expect(svc.list(env.admin, { table: 'branches', search: 'Bulk Branch A' }).total).toBe(0);
    expect(svc.bulkDelete(env.admin, 'branches', [a, b]).deleted).toBe(2);
    // one bad id rolls back the whole transaction
    expect(() => svc.bulkDelete(env.admin, 'branches', [a, 'does-not-exist'])).toThrow(DomainError);
  });

  it('exports CSV, XLSX and PDF with translated Arabic headers', async () => {
    const env = setup();
    addEmployee(env, { first: 'Export' });
    const svc = env.app.tables;
    const query = { table: 'employees', page: 1, pageSize: 20 };
    const csv = await svc.export(env.admin, { query, format: 'csv', locale: 'en' }, { fontDir: 'assets/fonts' });
    expect(csv.buffer.toString('utf8')).toContain('Employee');
    expect(csv.buffer.toString('utf8')).toContain('Export');
    const ar = await svc.export(env.admin, { query, format: 'csv', locale: 'ar' }, { fontDir: 'assets/fonts' });
    expect(ar.buffer.toString('utf8')).toContain('رقم');
    expect(ar.buffer.toString('utf8')).toContain('رقم الموظف');
    const xlsx = await svc.export(env.admin, { query, format: 'xlsx', locale: 'ar' }, { fontDir: 'assets/fonts' });
    expect(xlsx.buffer.subarray(0, 2).toString()).toBe('PK');
    const pdf = await svc.export(env.admin, { query, format: 'pdf', locale: 'ar' }, { fontDir: 'assets/fonts' });
    expect(pdf.buffer.subarray(0, 4).toString()).toBe('%PDF');
    expect(label('Designation', 'ar')).toBe('المسمى الوظيفي');
    expect(svc.translations().ar['Departments']).toBe('الأقسام');
  });

  it('imports CSV/XLSX with dry-run validation and all-or-nothing commit', async () => {
    const env = setup();
    const svc = env.app.tables;
    const tpl = svc.template('designations');
    expect(tpl.content.trim()).toBe('name');
    const good = 'name\nQuality Assurance\nOperations\n';
    const dry = await svc.import(env.admin, { table: 'designations', format: 'csv', data: good, dryRun: true });
    expect(dry.valid).toBe(2);
    expect(dry.committed).toBe(false);
    expect(svc.list(env.admin, { table: 'designations', search: 'Quality' }).total).toBe(0);
    const committed = await svc.import(env.admin, { table: 'designations', format: 'csv', data: good, dryRun: false });
    expect(committed.committed).toBe(true);
    expect(svc.list(env.admin, { table: 'designations', search: 'Quality' }).total).toBe(1);

    const bad = 'name\nValid One\nQuality Assurance\n'; // duplicate unique name rolls back all rows
    const report = await svc.import(env.admin, { table: 'designations', format: 'csv', data: bad, dryRun: false });
    expect(report.errors.length).toBeGreaterThan(0);
    expect(report.committed).toBe(false);
    expect(svc.list(env.admin, { table: 'designations', search: 'Valid One' }).total).toBe(0);
  });

  it('scopes non-HR users and denies write/export operations', () => {
    const env = setup();
    const me = addEmployee(env, { first: 'Scoped', withLogin: true });
    addEmployee(env, { first: 'Invisible' });
    const svc = env.app.tables;
    const cat = svc.catalog(me.actor!);
    const designations = cat.tables.find((t) => t.key === 'designations');
    expect(designations).toBeUndefined();
    const emps = svc.list(me.actor!, { table: 'employees' });
    expect(emps.total).toBe(1);
    expect(emps.rows[0]!.id).toBe(me.id);
    expect(() => svc.create(me.actor!, 'designations', { name: 'Nope' })).toThrow(DomainError);
    expect(() => svc.update(me.actor!, 'employees', me.id, { first_name: 'Hacked' })).toThrow(DomainError);
    expect(() => svc.delete(me.actor!, 'employees', me.id)).toThrow(DomainError);
  });

  it('exposes all table operations through authorized IPC channels', async () => {
    const env = setup();
    const c = ctxFor(env, env.admin);
    const cat = (await call(c, 'tables.catalog')) as { tables: { key: string }[] };
    expect(cat.tables.length).toBe(TABLE_KEYS.length);
    const created = (await call(c, 'tables.create', 'designations', { name: 'Channel Designation' })) as { id: string };
    const listed = (await call(c, 'tables.list', { table: 'designations', search: 'Channel' })) as { total: number; rows: { id: string }[] };
    expect(listed.total).toBe(1);
    expect(((await call(c, 'tables.get', 'designations', created.id)) as { name: string }).name).toContain('Channel');
    await call(c, 'tables.update', 'designations', created.id, { name: 'Channel Updated' });
      expect(((await call(c, 'tables.columns', 'designations')) as { columns: unknown[] }).columns.length).toBeGreaterThan(0);
    expect(((await call(c, 'tables.numbering', 'employees')) as { nextValue: number }).nextValue).toBe(1);
    expect(((await call(c, 'tables.translations')) as { ar: Record<string, string> }).ar['Departments']).toBe('الأقسام');
    expect(((await call(c, 'tables.template', 'designations')) as { content: string }).content).toContain('name');
    const imp = (await call(c, 'tables.import', { table: 'designations', format: 'csv', data: 'name\nImported via Channel\n', dryRun: false })) as { committed: boolean };
    expect(imp.committed).toBe(true);
    await call(c, 'tables.bulkDelete', 'designations', [created.id]);
    const exported = (await call(c, 'tables.export', { query: { table: 'designations' }, format: 'csv', locale: 'ar' })) as { saved: boolean };
    expect(exported.saved).toBe(false); // saveFile stub returns null
  });

  it('resolves foreign-key options and imports human-readable names, numbers and Arabic labels', async () => {
    const env = setup();
    const emp = addEmployee(env, { first: 'Layla' });
    const svc = env.app.tables;
    const cols = svc.columns(env.admin, 'attendance');
    const empCol = cols.columns.find((c) => c.key === 'employee_id')!;
    expect(empCol.type).toBe('select');
    expect(empCol.options?.some((o) => o.value === emp.id && o.label.includes('EMP-0001'))).toBe(true);

    // Import attendance using EMP-0001 and Arabic status label "حاضر"
    const csv = 'التاريخ,معرّف الموظف,الحالة,ساعات العمل\n2027-03-04,EMP-0001,حاضر,8\n';
    const rep = await svc.import(env.admin, { table: 'attendance', format: 'csv', data: csv, dryRun: false });
    expect(rep.committed).toBe(true);
    const listed = svc.list(env.admin, { table: 'attendance', search: 'EMP-0001' });
    expect(listed.total).toBe(1);
    expect(listed.rows[0]!.status).toBe('present');
  });

  it('supports composite-PK block list exceptions, saved filter presets, and individual/bulk workflow actions', () => {
    const env = setup();
    const svc = env.app.tables;
    const emp = addEmployee(env, { first: 'Workflow', withLogin: true });

    // Composite-PK table CRUD
    const bl = svc.create(env.admin, 'leave_block_lists', { name: 'Year End Freeze' }).id;
    const ex = svc.create(env.admin, 'leave_block_allowed_users', { block_list_id: bl, user_id: env.users.admin });
    expect(ex.id).toBe(`${bl}:${env.users.admin}`);
    expect(svc.get(env.admin, 'leave_block_allowed_users', ex.id)).toBeTruthy();
    expect(svc.list(env.admin, { table: 'leave_block_allowed_users' }).rows[0]!.id).toBe(ex.id);
    svc.delete(env.admin, 'leave_block_allowed_users', ex.id);
    expect(svc.list(env.admin, { table: 'leave_block_allowed_users' }).total).toBe(0);

    // Saved filter presets scoped per user
    const sf = svc.saveFilter(emp.actor!, 'employees', 'Active Only', [{ field: 'status', op: '=', value: 'active' }]);
    expect(svc.savedFilters(emp.actor!, 'employees').map((x) => x.name)).toEqual(['Active Only']);
    expect(svc.savedFilters(env.admin, 'employees')).toEqual([]);
    svc.deleteSavedFilter(emp.actor!, sf.id);
    expect(svc.savedFilters(emp.actor!, 'employees')).toEqual([]);

    // Bulk workflow actions: attendance_requests approve & leave_applications submit -> approve -> cancel
    const r1 = svc.create(env.admin, 'attendance_requests', {
      employee_id: emp.id, from_date: '2027-03-03', to_date: '2027-03-03', reason: 'work_from_home', explanation: 'Remote sprint', status: 'open', docstatus: 1,
    }).id;
    svc.rowAction(env.admin, 'attendance_requests', [r1], 'approve', 'Approved');
    expect(svc.get(env.admin, 'attendance_requests', r1).status).toBe('approved');

    svc.create(env.admin, 'leave_allocations', { employee_id: emp.id, leave_type_id: env.annualId, from: '2027-01-01', to: '2027-12-31', new_leaves: 10 });
    const app = svc.create(env.admin, 'leave_applications', {
      employee_id: emp.id, leave_type_id: env.annualId, from: '2027-03-15', to: '2027-03-16', reason: 'Rest',
    }).id;
    svc.rowAction(env.admin, 'leave_applications', [app], 'submit');
    expect(svc.get(env.admin, 'leave_applications', app).status).toBe('open');
    svc.rowAction(env.admin, 'leave_applications', [app], 'approve', 'OK');
    expect(svc.get(env.admin, 'leave_applications', app).status).toBe('approved');
    svc.rowAction(env.admin, 'leave_applications', [app], 'cancel');
    expect(svc.get(env.admin, 'leave_applications', app).status).toBe('cancelled');
  });

  it('provides live linkOptions & recursive inline record creation across interconnected tables', async () => {
    const env = setup();
    const c = ctxFor(env, env.admin);

    // 1. Inspect linked metadata for Department, Branch, and Reports-To Employee inside the Employee form
    const deptLink = (await call(c, 'tables.linkOptions', 'departmentId', 'employees')) as ReturnType<TableService['linkOptions']>;
    expect(deptLink.link?.table).toBe('departments');
    expect(deptLink.link?.canCreate).toBe(true);
    expect(deptLink.link?.primaryField).toBe('name');
    expect(deptLink.targetColumns.some((col) => col.key === 'parent_id' && col.link?.table === 'departments')).toBe(true);

    const mgrLink = (await call(c, 'tables.linkOptions', 'reportsToId', 'employees')) as ReturnType<TableService['linkOptions']>;
    expect(mgrLink.link?.table).toBe('employees');
    expect(mgrLink.link?.canCreate).toBe(true);
    expect(mgrLink.link?.primaryField).toBe('first_name');
    expect(mgrLink.link?.secondaryField).toBe('last_name');

    // 2. Inline-create a Group Department, a Child Department, a Branch, and a Manager Employee (simulating LinkedSelect quick-create)
    const groupDept = env.app.tables.create(env.admin, 'departments', { name: 'قطاع التقنية', is_group: true });
    const parentChoices = env.app.tables.linkOptions(env.admin, 'parentId', 'departments');
    expect(parentChoices.options.some((o) => o.value === groupDept.id)).toBe(true);

    const childDept = env.app.tables.create(env.admin, 'departments', { name: 'الأمن السيبراني', parent_id: groupDept.id, is_group: false });
    // Non-group departments must NOT appear in parentId options, but MUST appear in departmentId options
    expect(env.app.tables.linkOptions(env.admin, 'parentId', 'departments').options.some((o) => o.value === childDept.id)).toBe(false);
    expect(env.app.tables.linkOptions(env.admin, 'departmentId', 'employees').options.some((o) => o.value === childDept.id)).toBe(true);

    const newBranch = env.app.tables.create(env.admin, 'branches', { name: 'فرع الرياض' });
    const newMgr = env.app.tables.create(env.admin, 'employees', {
      first_name: 'Nadia',
      last_name: 'Mansour',
      date_of_joining: env.app.ctx.today(),
      department_id: childDept.id,
      branch_id: newBranch.id,
    });

    const refreshedMgrs = env.app.tables.linkOptions(env.admin, 'reportsToId', 'employees');
    const mgrOpt = refreshedMgrs.options.find((o) => o.value === newMgr.id);
    expect(mgrOpt?.label).toContain('Nadia Mansour');
    expect(mgrOpt?.sublabel).toContain('الأمن السيبراني');

    // 3. Complete outer Employee creation referencing all newly created linked records
    const outerEmpId = env.app.people.createEmployee(env.admin, {
      firstName: 'Tariq',
      lastName: 'Ziad',
      dateOfJoining: env.app.ctx.today(),
      departmentId: childDept.id,
      branchId: newBranch.id,
      reportsToId: newMgr.id,
    });
    const outerEmp = env.app.people.getEmployee(env.admin, outerEmpId);
    expect(outerEmp.departmentId).toBe(childDept.id);
    expect(outerEmp.branchId).toBe(newBranch.id);
    expect(outerEmp.reportsToId).toBe(newMgr.id);

    // 4. Non-HR employee cannot inline-create master records and sees scoped employee options
    const empActor = { userId: 'u-emp', username: 'tariq', roles: ['employee' as const], employeeId: outerEmpId };
    const empDeptLink = env.app.tables.linkOptions(empActor, 'departmentId', 'employees');
    expect(empDeptLink.link?.canCreate).toBe(false);
    expect(empDeptLink.targetColumns).toHaveLength(0);
    const empPeopleLink = env.app.tables.linkOptions(empActor, 'employeeId', 'leave_applications');
    expect(empPeopleLink.options.map((o) => o.value)).toEqual([outerEmpId]);
  });

  it('supports extensible bilingual dropdown options with persistence and coercion', async () => {
    const env = setup();
    const c = ctxFor(env, env.admin);

    // Add a custom Employment Type in English + Arabic via IPC channel
    const added = (await call(c, 'tables.addOption', {
      table: 'employees',
      field: 'employmentType',
      label: 'Research Fellow',
      labelAr: 'زميل أبحاث',
    })) as { value: string; label: string; labelAr: string; custom?: boolean };
    expect(added).toMatchObject({ value: 'Research Fellow', label: 'Research Fellow', labelAr: 'زميل أبحاث', custom: true });

    // Duplicate addition is idempotent
    const dup = env.app.tables.addFieldOption(env.admin, { table: 'employees', field: 'employment_type', label: 'research fellow' });
    expect(dup.value).toBe('Research Fellow');

    // Option appears in both linkOptions and columns metadata
    const lo = env.app.tables.linkOptions(env.admin, 'employmentType', 'employees');
    expect(lo.extensible).toBe(true);
    expect(lo.options.some((o) => o.value === 'Research Fellow' && o.labelAr === 'زميل أبحاث')).toBe(true);

    // Creating an employee via PeopleService and TableService (even passing the Arabic label!) succeeds
    const emp1Id = env.app.people.createEmployee(env.admin, {
      firstName: 'Salma',
      lastName: 'Khoury',
      dateOfJoining: '2026-06-01',
      employmentType: 'Research Fellow',
      gender: 'Prefer not to say',
    });
    const emp1 = env.app.people.getEmployee(env.admin, emp1Id);
    expect(emp1.employmentType).toBe('Research Fellow');
    expect(emp1.gender).toBe('Prefer not to say');

    const emp2 = env.app.tables.create(env.admin, 'employees', {
      first_name: 'Omar',
      last_name: 'Haddad',
      date_of_joining: '2026-06-01',
      employment_type: 'زميل أبحاث',
    });
    expect(env.app.tables.get(env.admin, 'employees', emp2.id).employment_type).toBe('Research Fellow');

    // Closed workflow enums (like status) must reject custom option additions
    expect(() =>
      env.app.tables.addFieldOption(env.admin, { table: 'employees', field: 'status', label: 'Archived' }),
    ).toThrow(DomainError);
  });

  it('normalizes Arabic and English search strings for bilingual dropdown matching', () => {
    expect(normalizeBilingual('إدارة الموارد البشرية')).toBe(normalizeBilingual('اداره الموارد البشريه'));
    expect(normalizeBilingual('أحمد')).toBe(normalizeBilingual('احمد'));
    expect(normalizeBilingual('مُسْتَشْفَى')).toBe(normalizeBilingual('مستشفي'));
    expect(normalizeBilingual('  Engineering  ')).toBe('engineering');
  });
});
