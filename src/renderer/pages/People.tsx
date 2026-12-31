import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Me } from '../lib/api';
import { Button, Card, Empty, Notice, PageHeader, Select } from '../components/ui';
import { FormView, type FieldDef } from '../components/FormView';
import { DataEntrySurface, emitTableMutated, useFormDisplayPreference, useOnTableMutated, type FormSurfaceMode } from '../components/DataEntrySurface';
import { ListView } from '../components/ListView';
import { useI18n } from '../lib/i18n';

interface Masters {
  departments: { id: string; name: string }[];
  designations: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  holidayLists: { id: string; name: string }[];
  leaveTypes: { id: string; name: string }[];
}

interface EmployeeView {
  id: string;
  employeeNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  fullName: string;
  gender: string | null;
  dateOfBirth: string | null;
  dateOfJoining: string;
  status: string;
  relievingDate: string | null;
  departmentId: string | null;
  designationId: string | null;
  branchId: string | null;
  employmentType: string;
  reportsToId: string | null;
  holidayListId: string | null;
  leaveApproverUserId: string | null;
  workEmail: string | null;
  phone: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  address: string | null;
  attendanceDeviceId: string | null;
  departmentName: string | null;
  designationName: string | null;
}

const opt = (rows: { id: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: r.name }));

export function employeeFields(m: Masters, employees: { id: string; label: string }[], approvers: { id: string; label: string }[]): FieldDef[] {
  return [
    { name: 'firstName', label: 'First name', type: 'text', required: true },
    { name: 'middleName', label: 'Middle name', type: 'text' },
    { name: 'lastName', label: 'Last name', type: 'text', required: true },
    { name: 'gender', label: 'Gender', type: 'select', extensible: true, options: [{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }] },
    { name: 'dateOfBirth', label: 'Date of birth', type: 'date' },
    { name: 'dateOfJoining', label: 'Date of joining', type: 'date', required: true },
    { name: 'employmentType', label: 'Employment type', type: 'select', extensible: true, options: [{ value: 'full_time', label: 'Full time' }, { value: 'part_time', label: 'Part time' }, { value: 'contract', label: 'Contract' }, { value: 'intern', label: 'Intern' }] },
    { name: 'departmentId', label: 'Department', type: 'select', options: opt(m.departments) },
    { name: 'designationId', label: 'Designation', type: 'select', options: opt(m.designations) },
    { name: 'branchId', label: 'Branch', type: 'select', options: opt(m.branches) },
    { name: 'reportsToId', label: 'Reports to', type: 'select', options: employees.map((e) => ({ value: e.id, label: e.label })) },
    { name: 'leaveApproverUserId', label: 'Leave approver (login)', type: 'select', options: approvers.map((e) => ({ value: e.id, label: e.label })) },
    { name: 'holidayListId', label: 'Holiday list', type: 'select', options: opt(m.holidayLists) },
    { name: 'workEmail', label: 'Work email', type: 'email' },
    { name: 'phone', label: 'Phone', type: 'text' },
    { name: 'emergencyContactName', label: 'Emergency contact', type: 'text' },
    { name: 'emergencyContactPhone', label: 'Emergency phone', type: 'text' },
    { name: 'address', label: 'Address', type: 'textarea', span: 2 },
  ];
}

/** Clean empty strings to null for the API; keeps everything else as entered. */
function clean(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) out[k] = val === '' ? null : val;
  return out;
}

