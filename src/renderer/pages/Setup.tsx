import { useMemo, useState, type FormEvent } from 'react';
import { Check, Circle, Languages, ShieldCheck } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { errorText } from '../lib/api';
import { Button, Card, Field, Input, Notice } from '../components/ui';

/**
 * First-run screen. Shown only while no account exists. The account it creates has full access.
 * The rules here mirror SetupInput in src/shared/schemas.ts; the server is the authority.
 */
export function Setup({ onCreated }: { onCreated: () => void }) {
  const { t, locale, setLocale, dir } = useI18n();
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rules = useMemo(
    () => ({
      length: password.length >= 12,
      mix: /[a-zA-Z]/.test(password) && /[0-9]/.test(password),
      notUser: password.length > 0 && password.toLowerCase() !== username.trim().toLowerCase(),
      match: confirm.length > 0 && confirm === password,
    }),
    [password, confirm, username],
  );
  const valid = fullName.trim().length > 0 && /^[a-zA-Z0-9._-]{3,64}$/.test(username.trim()) && Object.values(rules).every(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.hrms.setup({
        fullName: fullName.trim(),
        username: username.trim(),
        email: email.trim() || null,
        password,
        confirmPassword: confirm,
      });
      setPassword('');
      setConfirm('');
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const Rule = ({ ok, label }: { ok: boolean; label: string }) => (
    <li className={`flex items-center gap-1.5 text-xs ${ok ? 'text-success' : 'text-muted'}`}>
      {ok ? <Check size={12} aria-hidden /> : <Circle size={12} aria-hidden />}
      {label}
    </li>
  );

  return (
    <div dir={dir} className="flex h-full items-center justify-center overflow-auto bg-surface p-6">
      <div className="w-full max-w-md">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck size={20} className="text-brand" aria-hidden />
            <h1 className="text-lg font-semibold">{t('app.name')}</h1>
          </div>
          <button type="button" onClick={() => setLocale(locale === 'en' ? 'ar' : 'en')} className="flex items-center gap-1 text-sm text-muted hover:text-ink">
            <Languages size={14} /> {locale === 'en' ? 'عربي' : 'English'}
          </button>
        </div>
        <Card title={t('setup.title')}>
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            <p className="text-sm text-muted">{t('setup.intro')}</p>
            {error && <Notice kind="error">{error}</Notice>}
            <Field label={t('setup.fullName')}>
              <Input autoComplete="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Field>
            <Field label={t('setup.username')} hint="3–64 characters: letters, digits, . _ -">
              <Input autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <Field label={t('setup.email')}>
              <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t('setup.password')}>
              <Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <ul className="flex flex-col gap-0.5 rounded-md border border-border bg-panel p-2" aria-label={t('setup.rules')}>
              <Rule ok={rules.length} label={t('setup.ruleLength')} />
              <Rule ok={rules.mix} label={t('setup.ruleMix')} />
              <Rule ok={rules.notUser} label={t('setup.ruleNotUser')} />
            </ul>
            <Field label={t('setup.confirm')}>
              <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            {confirm.length > 0 && !rules.match && <p className="text-xs text-danger">{t('setup.ruleMatch')}</p>}
            <Notice kind="info">{t('setup.warning')}</Notice>
            <Button type="submit" variant="primary" disabled={!valid || busy}>
              {busy ? t('setup.busy') : t('setup.submit')}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
