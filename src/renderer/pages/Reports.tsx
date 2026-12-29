import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, type Me } from '../lib/api';
import { Button, Card, Empty, Field, Input, Modal, Notice, PageHeader, Select } from '../components/ui';
import { useI18n } from '../lib/i18n';

export const REPORTS: { key: string; label: string; needs: ('month' | 'range' | 'leaveType' | 'department')[] }[] = [
  { key: 'monthly_attendance', label: 'Monthly attendance sheet', needs: ['month', 'department'] },
  { key: 'daily_attendance', label: 'Daily attendance', needs: ['range', 'department'] },
  { key: 'absence_summary', label: 'Absence summary', needs: ['range', 'department'] },
  { key: 'late_early', label: 'Late arrivals and early exits', needs: ['range', 'department'] },
  { key: 'leave_balance', label: 'Leave balance (per employee and type)', needs: ['department'] },
  { key: 'leave_balance_summary', label: 'Leave balance summary', needs: ['department'] },
  { key: 'leave_ledger', label: 'Leave ledger (all entries)', needs: ['range', 'leaveType', 'department'] },
  { key: 'leave_applications', label: 'Leave applications', needs: ['range', 'leaveType', 'department'] },
  { key: 'leave_calendar', label: 'Leave calendar', needs: ['month', 'department'] },
  { key: 'headcount', label: 'Headcount by department', needs: [] },
  { key: 'employee_directory', label: 'Employee directory', needs: ['department'] },
];

interface ReportResultDto {
  key: string;
  title: string;
  subtitle: string;
  columns: { key: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  summary: { label: string; value: unknown }[];
}

/** Reports with a preview table, and an export wizard that asks what to export before it writes a file. */
export function Reports({ me }: { me: Me }) {
  const { t } = useI18n();
  const [reportKey, setReportKey] = useState('monthly_attendance');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [departmentId, setDepartmentId] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [depts, setDepts] = useState<{ id: string; name: string }[]>([]);
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  const [result, setResult] = useState<ReportResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);
  const report = REPORTS.find((r) => r.key === reportKey)!;
  const canExport = me.roles.length > 0;

  useEffect(() => {
    api.call<{ departments: { id: string; name: string }[] }>('org.listMasters').then((m) => setDepts(m.departments)).catch(() => undefined);
    api.call<{ id: string; name: string }[]>('leave.listTypes').then(setTypes).catch(() => undefined);
  }, []);

  function query() {
    return {
      report: reportKey,
      month: report.needs.includes('month') ? month : undefined,
      from: report.needs.includes('range') ? from : undefined,
      to: report.needs.includes('range') ? to : undefined,
      departmentId: report.needs.includes('department') && departmentId ? departmentId : null,
      leaveTypeId: report.needs.includes('leaveType') && leaveTypeId ? leaveTypeId : null,
    };
  }

  async function run(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setSaved(null);
    try {
      setResult(await api.call<ReportResultDto>('reports.run', query()));
    } catch (err) {
      setError(errorText(err));
    }
  }

