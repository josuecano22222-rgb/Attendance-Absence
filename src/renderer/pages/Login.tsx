import { useState, type FormEvent } from 'react';
import { useI18n } from '../lib/i18n';
import { api, errorText } from '../lib/api';
import { Button, Card, Field, Input, Notice } from '../components/ui';
import { Languages } from 'lucide-react';

export function Login({
  onSignedIn,
}: {
  onSignedIn: (mustChangePassword: boolean) => void;
}) {
  const { t, locale, setLocale, dir } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await window.hrms.login(username, password);
      setPassword('');
      onSignedIn(r.mustChangePassword);
    } catch (err) {
      setError(errorText(err) || t('login.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir={dir} className="flex h-full items-center justify-center bg-surface p-6">
      <div className="w-full max-w-md">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-semibold">{t('app.name')}</h1>
          <button type="button" onClick={() => setLocale(locale === 'en' ? 'ar' : 'en')} className="flex items-center gap-1 text-sm text-muted hover:text-ink">
            <Languages size={14} /> {locale === 'en' ? 'عربي' : 'English'}
          </button>
        </div>
        <Card title={t('login.title')}>
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            {error && <Notice kind="error">{error}</Notice>}
            <Field label={t('login.username')}>
              <Input autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <Field label={t('login.password')}>
              <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={busy || !username || !password}>
              {t('login.submit')}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

export function ChangePassword({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const { t, dir } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 12) return setError('The new password must be at least 12 characters.');
    if (next !== confirm) return setError('The passwords do not match.');
    setBusy(true);
    try {
      await api.call('auth.changePassword', { currentPassword: current, newPassword: next });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir={dir} className="flex h-full items-center justify-center bg-surface p-6">
      <div className="w-full max-w-md">
        <Card title="Set a new password">
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            <p className="text-sm text-muted">Your account uses a temporary password. Choose a new one to continue.</p>
            {error && <Notice kind="error">{error}</Notice>}
            <Field label="Current password"><Input type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
            <Field label="New password" hint="At least 12 characters"><Input type="password" required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Field label="Confirm new password"><Input type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
            <div className="flex justify-between">
              <Button onClick={onSignOut}>{t('common.signOut')}</Button>
              <Button type="submit" variant="primary" disabled={busy}>{t('common.save')}</Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
