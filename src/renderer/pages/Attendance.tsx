import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Me } from '../lib/api';
import { Button, Card, Notice, PageHeader, Select } from '../components/ui';
import { FormView } from '../components/FormView';
import { ListView } from '../components/ListView';
import { TableManager } from '../components/TableManager';
import { useOnTableMutated } from '../components/DataEntrySurface';
import { useI18n } from '../lib/i18n';

type Tab = 'today' | 'records' | 'checkins' | 'mark' | 'requests';

interface EmpOption { id: string; employee_number: string; full_name: string }

/** Attendance: self check-in, the record list, manual and bulk marking, and attendance requests. */
export function Attendance({ me, tab, onTab }: { me: Me; tab: Tab; onTab: (t: string) => void }) {
  const { t, tr } = useI18n();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [emps, setEmps] = useState<EmpOption[]>([]);
  const isHr = me.roles.some((r) => ['hr_user', 'hr_manager', 'system_admin'].includes(r));
  const [bulkIds, setBulkIds] = useState<Set<string>>(new Set());
  const [bulkDate, setBulkDate] = useState('');
  const [bulkStatus, setBulkStatus] = useState<'present' | 'absent' | 'work_from_home'>('present');

  const loadEmps = useCallback(() => {
    api.call<{ rows: EmpOption[] }>('list.run', { entity: 'employee', pageSize: 500, filters: [{ field: 'status', op: '=', value: 'active' }] })
      .then((r) => setEmps(r.rows))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadEmps();
  }, [loadEmps, refresh]);

  useOnTableMutated(loadEmps);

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

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'today', label: 'My check-in', show: !!me.employeeId },
    { key: 'records', label: 'Records', show: true },
    { key: 'checkins', label: tr('Check-ins'), show: true },
    { key: 'mark', label: 'Mark attendance', show: isHr },
    { key: 'requests', label: 'Requests', show: true },
  ];
  const shown = tabs.filter((x) => x.show);
  const current = shown.find((x) => x.key === tab) ? tab : shown[0]!.key;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.attendance')} />
      <div className="flex gap-1 border-b border-border">
        {shown.map((x) => (
          <button key={x.key} type="button" onClick={() => onTab(x.key)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${current === x.key ? 'border-brand font-semibold' : 'border-transparent text-muted hover:text-ink'}`}>
            {x.label}
          </button>
        ))}
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      {current === 'today' && me.employeeId && (
        <Card title="Check in or out">
          <p className="mb-3 text-sm text-muted">Your punch is recorded at the current time. The attendance date uses the company timezone.</p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => act(() => api.call('attendance.checkin', { employeeId: me.employeeId, timestampUtc: new Date().toISOString(), logType: 'IN', source: 'manual' }), 'Checked in')}>Check in</Button>
            <Button onClick={() => act(() => api.call('attendance.checkin', { employeeId: me.employeeId, timestampUtc: new Date().toISOString(), logType: 'OUT', source: 'manual' }), 'Checked out')}>Check out</Button>
          </div>
        </Card>
      )}

      {current === 'records' && (
        <Card>
          <ListView entity="attendance" refreshKey={refresh} columns={['attendance_date', 'employee_number', 'employee_name', 'department', 'status', 'working_hours', 'late_entry', 'early_exit', 'source']} />
        </Card>
      )}

      {current === 'checkins' && (
        <Card title={tr('Check-ins')}>
          <TableManager table="employee_checkins" refreshKey={refresh} />
        </Card>
      )}

      {current === 'mark' && isHr && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Mark one employee">
            <FormView
              hostTable="attendance"
              submitLabel="Save"
              initial={{ status: 'present', workingHours: 8 }}
              fields={[
                { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: emps.map((e) => ({ value: e.id, label: `${e.employee_number} ${e.full_name}` })) },
                { name: 'date', label: 'Date', type: 'date', required: true },
                { name: 'status', label: 'Status', type: 'select', required: true, options: [
                  { value: 'present', label: 'Present', labelAr: 'حاضر' }, { value: 'absent', label: 'Absent', labelAr: 'غائب' }, { value: 'half_day', label: 'Half day', labelAr: 'نصف يوم' },
                  { value: 'work_from_home', label: 'Work from home', labelAr: 'عمل من المنزل' }, { value: 'on_leave', label: 'On leave', labelAr: 'في إجازة' },
                ] },
                { name: 'workingHours', label: 'Working hours', type: 'number', min: 0, step: 0.25 },
                { name: 'absenceReason', label: 'Reason (optional)', type: 'select', extensible: true, options: [
                  { value: 'Sick', label: 'Sick', labelAr: 'مرضي' },
                  { value: 'Personal', label: 'Personal', labelAr: 'ظرف شخصي' },
                  { value: 'Emergency', label: 'Emergency', labelAr: 'طارئ' },
                  { value: 'Unexcused', label: 'Unexcused', labelAr: 'بدون عذر' },
                ] },
              ]}
              onSubmit={(v) => act(() => api.call('attendance.mark', v), 'Attendance saved')}
            />
          </Card>
          <Card title="Bulk mark">
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2">
                <input type="date" aria-label="Bulk date" className="rounded-md border border-border px-2 py-1.5 text-sm" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} />
                <Select aria-label="Bulk status" value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value as typeof bulkStatus)}>
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="work_from_home">Work from home</option>
                </Select>
              </div>
              <div className="flex justify-between text-xs text-muted">
                <span>{bulkIds.size} selected</span>
                <button type="button" className="underline" onClick={() => setBulkIds(new Set(emps.map((e) => e.id)))}>Select all</button>
              </div>
              <ul className="max-h-64 overflow-auto rounded-md border border-border text-sm">
                {emps.map((e) => (
                  <li key={e.id}>
                    <label className="flex items-center gap-2 px-3 py-1.5 hover:bg-surface">
                      <input type="checkbox" checked={bulkIds.has(e.id)} onChange={(ev) => setBulkIds((s) => { const n = new Set(s); if (ev.target.checked) n.add(e.id); else n.delete(e.id); return n; })} />
                      <span className="num">{e.employee_number}</span> {e.full_name}
                    </label>
                  </li>
                ))}
              </ul>
              <Button variant="primary" disabled={!bulkDate || bulkIds.size === 0} onClick={() => act(() => api.call('attendance.bulkMark', { employeeIds: [...bulkIds], date: bulkDate, status: bulkStatus }), 'Bulk attendance saved')}>
                Mark {bulkIds.size} employee(s)
              </Button>
            </div>
          </Card>
        </div>
      )}

      {current === 'requests' && (
        <div className="flex flex-col gap-4">
          <Card title="New attendance request">
            <FormView
              hostTable="attendance_requests"
              submitLabel="Submit request"
              fields={[
                { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: (isHr ? emps : emps.filter((e) => e.id === me.employeeId)).map((e) => ({ value: e.id, label: `${e.employee_number} ${e.full_name}` })) },
                { name: 'from', label: 'From', type: 'date', required: true },
                { name: 'to', label: 'To', type: 'date', required: true },
                { name: 'reason', label: 'Reason', type: 'select', required: true, options: [{ value: 'on_duty', label: 'On duty', labelAr: 'مهمة عمل' }, { value: 'work_from_home', label: 'Work from home', labelAr: 'عمل من المنزل' }, { value: 'missed_punch', label: 'Missed punch', labelAr: 'نسيان بصمة' }] },
                { name: 'explanation', label: 'Explanation', type: 'textarea', required: true },
              ]}
              onSubmit={(v) => act(() => api.call('attendance.createRequest', v), 'Request submitted')}
            />
          </Card>
          <Card title={tr('Attendance requests')}>
            <TableManager table="attendance_requests" refreshKey={refresh} />
          </Card>
        </div>
      )}
    </div>
  );
}
