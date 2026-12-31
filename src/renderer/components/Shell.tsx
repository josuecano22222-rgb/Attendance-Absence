import { useEffect, useState, type ReactNode } from 'react';
import { Bell, Building2, CalendarDays, ClipboardList, Database, FileBarChart, Home, Search, Settings, ShieldCheck, Upload, Users, Briefcase, LogOut, Languages, History, Network } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { useI18n } from '../lib/i18n';
import { api, errorText, ROLE_LABEL, type Me } from '../lib/api';
import { Badge, Input } from './ui';
import { FormDisplayModeControl } from './DataEntrySurface';

export type PageKey =
  | 'home' | 'tables' | 'departments' | 'hierarchy' | 'designations' | 'branches' | 'holidays'
  | 'employees' | 'employeeDetail' | 'import'
  | 'attendance' | 'leave' | 'reports' | 'users' | 'settings' | 'backup' | 'audit';

export interface Route {
  page: PageKey;
  id?: string;
}

interface NavItem {
  key: PageKey;
  label: string;
  icon: ReactNode;
  roles?: string[]; // when set, only these roles see the item
}

const ALL = undefined;
/** Everyone who works with people, attendance or leave. The system administrator has full access to every module. */
const PEOPLE_ROLES = ['employee', 'leave_approver', 'hr_user', 'hr_manager', 'system_admin'];
const HR = ['hr_user', 'hr_manager', 'system_admin'];
const MANAGE = ['hr_manager', 'system_admin'];
const ADMIN = ['system_admin'];

export const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'nav.home',
    items: [
      { key: 'home', label: 'nav.home', icon: <Home size={16} />, roles: ALL },
      { key: 'tables', label: 'nav.tables', icon: <Database size={16} />, roles: PEOPLE_ROLES },
    ],
  },
  {
    section: 'nav.organization',
    items: [
      { key: 'departments', label: 'nav.departments', icon: <Network size={16} />, roles: HR },
      { key: 'designations', label: 'nav.designations', icon: <Briefcase size={16} />, roles: HR },
      { key: 'branches', label: 'nav.branches', icon: <Building2 size={16} />, roles: HR },
      { key: 'holidays', label: 'nav.holidays', icon: <CalendarDays size={16} />, roles: HR },
    ],
  },
  {
    section: 'nav.people',
    items: [
      { key: 'employees', label: 'nav.employees', icon: <Users size={16} />, roles: PEOPLE_ROLES },
      { key: 'import', label: 'nav.import', icon: <Upload size={16} />, roles: HR },
    ],
  },
  {
    section: 'nav.attendance',
    items: [
      { key: 'attendance', label: 'nav.attendance', icon: <ClipboardList size={16} />, roles: PEOPLE_ROLES },
      { key: 'leave', label: 'nav.leave', icon: <CalendarDays size={16} />, roles: PEOPLE_ROLES },
      { key: 'reports', label: 'nav.reports', icon: <FileBarChart size={16} />, roles: PEOPLE_ROLES },
    ],
  },
  {
    section: 'nav.admin',
    items: [
      { key: 'users', label: 'nav.users', icon: <ShieldCheck size={16} />, roles: ADMIN },
      { key: 'settings', label: 'nav.settings', icon: <Settings size={16} />, roles: MANAGE },
      { key: 'backup', label: 'nav.backup', icon: <Database size={16} />, roles: ADMIN },
      { key: 'audit', label: 'nav.audit', icon: <History size={16} />, roles: ADMIN },
    ],
  },
];

function visible(item: NavItem, me: Me): boolean {
  return !item.roles || me.roles.some((r) => item.roles!.includes(r));
}

