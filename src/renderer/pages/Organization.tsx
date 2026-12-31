import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { Card, Empty, Notice, PageHeader, Badge } from '../components/ui';
import { FormView } from '../components/FormView';
import { TableManager } from '../components/TableManager';
import { useOnTableMutated } from '../components/DataEntrySurface';
import { useI18n } from '../lib/i18n';

interface Masters {
  departments: { id: string; name: string; parentId: string | null; isGroup: boolean }[];
  designations: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  holidayLists: { id: string; name: string; fromDate: string; toDate: string; weeklyOffs: number[] }[];
  leaveTypes: { id: string; name: string }[];
}

type Tab = 'departments' | 'hierarchy' | 'designations' | 'branches' | 'holidays';

/** Organization masters and the department tree. Department parents form the hierarchy used by scope checks. */
export function Organization({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const { t } = useI18n();
  const [m, setM] = useState<Masters | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [holidays, setHolidays] = useState<{ id: string; date: string; description: string }[]>([]);
  const [selList, setSelList] = useState<string>('');

  const load = useCallback(async () => {
    try {
      setM(await api.call<Masters>('org.listMasters'));
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useOnTableMutated(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (tab !== 'holidays' || !selList) return;
    api.call<{ id: string; date: string; description: string }[]>('org.holidays', selList).then(setHolidays).catch(() => setHolidays([]));
  }, [tab, selList]);

  const tabs: { key: Tab; label: string }[] = [
    { key: 'hierarchy', label: t('org.hierarchy') },
    { key: 'departments', label: t('nav.departments') },
    { key: 'designations', label: t('nav.designations') },
    { key: 'branches', label: t('nav.branches') },
    { key: 'holidays', label: t('nav.holidays') },
  ];

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
      throw e;
    }
  }

  if (!m) return <div>{msg && <Notice kind="error">{msg.text}</Notice>}</div>;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.organization')} />
      <div className="flex gap-1 border-b border-border">
        {tabs.map((x) => (
          <button key={x.key} type="button" onClick={() => onTab(x.key)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === x.key ? 'border-brand font-semibold text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {x.label}
          </button>
        ))}
      </div>
      {msg && <Notice kind={msg.kind === 'error' ? 'error' : 'success'}>{msg.text}</Notice>}

      {tab === 'hierarchy' && <ReportingStructure />}

      {tab === 'departments' && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title={t('org.deptTree')} className="lg:col-span-2">
              {m.departments.length === 0 ? <Empty /> : <Tree departments={m.departments} />}
            </Card>
            <Card title={t('org.newDept')}>
              <FormView
                hostTable="departments"
                submitLabel={t('org.createDept')}
                fields={[
                  { name: 'name', label: t('org.name'), type: 'text', required: true },
                  { name: 'parentId', label: t('org.parentDept'), type: 'select', options: m.departments.filter((d) => d.isGroup).map((d) => ({ value: d.id, label: d.name })) },
                  { name: 'holidayListId', label: t('org.holidayList'), type: 'select', options: m.holidayLists.map((h) => ({ value: h.id, label: h.name })) },
                  { name: 'isGroup', label: t('org.isGroup'), type: 'checkbox' },
                ]}
                onSubmit={(v) => run(() => api.call('org.createDepartment', v), t('org.deptCreated'))}
              />
            </Card>
          </div>
          <Card title={t('nav.departments')}>
            <TableManager table="departments" refreshKey={m.departments.length} onMutated={load} />
          </Card>
        </div>
      )}

      {tab === 'designations' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title={t('nav.designations')} className="lg:col-span-2">
            <TableManager table="designations" refreshKey={m.designations.length} onMutated={load} />
          </Card>
          <Card title={t('org.newDesignation')}>
            <FormView hostTable="designations" submitLabel={t('org.create')} fields={[{ name: 'name', label: t('org.name'), type: 'text', required: true }]} onSubmit={(v) => run(() => api.call('org.createDesignation', v), t('org.designationCreated'))} />
          </Card>
        </div>
      )}

      {tab === 'branches' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title={t('nav.branches')} className="lg:col-span-2">
            <TableManager table="branches" refreshKey={m.branches.length} onMutated={load} />
          </Card>
          <Card title={t('org.newBranch')}>
            <FormView hostTable="branches" submitLabel={t('org.create')} fields={[{ name: 'name', label: t('org.name'), type: 'text', required: true }]} onSubmit={(v) => run(() => api.call('org.createBranch', v), t('org.branchCreated'))} />
          </Card>
        </div>
      )}

      {tab === 'holidays' && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title={t('org.holidayLists')} className="lg:col-span-2">
              <TableManager
                table="holiday_lists"
                refreshKey={m.holidayLists.length}
                onMutated={load}
                onRowClick={(row) => setSelList(String(row.id))}
              />
              {selList && (
                <ul className="mt-4 divide-y divide-border text-sm">
                  {holidays.map((h) => (
                    <li key={h.id} className="flex justify-between py-1.5"><span className="num">{h.date}</span><span>{h.description}</span></li>
                  ))}
                  {holidays.length === 0 && <Empty>{t('org.noHolidays')}</Empty>}
                </ul>
              )}
            </Card>
            <div className="flex flex-col gap-4">
              <Card title={t('org.newList')}>
                <FormView
                  hostTable="holiday_lists"
                  submitLabel={t('org.createList')}
                  fields={[
                    { name: 'name', label: t('org.name'), type: 'text', required: true },
                    { name: 'from', label: t('org.from'), type: 'date', required: true },
                    { name: 'to', label: t('org.to'), type: 'date', required: true },
                    { name: 'weeklyOffs', label: t('org.weeklyOffDays'), type: 'text', hint: t('org.weeklyOffsHint') },
                  ]}
                  onSubmit={(v) =>
                    run(
                      () => api.call('org.createHolidayList', { ...v, weeklyOffs: String(v.weeklyOffs ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number) }),
                      t('org.listCreated'),
                    )
                  }
                />
              </Card>
              <Card title={t('org.addHoliday')}>
                <FormView
                  hostTable="holidays"
                  submitLabel={t('org.addHoliday')}
                  fields={[
                    { name: 'holidayListId', label: t('org.holidayList'), type: 'select', required: true, options: m.holidayLists.map((h) => ({ value: h.id, label: h.name })) },
                    { name: 'date', label: t('org.date'), type: 'date', required: true },
                    { name: 'description', label: t('org.description'), type: 'text', required: true },
                  ]}
                  onSubmit={(v) => run(() => api.call('org.addHoliday', v), t('org.holidayAdded'))}
                />
              </Card>
            </div>
          </div>
          <Card title="Holidays">
            <TableManager table="holidays" refreshKey={holidays.length + m.holidayLists.length} onMutated={load} />
          </Card>
        </div>
      )}
    </div>
  );
}

