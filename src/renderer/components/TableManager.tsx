import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Check, Columns3, Download, Eye, Filter, Hash, Pencil, Plus, RefreshCw, Save, Trash2, Upload, X } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { Badge, Button, Empty, Field, Input, Modal, Notice, Select, TextArea } from './ui';
import { DataEntrySurface, FormDisplayModeControl, emitTableMutated, useFormDisplayPreference, useOnTableMutated, type FormSurfaceMode } from './DataEntrySurface';
import { LinkedSelect } from './LinkedSelect';
import { TABLE_REGISTRY } from '../../application/tables/registry';

export interface TableCapabilitiesDto {
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
  export: boolean;
  import: boolean;
  immutable: boolean;
  readOnly: boolean;
}

export interface SelectOptionMeta {
  value: string;
  label: string;
  labelAr: string;
  sublabel?: string;
  custom?: boolean;
}

export interface FieldLinkMeta {
  table: string;
  label: string;
  labelAr: string;
  primaryField: string;
  secondaryField?: string;
  roleDefault?: string;
  canCreate: boolean;
  quickFields: string[];
}

export interface TableColumnDto {
  key: string;
  label: string;
  labelAr: string;
  type: string;
  editable: boolean;
  input?: boolean;
  required: boolean;
  extensible?: boolean;
  options?: SelectOptionMeta[];
  link?: FieldLinkMeta | null;
  default?: unknown;
  hint?: string;
  hintAr?: string;
  jsonArray?: boolean;
  list: boolean;
}

export interface TableColumnsMetaDto {
  table: string;
  label: string;
  labelAr: string;
  columns: TableColumnDto[];
  groups: string[];
  capabilities: TableCapabilitiesDto;
  workflowActions: string[];
}

export interface TableListDto {
  key: string;
  label: string;
  labelAr: string;
  columns: TableColumnDto[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: 20 | 100 | 500;
  pageCount: number;
  rowFrom: number;
  rowTo: number;
  summary: { total: number; numericTotals: Record<string, number> };
  capabilities: TableCapabilitiesDto;
  numbering: { rowFrom: number; rowTo: number; nextValue: number | null; sequence: string | null };
  groups: { field: string; values: { value: string; count: number }[] } | null;
}

export interface FilterCond {
  field: string;
  op: '=' | '!=' | 'like' | '>=' | '<=' | '>' | '<' | 'is_set';
  value?: string | number | boolean | (string | number)[];
}

interface ImportReportDto {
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

interface TimelineEntry {
  kind: 'audit' | 'comment';
  at: string;
  user: string | null;
  content?: string;
  action?: string;
  changes?: Record<string, unknown> | null;
}

const ENTITY_TO_TABLE: Record<string, string> = {
  employee: 'employees',
  department: 'departments',
  designation: 'designations',
  branch: 'branches',
  holiday_list: 'holiday_lists',
  checkin: 'employee_checkins',
  attendance: 'attendance',
  attendance_request: 'attendance_requests',
  leave_type: 'leave_types',
  leave_period: 'leave_periods',
  leave_policy: 'leave_policies',
  leave_allocation: 'leave_allocations',
  leave_application: 'leave_applications',
  leave_ledger: 'leave_ledger_entries',
  leave_block_list: 'leave_block_lists',
  compensatory_request: 'compensatory_requests',
  user: 'users',
  notification: 'notifications',
  audit_log: 'audit_log',
  settings: 'settings',
};

export function resolveTableKey(entityOrTable: string): string {
  if (TABLE_REGISTRY[entityOrTable]) return entityOrTable;
  return ENTITY_TO_TABLE[entityOrTable] ?? entityOrTable;
}

export function formatTableCell(
  v: unknown,
  col: { type: string; options?: { value: string; label: string; labelAr: string }[] },
  locale: Locale,
  tVal: (val: unknown) => string,
): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.type === 'bool') {
    const truthy = v === true || v === 1 || v === '1' || v === 'true';
    return locale === 'ar' ? (truthy ? 'نعم' : 'لا') : truthy ? 'Yes' : 'No';
  }
  if (col.type === 'number' && typeof v === 'number') {
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
  }
  const s = String(v);
  if (locale === 'ar') {
    const opt = col.options?.find((o) => o.value === s);
    if (opt) return opt.labelAr;
    return tVal(s);
  }
  return s;
}

export interface TableManagerProps {
  table: string;
  refreshKey?: number;
  initialFilters?: { field: string; op: string; value?: string | number | boolean | (string | number)[] }[];
  groupBy?: string;
  onRowClick?: (row: Record<string, unknown>) => void;
  actions?: (row: Record<string, unknown>) => ReactNode;
  columns?: string[];
  pageSize?: 20 | 100 | 500;
  hideCreate?: boolean;
  compact?: boolean;
  onMutated?: () => void;
}

