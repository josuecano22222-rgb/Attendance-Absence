import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Me } from './lib/api';
import { Login, ChangePassword } from './pages/Login';
import { Setup } from './pages/Setup';
import { Shell, type Route } from './components/Shell';
import { Home } from './pages/Home';
import { Organization } from './pages/Organization';
import { Employees, EmployeeDetail } from './pages/People';
import { Import } from './pages/Import';
import { Attendance } from './pages/Attendance';
import { Leave } from './pages/Leave';
import { Reports } from './pages/Reports';
import { Users, Settings, Backup, Audit } from './pages/Admin';
import { TablesPage } from './pages/Tables';
import { Notice } from './components/ui';
import { useI18n } from './lib/i18n';

type Phase = 'loading' | 'setup' | 'signedOut' | 'mustChange' | 'ready';

export function App() {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>({ page: 'home' });
  const [error, setError] = useState<string | null>(null);
  /** Sub-tab within a workspace page (e.g. Leave → Approvals). Reset whenever the page changes. */
  const [subTab, setSubTab] = useState<string | undefined>(undefined);
  useEffect(() => setSubTab(undefined), [route.page]);

  const loadMe = useCallback(async () => {
    try {
      const m = await api.call<Me>('auth.me');
      setMe(m);
      setPhase('ready');
    } catch {
      setPhase('signedOut');
    }
  }, []);

  /** First launch: no account exists yet, so the setup screen comes first. Otherwise: resume or sign in. */
  useEffect(() => {
    void (async () => {
      try {
        const { required } = await window.hrms.setupStatus();
        if (required) setPhase('setup');
        else await loadMe();
      } catch {
        setPhase('signedOut');
      }
    })();
  }, [loadMe]);

  const signOut = async () => {
    try {
      await window.hrms.logout();
    } finally {
      setMe(null);
      setRoute({ page: 'home' });
      setPhase('signedOut');
    }
  };

  if (phase === 'loading') return <div className="p-6 text-sm text-muted">{t('common.loading', 'Loading…')}</div>;
  if (phase === 'setup') return <Setup onCreated={() => void loadMe()} />;
  if (phase === 'signedOut')
    return (
      <Login
        onSignedIn={async (must) => {
          setError(null);
          if (must) setPhase('mustChange');
          else await loadMe();
        }}
      />
    );
  if (phase === 'mustChange')
    return <ChangePassword onDone={() => void loadMe()} onSignOut={signOut} />;
  if (!me) return null;

  const page = (() => {
    switch (route.page) {
      case 'home':
        return <Home me={me} onNavigate={(r) => setRoute({ page: r.page })} />;
      case 'tables':
        return <TablesPage initialTable={route.id} />;
      case 'departments':
      case 'designations':
      case 'branches':
      case 'holidays':
      case 'hierarchy':
        return <Organization tab={route.page} onTab={(p) => setRoute({ page: p })} />;
      case 'employees':
        return <Employees me={me} onOpen={(id) => setRoute({ page: 'employeeDetail', id })} />;
      case 'employeeDetail':
        return route.id ? <EmployeeDetail id={route.id} me={me} onBack={() => setRoute({ page: 'employees' })} /> : null;
      case 'import':
        return <Import />;
      case 'attendance':
        return <Attendance me={me} tab={(subTab as 'today' | 'records' | 'checkins' | 'mark' | 'requests' | undefined) ?? (me.employeeId ? 'today' : 'records')} onTab={setSubTab} />;
      case 'leave':
        return <Leave me={me} tab={(subTab as 'applications' | 'approvals' | 'apply' | 'allocations' | 'ledger' | 'compensatory' | 'setup' | undefined) ?? 'applications'} onTab={setSubTab} />;
      case 'reports':
        return <Reports me={me} />;
      case 'users':
        return <Users />;
      case 'settings':
        return <Settings />;
      case 'backup':
        return <Backup />;
      case 'audit':
        return <Audit />;
    }
  })();

  return (
    <Shell
      me={me}
      route={route}
      onNavigate={setRoute}
      onSignOut={signOut}
      notice={error ? <div className="px-5 pt-3"><Notice kind="error">{error}</Notice></div> : null}
    >
      {page}
    </Shell>
  );
}

export { errorText };
