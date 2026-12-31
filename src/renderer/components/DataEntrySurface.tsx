import { createContext, useCallback, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ArrowRight, Languages, Layers, Maximize2, Minimize2, PanelTop, Sparkles, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { Badge, Button } from './ui';

export type FormDisplayPreference = 'auto' | 'popup' | 'page';
export type FormSurfaceMode = 'popup' | 'page';

const STORAGE_KEY = 'hrms.formDisplayMode';
const MODE_EVENT = 'hrms:form-display-mode';
export const TABLE_MUTATED_EVENT = 'hrms:table-mutated';

export function emitTableMutated(table: string, createdId?: string) {
  window.dispatchEvent(new CustomEvent(TABLE_MUTATED_EVENT, { detail: { table, createdId } }));
}

export function useOnTableMutated(handler: (detail: { table: string; createdId?: string }) => void) {
  useEffect(() => {
    const fn = (ev: Event) => {
      const detail = (ev as CustomEvent<{ table: string; createdId?: string }>).detail;
      if (detail) handler(detail);
    };
    window.addEventListener(TABLE_MUTATED_EVENT, fn);
    return () => window.removeEventListener(TABLE_MUTATED_EVENT, fn);
  }, [handler]);
}

function readPreference(): FormDisplayPreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === 'popup' || raw === 'page' || raw === 'auto' ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function useFormDisplayPreference() {
  const [preference, setPrefState] = useState<FormDisplayPreference>(() => readPreference());

  useEffect(() => {
    const sync = () => setPrefState(readPreference());
    window.addEventListener(MODE_EVENT, sync);
    return () => window.removeEventListener(MODE_EVENT, sync);
  }, []);

  const setPreference = useCallback((next: FormDisplayPreference) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    setPrefState(next);
    window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: next }));
  }, []);

  const resolveMode = useCallback(
    (fieldCount = 6, explicit?: FormSurfaceMode): FormSurfaceMode => {
      if (explicit) return explicit;
      if (preference === 'popup') return 'popup';
      if (preference === 'page') return 'page';
      // Smart Auto: compact/contextual forms automatically trigger as a pop-up; comprehensive forms (> 12 fields) open full-page
      return fieldCount > 12 ? 'page' : 'popup';
    },
    [preference],
  );

  return { preference, setPreference, resolveMode };
}