export function Shell({
  me,
  route,
  onNavigate,
  onSignOut,
  children,
  notice,
}: {
  me: Me;
  route: Route;
  onNavigate: (r: Route) => void;
  onSignOut: () => void;
  children: ReactNode;
  notice?: ReactNode;
}) {
  const { t, locale, setLocale, dir } = useI18n();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = () =>
      api
        .call<{ unread: number }>('system.notifications')
        .then((r) => alive && setUnread(r.unread))
        .catch(() => undefined);
    void poll();
    const id = window.setInterval(poll, 30_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [route.page]);

  return (
    <div className="flex h-full" dir={dir}>
      <aside className="flex w-60 shrink-0 flex-col bg-sidebar text-sidebar-text" aria-label="Main navigation">
        <div className="px-4 py-4 text-sm font-semibold text-white">{t('app.name', 'Employee Management System')}</div>
        <nav className="flex-1 overflow-y-auto px-2 pb-4">
          {NAV.map((sec) => {
            const items = sec.items.filter((i) => visible(i, me));
            if (!items.length) return null;
            return (
              <div key={sec.section} className="mb-3">
                <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t(sec.section)}</div>
                {items.map((item) => {
                  const active = route.page === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onNavigate({ page: item.key })}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm ${active ? 'bg-slate-700 text-white' : 'hover:bg-slate-800 hover:text-white'}`}
                    >
                      {item.icon}
                      <span>{t(item.label)}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="border-t border-slate-800 p-3 text-xs">
          <div className="font-medium text-white">{me.fullName}</div>
          <div className="mb-2 text-slate-400">{me.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}</div>
          <button type="button" onClick={onSignOut} className="flex items-center gap-1.5 text-slate-300 hover:text-white">
            <LogOut size={14} /> {t('common.signOut', 'Sign out')}
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border bg-panel px-4 py-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex w-full max-w-md items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-start text-sm text-muted hover:bg-white"
          >
            <Search size={15} />
            <span className="flex-1">{t('palette.placeholder', 'Search employees or pages…')}</span>
            <kbd className="rounded border border-border bg-panel px-1.5 text-xs">Ctrl K</kbd>
          </button>
          <div className="ms-auto flex items-center gap-2">
            <FormDisplayModeControl className="hidden md:inline-flex" />
            <button
              type="button"
              aria-label={t('home.notifications', 'Notifications')}
              onClick={() => onNavigate({ page: 'home' })}
              className="relative rounded-md p-2 text-muted hover:bg-surface"
            >
              <Bell size={18} />
              {unread > 0 && <span className="absolute -end-0.5 -top-0.5 rounded-full bg-danger px-1.5 text-[10px] text-white">{unread}</span>}
            </button>
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'ar' : 'en')}
              className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm hover:bg-surface"
              aria-label="Switch language"
            >
              <Languages size={15} /> {locale === 'en' ? 'عربي' : 'English'}
            </button>
          </div>
        </header>
        {notice}
        <main className="min-h-0 flex-1 overflow-auto p-5">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} me={me} onNavigate={onNavigate} />
    </div>
  );
}

/** One search hit from system.search. `route` is an internal path, never a URL. */
interface SearchHit {
  type: string;
  label: string;
  sub: string;
  route: string;
}

/** Maps the search route paths onto in-app routes. Unknown paths open nothing. */
export function routeFor(path: string): Route | null {
  const [, first = '', second = ''] = path.split('/');
  if (first === 'employees' && second) return { page: 'employeeDetail', id: second };
  if (first === 'employees') return { page: 'employees' };
  if (first === '') return { page: 'home' };
  if (first === 'attendance') return { page: 'attendance' };
  if (first === 'leaves') return { page: 'leave' };
  if (first === 'reports') return { page: 'reports' };
  if (first === 'organization') return { page: 'departments' };
  if (first === 'settings') return second === 'audit' ? { page: 'audit' } : second === 'backup' ? { page: 'backup' } : { page: 'settings' };
  return null;
}

function CommandPalette({ open, onOpenChange, me, onNavigate }: { open: boolean; onOpenChange: (o: boolean) => void; me: Me; onNavigate: (r: Route) => void }) {
  const { t, dir } = useI18n();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setTerm('');
      setResults([]);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => {
      api
        .call<SearchHit[]>('system.search', term)
        .then((r) => {
          setError(null);
          setResults(r);
        })
        .catch((e) => setError(errorText(e)));
    }, 120);
    return () => window.clearTimeout(handle);
  }, [term, open]);

  const pages = NAV.flatMap((s) => s.items).filter((i) => visible(i, me) && t(i.label).toLowerCase().includes(term.toLowerCase()));

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/30" />
        <Dialog.Content dir={dir} className="fixed left-1/2 top-[12vh] z-50 w-[92vw] max-w-lg -translate-x-1/2 rounded-lg bg-panel p-3 shadow-2xl focus:outline-none">
          <Dialog.Title className="sr-only">{t('palette.placeholder', 'Search')}</Dialog.Title>
          <Input autoFocus placeholder={t('palette.placeholder', 'Search employees or pages…')} value={term} onChange={(e) => setTerm(e.target.value)} />
          <div className="mt-2 max-h-80 overflow-auto text-sm">
            {error && <div className="p-2 text-danger">{error}</div>}
            {pages.length > 0 && <div className="px-2 pb-1 pt-2 text-xs font-semibold uppercase text-muted">Pages</div>}
            {pages.map((p) => (
              <button key={p.key} type="button" className="block w-full rounded px-2 py-1.5 text-start hover:bg-surface" onClick={() => { onNavigate({ page: p.key }); onOpenChange(false); }}>
                {t(p.label)}
              </button>
            ))}
            {results.length > 0 && <div className="px-2 pb-1 pt-2 text-xs font-semibold uppercase text-muted">Records</div>}
            {results.map((r, i) => (
              <button
                key={`${r.type}-${r.route}-${i}`}
                type="button"
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-start hover:bg-surface"
                onClick={() => {
                  const target = routeFor(r.route);
                  if (target) onNavigate(target);
                  onOpenChange(false);
                }}
              >
                <span>{r.label}</span>
                <span className="text-xs text-muted">{r.sub || r.type}</span>
              </button>
            ))}
            {!pages.length && !results.length && <div className="p-3 text-muted">{t('palette.hint', 'Ctrl+K to search')}</div>}
          </div>
          <div className="mt-2 flex justify-end">
            <Badge tone="neutral">Esc</Badge>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
