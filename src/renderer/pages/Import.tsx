import { useEffect, useState, type ChangeEvent } from 'react';
import { Download, Upload } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button, Card, Field, Notice, PageHeader, Select, TextArea } from '../components/ui';
import { TableManager, type TableCapabilitiesDto } from '../components/TableManager';
import { useI18n } from '../lib/i18n';

interface CatalogItem {
  key: string;
  label: string;
  labelAr: string;
  total: number;
  capabilities: TableCapabilitiesDto;
}

interface TableImportRep {
  cancelled?: boolean;
  table: string;
  format: 'csv' | 'xlsx';
  dryRun: boolean;
  totalRows: number;
  valid: number;
  committed: boolean;
  errors: { row: number; column?: string; message: string }[];
  preview: Record<string, unknown>[];
}

/** Universal table import wizard: download template, validate (dry run), and commit all-or-nothing. */
export function Import() {
  const { locale, t } = useI18n();
  const [tables, setTables] = useState<CatalogItem[]>([]);
  const [table, setTable] = useState<string>('employees');
  const [format, setFormat] = useState<'csv' | 'xlsx'>('csv');
  const [data, setData] = useState('');
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<TableImportRep | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    api
      .call<{ tables: CatalogItem[] }>('tables.catalog')
      .then((res) => {
        const imp = res.tables.filter((tb) => tb.capabilities.import);
        setTables(imp);
        if (imp.length && !imp.some((x) => x.key === table)) setTable(imp[0]!.key);
      })
      .catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function downloadTemplate() {
    setMsg(null);
    try {
      const tpl = await api.call<{ fileName: string; content: string }>('tables.template', table);
      const r = await api.call<{ saved: boolean }>('files.saveText', tpl.fileName, tpl.content).catch(() => ({ saved: false }));
      if (r.saved) {
        setMsg({ kind: 'success', text: 'Template saved' });
      } else {
        const blob = new Blob([tpl.content], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = tpl.fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function pickNative(dry: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.call<TableImportRep>('tables.pickAndImport', table, dry);
      if (r.cancelled) return;
      setReport(r);
      setMsg(
        r.errors.length
          ? { kind: 'error', text: `${r.errors.length} row(s) need fixing. Nothing was saved.` }
          : { kind: 'success', text: dry ? `File is valid (${r.valid} row(s)). Run Import to commit.` : `Imported ${r.valid} record(s).` },
      );
      if (r.committed) setRefresh((x) => x + 1);
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  function onBrowserFile(ev: ChangeEvent<HTMLInputElement>) {
    const f = ev.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setReport(null);
    const xlsx = f.name.toLowerCase().endsWith('.xlsx');
    setFormat(xlsx ? 'xlsx' : 'csv');
    const reader = new FileReader();
    if (xlsx) {
      reader.onload = () => {
        const raw = String(reader.result ?? '');
        setData(raw.includes(',') ? raw.split(',')[1]! : raw);
      };
      reader.readAsDataURL(f);
    } else {
      reader.onload = () => setData(String(reader.result ?? ''));
      reader.readAsText(f);
    }
  }

  async function runDirect(dry: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.call<TableImportRep>('tables.import', { table, format, data, dryRun: dry });
      setReport(r);
      setMsg(
        r.errors.length
          ? { kind: 'error', text: `${r.errors.length} row(s) need fixing. Nothing was saved.` }
          : { kind: 'success', text: dry ? `Valid (${r.valid} row(s)). Click Commit import to save.` : `Imported ${r.valid} record(s).` },
      );
      if (r.committed) setRefresh((x) => x + 1);
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.import', 'Import')} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <Card title={locale === 'ar' ? '1. اختر الجدول وقالب الاستيراد' : '1. Choose table & template'}>
        <div className="flex flex-wrap items-center gap-3">
          <Select
            aria-label="Import type"
            className="w-72"
            value={table}
            onChange={(e) => {
              setTable(e.target.value);
              setReport(null);
            }}
          >
            {tables.map((tb) => (
              <option key={tb.key} value={tb.key}>
                {locale === 'ar' ? tb.labelAr : tb.label} ({tb.total})
              </option>
            ))}
          </Select>
          <Button onClick={downloadTemplate}>
            <Download size={14} /> {t('table.downloadTemplate', 'Download CSV template')}
          </Button>
        </div>
      </Card>

      <Card title={locale === 'ar' ? '2. فحص البيانات ثم الاعتماد' : '2. Check, then import'}>
        <p className="mb-3 text-sm text-muted">
          {t('table.importStep1', 'Each file is validated first. Import commits all rows in one transaction only when every row is valid.')}
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button disabled={busy} onClick={() => pickNative(true)}>
            {t('table.pickNativeFile', 'Check file from disk…')}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => pickNative(false)}>
            {t('common.import', 'Import file from disk…')}
          </Button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-panel px-3 py-1.5 text-sm font-medium hover:bg-surface">
            <Upload size={14} />
            <span>{fileName || t('table.uploadFile', 'Or upload CSV / XLSX file')}</span>
            <input type="file" accept=".csv,.xlsx" className="hidden" onChange={onBrowserFile} />
          </label>
        </div>
        {format === 'csv' && (
          <Field label={t('table.pasteCsv', 'Or paste CSV text')}>
            <TextArea
              className="font-mono text-xs"
              value={data}
              onChange={(e) => {
                setFormat('csv');
                setData(e.target.value);
                setReport(null);
              }}
            />
          </Field>
        )}
        {data && (
          <div className="mt-3 flex gap-2">
            <Button disabled={busy} onClick={() => runDirect(true)}>
              {t('table.validateDryRun', 'Validate (dry run)')}
            </Button>
            <Button variant="primary" disabled={busy || (report !== null && report.errors.length > 0)} onClick={() => runDirect(false)}>
              {t('table.commitImport', 'Commit import')}
            </Button>
          </div>
        )}
      </Card>

      {report && report.errors.length > 0 && (
        <Card title="Row errors">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="text-start">Row</th>
                <th className="text-start">Column</th>
                <th className="text-start">Problem</th>
              </tr>
            </thead>
            <tbody>
              {report.errors.map((e, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="num py-1">{e.row}</td>
                  <td className="num py-1 text-muted">{e.column ?? '—'}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card title={tables.find((x) => x.key === table)?.[locale === 'ar' ? 'labelAr' : 'label'] ?? table}>
        <TableManager table={table} refreshKey={refresh} />
      </Card>
    </div>
  );
}
