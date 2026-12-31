import { type ReactNode } from 'react';
import { TableManager } from './TableManager';

export interface ListResultDto {
  columns: { key: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  groups: { field: string; values: { value: string; count: number }[] } | null;
}

/**
 * Generic list & full table manager over the authorized table engine.
 * Maps singular entity names (`employee`, `checkin`, `leave_application`, …) to their table keys.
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
  hideCreate = false,
  compact = false,
  onMutated,
}: {
  entity: string;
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
}) {
  return (
    <TableManager
      table={entity}
      refreshKey={refreshKey}
      initialFilters={initialFilters}
      groupBy={groupBy}
      onRowClick={onRowClick}
      actions={actions}
      columns={columns}
      pageSize={pageSize}
      hideCreate={hideCreate}
      compact={compact}
      onMutated={onMutated}
    />
  );
}

export function formatCell(v: unknown, type: string): string {
  if (v === null || v === undefined) return '';
  if (type === 'bool') return v ? 'Yes' : 'No';
  if (type === 'number' && typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
  return String(v);
}