/** Compact segmented switcher for choosing default form presentation (Auto / Pop-up / Full page). */
export function FormDisplayModeControl({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const { preference, setPreference } = useFormDisplayPreference();
  const items: { key: FormDisplayPreference; label: string; icon: ReactNode }[] = [
    { key: 'auto', label: t('form.modeAuto', 'Auto'), icon: <Sparkles size={12} /> },
    { key: 'popup', label: t('form.modePopup', 'Pop-up'), icon: <Layers size={12} /> },
    { key: 'page', label: t('form.modePage', 'Full page'), icon: <PanelTop size={12} /> },
  ];
  return (
    <div
      role="group"
      aria-label={t('form.displayMode', 'Form view')}
      className={`inline-flex items-center rounded-md border border-border bg-surface p-0.5 text-xs ${className}`}
    >
      {items.map((it) => {
        const active = preference === it.key;
        return (
          <button
            key={it.key}
            type="button"
            aria-pressed={active}
            onClick={() => setPreference(it.key)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
              active ? 'bg-panel font-semibold text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const DataEntryDraftContext = createContext<MutableRefObject<Record<string, unknown> | null> | null>(null);

export function useDataEntryDraft() {
  return useContext(DataEntryDraftContext);
}

/**
 * Dual-mode data entry container.
 * Uses a single persistent Dialog tree so toggling between Pop-up and Full-Page
 * never unmounts children — preserving focus, typed values, and open inline sub-forms.
 */
export function DataEntrySurface({
  open,
  onOpenChange,
  mode,
  onModeChange,
  title,
  subtitle,
  badge,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: FormSurfaceMode;
  onModeChange: (next: FormSurfaceMode) => void;
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const { t, dir, locale, setLocale } = useI18n();
  const draftRef = useRef<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!open) draftRef.current = null;
  }, [open]);

  const isPage = mode === 'page';
  const BackIcon = dir === 'rtl' ? ArrowRight : ArrowLeft;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={
            isPage
              ? 'fixed inset-0 z-40 bg-surface'
              : 'fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-[1px]'
          }
        />
        <Dialog.Content
          dir={dir}
          className={
            isPage
              ? 'fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden bg-surface focus:outline-none'
              : 'fixed left-1/2 top-[5vh] z-50 flex max-h-[90vh] w-[95vw] max-w-3xl -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-2xl focus:outline-none'
          }
        >
          <header
            className={
              isPage
                ? 'flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-panel px-6 py-3.5 shadow-sm'
                : 'flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/60 px-5 py-3.5'
            }
          >
            <div className="flex flex-wrap items-center gap-3">
              {isPage && (
                <>
                  <Button variant="ghost" onClick={() => onOpenChange(false)}>
                    <BackIcon size={15} />
                    <span>{t('form.backToList', 'Back to list')}</span>
                  </Button>
                  <div className="h-5 w-px bg-border" />
                </>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Dialog.Title className="text-base font-semibold text-ink">{title}</Dialog.Title>
                  {badge}
                  <Badge tone={isPage ? 'brand' : 'neutral'}>
                    {isPage ? t('form.modePage', 'Full page') : t('form.modePopup', 'Pop-up')}
                  </Badge>
                </div>
                {subtitle && <div className="mt-0.5 text-xs text-muted">{subtitle}</div>}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isPage && (
                <button
                  type="button"
                  onClick={() => setLocale(locale === 'en' ? 'ar' : 'en')}
                  className="flex items-center gap-1 rounded-md border border-border bg-panel px-2 py-1 text-xs hover:bg-surface"
                >
                  <Languages size={13} /> {locale === 'en' ? 'عربي' : 'English'}
                </button>
              )}
              <Button
                variant="secondary"
                className="px-2.5 py-1 text-xs"
                onClick={() => onModeChange(isPage ? 'popup' : 'page')}
                title={isPage ? t('form.switchToPopup', 'Switch to pop-up') : t('form.expandToPage', 'Expand to full page')}
              >
                {isPage ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span>
                  {isPage
                    ? t('form.switchToPopup', 'Switch to pop-up')
                    : t('form.expandToPage', 'Expand to full page')}
                </span>
              </Button>
              <Dialog.Close
                className="rounded-md p-1.5 text-muted hover:bg-surface hover:text-ink"
                aria-label={t('common.close', 'Close')}
              >
                <X size={17} />
              </Dialog.Close>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto">
            <div className={isPage ? 'mx-auto w-full max-w-5xl p-6 sm:p-8' : 'p-5'}>
              <div className={isPage ? 'rounded-xl border border-border bg-panel p-6 shadow-sm' : ''}>
                <DataEntryDraftContext.Provider value={draftRef}>{children}</DataEntryDraftContext.Provider>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Self-managed dual-mode form surface that automatically resolves Pop-up vs Full-Page
 * from user preference & field count whenever opened, and supports live switching.
 */
export function ManagedFormSurface({
  open,
  onOpenChange,
  title,
  subtitle,
  badge,
  fieldCount = 6,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  fieldCount?: number;
  children: ReactNode;
}) {
  const { resolveMode } = useFormDisplayPreference();
  const [mode, setMode] = useState<FormSurfaceMode>(() => resolveMode(fieldCount));

  useEffect(() => {
    if (open) setMode(resolveMode(fieldCount));
  }, [open, fieldCount, resolveMode]);

  return (
    <DataEntrySurface
      open={open}
      onOpenChange={onOpenChange}
      mode={mode}
      onModeChange={setMode}
      title={title}
      subtitle={subtitle}
      badge={badge}
    >
      {children}
    </DataEntrySurface>
  );
}
