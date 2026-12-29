import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, errorText } from '../lib/api';
import { Button, Empty, Input, Notice, Select } from './ui';
import { useI18n } from '../lib/i18n';

export interface ListResultDto {
  columns: { key: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  groups: { field: string; values: { value: string; count: number }[] } | null;
}

/**
 * Generic list over the authorized list engine. The entity name is the permission resource on the server.
 * `actions` renders per-row controls; `refreshKey` forces a reload after mutations.
 */
export function ListView({
  entity,
  refreshKey = 0,
  initialFilters = [],
  groupBy,
  onRowClick,
  actions,
  columns,
  pageSize = 20,
}: {
  entity: string;
  refreshKey?: number;
  initialFilters?: { field: string; op: string; value?: string | number | boolean | (string | number)[] }[];
  groupBy?: string;
  onRowClick?: (row: Record<string, unknown>) => void;
  actions?: (row: Record<string, unknown>) => ReactNode;
  columns?: string[];
  pageSize?: 20 | 100 | 500;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState<string | undefined>(undefined);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const load = useCallback(async () => {
    setError(null);
    try {
      const filters = [...initialFilters, ...(status ? [{ field: 'status', op: '=', value: status }] : [])];
      const res = await api.call<ListResultDto>('list.run', { entity, search: search || undefined, filters, page, pageSize, sortBy, sortDir }, groupBy ?? undefined);
      setData(res);
    } catch (e) {
      setError(errorText(e));
    }
    // initialFilters is a stable literal from the caller; compare by JSON to avoid reload loops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, search, page, pageSize, status, sortBy, sortDir, groupBy, JSON.stringify(initialFilters), refreshKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const cols = data ? (columns ? data.columns.filter((c) => columns.includes(c.key)) : data.columns) : [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={t('common.search', 'Search')}
          placeholder={t('common.search', 'Search')}
          className="max-w-xs"
          value={search}
          onChange={(e) => {
            setPage(1);
            setSearch(e.target.value);
          }}
        />
        {entity === 'employee' && (
          <Select aria-label="Status" className="w-40" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="left">Left</option>
          </Select>
        )}
        <span className="ms-auto text-xs text-muted">{data ? `${data.total} total` : ''}</span>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="overflow-auto rounded-md border border-border bg-panel">
        <table className="w-full min-w-[640px] text-start text-sm">
          <thead className="sticky top-0 bg-surface text-xs uppercase tracking-wide text-muted">
            <tr>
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
                    {c.label}
                    {sortBy === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
              {actions && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((row, i) => (
              <tr
                key={String(row.id ?? i)}
                className={`border-t border-border ${onRowClick ? 'cursor-pointer hover:bg-surface' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {cols.map((c) => (
                  <td key={c.key} className={`px-3 py-2 ${c.type === 'number' || c.type === 'code' ? 'num' : ''}`}>
                    {formatCell(row[c.key], c.type)}
                  </td>
                ))}
                {actions && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-end gap-1">{actions(row)}</div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.rows.length === 0 && <Empty />}
        {!data && !error && <div className="p-4 text-sm text-muted">{t('common.loading', 'Loading…')}</div>}
      </div>
      <div className="flex items-center justify-end gap-2 text-sm">
        <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('common.previous', 'Previous')}</Button>
        <span className="text-muted">
          {page} / {pages}
        </span>
        <Button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('common.next', 'Next')}</Button>
      </div>
    </div>
  );
}

export function formatCell(v: unknown, type: string): string {
  if (v === null || v === undefined) return '';
  if (type === 'bool') return v ? 'Yes' : 'No';
  if (type === 'number' && typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
  return String(v);
}
