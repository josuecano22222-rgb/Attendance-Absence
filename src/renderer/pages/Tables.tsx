import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, Hash, Lock } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { Badge, Card, Input, Notice, PageHeader } from '../components/ui';
import { TableManager, type TableCapabilitiesDto } from '../components/TableManager';

interface CatalogTable {
  key: string;
  label: string;
  labelAr: string;
  group: string;
  total: number;
  capabilities: TableCapabilitiesDto;
  sequence: string | null;
}

interface CatalogGroup {
  key: string;
  label: string;
  labelAr: string;
}

interface CatalogDto {
  groups: CatalogGroup[];
  tables: CatalogTable[];
}

export function TablesPage({ initialTable }: { initialTable?: string }) {
  const { locale, t, fmtNum } = useI18n();
  const [catalog, setCatalog] = useState<CatalogDto | null>(null);
  const [active, setActive] = useState<string>(initialTable ?? '');
  const [groupFilter, setGroupFilter] = useState<string>('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await api.call<CatalogDto>('tables.catalog');
      setCatalog(res);
      setActive((cur) => {
        if (cur && res.tables.some((x) => x.key === cur)) return cur;
        if (initialTable && res.tables.some((x) => x.key === initialTable)) return initialTable;
        return res.tables[0]?.key ?? '';
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, [initialTable]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const filteredTables = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.tables.filter((tb) => {
      if (groupFilter && tb.group !== groupFilter) return false;
      if (!q) return true;
      return (
        tb.key.toLowerCase().includes(q) ||
        tb.label.toLowerCase().includes(q) ||
        tb.labelAr.toLowerCase().includes(q)
      );
    });
  }, [catalog, groupFilter, query]);

  const totalRecords = useMemo(
    () => (catalog?.tables ?? []).reduce((acc, tb) => acc + tb.total, 0),
    [catalog],
  );

  const current = catalog?.tables.find((tb) => tb.key === active);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('table.hubTitle', 'All Tables Workspace')}
        actions={
          catalog ? (
            <div className="flex items-center gap-2 text-xs">
              <Badge tone="brand">
                <Database size={12} className="me-1 inline" />
                {t('table.totalTables', 'Accessible tables')}: <strong className="ms-1 num">{fmtNum(catalog.tables.length)}</strong>
              </Badge>
              <Badge tone="neutral">
                {t('table.totalRecords', 'Total records')}: <strong className="ms-1 num">{fmtNum(totalRecords)}</strong>
              </Badge>
            </div>
          ) : undefined
        }
      />
      <p className="-mt-2 text-sm text-muted">
        {t('table.hubSubtitle', 'Add, edit, delete, view, select individually or in bulk, number, count, search, filter, import, export, and translate every table in the system.')}
      </p>

      {error && <Notice kind="error">{error}</Notice>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Table catalog sidebar */}
        <aside className="flex flex-col gap-3 lg:col-span-3">
          <Card>
            <div className="flex flex-col gap-2.5">
              <Input
                type="search"
                placeholder={t('table.searchTables', 'Search tables…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setGroupFilter('')}
                  className={`rounded-full border px-2 py-0.5 text-xs ${
                    groupFilter === '' ? 'border-brand bg-brand-soft text-brand-strong font-medium' : 'border-border text-muted hover:bg-surface'
                  }`}
                >
                  {t('table.allGroups', 'All groups')}
                </button>
                {catalog?.groups.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => setGroupFilter(groupFilter === g.key ? '' : g.key)}
                    className={`rounded-full border px-2 py-0.5 text-xs ${
                      groupFilter === g.key ? 'border-brand bg-brand-soft text-brand-strong font-medium' : 'border-border text-muted hover:bg-surface'
                    }`}
                  >
                    {locale === 'ar' ? g.labelAr : g.label}
                  </button>
                ))}
              </div>
              <div className="max-h-[64vh] space-y-1 overflow-auto pt-1">
                {filteredTables.map((tb) => {
                  const isActive = tb.key === active;
                  return (
                    <button
                      key={tb.key}
                      type="button"
                      onClick={() => setActive(tb.key)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start text-sm transition ${
                        isActive ? 'bg-brand-soft font-semibold text-brand-strong' : 'text-ink hover:bg-surface'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {tb.capabilities.readOnly && <Lock size={12} className="shrink-0 text-muted" />}
                        <span className="truncate">{locale === 'ar' ? tb.labelAr : tb.label}</span>
                      </span>
                      <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-muted num">
                        {fmtNum(tb.total)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>
        </aside>

        {/* Active table manager */}
        <div className="lg:col-span-9">
          {current ? (
            <Card
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{locale === 'ar' ? current.labelAr : current.label}</span>
                  <span className="font-mono text-xs font-normal text-muted">({current.key})</span>
                  {current.sequence && (
                    <Badge tone="brand">
                      <Hash size={11} className="me-0.5 inline" />
                      {current.sequence}
                    </Badge>
                  )}
                </span>
              }
              actions={
                <Badge tone="neutral">
                  {fmtNum(current.total)} {t('table.recordsCount', 'records')}
                </Badge>
              }
            >
              <TableManager table={current.key} onMutated={loadCatalog} />
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
