import { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { Badge, Button, Card, Empty, Notice, PageHeader } from '../components/ui';
import { FormView } from '../components/FormView';
import { ListView } from '../components/ListView';
import { useI18n } from '../lib/i18n';

type Msg = { kind: 'error' | 'success'; text: string } | null;

export function Users() {
  const [users, setUsers] = useState<{ id: string; username: string; fullName: string; role: string; isActive: boolean; mustChangePassword: boolean }[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const load = () => api.call('auth.listUsers').then(setUsers).catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
  useEffect(() => {
    void load();
  }, []);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Users" />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Accounts" className="lg:col-span-2">
          {users.length === 0 ? <Empty /> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted"><tr><th className="text-start">User</th><th className="text-start">Role</th><th className="text-start">State</th><th /></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-border">
                    <td className="py-1.5">{u.fullName} <span className="text-muted">({u.username})</span></td>
                    <td>{u.role}</td>
                    <td>{u.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Disabled</Badge>}{u.mustChangePassword && <span className="ms-1"><Badge tone="warning">Must change password</Badge></span>}</td>
                    <td className="text-end">
                      <Button variant="ghost" onClick={() => api.call('auth.setActive', u.id, !u.isActive).then(load).catch((e) => setMsg({ kind: 'error', text: errorText(e) }))}>{u.isActive ? 'Disable' : 'Enable'}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="New user">
          <FormView
            submitLabel="Create user"
            initial={{ role: 'employee' }}
            fields={[
              { name: 'username', label: 'Username', type: 'text', required: true, hint: 'Letters, digits, dot, dash, underscore' },
              { name: 'fullName', label: 'Full name', type: 'text', required: true },
              { name: 'email', label: 'Email', type: 'email' },
              { name: 'role', label: 'Role', type: 'select', required: true, options: [
                { value: 'employee', label: 'Employee' }, { value: 'leave_approver', label: 'Leave approver' }, { value: 'hr_user', label: 'HR user' },
                { value: 'hr_manager', label: 'HR manager' }, { value: 'system_admin', label: 'Administrator (full access)' },
              ] },
              { name: 'password', label: 'Temporary password', type: 'text', required: true, hint: 'At least 12 characters. The user chooses a new password at first sign-in.' },
            ]}
            onSubmit={async (v) => {
              await api.call('auth.createUser', v);
              setMsg({ kind: 'success', text: 'User created' });
              await load();
            }}
          />
        </Card>
      </div>
    </div>
  );
}

export function Settings() {
  const { t } = useI18n();
  const [s, setS] = useState<Record<string, string | number | boolean | string[]> | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => {
    api.call<Record<string, string | number | boolean | string[]>>('system.getSettings').then(setS).catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
  }, []);
  if (!s) return <div>{msg && <Notice kind="error">{msg.text}</Notice>}</div>;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.settings')} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Card title="Attendance, working time and leave">
        <FormView
          submitLabel={t('common.save')}
          initial={Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])) as Record<string, string | number | boolean | null>}
          fields={[
            { name: 'workStart', label: 'Work start', type: 'time', required: true },
            { name: 'workEnd', label: 'Work end', type: 'time', required: true },
            { name: 'standardHours', label: 'Standard hours per day', type: 'number', min: 0.5, step: 0.5, required: true },
            { name: 'fullDayMinHours', label: 'Full day minimum hours', type: 'number', min: 0.5, step: 0.5, required: true },
            { name: 'halfDayMinHours', label: 'Half day minimum hours', type: 'number', min: 0.5, step: 0.5, required: true },
            { name: 'graceMinutesLate', label: 'Grace minutes (late)', type: 'number', min: 0, step: 1, required: true },
            { name: 'graceMinutesEarly', label: 'Grace minutes (early exit)', type: 'number', min: 0, step: 1, required: true },
            { name: 'absenceAlertThreshold', label: 'Consecutive absences before HR alert', type: 'number', min: 1, step: 1, required: true },
            { name: 'employeeIdPrefix', label: 'Employee ID prefix', type: 'text', required: true, hint: 'Letters, digits, dash. Example: EMP' },
            { name: 'weeklyOffs', label: 'Weekly off days', type: 'text', hint: 'Comma-separated, 0 = Sunday … 6 = Saturday' },
            { name: 'defaultLeavePeriodFromMonth', label: 'Leave year starts in month (1–12)', type: 'number', min: 1, step: 1 },
            { name: 'leaveApproverMandatory', label: 'Leave approver is mandatory', type: 'checkbox' },
          ]}
          onSubmit={async (v) => {
            const weeklyOffs = String(v.weeklyOffs ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
            await api.call('system.updateSettings', { ...s, ...v, weeklyOffs, notifyDesktop: true, notifyEmail: false, locale: 'en' });
            setMsg({ kind: 'success', text: 'Settings saved' });
          }}
        />
      </Card>
    </div>
  );
}

