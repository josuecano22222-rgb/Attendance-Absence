import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Me } from '../lib/api';
import { Button, Card, Empty, Notice, PageHeader } from '../components/ui';
import { FormView } from '../components/FormView';
import { ListView } from '../components/ListView';
import { TableManager } from '../components/TableManager';
import { useOnTableMutated } from '../components/DataEntrySurface';
import { useI18n } from '../lib/i18n';

type Tab = 'applications' | 'approvals' | 'apply' | 'allocations' | 'ledger' | 'compensatory' | 'setup';

interface EmpOption { id: string; employee_number: string; full_name: string }
interface Inbox { id: string; employeeId: string; leaveTypeId: string; fromDate: string; toDate: string; totalLeaveDays: number; reason: string }

export function Leave({ me, tab, onTab }: { me: Me; tab: Tab; onTab: (t: string) => void }) {
  const { t, tr } = useI18n();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [setupTable, setSetupTable] = useState<string>('leave_types');
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  const [emps, setEmps] = useState<EmpOption[]>([]);
  const [inbox, setInbox] = useState<Inbox[]>([]);
  const [balances, setBalances] = useState<{ leaveTypeId: string; leaveType: string; balance: number }[]>([]);
  const [applyEmp, setApplyEmp] = useState<string>(me.employeeId ?? '');
  const [depts, setDepts] = useState<{ id: string; name: string }[]>([]);
  const isHr = me.roles.some((r) => ['hr_user', 'hr_manager', 'system_admin'].includes(r));

  const loadRefs = useCallback(() => {
    api.call<{ id: string; name: string }[]>('leave.listTypes').then(setTypes).catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
    if (isHr) api.call<{ departments: { id: string; name: string }[] }>('org.listMasters').then((m) => setDepts(m.departments)).catch(() => undefined);
    if (isHr) api.call<{ rows: EmpOption[] }>('list.run', { entity: 'employee', pageSize: 500, filters: [] }).then((r) => setEmps(r.rows)).catch(() => undefined);
  }, [isHr]);

  useEffect(() => {
    loadRefs();
  }, [loadRefs, refresh]);

  useOnTableMutated(loadRefs);

  useEffect(() => {
    api.call<Inbox[]>('leave.approvalsInbox').then(setInbox).catch(() => setInbox([]));
  }, [refresh]);

  useEffect(() => {
    if (!applyEmp) return;
    api.call<{ leaveTypeId: string; leaveType: string; balance: number }[]>('leave.balanceSummary', applyEmp).then(setBalances).catch(() => setBalances([]));
  }, [applyEmp, refresh]);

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
    { key: 'applications', label: 'Applications', show: true },
    { key: 'approvals', label: `Approvals (${inbox.length})`, show: true },
    { key: 'apply', label: 'Apply', show: true },
    { key: 'allocations', label: tr('Leave allocations'), show: true },
    { key: 'ledger', label: tr('Leave ledger'), show: true },
    { key: 'compensatory', label: tr('Compensatory requests'), show: true },
    { key: 'setup', label: 'Setup & allocation', show: isHr },
  ];
  const shown = tabs.filter((x) => x.show);
  const current = shown.find((x) => x.key === tab) ? tab : 'applications';
  const typeOptions = types.map((x) => ({ value: x.id, label: x.name }));
  const empOptions = (isHr ? emps : emps).map((e) => ({ value: e.id, label: `${e.employee_number} ${e.full_name}` }));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.leave')} />
      <div className="flex gap-1 border-b border-border">
        {shown.map((x) => (
          <button key={x.key} type="button" onClick={() => onTab(x.key)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${current === x.key ? 'border-brand font-semibold' : 'border-transparent text-muted hover:text-ink'}`}>
            {x.label}
          </button>
        ))}
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      {current === 'applications' && (
        <Card>
          <ListView
            entity="leave_application"
            refreshKey={refresh}
            columns={['employee_name', 'leave_type', 'from_date', 'to_date', 'total_leave_days', 'half_day', 'status']}
            actions={(row) => (
              <>
                {row.status === 'draft' && <Button variant="ghost" onClick={() => act(() => api.call('leave.submit', row.id), 'Application submitted')}>Submit</Button>}
                {(row.status === 'draft' || row.status === 'open' || row.status === 'approved') && (
                  <Button variant="ghost" onClick={() => act(() => api.call('leave.cancel', row.id), 'Application cancelled; balance restored')}>Cancel</Button>
                )}
              </>
            )}
          />
        </Card>
      )}

      {current === 'approvals' && (
        <Card title="Waiting for your decision">
          {inbox.length === 0 ? <Empty>No applications are waiting for you.</Empty> : (
            <ul className="divide-y divide-border text-sm">
              {inbox.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{a.reason || 'Leave'}</div>
                    <div className="num text-xs text-muted">{a.fromDate} → {a.toDate} · {a.totalLeaveDays} day(s)</div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="primary" onClick={() => act(() => api.call('leave.decide', a.id, 'approve', null), 'Approved')}>Approve</Button>
                    <Button variant="danger" onClick={() => act(() => api.call('leave.decide', a.id, 'reject', null), 'Rejected; balance restored')}>Reject</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {current === 'apply' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="New leave application" className="lg:col-span-2">
            {isHr && (
              <div className="mb-3 max-w-sm">
                <FormView submitLabel="Show balances" initial={{ employeeId: applyEmp }} fields={[{ name: 'employeeId', label: 'Employee', type: 'select', options: empOptions }]} onSubmit={async (v) => setApplyEmp(String(v.employeeId ?? ''))} />
              </div>
            )}
            <FormView
              key={applyEmp}
              hostTable="leave_applications"
              submitLabel="Submit for approval"
              initial={{ employeeId: applyEmp, halfDay: false }}
              fields={[
                { name: 'leaveTypeId', label: 'Leave type', type: 'select', required: true, options: typeOptions },
                { name: 'from', label: 'From', type: 'date', required: true },
                { name: 'to', label: 'To', type: 'date', required: true },
                { name: 'halfDay', label: 'Half day (single day only)', type: 'checkbox' },
                { name: 'halfDayDate', label: 'Half-day date', type: 'date' },
                { name: 'reason', label: 'Reason', type: 'textarea' },
              ]}
              onSubmit={async (v) => {
                const employeeId = applyEmp || me.employeeId;
                if (!employeeId) throw new Error('Choose an employee first');
                const body = { employeeId, leaveTypeId: v.leaveTypeId, from: v.from, to: v.to, halfDay: v.halfDay, halfDayDate: v.halfDay ? (v.halfDayDate ?? v.from) : null, reason: v.reason ?? '' };
                const draft = await api.call<string>('leave.createDraft', body);
                await api.call('leave.submit', draft);
                setMsg({ kind: 'success', text: 'Application submitted for approval' });
                setRefresh((x) => x + 1);
              }}
            />
          </Card>
          <Card title="Balances">
            {balances.length === 0 ? <Empty>Select an employee to see balances.</Empty> : (
              <ul className="flex flex-col gap-2 text-sm">
                {balances.map((b) => (
                  <li key={b.leaveTypeId} className="flex justify-between"><span>{b.leaveType}</span><span className="num font-semibold">{b.balance}</span></li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {current === 'allocations' && (
        <Card title={tr('Leave allocations')}>
          <TableManager table="leave_allocations" refreshKey={refresh} onMutated={() => setRefresh((x) => x + 1)} />
        </Card>
      )}

      {current === 'ledger' && (
        <Card title={tr('Leave ledger')}>
          <TableManager table="leave_ledger_entries" refreshKey={refresh} />
        </Card>
      )}

      {current === 'compensatory' && (
        <Card title={tr('Compensatory requests')}>
          <TableManager table="compensatory_requests" refreshKey={refresh} onMutated={() => setRefresh((x) => x + 1)} />
        </Card>
      )}

      {current === 'setup' && isHr && (
        <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Leave type">
            <FormView
              submitLabel="Create leave type"
              initial={{ isHalfDayAllowed: true, color: '#2563eb', applicableAfterDays: 0 }}
              fields={[
                { name: 'name', label: 'Name', type: 'text', required: true },
                { name: 'maxLeavesAllowed', label: 'Max leaves per period', type: 'number', min: 0 },
                { name: 'maxContinuousDays', label: 'Max continuous days', type: 'number', min: 1 },
                { name: 'isCarryForward', label: 'Carry forward unused', type: 'checkbox' },
                { name: 'carryForwardExpiryDays', label: 'Carried days expire after (days)', type: 'number', min: 1 },
                { name: 'maxCarryForward', label: 'Max carried days', type: 'number', min: 0 },
                { name: 'isLeaveWithoutPay', label: 'Leave without pay', type: 'checkbox' },
                { name: 'allowNegativeBalance', label: 'Allow negative balance', type: 'checkbox' },
                { name: 'includeHolidays', label: 'Count holidays as leave', type: 'checkbox' },
                { name: 'isHalfDayAllowed', label: 'Half days allowed', type: 'checkbox' },
                { name: 'isCompensatory', label: 'Compensatory leave', type: 'checkbox' },
                { name: 'color', label: 'Calendar color', type: 'text', hint: 'Hex, e.g. #2563eb' },
              ]}
              onSubmit={(v) => act(() => api.call('leave.createType', { ...v, applicableAfterDays: Number(v.applicableAfterDays ?? 0) }), 'Leave type created')}
            />
          </Card>
          <Card title="Leave period">
            <FormView
              submitLabel="Create period"
              initial={{ isActive: true }}
              fields={[
                { name: 'name', label: 'Name', type: 'text', required: true },
                { name: 'from', label: 'From', type: 'date', required: true },
                { name: 'to', label: 'To', type: 'date', required: true },
                { name: 'isActive', label: 'Active', type: 'checkbox' },
              ]}
              onSubmit={(v) => act(() => api.call('leave.createPeriod', v), 'Leave period created')}
            />
          </Card>
          <Card title="Allocate leave to one employee">
            <FormView
              submitLabel="Allocate"
              initial={{ carryForward: false, prorate: false }}
              fields={[
                { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: empOptions },
                { name: 'leaveTypeId', label: 'Leave type', type: 'select', required: true, options: typeOptions },
                { name: 'from', label: 'Period from', type: 'date', required: true },
                { name: 'to', label: 'Period to', type: 'date', required: true },
                { name: 'newLeaves', label: 'New leaves', type: 'number', required: true, min: 0.5, step: 0.5 },
                { name: 'carryForward', label: 'Carry forward unused', type: 'checkbox' },
                { name: 'prorate', label: 'Pro-rate for joining date', type: 'checkbox' },
              ]}
              onSubmit={(v) => act(() => api.call('leave.allocate', v), 'Allocation created')}
            />
          </Card>
          <Card title="Bulk allocation">
            <FormView
              submitLabel="Allocate to scope"
              initial={{ scope: 'all', prorate: true, carryForward: false }}
              fields={[
                { name: 'scope', label: 'Scope', type: 'select', required: true, options: [{ value: 'all', label: 'All active employees' }, { value: 'department', label: 'Department (with sub-departments)' }] },
                { name: 'scopeId', label: 'Department (when scope is Department)', type: 'select', options: depts.map((d) => ({ value: d.id, label: d.name })) },
                { name: 'leaveTypeId', label: 'Leave type', type: 'select', required: true, options: typeOptions },
                { name: 'from', label: 'Period from', type: 'date', required: true },
                { name: 'to', label: 'Period to', type: 'date', required: true },
                { name: 'newLeaves', label: 'New leaves', type: 'number', min: 0.5, step: 0.5 },
                { name: 'prorate', label: 'Pro-rate for joining date', type: 'checkbox' },
                { name: 'carryForward', label: 'Carry forward unused', type: 'checkbox' },
              ]}
              onSubmit={(v) => act(() => api.call('leave.bulkAllocate', v), 'Bulk allocation complete')}
            />
          </Card>
          <Card title="Compensatory leave request">
            <FormView
              submitLabel="Request"
              fields={[
                { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: empOptions },
                { name: 'workedOnDate', label: 'Worked on (day off or holiday)', type: 'date', required: true },
                { name: 'leaveDays', label: 'Days to credit', type: 'number', min: 0.5, step: 0.5 },
                { name: 'reason', label: 'Reason', type: 'textarea', required: true },
              ]}
              onSubmit={(v) => act(() => api.call('leave.requestCompensatory', v), 'Compensatory request sent')}
            />
          </Card>
        </div>
        <Card
          title={tr('Leave setup tables')}
          actions={
            <div className="flex flex-wrap gap-1">
              {[
                ['leave_types', 'Leave types'],
                ['leave_periods', 'Leave periods'],
                ['leave_policies', 'Leave policies'],
                ['leave_policy_details', 'Leave policy details'],
                ['leave_block_lists', 'Leave block lists'],
                ['leave_block_dates', 'Leave block dates'],
                ['leave_block_allowed_users', 'Block list exceptions'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSetupTable(k!)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${
                    setupTable === k ? 'border-brand bg-brand-soft text-brand-strong font-medium' : 'border-border text-muted hover:bg-surface'
                  }`}
                >
                  {tr(lbl!)}
                </button>
              ))}
            </div>
          }
        >
          <TableManager table={setupTable} refreshKey={refresh} onMutated={() => setRefresh((x) => x + 1)} />
        </Card>
        </div>
      )}
    </div>
  );
}