  useEffect(() => {
    void run();
    // run once on open and when the report changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportKey]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.reports')} actions={canExport && result && <Button variant="primary" onClick={() => { setSaved(null); setWizard(true); }}>{t('common.export', 'Export')}</Button>} />
      <Card>
        <form onSubmit={run} className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <Field label="Report">
            <Select value={reportKey} onChange={(e) => setReportKey(e.target.value)}>
              {REPORTS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </Select>
          </Field>
          {report.needs.includes('month') && <Field label="Month"><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>}
          {report.needs.includes('range') && (
            <>
              <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
          {report.needs.includes('department') && (
            <Field label="Department">
              <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">All departments</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          )}
          {report.needs.includes('leaveType') && (
            <Field label="Leave type">
              <Select value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                <option value="">All types</option>
                {types.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="flex items-end"><Button type="submit" variant="primary">Run report</Button></div>
        </form>
      </Card>
      {error && <Notice kind="error">{error}</Notice>}
      {saved && <Notice kind="success">{saved}</Notice>}
      {result && (
        <Card title={result.title} actions={<span className="text-xs text-muted">{result.subtitle}</span>}>
          {result.summary.length > 0 && (
            <dl className="mb-3 flex flex-wrap gap-4 text-sm">
              {result.summary.map((s) => (
                <div key={s.label}><dt className="text-xs text-muted">{s.label}</dt><dd className="num font-semibold">{String(s.value)}</dd></div>
              ))}
            </dl>
          )}
          <div className="max-h-[60vh] overflow-auto rounded-md border border-border">
            <table className="w-full min-w-[600px] text-sm">
              <thead className="sticky top-0 bg-surface text-xs text-muted">
                <tr>{result.columns.map((c) => <th key={c.key} className="px-2 py-1.5 text-start font-semibold">{c.label}</th>)}</tr>
              </thead>
              <tbody>
                {result.rows.map((r, i) => (
                  <tr key={i} className="border-t border-border">
                    {result.columns.map((c) => <td key={c.key} className={`px-2 py-1 ${c.type === 'number' || c.type === 'code' ? 'num text-center' : ''}`}>{r[c.key] === null || r[c.key] === undefined ? '' : String(r[c.key])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {result.rows.length === 0 && <Empty />}
          </div>
        </Card>
      )}
      {result && <ExportWizard open={wizard} onOpenChange={setWizard} reportQuery={query()} columns={result.columns} onSaved={(m) => setSaved(m)} />}
    </div>
  );
}

/** Asks what to export: format, columns, language and layout. Nothing is written until the user confirms. */
export function ExportWizard({
  open,
  onOpenChange,
  reportQuery,
  columns,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  reportQuery: Record<string, unknown>;
  columns: { key: string; label: string }[];
  onSaved: (m: string) => void;
}) {
  const [format, setFormat] = useState<'xlsx' | 'pdf' | 'csv'>('xlsx');
  const [locale, setLocale] = useState<'en' | 'ar'>('en');
  const [picked, setPicked] = useState<Set<string>>(new Set(columns.map((c) => c.key)));
  const [title, setTitle] = useState('');
  const [landscape, setLandscape] = useState(true);
  const [includeSummary, setIncludeSummary] = useState(true);
  const [paper, setPaper] = useState<'A4' | 'Letter'>('A4');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPicked(new Set(columns.map((c) => c.key))), [columns]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const cols = columns.filter((c) => picked.has(c.key)).map((c) => c.key);
      if (cols.length === 0) throw new Error('Select at least one column');
      const r = await api.call<{ saved: boolean; path?: string; rows?: number }>('reports.export', {
        report: reportQuery,
        format,
        columns: cols,
        title: title || undefined,
        locale,
        landscape,
        includeSummary,
        paperSize: paper,
      });
      if (r.saved) {
        onSaved(`Exported ${r.rows ?? 0} row(s) to ${r.path}`);
        onOpenChange(false);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Export report" wide>
      <div className="flex flex-col gap-4 text-sm">
        {error && <Notice kind="error">{error}</Notice>}
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 font-semibold">1. Format</legend>
          <div className="flex gap-4">
            {(['xlsx', 'pdf', 'csv'] as const).map((f) => (
              <label key={f} className="flex items-center gap-1.5"><input type="radio" name="fmt" checked={format === f} onChange={() => setFormat(f)} />{f === 'xlsx' ? 'Excel (XLSX)' : f === 'pdf' ? 'PDF' : 'CSV'}</label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-semibold">2. Columns</legend>
          <div className="grid grid-cols-2 gap-1 md:grid-cols-3">
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-1.5">
                <input type="checkbox" checked={picked.has(c.key)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(c.key); else n.delete(c.key); return n; })} />
                {c.label}
              </label>
            ))}
          </div>
          <div className="mt-2 flex gap-3 text-xs">
            <button type="button" className="underline" onClick={() => setPicked(new Set(columns.map((c) => c.key)))}>All</button>
            <button type="button" className="underline" onClick={() => setPicked(new Set())}>None</button>
          </div>
        </fieldset>
        <fieldset className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <legend className="mb-1 font-semibold">3. Layout and language</legend>
          <Field label="Title (optional)"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Language">
            <Select value={locale} onChange={(e) => setLocale(e.target.value as 'en' | 'ar')}>
              <option value="en">English</option>
              <option value="ar">العربية (RTL)</option>
            </Select>
          </Field>
          <Field label="Paper (PDF)">
            <Select value={paper} onChange={(e) => setPaper(e.target.value as 'A4' | 'Letter')}>
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
            </Select>
          </Field>
          <div className="flex flex-col gap-1 pt-6">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={landscape} onChange={(e) => setLandscape(e.target.checked)} />Landscape</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={includeSummary} onChange={(e) => setIncludeSummary(e.target.checked)} />Include summary</label>
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={confirm}>{busy ? 'Exporting…' : `Export ${format.toUpperCase()}`}</Button>
        </div>
      </div>
    </Modal>
  );
}