type UpdateStatus = { state: string; currentVersion: string; availableVersion: string | null; message: string; checkedAt: string | null };

/** Software updates: status, manual check, and install of a downloaded update. System administrators only. */
function UpdatesCard() {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.call<UpdateStatus>('updates.status').then(setS).catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
  }, []);
  const check = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setS(await api.call<UpdateStatus>('updates.check'));
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const install = async () => {
    try {
      await api.call('updates.install');
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };
  const off = s?.state === 'disabled';
  return (
    <Card title="Software updates">
      {!s ? (
        <div className="text-sm text-muted">Loading…</div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="text-sm">
            <div>Installed version: <span className="num font-medium">{s.currentVersion}</span></div>
            <div className="mt-1 text-muted">{s.message}</div>
            {s.checkedAt && <div className="mt-1 text-xs text-muted">Last checked: {new Date(s.checkedAt).toLocaleString()}</div>}
          </div>
          {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
          <div className="flex gap-2">
            <Button disabled={busy || off} onClick={check}>Check for updates</Button>
            {s.state === 'ready' && <Button variant="primary" onClick={install}>Restart and install</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}

export function Backup() {
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Backup and restore" />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Create backup">
          <p className="mb-3 text-sm text-muted">Creates a consistent copy of the database with a SHA-256 checksum in the app data folder. Backups are not encrypted.</p>
          <Button variant="primary" disabled={busy} onClick={() => run(async () => { const r = await api.call<{ file: string }>('system.backup'); setMsg({ kind: 'success', text: `Backup written: ${r.file}` }); }, 'Backup created')}>Create backup</Button>
        </Card>
        <UpdatesCard />
        <Card title="Restore">
          <p className="mb-3 text-sm text-muted">Pick a backup. It is verified first (checksum and integrity). The current database is kept as a copy. The restore applies when you restart the app.</p>
          <Button disabled={busy} onClick={() => run(async () => { const r = await api.call<{ cancelled: boolean; pending?: string }>('system.stageRestore'); if (!r.cancelled) setMsg({ kind: 'success', text: 'Restore staged. Restart the app to apply it.' }); }, 'Restore staged')}>Choose backup and stage restore</Button>
        </Card>
      </div>
    </div>
  );
}

export function Audit() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Audit log" />
      <Card><AuditTable /></Card>
    </div>
  );
}

function AuditTable() {
  const [rows, setRows] = useState<{ id: string; occurredAt: string; username: string | null; action: string; entity: string; entityId: string | null }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.call('system.auditLog', 200).then(setRows).catch((e) => setErr(errorText(e)));
  }, []);
  if (err) return <Notice kind="error">{err}</Notice>;
  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface text-xs text-muted"><tr><th className="px-2 py-1 text-start">When</th><th className="text-start">User</th><th className="text-start">Action</th><th className="text-start">Entity</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-border">
              <td className="num px-2 py-1">{r.occurredAt.replace('T', ' ').slice(0, 19)}</td>
              <td>{r.username ?? 'system'}</td>
              <td>{r.action}</td>
              <td className="num">{r.entity}{r.entityId ? ` · ${r.entityId.slice(0, 8)}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <Empty />}
    </div>
  );
}