type OrgNode = { id: string; employeeNumber: string; name: string; status: string; department: string; designation: string; branch: string; reports: OrgNode[] };

/** Reporting lines (who reports to whom), loaded from the server, which applies the viewer's scope. */
function ReportingStructure() {
  const { t } = useI18n();
  const [roots, setRoots] = useState<OrgNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.call<OrgNode[]>('org.hierarchy').then(setRoots).catch((e) => setError(errorText(e)));
  }, []);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!roots) return <div className="text-sm text-muted">{t('common.loading')}</div>;
  const count = (ns: OrgNode[]): number => ns.reduce((n, x) => n + 1 + count(x.reports), 0);
  return (
    <Card title={`${t('org.hierarchy')} · ${count(roots)} ${t('org.employees')}`}>
      {roots.length === 0 ? (
        <Empty />
      ) : (
        <ul className="flex flex-col gap-1" aria-label={t('org.hierarchy')}>
          {roots.map((n) => (
            <OrgBranch key={n.id} node={n} depth={0} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function OrgBranch({ node, depth }: { node: OrgNode; depth: number }) {
  const { t } = useI18n();
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface" style={{ paddingInlineStart: `${depth * 22 + 8}px` }}>
        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">
          {node.name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')}
        </span>
        <span className="font-medium">{node.name}</span>
        <span className="num text-xs text-muted">{node.employeeNumber}</span>
        <span className="text-xs text-muted">{[node.designation, node.department].filter(Boolean).join(' · ')}</span>
        {node.reports.length > 0 && <Badge tone="brand">{node.reports.length}</Badge>}
      </div>
      {node.reports.length > 0 && (
        <ul className="flex flex-col gap-1">
          {node.reports.map((r) => (
            <OrgBranch key={r.id} node={r} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Tree({ departments }: { departments: Masters['departments'] }) {
  const { t } = useI18n();
  const children = (parent: string | null) => departments.filter((d) => d.parentId === parent);
  const render = (parent: string | null, depth: number): React.ReactNode =>
    children(parent).map((d) => (
      <div key={d.id}>
        <div className="flex items-center gap-2 py-1 text-sm" style={{ paddingInlineStart: `${depth * 18}px` }}>
          <span className={d.isGroup ? 'font-semibold' : ''}>{d.name}</span>
          {d.isGroup && <Badge tone="brand">{t('org.group')}</Badge>}
        </div>
        {render(d.id, depth + 1)}
      </div>
    ));
  return <div>{render(null, 0)}</div>;
}

