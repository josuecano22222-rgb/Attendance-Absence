import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, ChevronDown, Link2, Plus, Search, Sparkles, X } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { Badge, Button, Input, Notice, TextArea } from './ui';
import { emitTableMutated, useOnTableMutated } from './DataEntrySurface';
import type { FieldLinkMeta, SelectOptionMeta, TableColumnDto } from './TableManager';

export interface LinkedOptionItem {
  value: string;
  label: string;
  labelAr?: string;
  sublabel?: string;
  custom?: boolean;
}

interface LinkOptionsResponse {
  options: SelectOptionMeta[];
  link: FieldLinkMeta | null;
  targetColumns: TableColumnDto[];
  extensible: boolean;
  hostTable: string | null;
  canonicalField: string;
  today: string;
}

/** Normalize Arabic & Latin text so searching works forgivingly in both languages at once. */
export function normalizeBilingual(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic diacritics / tashkeel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

const HAS_ARABIC = /[\u0600-\u06FF]/;
const MAX_INLINE_DEPTH = 3;

export interface LinkedSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  /** Static/initial options passed by caller; merged with live server options when linked/extensible. */
  options?: LinkedOptionItem[];
  /** Field key (e.g. 'department_id', 'departmentId', 'reports_to_id', 'employmentType') used to auto-resolve link & extensibility. */
  fieldKey?: string;
  /** Host table key (e.g. 'employees', 'attendance') when known. */
  hostTable?: string;
  /** Pre-loaded link metadata when available from tables.columns. */
  linkMeta?: FieldLinkMeta | null;
  /** Whether custom options can be added when not linked to a table. */
  extensible?: boolean;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  /** Nesting depth for recursive inline creation cards. */
  depth?: number;
}