export function TableManager({
  table: rawTable,
  refreshKey = 0,
  initialFilters = [],
  groupBy: initialGroupBy,
  onRowClick,
  actions,
  columns: initialColumns,
  pageSize: initialPageSize = 20,
  hideCreate = false,
  compact = false,
  onMutated,
}: TableManagerProps) {
  const tableKey = resolveTableKey(rawTable);
  const { locale, t, tr, tVal, fmtNum } = useI18n();

  const [meta, setMeta] = useState<TableColumnsMetaDto | null>(null);
  const [data, setData] = useState<TableListDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Query state
  const [search, setSearch] = useState('');
  const [statusQuick, setStatusQuick] = useState('');
  const [userFilters, setUserFilters] = useState<FilterCond[]>([]);
  const [groupBy, setGroupBy] = useState<string>(initialGroupBy ?? '');
  const [groupFilterVal, setGroupFilterVal] = useState<string>('');
  const [sortBy, setSortBy] = useState<string | undefined>(undefined);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<20 | 100 | 500>(initialPageSize);
  const [visibleCols, setVisibleCols] = useState<string[] | undefined>(initialColumns);
  const [internalTick, setInternalTick] = useState(0);

  // UI panels & modals
  const [showFilters, setShowFilters] = useState(false);
  const [showColPicker, setShowColPicker] = useState(false);
  const [savedPresets, setSavedPresets] = useState<{ id: string; name: string; filters: FilterCond[] }[]>([]);
  const [presetName, setPresetName] = useState('');

  // Selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const headerCheckRef = useRef<HTMLInputElement | null>(null);

  // Record modals
  const [formMode, setFormMode] = useState<{ mode: 'create' | 'edit'; id?: string; values: Record<string, unknown> } | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [inspectRow, setInspectRow] = useState<{ id: string; data: Record<string, unknown>; timeline: TimelineEntry[] } | null>(null);
  const [commentText, setCommentText] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkField, setBulkField] = useState('');
  const [bulkValue, setBulkValue] = useState<string>('');

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | 'pdf'>('xlsx');
  const [exportScope, setExportScope] = useState<'all' | 'selected'>('all');
  const [exportColsScope, setExportColsScope] = useState<'visible' | 'all'>('visible');
  const [exportLocale, setExportLocale] = useState<Locale>(locale);
  const [exportLandscape, setExportLandscape] = useState(false);
  const [exportSummary, setExportSummary] = useState(true);
  const [exportPaper, setExportPaper] = useState<'A4' | 'Letter'>('A4');

  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'csv' | 'xlsx'>('csv');
  const [importData, setImportData] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importReport, setImportReport] = useState<ImportReportDto | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  // Reset per-table transient state when switching tables
  useEffect(() => {
    setSearch('');
    setStatusQuick('');
    setUserFilters([]);
    setGroupBy(initialGroupBy ?? '');
    setGroupFilterVal('');
    setSortBy(undefined);
    setSortDir('asc');
    setPage(1);
    setVisibleCols(initialColumns);
    setSelectedIds(new Set());
    setNotice(null);
    setError(null);
  }, [tableKey, JSON.stringify(initialColumns), initialGroupBy]);

  useEffect(() => {
    setExportLocale(locale);
  }, [locale]);

  const loadMeta = useCallback(async () => {
    try {
      const m = await api.call<TableColumnsMetaDto>('tables.columns', tableKey);
      setMeta(m);
      const presets = await api.call<{ id: string; name: string; filters: FilterCond[] }[]>('tables.savedFilters', tableKey).catch(() => []);
      setSavedPresets(presets);
    } catch (e) {
      setError(errorText(e));
    }
  }, [tableKey, refreshKey, internalTick]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const effectiveFilters = useMemo(() => {
    const out: { field: string; op: string; value?: unknown }[] = [...initialFilters];
    if (statusQuick) out.push({ field: 'status', op: '=', value: statusQuick });
    if (groupBy && groupFilterVal) out.push({ field: groupBy, op: '=', value: groupFilterVal });
    for (const f of userFilters) {
      if (!f.field) continue;
      if (f.op === 'is_set') out.push({ field: f.field, op: 'is_set', value: true });
      else if (f.value !== undefined && f.value !== '') out.push(f);
    }
    return out;
  }, [initialFilters, statusQuick, groupBy, groupFilterVal, userFilters]);

  const loadRows = useCallback(async () => {
    setError(null);
    try {
      const res = await api.call<TableListDto>('tables.list', {
        table: tableKey,
        search: search.trim() || undefined,
        filters: effectiveFilters,
        sortBy,
        sortDir,
        page,
        pageSize,
        groupBy: groupBy || undefined,
        columns: visibleCols && visibleCols.length ? visibleCols : undefined,
      });
      setData(res);
    } catch (e) {
      setError(errorText(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableKey, search, JSON.stringify(effectiveFilters), sortBy, sortDir, page, pageSize, groupBy, JSON.stringify(visibleCols), refreshKey, internalTick]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const { resolveMode } = useFormDisplayPreference();
  const [surfaceMode, setSurfaceMode] = useState<FormSurfaceMode>('popup');

  const bump = useCallback(() => {
    setInternalTick((x) => x + 1);
    onMutated?.();
  }, [onMutated]);

  useOnTableMutated(
    useCallback(() => {
      setInternalTick((x) => x + 1);
    }, []),
  );

  const pageRowIds = useMemo(
    () => (data?.rows ?? []).map((r) => String(r.id ?? '')).filter(Boolean),
    [data],
  );
  const allPageSelected = pageRowIds.length > 0 && pageRowIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageRowIds.some((id) => selectedIds.has(id)) && !allPageSelected;

  useEffect(() => {
    if (headerCheckRef.current) headerCheckRef.current.indeterminate = somePageSelected;
  }, [somePageSelected]);

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePageAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) for (const id of pageRowIds) next.delete(id);
      else for (const id of pageRowIds) next.add(id);
      return next;
    });
  };

  const statusField = meta?.columns.find((c) => c.key === 'status' && c.options?.length);
  const caps = data?.capabilities ?? meta?.capabilities;
  const regDef = TABLE_REGISTRY[tableKey];
  const isVoidDelete = regDef?.deleteMode === 'void';
  const editableCols = useMemo(() => (meta?.columns ?? []).filter((c) => c.editable), [meta]);
  const createCols = useMemo(() => (meta?.columns ?? []).filter((c) => c.editable || c.input), [meta]);

  const colLabel = (c: { label: string; labelAr?: string }) => (locale === 'ar' ? (c.labelAr || tr(c.label)) : c.label);

  // ---------- Record inspector ----------
  const openInspect = async (id: string) => {
    setError(null);
    try {
      const row = await api.call<Record<string, unknown>>('tables.get', tableKey, id);
      const ent = regDef?.entity ?? tableKey;
      const timeline = await api.call<TimelineEntry[]>('system.timeline', ent, id).catch(() => []);
      setCommentText('');
      setInspectRow({ id, data: row, timeline });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const postComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!inspectRow || !commentText.trim()) return;
    try {
      const ent = regDef?.entity ?? tableKey;
      await api.call('system.addComment', ent, inspectRow.id, commentText.trim());
      const timeline = await api.call<TimelineEntry[]>('system.timeline', ent, inspectRow.id).catch(() => []);
      setCommentText('');
      setInspectRow({ ...inspectRow, timeline });
    } catch (err) {
      setError(errorText(err));
    }
  };

  // ---------- Create / Edit ----------
  const buildCreateDefaults = useCallback(() => {
    const defaults: Record<string, unknown> = {};
    for (const c of createCols) {
      if (c.default !== undefined && c.default !== null) defaults[c.key] = c.default;
      else if (c.type === 'bool') defaults[c.key] = false;
      else defaults[c.key] = '';
    }
    return defaults;
  }, [createCols]);

  const openCreate = (explicitSurface?: FormSurfaceMode) => {
    setFormErr(null);
    setSurfaceMode(resolveMode(createCols.length, explicitSurface));
    setFormMode({ mode: 'create', values: buildCreateDefaults() });
  };

  const openEdit = async (id: string, explicitSurface?: FormSurfaceMode) => {
    setError(null);
    try {
      const full = await api.call<Record<string, unknown>>('tables.get', tableKey, id);
      const vals: Record<string, unknown> = {};
      for (const c of editableCols) {
        const raw = full[c.key];
        if (c.jsonArray && typeof raw === 'string' && raw.startsWith('[')) {
          try { vals[c.key] = (JSON.parse(raw) as unknown[]).join(','); } catch { vals[c.key] = raw; }
        } else if (c.type === 'bool') {
          vals[c.key] = raw === true || raw === 1 || raw === '1';
        } else {
          vals[c.key] = raw ?? '';
        }
      }
      setFormErr(null);
      setSurfaceMode(resolveMode(editableCols.length, explicitSurface));
      setFormMode({ mode: 'edit', id, values: vals });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const saveForm = async (keepOpenForNew: boolean) => {
    if (!formMode) return;
    setFormBusy(true);
    setFormErr(null);
    try {
      const fields = formMode.mode === 'create' ? createCols : editableCols;
      const payload: Record<string, unknown> = {};
      for (const f of fields) {
        const v = formMode.values[f.key];
        if (v === '' || v === undefined || v === null) {
          if (formMode.mode === 'edit') payload[f.key] = null;
          else if (f.required) payload[f.key] = '';
          continue;
        }
        if (f.type === 'number') payload[f.key] = Number(v);
        else if (f.type === 'bool') payload[f.key] = Boolean(v);
        else if (f.jsonArray && typeof v === 'string') {
          payload[f.key] = v.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
        } else payload[f.key] = v;
      }
      if (formMode.mode === 'create') {
        const res = await api.call<{ id: string }>('tables.create', tableKey, payload);
        emitTableMutated(tableKey, res.id);
        setNotice(t('table.createdSuccess', 'Record created'));
      } else {
        await api.call('tables.update', tableKey, formMode.id!, payload);
        emitTableMutated(tableKey, formMode.id!);
        setNotice(t('table.updatedSuccess', 'Record updated'));
      }
      if (keepOpenForNew) {
        setFormMode({ mode: 'create', values: buildCreateDefaults() });
      } else {
        setFormMode(null);
      }
      bump();
    } catch (err) {
      setFormErr(errorText(err));
    } finally {
      setFormBusy(false);
    }
  };

  const submitForm = async (e: FormEvent) => {
    e.preventDefault();
    await saveForm(false);
  };

  // ---------- Delete & Bulk ----------
  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    try {
      if (deleteTarget.ids.length === 1) {
        await api.call('tables.delete', tableKey, deleteTarget.ids[0]);
      } else {
        await api.call('tables.bulkDelete', tableKey, deleteTarget.ids);
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of deleteTarget.ids) next.delete(id);
        return next;
      });
      setDeleteTarget(null);
      setInspectRow(null);
      setNotice(t('table.deletedSuccess', 'Record removed'));
      bump();
    } catch (e) {
      setError(errorText(e));
      setDeleteTarget(null);
    }
  };

  const submitBulkEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!bulkField || selectedIds.size === 0) return;
    const f = editableCols.find((c) => c.key === bulkField);
    if (!f) return;
    setError(null);
    try {
      let val: unknown = bulkValue;
      if (bulkValue === '') val = null;
      else if (f.type === 'number') val = Number(bulkValue);
      else if (f.type === 'bool') val = bulkValue === 'true' || bulkValue === '1';
      await api.call('tables.bulkUpdate', tableKey, [...selectedIds], { [bulkField]: val });
      setBulkEditOpen(false);
      setNotice(t('table.updatedSuccess', 'Record updated'));
      bump();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const runWorkflow = async (ids: string[], action: string) => {
    setError(null);
    try {
      await api.call('tables.action', tableKey, ids, action, null);
      setNotice(`${tr(action)} (${ids.length})`);
      bump();
    } catch (err) {
      setError(errorText(err));
    }
  };

  // ---------- Export ----------
  const runExport = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const filters = exportScope === 'selected' && selectedIds.size > 0
        ? [...effectiveFilters, { field: 'id', op: 'in', value: [...selectedIds] }]
        : effectiveFilters;
      const cols = exportColsScope === 'visible'
        ? (data?.columns.map((c) => c.key) ?? visibleCols)
        : meta?.columns.map((c) => c.key);
      const res = await api.call<{ saved: boolean; path?: string }>('tables.export', {
        query: {
          table: tableKey,
          search: search.trim() || undefined,
          filters,
          sortBy,
          sortDir,
          page: 1,
          pageSize: 500,
          groupBy: groupBy || undefined,
          all: true,
        },
        format: exportFormat,
        columns: cols ? ['__rowNo', ...cols] : undefined,
        locale: exportLocale,
        landscape: exportLandscape,
        includeSummary: exportSummary,
        paperSize: exportPaper,
      });
      setExportOpen(false);
      if (res.saved) setNotice(`${t('table.exportedSuccess', 'Export saved')}: ${res.path ?? ''}`);
    } catch (err) {
      setError(errorText(err));
    }
  };

  // ---------- Import ----------
  const downloadTemplate = async () => {
    try {
      const tpl = await api.call<{ fileName: string; content: string }>('tables.template', tableKey);
      const saved = await api.call<{ saved: boolean }>('files.saveText', tpl.fileName, tpl.content).catch(() => ({ saved: false }));
      if (!saved.saved) {
        const blob = new Blob([tpl.content], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = tpl.fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleBrowserFile = (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportReport(null);
    const isXlsx = file.name.toLowerCase().endsWith('.xlsx');
    setImportFormat(isXlsx ? 'xlsx' : 'csv');
    const reader = new FileReader();
    if (isXlsx) {
      reader.onload = () => {
        const res = String(reader.result ?? '');
        const b64 = res.includes(',') ? res.split(',')[1]! : res;
        setImportData(b64);
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => setImportData(String(reader.result ?? ''));
      reader.readAsText(file);
    }
  };

  const runImport = async (dryRun: boolean) => {
    setImportBusy(true);
    setError(null);
    try {
      const rep = await api.call<ImportReportDto>('tables.import', {
        table: tableKey,
        format: importFormat,
        data: importData,
        dryRun,
      });
      setImportReport(rep);
      if (rep.committed) {
        setNotice(`${t('table.importCommitted', 'Import committed successfully')} (${rep.valid})`);
        bump();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImportBusy(false);
    }
  };

  const pickNativeImport = async () => {
    setImportBusy(true);
    setError(null);
    try {
      const rep = await api.call<ImportReportDto>('tables.pickAndImport', tableKey, true);
      if (!rep.cancelled) setImportReport(rep);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImportBusy(false);
    }
  };

  // ---------- Saved filter presets ----------
  const saveCurrentFilter = async () => {
    if (!presetName.trim()) return;
    try {
      await api.call('tables.saveFilter', tableKey, presetName.trim(), userFilters);
      setPresetName('');
      const presets = await api.call<{ id: string; name: string; filters: FilterCond[] }[]>('tables.savedFilters', tableKey);
      setSavedPresets(presets);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const cols = data?.columns ?? [];
  const pages = data?.pageCount ?? 1;
  const numericEntries = Object.entries(data?.summary.numericTotals ?? {});
  const wf = meta?.workflowActions ?? [];

  const tableDisplayTitle = meta ? (locale === 'ar' ? meta.labelAr : meta.label) : tableKey;
  const activeFormSurface = (
    <DataEntrySurface
      open={!!formMode}
      onOpenChange={(o) => !o && setFormMode(null)}
      mode={surfaceMode}
      onModeChange={setSurfaceMode}
      title={
        formMode?.mode === 'create'
          ? `${t('table.addRecord', 'Add record')} — ${tableDisplayTitle}`
          : `${t('table.editRecord', 'Edit record')} — ${tableDisplayTitle}`
      }
      badge={
        data?.numbering.nextValue && formMode?.mode === 'create' ? (
          <Badge tone="neutral">
            {t('table.nextCode', 'Next')}: #{fmtNum(data.numbering.nextValue)}
          </Badge>
        ) : undefined
      }
    >
      {formMode && (
        <form onSubmit={submitForm} className="flex flex-col gap-4">
          {formErr && <Notice kind="error">{formErr}</Notice>}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {(formMode.mode === 'create' ? createCols : editableCols).map((f) => {
              const val = formMode.values[f.key];
              const setVal = (v: unknown) => setFormMode({ ...formMode, values: { ...formMode.values, [f.key]: v } });
              const lbl = `${colLabel(f)}${f.required ? ' *' : ''}`;
              const hint = locale === 'ar' ? (f.hintAr ?? f.hint) : f.hint;
              if (f.type === 'bool') {
                return (
                  <Field key={f.key} label={lbl} hint={hint}>
                    <Select value={val ? 'true' : 'false'} onChange={(e) => setVal(e.target.value === 'true')}>
                      <option value="false">{t('common.no', 'No')}</option>
                      <option value="true">{t('common.yes', 'Yes')}</option>
                    </Select>
                  </Field>
                );
              }
              if (f.link || f.extensible || (f.options && f.options.length > 0)) {
                return (
                  <Field key={f.key} label={lbl} hint={hint}>
                    <LinkedSelect
                      value={String(val ?? '')}
                      onChange={(nv) => setVal(nv)}
                      options={f.options}
                      fieldKey={f.key}
                      hostTable={tableKey}
                      linkMeta={f.link}
                      extensible={f.extensible}
                      required={f.required}
                    />
                  </Field>
                );
              }
              if (f.type === 'textarea' || f.type === 'json') {
                return (
                  <div key={f.key} className="sm:col-span-2">
                    <Field label={lbl} hint={hint}>
                      <TextArea value={String(val ?? '')} required={f.required} onChange={(e) => setVal(e.target.value)} />
                    </Field>
                  </div>
                );
              }
              return (
                <Field key={f.key} label={lbl} hint={hint}>
                  <Input
                    type={f.key === 'password' ? 'password' : f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                    step={f.type === 'number' ? 'any' : undefined}
                    required={f.required}
                    value={String(val ?? '')}
                    onChange={(e) => setVal(e.target.value)}
                  />
                </Field>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-border pt-3">
            <Button onClick={() => setFormMode(null)} disabled={formBusy}>
              {t('common.cancel', 'Cancel')}
            </Button>
            {formMode.mode === 'create' && (
              <Button variant="secondary" disabled={formBusy} onClick={() => void saveForm(true)}>
                {t('form.saveAndNew', 'Save & add another')}
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={formBusy}>
              {formMode.mode === 'create' ? t('common.create', 'Create') : t('common.save', 'Save')}
            </Button>
          </div>
        </form>
      )}
    </DataEntrySurface>
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={t('common.search', 'Search')}
          placeholder={`${t('common.search', 'Search')}…`}
          className="max-w-xs"
          value={search}
          onChange={(e) => {
            setPage(1);
            setSearch(e.target.value);
          }}
        />
        {statusField && (
          <Select
            aria-label="Status"
            className="w-40"
            value={statusQuick}
            onChange={(e) => {
              setPage(1);
              setStatusQuick(e.target.value);
            }}
          >
            <option value="">{locale === 'ar' ? 'كل الحالات' : 'All statuses'}</option>
            {statusField.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {locale === 'ar' ? o.labelAr : o.label}
              </option>
            ))}
          </Select>
        )}
        {meta && meta.groups.length > 0 && !compact && (
          <Select
            aria-label={t('table.groupBy', 'Group by')}
            className="w-40"
            value={groupBy}
            onChange={(e) => {
              setPage(1);
              setGroupFilterVal('');
              setGroupBy(e.target.value);
            }}
          >
            <option value="">{t('table.noGroup', 'No grouping')}</option>
            {meta.groups.map((g) => {
              const gc = meta.columns.find((c) => c.key === g);
              return (
                <option key={g} value={g}>
                  {t('table.groupBy', 'Group by')}: {gc ? colLabel(gc) : g}
                </option>
              );
            })}
          </Select>
        )}
        {!compact && (
          <>
            <Button onClick={() => setShowFilters((v) => !v)} title={t('table.filters', 'Filters')}>
              <Filter size={14} />
              <span>{t('table.filters', 'Filters')}</span>
              {userFilters.length > 0 && <Badge tone="brand">{userFilters.length}</Badge>}
            </Button>
            <Button onClick={() => setShowColPicker((v) => !v)} title={t('table.columns', 'Columns')}>
              <Columns3 size={14} />
              <span>{t('table.columns', 'Columns')}</span>
            </Button>
          </>
        )}
        <Select
          aria-label={t('table.pageSize', 'Rows / page')}
          className="w-24"
          value={pageSize}
          onChange={(e) => {
            setPage(1);
            setPageSize(Number(e.target.value) as 20 | 100 | 500);
          }}
        >
          <option value={20}>20 / p</option>
          <option value={100}>100 / p</option>
          <option value={500}>500 / p</option>
        </Select>
        <Button variant="ghost" onClick={bump} title={t('common.refresh', 'Refresh')} aria-label={t('common.refresh', 'Refresh')}>
          <RefreshCw size={14} />
        </Button>

        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          {caps?.import && !compact && (
            <Button onClick={() => { setImportReport(null); setImportOpen(true); }}>
              <Upload size={14} />
              <span>{t('common.import', 'Import')}</span>
            </Button>
          )}
          {caps?.export && !compact && (
            <Button onClick={() => { setExportScope('all'); setExportOpen(true); }}>
              <Download size={14} />
              <span>{t('common.export', 'Export')}</span>
            </Button>
          )}
          {(caps?.create || caps?.update) && !compact && <FormDisplayModeControl />}
          {caps?.create && !hideCreate && !compact && (
            <Button variant="primary" onClick={() => openCreate()}>
              <Plus size={14} />
              <span>{t('table.addRecord', 'Add record')}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Filter builder & saved presets */}
      {showFilters && meta && (
        <div className="rounded-md border border-border bg-surface p-3 text-sm">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{t('table.filters', 'Filters')}</span>
            <div className="flex flex-wrap items-center gap-2">
              {savedPresets.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-panel px-2.5 py-0.5 text-xs">
                  <button type="button" className="hover:text-brand" onClick={() => { setPage(1); setUserFilters(p.filters); }}>
                    {p.name}
                  </button>
                  <button
                    type="button"
                    className="text-muted hover:text-danger"
                    aria-label={`${t('common.delete', 'Delete')} ${p.name}`}
                    onClick={async () => {
                      await api.call('tables.deleteSavedFilter', p.id);
                      setSavedPresets((prev) => prev.filter((x) => x.id !== p.id));
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
              <Button
                onClick={() =>
                  setUserFilters((prev) => [...prev, { field: meta.columns[0]?.key ?? 'id', op: '=', value: '' }])
                }
              >
                <Plus size={13} /> {t('table.addFilter', 'Add filter')}
              </Button>
              {userFilters.length > 0 && (
                <Button variant="ghost" onClick={() => { setPage(1); setUserFilters([]); }}>
                  {t('common.clear', 'Clear')}
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {userFilters.map((cond, idx) => {
              const col = meta.columns.find((c) => c.key === cond.field);
              return (
                <div key={idx} className="flex flex-wrap items-center gap-2">
                  <Select
                    className="w-48"
                    value={cond.field}
                    onChange={(e) => {
                      const next = [...userFilters];
                      next[idx] = { ...cond, field: e.target.value, value: '' };
                      setUserFilters(next);
                      setPage(1);
                    }}
                  >
                    {meta.columns.map((c) => (
                      <option key={c.key} value={c.key}>{colLabel(c)}</option>
                    ))}
                  </Select>
                  <Select
                    className="w-28"
                    value={cond.op}
                    onChange={(e) => {
                      const next = [...userFilters];
                      next[idx] = { ...cond, op: e.target.value as FilterCond['op'] };
                      setUserFilters(next);
                      setPage(1);
                    }}
                  >
                    <option value="=">=</option>
                    <option value="!=">≠</option>
                    <option value="like">≈</option>
                    <option value=">=">≥</option>
                    <option value="<=">≤</option>
                    <option value="is_set">is set</option>
                  </Select>
                  {cond.op !== 'is_set' && (
                    col?.options?.length ? (
                      <Select
                        className="w-52"
                        value={String(cond.value ?? '')}
                        onChange={(e) => {
                          const next = [...userFilters];
                          next[idx] = { ...cond, value: e.target.value };
                          setUserFilters(next);
                          setPage(1);
                        }}
                      >
                        <option value="">—</option>
                        {col.options.map((o) => (
                          <option key={o.value} value={o.value}>{locale === 'ar' ? o.labelAr : o.label}</option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        className="w-52"
                        type={col?.type === 'date' ? 'date' : col?.type === 'number' ? 'number' : 'text'}
                        value={String(cond.value ?? '')}
                        onChange={(e) => {
                          const next = [...userFilters];
                          next[idx] = { ...cond, value: col?.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value };
                          setUserFilters(next);
                          setPage(1);
                        }}
                      />
                    )
                  )}
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setUserFilters(userFilters.filter((_, i) => i !== idx));
                      setPage(1);
                    }}
                  >
                    <X size={14} />
                  </Button>
                </div>
              );
            })}
          </div>
          {userFilters.length > 0 && (
            <div className="mt-2 flex items-center gap-2 border-t border-border pt-2">
              <Input
                className="max-w-xs"
                placeholder={t('table.filterName', 'Filter name')}
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
              />
              <Button onClick={saveCurrentFilter}>
                <Save size={13} /> {t('table.saveFilter', 'Save current filter')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Column chooser */}
      {showColPicker && meta && (
        <div className="rounded-md border border-border bg-surface p-3 text-sm">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">{t('table.chooseColumns', 'Choose visible columns')}</span>
            <Button variant="ghost" onClick={() => setVisibleCols(initialColumns)}>
              {t('table.resetColumns', 'Reset default columns')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-3">
            {meta.columns.map((c) => {
              const current = visibleCols ?? meta.columns.filter((x) => x.list).map((x) => x.key);
              const checked = current.includes(c.key);
              return (
                <label key={c.key} className="inline-flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const next = checked ? current.filter((k) => k !== c.key) : [...current, c.key];
                      if (next.length > 0) setVisibleCols(next);
                    }}
                  />
                  <span>{colLabel(c)}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Summary, numbering, counts & group chips */}
      {data && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-medium text-ink">
            {data.total > 0
              ? `${t('table.showing', 'Showing')} ${fmtNum(data.rowFrom)}–${fmtNum(data.rowTo)} ${t('table.of', 'of')} ${fmtNum(data.total)} ${t('table.records', 'records')}`
              : `0 ${t('table.records', 'records')}`}
          </span>
          {data.numbering.sequence && data.numbering.nextValue !== null && (
            <Badge tone="brand">
              <Hash size={11} className="me-1 inline" />
              {t('table.nextNumber', 'Next number')}: #{data.numbering.nextValue}
            </Badge>
          )}
          {caps?.immutable && <Badge tone="warning">{t('table.immutable', 'Append-only (immutable)')}</Badge>}
          {!caps?.immutable && caps?.readOnly && <Badge tone="neutral">{t('table.readOnly', 'Read-only')}</Badge>}
          {numericEntries.map(([k, sum]) => {
            const c = meta?.columns.find((x) => x.key === k);
            return (
              <Badge key={k} tone="neutral">
                Σ {c ? colLabel(c) : k}: <strong className="ms-1 num text-ink">{fmtNum(sum)}</strong>
              </Badge>
            );
          })}
          {data.groups && data.groups.values.length > 0 && (
            <div className="ms-auto flex flex-wrap items-center gap-1">
              {groupFilterVal && (
                <button
                  type="button"
                  onClick={() => setGroupFilterVal('')}
                  className="rounded-full border border-border px-2 py-0.5 text-xs hover:bg-surface"
                >
                  {t('common.all', 'All')}
                </button>
              )}
              {data.groups.values.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => {
                    setPage(1);
                    setGroupFilterVal((cur) => (cur === g.value ? '' : g.value));
                  }}
                  className={`rounded-full border px-2 py-0.5 text-xs transition ${
                    groupFilterVal === g.value ? 'border-brand bg-brand-soft text-brand-strong' : 'border-border bg-panel hover:bg-surface'
                  }`}
                >
                  {tVal(g.value || '—')}: <span className="num font-semibold">{fmtNum(g.count)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bulk selection bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-brand/40 bg-brand-soft px-3 py-2 text-sm">
          <span className="font-semibold text-brand-strong">
            {fmtNum(selectedIds.size)} {t('table.selected', 'selected')}
          </span>
          <Button variant="ghost" onClick={() => setSelectedIds(new Set())}>
            {t('table.clearSelection', 'Clear selection')}
          </Button>
          <div className="ms-auto flex flex-wrap items-center gap-1.5">
            {wf.includes('approve') && (
              <Button onClick={() => runWorkflow([...selectedIds], 'approve')}>
                <Check size={14} /> {t('common.approve', 'Approve')}
              </Button>
            )}
            {wf.includes('reject') && (
              <Button onClick={() => runWorkflow([...selectedIds], 'reject')}>
                {t('common.reject', 'Reject')}
              </Button>
            )}
            {wf.includes('submit') && (
              <Button onClick={() => runWorkflow([...selectedIds], 'submit')}>
                {t('common.submit', 'Submit')}
              </Button>
            )}
            {wf.includes('mark_read') && (
              <Button onClick={() => runWorkflow([...selectedIds], 'mark_read')}>
                {t('table.markRead', 'Mark read')}
              </Button>
            )}
            {caps?.update && editableCols.length > 0 && (
              <Button
                onClick={() => {
                  setBulkField(editableCols[0]!.key);
                  setBulkValue('');
                  setBulkEditOpen(true);
                }}
              >
                <Pencil size={14} /> {t('table.bulkEdit', 'Bulk edit')}
              </Button>
            )}
            {caps?.export && (
              <Button onClick={() => { setExportScope('selected'); setExportOpen(true); }}>
                <Download size={14} /> {t('table.exportSelected', 'Export selected')}
              </Button>
            )}
            {caps?.delete && (
              <Button
                variant="danger"
                onClick={() => setDeleteTarget({ ids: [...selectedIds], label: `${selectedIds.size} ${t('table.records', 'records')}` })}
              >
                <Trash2 size={14} /> {isVoidDelete ? t('table.bulkVoid', 'Void selected') : t('table.bulkDelete', 'Delete selected')}
              </Button>
            )}
          </div>
        </div>
      )}

      {notice && <Notice kind="success">{notice}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}

      {/* Data table */}
      <div className="overflow-auto rounded-md border border-border bg-panel">
        <table className="w-full min-w-[640px] text-start text-sm">
          <thead className="sticky top-0 bg-surface text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="w-9 px-2.5 py-2 text-center">
                <input
                  ref={headerCheckRef}
                  type="checkbox"
                  aria-label={t('table.selectAllPage', 'Select all rows on page')}
                  checked={allPageSelected}
                  onChange={togglePageAll}
                />
              </th>
              <th className="w-12 px-2 py-2 text-start font-semibold num">{t('table.rowNo', 'No.')}</th>
              {cols.map((c) => (
                <th key={c.key} className="px-3 py-2 text-start font-semibold">
                  <button
                    type="button"
                    className="hover:text-ink"
                    onClick={() => {
                      setSortDir(sortBy === c.key && sortDir === 'asc' ? 'desc' : 'asc');
                      setSortBy(c.key);
                    }}
                  >
                    {colLabel(c)}
                    {sortBy === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
              <th className="px-3 py-2 text-end font-semibold">{t('common.actions', 'Actions')}</th>
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((row, i) => {
              const rowId = String(row.id ?? '');
              const isSelected = rowId ? selectedIds.has(rowId) : false;
              const rowStatus = String(row.status ?? '');
              return (
                <tr
                  key={rowId || i}
                  className={`border-t border-border transition ${isSelected ? 'bg-brand-soft/40' : ''} ${onRowClick ? 'cursor-pointer hover:bg-surface' : 'hover:bg-surface/60'}`}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  <td className="px-2.5 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                    {rowId && (
                      <input
                        type="checkbox"
                        aria-label={`${t('table.selectRow', 'Select row')} ${String(row.__rowNo ?? i + 1)}`}
                        checked={isSelected}
                        onChange={() => toggleRow(rowId)}
                      />
                    )}
                  </td>
                  <td className="px-2 py-2 text-xs text-muted num">{String(row.__rowNo ?? (page - 1) * pageSize + i + 1)}</td>
                  {cols.map((c) => (
                    <td key={c.key} className={`px-3 py-2 ${c.type === 'number' || c.type === 'code' ? 'num' : ''}`}>
                      {formatTableCell(row[c.key], c, locale, tVal)}
                    </td>
                  ))}
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      {actions ? (
                        actions(row)
                      ) : (
                        <>
                          {wf.includes('approve') && rowStatus === 'open' && rowId && (
                            <Button variant="ghost" onClick={() => runWorkflow([rowId], 'approve')}>
                              {t('common.approve', 'Approve')}
                            </Button>
                          )}
                          {wf.includes('reject') && rowStatus === 'open' && rowId && (
                            <Button variant="ghost" onClick={() => runWorkflow([rowId], 'reject')}>
                              {t('common.reject', 'Reject')}
                            </Button>
                          )}
                          {wf.includes('submit') && rowStatus === 'draft' && rowId && (
                            <Button variant="ghost" onClick={() => runWorkflow([rowId], 'submit')}>
                              {t('common.submit', 'Submit')}
                            </Button>
                          )}
                        </>
                      )}
                      {rowId && (
                        <Button
                          variant="ghost"
                          className="px-1.5 py-1"
                          title={t('common.details', 'Details')}
                          aria-label={t('common.details', 'Details')}
                          onClick={() => openInspect(rowId)}
                        >
                          <Eye size={14} />
                        </Button>
                      )}
                      {rowId && caps?.update && editableCols.length > 0 && (
                        <Button
                          variant="ghost"
                          className="px-1.5 py-1"
                          title={t('common.edit', 'Edit')}
                          aria-label={t('common.edit', 'Edit')}
                          onClick={() => openEdit(rowId)}
                        >
                          <Pencil size={14} />
                        </Button>
                      )}
                      {rowId && caps?.delete && (
                        <Button
                          variant="ghost"
                          className="px-1.5 py-1 text-danger hover:text-danger"
                          title={isVoidDelete ? t('common.void', 'Void') : t('common.delete', 'Delete')}
                          aria-label={isVoidDelete ? t('common.void', 'Void') : t('common.delete', 'Delete')}
                          onClick={() => setDeleteTarget({ ids: [rowId], label: `#${String(row.__rowNo ?? '')}` })}
                        >
                          <Trash2 size={14} />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {data && data.rows.length === 0 && <Empty />}
        {!data && !error && <div className="p-4 text-sm text-muted">{t('common.loading', 'Loading…')}</div>}
      </div>

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-xs text-muted">
          {data ? `${fmtNum(data.total)} ${t('table.records', 'records')}` : ''}
        </span>
        <div className="flex items-center gap-1.5">
          <Button disabled={page <= 1} onClick={() => setPage(1)}>{t('common.first', 'First')}</Button>
          <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('common.previous', 'Previous')}</Button>
          <span className="px-2 text-muted num">
            {page} / {pages}
          </span>
          <Button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('common.next', 'Next')}</Button>
          <Button disabled={page >= pages} onClick={() => setPage(pages)}>{t('common.last', 'Last')}</Button>
        </div>
      </div>

      {/* Create / Edit Surface (Pop-up or Full-Page) */}
      {activeFormSurface}

      {/* Record Inspector + Comments & Audit Timeline */}
      <Modal
        open={!!inspectRow}
        onOpenChange={(o) => !o && setInspectRow(null)}
        title={t('table.viewRecord', 'Record details')}
        wide
      >
        {inspectRow && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap justify-end gap-2">
              {caps?.update && editableCols.length > 0 && (
                <Button onClick={() => { const id = inspectRow.id; setInspectRow(null); void openEdit(id); }}>
                  <Pencil size={14} /> {t('common.edit', 'Edit')}
                </Button>
              )}
              {caps?.delete && (
                <Button variant="danger" onClick={() => setDeleteTarget({ ids: [inspectRow.id], label: inspectRow.id.slice(0, 12) })}>
                  <Trash2 size={14} /> {isVoidDelete ? t('common.void', 'Void') : t('common.delete', 'Delete')}
                </Button>
              )}
            </div>
            <dl className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface p-3 text-sm sm:grid-cols-2">
              {(meta?.columns ?? []).filter((c) => !c.input || c.key in inspectRow.data).map((c) => (
                <div key={c.key} className="flex flex-col border-b border-border/50 pb-1.5">
                  <dt className="text-xs text-muted">{colLabel(c)}</dt>
                  <dd className={`font-medium text-ink break-words ${c.type === 'number' || c.type === 'code' ? 'num' : ''}`}>
                    {formatTableCell(inspectRow.data[c.key], c, locale, tVal) || '—'}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="border-t border-border pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                {t('table.commentsTimeline', 'Comments & audit timeline')}
              </h3>
              <form onSubmit={postComment} className="mb-3 flex gap-2">
                <Input
                  placeholder={t('table.addComment', 'Add a comment…')}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                />
                <Button type="submit">{t('table.postComment', 'Post comment')}</Button>
              </form>
              <ul className="max-h-48 space-y-1.5 overflow-auto text-xs">
                {inspectRow.timeline.map((ev, idx) => (
                  <li key={idx} className="rounded border border-border bg-panel px-2.5 py-1.5">
                    <span className="num text-muted">{ev.at.replace('T', ' ').slice(0, 19)}</span>{' '}
                    <strong className="text-ink">{ev.user ?? 'system'}</strong>:{' '}
                    {ev.kind === 'comment'
                      ? ev.content
                      : `${ev.action ?? ''}${ev.changes ? ` (${Object.keys(ev.changes).join(', ')})` : ''}`}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete / Void Confirmation Modal */}
      <Modal
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={isVoidDelete ? t('table.voidRecord', 'Void record') : t('table.deleteRecord', 'Delete record')}
      >
        {deleteTarget && (
          <div className="flex flex-col gap-4 text-sm">
            <p>{t('table.confirmDeleteMsg', 'Are you sure you want to continue? Permissions and referential integrity rules are enforced.')}</p>
            <p className="font-medium text-ink">{deleteTarget.label}</p>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDeleteTarget(null)}>{t('common.cancel', 'Cancel')}</Button>
              <Button variant="danger" onClick={confirmDelete}>
                {isVoidDelete ? t('common.void', 'Void') : t('common.delete', 'Delete')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk Edit Modal */}
      <Modal open={bulkEditOpen} onOpenChange={setBulkEditOpen} title={t('table.bulkEdit', 'Bulk edit')}>
        <form onSubmit={submitBulkEdit} className="flex flex-col gap-3">
          <Field label={t('table.bulkEditField', 'Field to update')}>
            <Select value={bulkField} onChange={(e) => { setBulkField(e.target.value); setBulkValue(''); }}>
              {editableCols.map((c) => (
                <option key={c.key} value={c.key}>{colLabel(c)}</option>
              ))}
            </Select>
          </Field>
          {(() => {
            const f = editableCols.find((c) => c.key === bulkField);
            if (!f) return null;
            if (f.type === 'bool') {
              return (
                <Field label={t('table.bulkEditValue', 'New value')}>
                  <Select value={bulkValue || 'false'} onChange={(e) => setBulkValue(e.target.value)}>
                    <option value="false">{t('common.no', 'No')}</option>
                    <option value="true">{t('common.yes', 'Yes')}</option>
                  </Select>
                </Field>
              );
            }
            if (f.link || f.extensible || f.options?.length) {
              return (
                <Field label={t('table.bulkEditValue', 'New value')}>
                  <LinkedSelect
                    value={bulkValue}
                    onChange={setBulkValue}
                    options={f.options}
                    fieldKey={f.key}
                    hostTable={tableKey}
                    linkMeta={f.link}
                    extensible={f.extensible}
                  />
                </Field>
              );
            }
            return (
              <Field label={t('table.bulkEditValue', 'New value')}>
                <Input
                  type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                  value={bulkValue}
                  onChange={(e) => setBulkValue(e.target.value)}
                />
              </Field>
            );
          })()}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setBulkEditOpen(false)}>{t('common.cancel', 'Cancel')}</Button>
            <Button type="submit" variant="primary">
              {t('common.apply', 'Apply')} ({selectedIds.size})
            </Button>
          </div>
        </form>
      </Modal>

      {/* Export Modal */}
      <Modal open={exportOpen} onOpenChange={setExportOpen} title={t('table.exportTitle', 'Export table')}>
        <form onSubmit={runExport} className="flex flex-col gap-3 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('table.exportFormat', 'Format')}>
              <Select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'csv' | 'xlsx' | 'pdf')}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV (UTF-8)</option>
                <option value="pdf">PDF</option>
              </Select>
            </Field>
            <Field label={t('table.exportLocale', 'Export language')}>
              <Select value={exportLocale} onChange={(e) => setExportLocale(e.target.value as Locale)}>
                <option value="en">English</option>
                <option value="ar">العربية (RTL)</option>
              </Select>
            </Field>
            <Field label={t('table.exportScope', 'Row scope')}>
              <Select value={exportScope} onChange={(e) => setExportScope(e.target.value as 'all' | 'selected')}>
                <option value="all">{t('table.exportAllFiltered', 'All matching rows')}</option>
                {selectedIds.size > 0 && (
                  <option value="selected">{t('table.exportOnlySelected', 'Selected rows only')} ({selectedIds.size})</option>
                )}
              </Select>
            </Field>
            <Field label={t('table.exportColumnsScope', 'Columns')}>
              <Select value={exportColsScope} onChange={(e) => setExportColsScope(e.target.value as 'visible' | 'all')}>
                <option value="visible">{t('table.exportVisibleCols', 'Visible columns')}</option>
                <option value="all">{t('table.exportAllCols', 'All table columns')}</option>
              </Select>
            </Field>
            {exportFormat === 'pdf' && (
              <Field label={t('table.exportPaper', 'Paper size')}>
                <Select value={exportPaper} onChange={(e) => setExportPaper(e.target.value as 'A4' | 'Letter')}>
                  <option value="A4">A4</option>
                  <option value="Letter">Letter</option>
                </Select>
              </Field>
            )}
          </div>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={exportLandscape} onChange={(e) => setExportLandscape(e.target.checked)} />
            <span>{t('table.exportLandscape', 'Landscape orientation')}</span>
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={exportSummary} onChange={(e) => setExportSummary(e.target.checked)} />
            <span>{t('table.exportSummary', 'Include summary & numeric totals')}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setExportOpen(false)}>{t('common.cancel', 'Cancel')}</Button>
            <Button type="submit" variant="primary">
              <Download size={14} /> {t('common.export', 'Export')} ({exportFormat.toUpperCase()})
            </Button>
          </div>
        </form>
      </Modal>

      {/* Import Modal */}
      <Modal open={importOpen} onOpenChange={setImportOpen} title={t('table.importTitle', 'Import into table')} wide>
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted">{t('table.importStep1', 'Choose a CSV or Excel (.xlsx) file, or paste CSV text. Validate first with a dry run before committing.')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={downloadTemplate}>
              <Download size={14} /> {t('table.downloadTemplate', 'Download CSV template')}
            </Button>
            <Button onClick={pickNativeImport} disabled={importBusy}>
              <Upload size={14} /> {t('table.pickNativeFile', 'Pick file from disk…')}
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-panel px-3 py-1.5 text-sm font-medium hover:bg-surface">
              <Upload size={14} />
              <span>{importFileName || t('table.uploadFile', 'Or upload CSV / XLSX file')}</span>
              <input type="file" accept=".csv,.xlsx" className="hidden" onChange={handleBrowserFile} />
            </label>
          </div>
          {importFormat === 'csv' && (
            <Field label={t('table.pasteCsv', 'Or paste CSV text')}>
              <TextArea
                className="font-mono text-xs"
                value={importData}
                onChange={(e) => { setImportFormat('csv'); setImportData(e.target.value); setImportReport(null); }}
                placeholder="name&#10;Operations"
              />
            </Field>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!importData || importBusy} onClick={() => runImport(true)}>
              {t('table.validateDryRun', 'Validate (dry run)')}
            </Button>
            <Button
              variant="primary"
              disabled={!importData || importBusy || (importReport !== null && importReport.errors.length > 0)}
              onClick={() => runImport(false)}
            >
              {t('table.commitImport', 'Commit import')}
            </Button>
          </div>

          {importReport && (
            <div className="rounded-md border border-border bg-surface p-3 text-xs">
              <div className="mb-2 flex flex-wrap gap-3 font-medium">
                <span>{t('table.records', 'Rows')}: <strong className="num">{importReport.totalRows}</strong></span>
                <span className="text-success">{t('table.validRows', 'Valid rows')}: <strong className="num">{importReport.valid}</strong></span>
                <span className={importReport.errors.length ? 'text-danger' : 'text-muted'}>
                  {t('table.errorsCount', 'Errors')}: <strong className="num">{importReport.errors.length}</strong>
                </span>
              </div>
              {importReport.errors.length > 0 && (
                <ul className="mb-2 max-h-36 space-y-1 overflow-auto text-danger">
                  {importReport.errors.map((er, i) => (
                    <li key={i}>Row {er.row}{er.column ? ` (${er.column})` : ''}: {er.message}</li>
                  ))}
                </ul>
              )}
              {importReport.preview.length > 0 && (
                <pre className="max-h-40 overflow-auto rounded bg-panel p-2 text-[11px]">
                  {JSON.stringify(importReport.preview.slice(0, 10), null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
