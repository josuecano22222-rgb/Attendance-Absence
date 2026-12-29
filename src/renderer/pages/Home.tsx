import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { api, errorText, type Me } from '../lib/api';
import { Button, Card, Empty, Notice, PageHeader } from '../components/ui';

interface Dashboard {
  today: string;
  cards: Record<string, number>;
  trend: { date: string; present: number; absent: number }[];
  leaveByType: { type: string; days: number; color: string }[];
  headcount: { department: string; headcount: number }[];
  onLeaveNext7Days: { employee: string; from: string; to: string; type: string }[];
}

export function Home({ me, onNavigate }: { me: Me; onNavigate: (r: { page: 'leave' | 'attendance' | 'home' }) => void }) {
  const { t } = useI18n();
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [inbox, setInbox] = useState<{ id: string; employeeId: string; fromDate: string; toDate: string; totalLeaveDays: number }[]>([]);
  const [notes, setNotes] = useState<{ id: string; message: string; createdAt: string; readAt: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const isHr = me.roles.some((r) => ['hr_user', 'hr_manager'].includes(r));

  useEffect(() => {
    (async () => {
      try {
        if (isHr) setDash(await api.call<Dashboard>('reports.dashboard'));
        setInbox(await api.call('leave.approvalsInbox'));
        const n = await api.call<{ items: typeof notes }>('system.notifications');
        setNotes(n.items.slice(0, 8));
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, [isHr]);

  const trendMax = Math.max(1, ...(dash?.trend.map((d) => d.present + d.absent) ?? [1]));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={`${t('home.title')} — ${me.fullName}`} />
      {error && <Notice kind="error">{error}</Notice>}
      {dash && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['home.activeEmployees', dash.cards.totalActiveEmployees ?? 0],
              ['home.presentToday', dash.cards.presentToday ?? 0],
              ['home.absentToday', dash.cards.absentToday ?? 0],
              ['home.onLeaveToday', dash.cards.onLeaveToday ?? 0],
              ['home.pendingLeave', dash.cards.pendingLeaveApplications ?? 0],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-lg border border-border bg-panel p-4 shadow-sm">
                <div className="text-xs text-muted">{t(k as string)}</div>
                <div className="num mt-1 text-2xl font-semibold">{v as number}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card title={t('home.trend')} className="lg:col-span-2">
              <div className="flex h-40 items-end gap-1" role="img" aria-label={t('home.trend')}>
                {dash.trend.map((d) => {
                  const total = d.present + d.absent;
                  return (
                    <div key={d.date} className="flex flex-1 flex-col justify-end" title={`${d.date}: ${d.present} present, ${d.absent} absent`}>
                      <div className="bg-danger/70" style={{ height: `${(d.absent / trendMax) * 100}%` }} />
                      <div className="bg-success/70" style={{ height: `${(d.present / trendMax) * 100}%` }} />
                      {total === 0 && <div className="h-px bg-border" />}
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-4 text-xs text-muted">
                <span><span className="me-1 inline-block h-2 w-2 bg-success/70" />Present</span>
                <span><span className="me-1 inline-block h-2 w-2 bg-danger/70" />Absent</span>
              </div>
            </Card>
            <Card title="Headcount by department">
              {dash.headcount.length === 0 ? <Empty /> : (
                <table className="w-full text-sm">
                  <tbody>
                    {dash.headcount.map((h) => (
                      <tr key={h.department} className="border-b border-border last:border-0">
                        <td className="py-1.5">{h.department || '—'}</td>
                        <td className="num py-1.5 text-end font-medium">{h.headcount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Leave days approved this year">
              {dash.leaveByType.length === 0 ? <Empty /> : dash.leaveByType.map((l) => (
                <div key={l.type} className="mb-2 text-sm">
                  <div className="flex justify-between"><span>{l.type}</span><span className="num">{l.days}</span></div>
                  <div className="h-2 rounded bg-surface"><div className="h-2 rounded" style={{ width: `${Math.min(100, l.days * 4)}%`, background: l.color }} /></div>
                </div>
              ))}
            </Card>
            <Card title="On leave in the next 7 days">
              {dash.onLeaveNext7Days.length === 0 ? <Empty /> : (
                <ul className="flex flex-col gap-2 text-sm">
                  {dash.onLeaveNext7Days.map((l, i) => (
                    <li key={i} className="flex justify-between"><span>{l.employee}</span><span className="num text-muted">{l.from} → {l.to} · {l.type}</span></li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t('home.approvals')} actions={<Button variant="ghost" onClick={() => onNavigate({ page: 'leave' })}>Open</Button>}>
          {inbox.length === 0 ? <Empty>Nothing waiting for you.</Empty> : (
            <ul className="flex flex-col gap-2 text-sm">
              {inbox.map((a) => (
                <li key={a.id} className="flex justify-between">
                  <span className="num">{a.fromDate} → {a.toDate}</span>
                  <span className="text-muted">{a.totalLeaveDays} day(s)</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('home.notifications')}>
          {notes.length === 0 ? <Empty /> : (
            <ul className="flex flex-col gap-2 text-sm">
              {notes.map((n) => (
                <li key={n.id} className={n.readAt ? 'text-muted' : 'font-medium'}>{n.message}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
