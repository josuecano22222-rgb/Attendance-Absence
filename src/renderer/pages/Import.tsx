import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { Button, Card, Notice, PageHeader, Select } from '../components/ui';

type Kind = 'employees' | 'attendance' | 'leave_allocations';
interface Report { committed: boolean; dryRun: boolean; rowsRead: number; created: number; errors: { row: number; message: string }[] }

/** Import wizard: download a template, check the file (dry run), then commit only if every row is valid. */
export function Import() {
  const [kind, setKind] = useState<Kind>('employees');
  const [report, setReport] = useState<Report | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function template() {
    setMsg(null);
    try {
      const t = await api.call<{ fileName: string; content: string }>('imports.templateCsv', kind);
      const r = await api.call<{ saved: boolean }>('files.saveText', t.fileName, t.content);
      if (r.saved) setMsg({ kind: 'success', text: 'Template saved' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function run(dry: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.call<Report & { cancelled?: boolean }>('imports.pickAndRun', kind, dry);
      if (r.cancelled) return;
      setReport(r);
      setMsg(r.errors.length ? { kind: 'error', text: `${r.errors.length} row(s) need fixing. Nothing was saved.` } : { kind: 'success', text: dry ? 'File is valid. Run the import to save it.' : `Imported ${r.created} record(s).` });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Import" />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Card title="1. Choose what to import">
        <div className="flex flex-wrap items-center gap-3">
          <Select aria-label="Import type" className="w-64" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="employees">Employees</option>
            <option value="attendance">Attendance</option>
            <option value="leave_allocations">Leave allocations</option>
          </Select>
          <Button onClick={template}>Download template</Button>
        </div>
      </Card>
      <Card title="2. Check, then import">
        <p className="mb-3 text-sm text-muted">Each file is checked first. Import saves only when every row is valid (all or nothing). Dates accept YYYY-MM-DD or DD/MM/YYYY.</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => run(true)}>Check file</Button>
          <Button variant="primary" disabled={busy} onClick={() => run(false)}>Import file</Button>
        </div>
      </Card>
      {report && report.errors.length > 0 && (
        <Card title="Row errors">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted"><tr><th className="text-start">Row</th><th className="text-start">Problem</th></tr></thead>
            <tbody>{report.errors.map((e, i) => <tr key={i} className="border-t border-border"><td className="num py-1">{e.row}</td><td>{e.message}</td></tr>)}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