export function LinkedSelect({
  value,
  onChange,
  options: propOptions = [],
  fieldKey,
  hostTable,
  linkMeta: propLinkMeta,
  extensible: propExtensible,
  required = false,
  disabled = false,
  placeholder = '—',
  ariaLabel,
  className = '',
  depth = 0,
}: LinkedSelectProps) {
  const { locale, t, tr, tVal, dir } = useI18n();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [justCreated, setJustCreated] = useState(false);

  // Server-enriched link & option state
  const [remote, setRemote] = useState<LinkOptionsResponse | null>(null);
  const [inlineOpen, setInlineOpen] = useState(false);
  const [showAllTargetFields, setShowAllTargetFields] = useState(false);
  const [inlineValues, setInlineValues] = useState<Record<string, unknown>>({});
  const [optEn, setOptEn] = useState('');
  const [optAr, setOptAr] = useState('');
  const [inlineBusy, setInlineBusy] = useState(false);
  const [inlineErr, setInlineErr] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const fetchLinkMeta = useCallback(async () => {
    if (!fieldKey) return;
    try {
      const res = await api.call<LinkOptionsResponse>('tables.linkOptions', fieldKey, hostTable);
      setRemote(res);
    } catch {
      // Keep static propOptions if offline or unlinked
    }
  }, [fieldKey, hostTable]);

  useEffect(() => {
    void fetchLinkMeta();
  }, [fetchLinkMeta]);

  useOnTableMutated(
    useCallback(() => {
      void fetchLinkMeta();
    }, [fetchLinkMeta]),
  );

  // Merge propOptions + live server options (live server options win on fresh additions)
  const mergedOptions = useMemo<LinkedOptionItem[]>(() => {
    const serverOpts = remote?.options ?? [];
    if (!serverOpts.length) return propOptions;
    if (!propOptions.length) return serverOpts;
    // If propOptions acts as a deliberately filtered subset (e.g. non-HR single employee), respect propOptions unless new item was created
    const map = new Map<string, LinkedOptionItem>();
    for (const o of serverOpts) map.set(o.value, o);
    for (const p of propOptions) {
      if (!map.has(p.value)) map.set(p.value, p);
    }
    return [...map.values()];
  }, [propOptions, remote]);

  const link = remote?.link ?? propLinkMeta ?? null;
  const isExtensible = !link && Boolean(remote?.extensible ?? propExtensible);
  const canCreateInline = depth < MAX_INLINE_DEPTH && (Boolean(link?.canCreate) || isExtensible);

  const displayLabel = useCallback(
    (opt: LinkedOptionItem): string => {
      if (locale === 'ar') {
        if (opt.labelAr && opt.labelAr !== opt.label) return opt.labelAr;
        const translated = tr(opt.label);
        if (translated !== opt.label) return translated;
        const valTranslated = tVal(opt.value);
        if (valTranslated !== opt.value) return valTranslated;
      }
      return opt.label;
    },
    [locale, tr, tVal],
  );

  const secondaryBilingual = useCallback(
    (opt: LinkedOptionItem): string | null => {
      const ar = opt.labelAr && opt.labelAr !== opt.label ? opt.labelAr : tr(opt.label);
      if (locale === 'en' && ar && ar !== opt.label) return ar;
      if (locale === 'ar' && opt.label && opt.label !== ar) return opt.label;
      return null;
    },
    [locale, tr],
  );

  const selectedOption = useMemo(
    () => mergedOptions.find((o) => o.value === value) ?? null,
    [mergedOptions, value],
  );

  const filtered = useMemo(() => {
    const q = normalizeBilingual(query);
    if (!q) return mergedOptions;
    return mergedOptions.filter((o) => {
      const hay = [
        o.label,
        o.labelAr ?? '',
        tr(o.label),
        tVal(o.value),
        o.value,
        o.sublabel ?? '',
      ]
        .map(normalizeBilingual)
        .join(' ');
      return hay.includes(q);
    });
  }, [mergedOptions, query, tr, tVal]);

  const trimmedQuery = query.trim();
  const exactExists = useMemo(() => {
    if (!trimmedQuery) return false;
    const nq = normalizeBilingual(trimmedQuery);
    return mergedOptions.some(
      (o) =>
        normalizeBilingual(o.label) === nq ||
        (o.labelAr && normalizeBilingual(o.labelAr) === nq) ||
        normalizeBilingual(o.value) === nq,
    );
  }, [mergedOptions, trimmedQuery]);

  const showTypedCreate = canCreateInline && trimmedQuery.length > 0 && !exactExists;

  useEffect(() => {
    setCursor(0);
  }, [query, open]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const onDocDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  const openDropdown = useCallback(() => {
    if (disabled) return;
    setOpen(true);
    setInlineOpen(false);
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
  }, [disabled]);

  // Prepare smart pre-filled values and open the embedded quick-create card
  const startInlineCreate = useCallback(
    async (seedText: string) => {
      setInlineErr(null);
      setShowAllTargetFields(false);
      const seed = seedText.trim();

      if (link) {
        let cols = remote?.targetColumns ?? [];
        let today = remote?.today ?? new Date().toISOString().slice(0, 10);
        if (!cols.length) {
          try {
            const m = await api.call<{ columns: TableColumnDto[]; today?: string }>('tables.columns', link.table);
            cols = m.columns.filter((c) => c.editable || c.input);
            if (m.today) today = m.today;
            setRemote((prev) =>
              prev
                ? { ...prev, targetColumns: cols, today }
                : { options: [], link, targetColumns: cols, extensible: false, hostTable: hostTable ?? null, canonicalField: fieldKey ?? '', today },
            );
          } catch (e) {
            setInlineErr(errorText(e));
          }
        }
        const year = today.slice(0, 4);
        const init: Record<string, unknown> = {};
        for (const c of cols) {
          if (c.default !== undefined && c.default !== null) init[c.key] = c.default;
          else if (c.type === 'bool') init[c.key] = false;
          else init[c.key] = '';
        }
        if (link.table === 'employees') {
          const parts = seed.split(/\s+/).filter(Boolean);
          init.first_name = parts[0] ?? '';
          init.last_name = parts.slice(1).join(' ');
          init.date_of_joining = today;
        } else if (link.table === 'users') {
          init.full_name = seed;
          const slug = seed
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '.')
            .replace(/^\.+|\.+$/g, '');
          if (slug.length >= 3) init.username = slug;
          init.role = link.roleDefault ?? 'employee';
        } else if (link.table === 'holiday_lists' || link.table === 'leave_periods') {
          init[link.primaryField] = seed;
          if (!init.from_date) init.from_date = `${year}-01-01`;
          if (!init.to_date) init.to_date = `${year}-12-31`;
          if (link.table === 'holiday_lists' && !init.weekly_offs) init.weekly_offs = '0,6';
        } else {
          init[link.primaryField] = seed;
          if (fieldKey === 'parent_id' || fieldKey === 'parentId') {
            init.is_group = true;
          }
        }
        setInlineValues(init);
      } else if (isExtensible) {
        if (HAS_ARABIC.test(seed)) {
          setOptAr(seed);
          setOptEn(seed);
        } else {
          setOptEn(seed);
          setOptAr(seed);
        }
      }

      setOpen(false);
      setInlineOpen(true);
    },
    [link, isExtensible, remote, hostTable, fieldKey],
  );

  const selectValue = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
  };

  const submitInlineCreate = async () => {
    setInlineBusy(true);
    setInlineErr(null);
    try {
      if (link) {
        const cols = remote?.targetColumns ?? [];
        const payload: Record<string, unknown> = {};
        for (const f of cols) {
          const v = inlineValues[f.key];
          if (v === '' || v === undefined || v === null) {
            if (f.required) payload[f.key] = '';
            continue;
          }
          if (f.type === 'number') payload[f.key] = Number(v);
          else if (f.type === 'bool') payload[f.key] = Boolean(v);
          else if (f.jsonArray && typeof v === 'string') {
            payload[f.key] = v.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
          } else payload[f.key] = v;
        }
        const created = await api.call<{ id: string; number?: string }>('tables.create', link.table, payload);
        await fetchLinkMeta();
        emitTableMutated(link.table, created.id);
        onChange(created.id);
      } else if (isExtensible) {
        const targetTbl = remote?.hostTable ?? hostTable ?? 'employees';
        const targetFld = remote?.canonicalField ?? fieldKey ?? '';
        const created = await api.call<SelectOptionMeta>('tables.addOption', {
          table: targetTbl,
          field: targetFld,
          label: optEn.trim() || optAr.trim(),
          labelAr: optAr.trim() || optEn.trim(),
        });
        await fetchLinkMeta();
        emitTableMutated(targetTbl, created.value);
        onChange(created.value);
      }
      setInlineOpen(false);
      setQuery('');
      setJustCreated(true);
      window.setTimeout(() => setJustCreated(false), 3000);
    } catch (e) {
      setInlineErr(errorText(e));
    } finally {
      setInlineBusy(false);
    }
  };

  const totalMenuItems = filtered.length + (showTypedCreate ? 1 : 0);

  const handleSearchKey = (ev: ReactKeyboardEvent<HTMLInputElement>) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setCursor((c) => (totalMenuItems ? (c + 1) % totalMenuItems : 0));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setCursor((c) => (totalMenuItems ? (c - 1 + totalMenuItems) % totalMenuItems : 0));
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      if (cursor < filtered.length && filtered[cursor]) {
        selectValue(filtered[cursor]!.value);
      } else if (showTypedCreate) {
        void startInlineCreate(trimmedQuery);
      }
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
    }
  };

  const targetTitle = link ? (locale === 'ar' ? link.labelAr : link.label) : '';
  const allTargetCols = remote?.targetColumns ?? [];
  const quickSet = useMemo(() => new Set(link?.quickFields ?? []), [link]);
  const visibleInlineCols = useMemo(() => {
    if (!link) return [];
    if (showAllTargetFields || !quickSet.size) return allTargetCols;
    const picked = allTargetCols.filter((c) => quickSet.has(c.key) || c.required);
    return picked.length ? picked : allTargetCols;
  }, [link, showAllTargetFields, quickSet, allTargetCols]);

  return (
    <div ref={rootRef} className={`relative ${className}`} dir={dir}>
      {/* Synced native <select> (1x1 transparent) so <label> & programmatic selectOption() always work */}
      <select
        tabIndex={-1}
        aria-label={ariaLabel}
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => {
          if (!open && !inlineOpen) openDropdown();
        }}
        style={{
          position: 'absolute',
          width: '1px',
          height: '1px',
          opacity: 0,
          pointerEvents: 'none',
          insetInlineStart: 0,
          top: 0,
        }}
      >
        <option value="">{placeholder}</option>
        {mergedOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {displayLabel(o)}
          </option>
        ))}
      </select>

      {/* Interactive Searchable Combobox Trigger */}
      <div
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        tabIndex={disabled ? -1 : 0}
        onClick={(e) => {
          e.preventDefault();
          if (disabled) return;
          if (open) setOpen(false);
          else openDropdown();
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            openDropdown();
          } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            setQuery(e.key);
            openDropdown();
          }
        }}
        className={`flex min-h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-panel px-2.5 py-1.5 text-sm transition focus:border-brand focus:outline-none ${
          open ? 'border-brand ring-2 ring-brand/15' : 'border-border hover:border-slate-400'
        } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
          {selectedOption ? (
            <>
              <span className="truncate text-ink">{displayLabel(selectedOption)}</span>
              {selectedOption.sublabel && (
                <span className="hidden truncate rounded bg-surface px-1.5 py-0.5 text-[11px] text-muted sm:inline">
                  {locale === 'ar' ? tr(selectedOption.sublabel) : selectedOption.sublabel}
                </span>
              )}
            </>
          ) : value ? (
            <span className="truncate text-ink">{tVal(value)}</span>
          ) : (
            <span className="truncate text-muted">{placeholder}</span>
          )}
          {justCreated && (
            <Badge tone="success">
              <Check size={11} className="me-0.5 inline" />
              {t('link.createdBadge', 'Created & selected')}
            </Badge>
          )}
        </span>

        <span className="flex shrink-0 items-center gap-1 text-muted">
          {!required && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              title={t('link.clear', 'Clear selection')}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onChange('');
              }}
              className="rounded p-0.5 hover:bg-surface hover:text-danger"
            >
              <X size={13} />
            </span>
          )}
          {link && (
            <span
              title={`${t('link.inTable', 'Linked')}: ${targetTitle}`}
              className="rounded bg-brand-soft/70 p-0.5 text-brand-strong"
            >
              <Link2 size={12} />
            </span>
          )}
          <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </div>

      {/* Searchable Bilingual Dropdown Menu */}
      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute start-0 end-0 z-50 mt-1 overflow-hidden rounded-lg border border-border bg-panel shadow-xl"
        >
          <div className="flex items-center gap-2 border-b border-border bg-surface/70 px-2.5 py-2">
            <Search size={14} className="shrink-0 text-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKey}
              placeholder={t('link.searchPlaceholder', 'Search in English or العربية, or type to create…')}
              className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            )}
            <span className="shrink-0 text-[11px] text-muted num">
              {filtered.length} {t('link.matches', 'items')}
            </span>
          </div>

          <ul role="listbox" className="max-h-56 overflow-y-auto py-1 text-sm">
            {filtered.length === 0 && !showTypedCreate && (
              <li className="px-3 py-3 text-center text-xs text-muted">
                {t('link.noMatches', 'No matching items')}
              </li>
            )}

            {filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === cursor;
              const altLang = secondaryBilingual(opt);
              return (
                <li
                  key={opt.value}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setCursor(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectValue(opt.value);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 transition ${
                    isHighlighted ? 'bg-brand-soft/60 text-ink' : 'hover:bg-surface'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 truncate">
                      <span className={`truncate ${isSelected ? 'font-semibold text-brand-strong' : 'text-ink'}`}>
                        {displayLabel(opt)}
                      </span>
                      {altLang && <span className="truncate text-xs text-muted">({altLang})</span>}
                    </div>
                    {opt.sublabel && (
                      <div className="truncate text-[11px] text-muted">
                        {locale === 'ar' ? tr(opt.sublabel) : opt.sublabel}
                      </div>
                    )}
                  </div>
                  {isSelected && <Check size={14} className="shrink-0 text-brand" />}
                </li>
              );
            })}

            {/* "+ Create '[typed text]'" primary inline action */}
            {showTypedCreate && (
              <li
                role="option"
                aria-selected={cursor === filtered.length}
                onMouseEnter={() => setCursor(filtered.length)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  void startInlineCreate(trimmedQuery);
                }}
                className={`mx-1 mt-1 flex cursor-pointer items-center justify-between gap-2 rounded-md border border-dashed border-brand/50 px-3 py-2 text-sm font-medium text-brand-strong transition ${
                  cursor === filtered.length ? 'bg-brand-soft' : 'bg-brand-soft/40 hover:bg-brand-soft'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Plus size={15} className="shrink-0" />
                  <span className="truncate">
                    {link
                      ? `${t('link.createNamed', '+ Create')} "${trimmedQuery}" ${t('link.inTable', 'in')} ${targetTitle}`
                      : `${t('link.addOption', '+ Add option')} "${trimmedQuery}"`}
                  </span>
                </span>
                <Sparkles size={13} className="shrink-0 opacity-80" />
              </li>
            )}
          </ul>

          {/* Persistent quick-create footer even before typing */}
          {canCreateInline && !showTypedCreate && (
            <div className="border-t border-border bg-surface/60 px-2.5 py-1.5">
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  void startInlineCreate('');
                }}
                className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-xs font-medium text-brand-strong hover:bg-brand-soft/60"
              >
                <Plus size={13} />
                <span>
                  {link
                    ? `${t('link.newEntry', '+ New record in')} ${targetTitle}`
                    : t('link.addOption', '+ Add option')}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Embedded Compact Quick-Create Card (renders inline without leaving the outer form!) */}
      {inlineOpen && (
        <div
          role="group"
          aria-label={link ? `${t('common.create', 'Create')} ${targetTitle}` : t('link.addOption', 'Add option')}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
              e.preventDefault();
              e.stopPropagation();
              void submitInlineCreate();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setInlineOpen(false);
            }
          }}
          className="mt-2 rounded-lg border border-brand/40 border-s-4 border-s-brand bg-brand-soft/20 p-3.5 shadow-sm"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-strong">
              <Sparkles size={13} />
              <span>{t('link.creatingIn', 'Inline create — stays in your form')}</span>
              {targetTitle && <Badge tone="brand">{targetTitle}</Badge>}
            </div>
            <div className="flex items-center gap-1.5">
              {link && allTargetCols.length > visibleInlineCols.length && !showAllTargetFields && (
                <button
                  type="button"
                  onClick={() => setShowAllTargetFields(true)}
                  className="text-xs font-medium text-brand-strong underline"
                >
                  {t('link.moreFields', 'All fields')} ({allTargetCols.length})
                </button>
              )}
              {link && showAllTargetFields && quickSet.size > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllTargetFields(false)}
                  className="text-xs font-medium text-muted underline"
                >
                  {t('link.fewerFields', 'Compact fields')}
                </button>
              )}
              <button
                type="button"
                aria-label={t('common.cancel', 'Cancel')}
                onClick={() => setInlineOpen(false)}
                className="rounded p-0.5 text-muted hover:bg-surface hover:text-ink"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {inlineErr && <Notice kind="error">{inlineErr}</Notice>}

          {link ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {visibleInlineCols.map((col) => {
                const colLbl = `${locale === 'ar' ? col.labelAr : col.label}${col.required ? ' *' : ''}`;
                const val = inlineValues[col.key];
                const setVal = (v: unknown) => setInlineValues((prev) => ({ ...prev, [col.key]: v }));

                if (col.type === 'bool') {
                  return (
                    <label key={col.key} className="flex items-center gap-2 pt-4 text-xs font-medium text-ink">
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => setVal(e.target.checked)}
                      />
                      <span>{colLbl}</span>
                    </label>
                  );
                }

                if (col.link || (col.options && col.options.length > 0) || col.extensible) {
                  return (
                    <div key={col.key} className="flex flex-col gap-1 text-xs">
                      <span className="font-medium text-ink">{colLbl}</span>
                      <LinkedSelect
                        value={String(val ?? '')}
                        onChange={(nv) => setVal(nv)}
                        options={col.options}
                        fieldKey={col.key}
                        hostTable={link.table}
                        linkMeta={col.link}
                        extensible={col.extensible}
                        required={col.required}
                        depth={depth + 1}
                      />
                    </div>
                  );
                }

                if (col.type === 'textarea' || col.type === 'json') {
                  return (
                    <div key={col.key} className="flex flex-col gap-1 text-xs sm:col-span-2">
                      <span className="font-medium text-ink">{colLbl}</span>
                      <TextArea
                        value={String(val ?? '')}
                        onChange={(e) => setVal(e.target.value)}
                        className="min-h-[54px] text-xs"
                      />
                    </div>
                  );
                }

                return (
                  <div key={col.key} className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-ink">{colLbl}</span>
                    <Input
                      type={
                        col.key === 'password'
                          ? 'password'
                          : col.type === 'date'
                            ? 'date'
                            : col.type === 'number'
                              ? 'number'
                              : 'text'
                      }
                      step={col.type === 'number' ? 'any' : undefined}
                      value={String(val ?? '')}
                      onChange={(e) => setVal(e.target.value)}
                      placeholder={locale === 'ar' ? col.hintAr ?? col.hint : col.hint}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-ink">{t('link.optionEn', 'Label (English)')} *</span>
                <Input value={optEn} onChange={(e) => setOptEn(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-ink">{t('link.optionAr', 'Label (العربية)')}</span>
                <Input dir="rtl" value={optAr} onChange={(e) => setOptAr(e.target.value)} />
              </div>
            </div>
          )}

          <div className="mt-3 flex justify-end gap-2">
            <Button onClick={() => setInlineOpen(false)} disabled={inlineBusy}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button variant="primary" onClick={() => void submitInlineCreate()} disabled={inlineBusy}>
              <Check size={14} />
              <span>{t('link.createAndSelect', 'Create & select')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