type EmployeeCard = { id: string; employee_number: string; full_name: string; designation?: string; department?: string; branch?: string; status: string };

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function Employees({ onOpen, me }: { onOpen: (id: string) => void; me: Me }) {
  const { t, tr } = useI18n();
  const { resolveMode } = useFormDisplayPreference();
  const [creating, setCreating] = useState(false);
  const [surfaceMode, setSurfaceMode] = useState<FormSurfaceMode>('page');
  const [refresh, setRefresh] = useState(0);
  const [m, setM] = useState<Masters | null>(null);
  const [emps, setEmps] = useState<{ id: string; label: string }[]>([]);
  const [approvers, setApprovers] = useState<{ id: string; label: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const canWrite = me.roles.some((r) => ['hr_user', 'hr_manager', 'system_admin'].includes(r));
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [cards, setCards] = useState<EmployeeCard[]>([]);
  const [q, setQ] = useState('');

  useEffect(() => {
    if (view !== 'cards') return;
    api
      .call<{ rows: EmployeeCard[] }>('list.run', { entity: 'employee', pageSize: 100, filters: [], search: q || undefined, sortBy: 'employee_number', sortDir: 'asc' })
      .then((r) => setCards(r.rows))
      .catch((e) => setMsg(errorText(e)));
  }, [view, q, refresh]);

  const loadRefs = useCallback(async () => {
    setM(await api.call<Masters>('org.listMasters'));
    const list = await api.call<{ rows: { id: string; employee_number: string; full_name: string }[] }>('list.run', { entity: 'employee', pageSize: 500, filters: [] });
    setEmps(list.rows.map((r) => ({ id: r.id, label: `${r.employee_number} ${r.full_name}` })));
    const users = await api.call<{ id: string; username: string; fullName: string }[]>('org.approvers').catch(() => []);
    setApprovers(users.map((u) => ({ id: u.id, label: `${u.fullName} (${u.username})` })));
  }, []);

  useEffect(() => {
    void loadRefs().catch((e) => setMsg(errorText(e)));
  }, [loadRefs, refresh]);

  useOnTableMutated(
    useCallback(() => {
      void loadRefs().catch(() => undefined);
      setRefresh((x) => x + 1);
    }, [loadRefs]),
  );

  const openNewEmployee = (explicit?: FormSurfaceMode) => {
    setSurfaceMode(resolveMode(17, explicit));
    setCreating(true);
  };

  const createSurface = (
    <DataEntrySurface
      open={creating}
      onOpenChange={setCreating}
      mode={surfaceMode}
      onModeChange={setSurfaceMode}
      title={tr('New employee')}
    >
      {m && (
        <FormView
          hostTable="employees"
          submitLabel="Create employee"
          allowSaveAndNew
          initial={{ employmentType: 'full_time' }}
          fields={employeeFields(m, emps, approvers)}
          onCancel={() => setCreating(false)}
          onSubmit={async (v) => {
            await api.call('people.createEmployee', clean(v));
            setCreating(false);
            setRefresh((x) => x + 1);
          }}
        />
      )}
    </DataEntrySurface>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.employees')} actions={canWrite && <Button variant="primary" onClick={() => openNewEmployee()}>{t('common.new')}</Button>} />
      {msg && <Notice kind="error">{msg}</Notice>}
      <Card
        actions={
          <div role="group" aria-label={t('people.view')} className="inline-flex rounded-md border border-border p-0.5 text-xs">
            {(['table', 'cards'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`rounded px-2.5 py-1 ${view === v ? 'bg-brand-soft text-ink' : 'text-muted hover:text-ink'}`}
              >
                {t(v === 'table' ? 'people.viewTable' : 'people.viewCards')}
              </button>
            ))}
          </div>
        }
      >
        {view === 'table' ? (
          <ListView
            entity="employee"
            refreshKey={refresh}
            hideCreate
            onRowClick={(row) => onOpen(String(row.id))}
            columns={['employee_number', 'full_name', 'department', 'designation', 'branch', 'status', 'date_of_joining']}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <input
              type="search"
              aria-label={t('common.search')}
              placeholder={t('common.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full max-w-sm rounded-md border border-border bg-panel px-2.5 py-1.5 text-sm text-ink focus:border-brand focus:outline-none"
            />
            {cards.length === 0 ? (
              <p className="text-sm text-muted">{t('common.empty')}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t('nav.employees')}>
                {cards.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(c.id)}
                      className="flex w-full items-start gap-3 rounded-lg border border-border bg-panel p-4 text-start shadow-sm hover:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
                        {initials(c.full_name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{c.full_name}</span>
                        <span className="num block text-xs text-muted">{c.employee_number}</span>
                        <span className="mt-1 block truncate text-xs text-muted">
                          {[c.designation, c.department].filter(Boolean).join(' · ') || '—'}
                        </span>
                        <span className="mt-1 block truncate text-xs text-muted">{c.branch || ''}</span>
                      </span>
                      <span className="text-xs text-muted">{c.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
      {createSurface}
    </div>
  );
}

export function EmployeeDetail({ id, me, onBack }: { id: string; me: Me; onBack: () => void }) {
  const { t, tr } = useI18n();
  const { resolveMode } = useFormDisplayPreference();
  const [view, setView] = useState<EmployeeView | null>(null);
  const [m, setM] = useState<Masters | null>(null);
  const [emps, setEmps] = useState<{ id: string; label: string }[]>([]);
  const [approvers, setApprovers] = useState<{ id: string; label: string }[]>([]);
  const [balances, setBalances] = useState<{ leaveTypeId: string; leaveType: string; balance: number }[]>([]);
  const [timeline, setTimeline] = useState<{ kind: string; at: string; user: string; action?: string; content?: string; changes?: Record<string, { from: unknown; to: unknown }> | null }[]>([]);
  const [editing, setEditing] = useState(false);
  const [editSurfaceMode, setEditSurfaceMode] = useState<FormSurfaceMode>('page');
  const [comment, setComment] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'left' | 'suspended'>('active');
  const [relieving, setRelieving] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const canWrite = me.roles.some((r) => ['hr_user', 'hr_manager', 'system_admin'].includes(r));

  useEffect(() => {
    (async () => {
      try {
        const [v, mm, list, users, bal, tl] = await Promise.all([
          api.call<EmployeeView>('people.getEmployee', id),
          api.call<Masters>('org.listMasters'),
          api.call<{ rows: { id: string; employee_number: string; full_name: string }[] }>('list.run', { entity: 'employee', pageSize: 500, filters: [] }),
          api.call<{ id: string; username: string; fullName: string }[]>('org.approvers').catch(() => []),
          api.call<{ leaveTypeId: string; leaveType: string; balance: number }[]>('leave.balanceSummary', id).catch(() => []),
          api.call<typeof timeline>('system.timeline', 'employee', id),
        ]);
        setView(v);
        setStatus(v.status as typeof status);
        setM(mm);
        setEmps(list.rows.filter((r) => r.id !== id).map((r) => ({ id: r.id, label: `${r.employee_number} ${r.full_name}` })));
        setApprovers(users.map((u) => ({ id: u.id, label: `${u.fullName} (${u.username})` })));
        setBalances(bal);
        setTimeline(tl);
      } catch (e) {
        setMsg({ kind: 'error', text: errorText(e) });
      }
    })();
  }, [id, refresh]);

  if (!view || !m) return <div>{msg && <Notice kind="error">{msg.text}</Notice>}</div>;

  const initial = Object.fromEntries(Object.entries(view).map(([k, v]) => [k, v as string | null]));

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      setRefresh((x) => x + 1);
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

    return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={`${view.employeeNumber} — ${view.fullName}`}
        actions={
          <>
            <Button variant="ghost" onClick={onBack}>← {t('nav.employees')}</Button>
            {canWrite && (
              <Button
                onClick={() => {
                  if (!editing) setEditSurfaceMode(resolveMode(17));
                  setEditing((x) => !x);
                }}
              >
                {editing ? t('common.cancel') : tr('Edit')}
              </Button>
            )}
          </>
        }
      />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Profile" className="lg:col-span-2">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-3">
            {[
              ['Status', view.status],
              ['Department', view.departmentName ?? '—'],
              ['Designation', view.designationName ?? '—'],
              ['Date of joining', view.dateOfJoining],
              ['Relieving date', view.relievingDate ?? '—'],
              ['Work email', view.workEmail ?? '—'],
              ['Phone', view.phone ?? '—'],
              ['Employment type', view.employmentType],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Leave balances">
            {balances.length === 0 ? <Empty /> : (
              <ul className="flex flex-col gap-1 text-sm">
                {balances.map((b) => (
                  <li key={b.leaveTypeId} className="flex justify-between"><span>{b.leaveType}</span><span className="num font-semibold">{b.balance}</span></li>
                ))}
              </ul>
            )}
          </Card>
          {canWrite && (
            <Card title="Lifecycle">
              <div className="flex flex-col gap-2">
                <Select aria-label="New status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="suspended">Suspended</option>
                  <option value="left">Left</option>
                </Select>
                {status === 'left' && <input type="date" aria-label="Relieving date" className="rounded-md border border-border px-2 py-1.5 text-sm" value={relieving} onChange={(e) => setRelieving(e.target.value)} />}
                <Button variant="primary" onClick={() => act(() => api.call('people.setStatus', id, status, status === 'left' ? relieving || null : null), 'Status updated')}>Update status</Button>
              </div>
            </Card>
          )}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Timeline">
          <ul className="flex max-h-72 flex-col gap-2 overflow-auto text-sm">
            {timeline.length === 0 && <Empty />}
            {timeline.map((t2, i) => (
              <li key={i} className="border-s-2 border-border ps-3">
                <div className="text-xs text-muted">{t2.at.slice(0, 16).replace('T', ' ')} · {t2.user}</div>
                {t2.kind === 'comment' ? <div>{t2.content}</div> : <div>{t2.action}{t2.changes ? ': ' + Object.keys(t2.changes).join(', ') : ''}</div>}
              </li>
            ))}
          </ul>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) void act(() => api.call('system.addComment', 'employee', id, comment.trim()).then(() => setComment('')), 'Comment added'); }}>
            <input aria-label="Comment" className="flex-1 rounded-md border border-border px-2 py-1.5 text-sm" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" />
            <Button type="submit">Add</Button>
          </form>
        </Card>
        <Card title="Attendance records">
          <ListView entity="attendance" compact initialFilters={[{ field: 'employee_number', op: '=', value: view.employeeNumber }]} columns={['attendance_date', 'status', 'working_hours', 'late_entry', 'early_exit']} />
        </Card>
      </div>
      <DataEntrySurface
        open={editing}
        onOpenChange={setEditing}
        mode={editSurfaceMode}
        onModeChange={setEditSurfaceMode}
        title={`${tr('Edit')} — ${view.employeeNumber} ${view.fullName}`}
      >
        <FormView
          hostTable="employees"
          submitLabel={t('common.save')}
          initial={initial}
          fields={employeeFields(m, emps, approvers)}
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => {
            await api.call('people.updateEmployee', id, clean(v));
            emitTableMutated('employees', id);
            setEditing(false);
            setRefresh((x) => x + 1);
          }}
        />
      </DataEntrySurface>
    </div>
  );
}
