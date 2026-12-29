import { useState, type FormEvent } from 'react';
import { Field, Input, Select, TextArea, Button, Notice } from './ui';
import { errorText } from '../lib/api';

export type FieldDef =
  | { name: string; label: string; type: 'text' | 'date' | 'email' | 'time'; required?: boolean; hint?: string }
  | { name: string; label: string; type: 'number'; required?: boolean; step?: number; min?: number; hint?: string }
  | { name: string; label: string; type: 'select'; options: { value: string; label: string }[]; required?: boolean; hint?: string }
  | { name: string; label: string; type: 'checkbox' }
  | { name: string; label: string; type: 'textarea'; required?: boolean };

export type Values = Record<string, string | number | boolean | null>;

/**
 * Generic form driven by field definitions. Empty optional text/select values become null,
 * numbers are parsed, and the caller's onSubmit receives typed values. Server validation errors show as a notice.
 */
export function FormView({
  fields,
  initial = {},
  submitLabel,
  onSubmit,
  onCancel,
}: {
  fields: FieldDef[];
  initial?: Values;
  submitLabel: string;
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<Values>(() => {
    const v: Values = {};
    for (const f of fields) v[f.name] = initial[f.name] ?? (f.type === 'checkbox' ? false : '');
    return v;
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (name: string, value: string | number | boolean) => setValues((v) => ({ ...v, [name]: value }));

  async function handle(e: FormEvent) {
    e.preventDefault();
    setError(null);
    for (const f of fields) {
      if (f.type !== 'checkbox' && 'required' in f && f.required && String(values[f.name] ?? '').trim() === '') {
        setError(`${f.label} is required`);
        return;
      }
    }
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = values[f.name];
      if (f.type === 'checkbox') out[f.name] = !!raw;
      else if (f.type === 'number') out[f.name] = raw === '' || raw === null ? null : Number(raw);
      else out[f.name] = raw === '' || raw === null ? null : String(raw);
    }
    setBusy(true);
    try {
      await onSubmit(out);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handle} className="flex flex-col gap-3" noValidate>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {fields.map((f) => {
          if (f.type === 'checkbox')
            return (
              <label key={f.name} className="flex items-center gap-2 text-sm md:col-span-2">
                <input type="checkbox" checked={!!values[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
                <span>{f.label}</span>
              </label>
            );
          const wide = f.type === 'textarea';
          return (
            <div key={f.name} className={wide ? 'md:col-span-2' : ''}>
              <Field label={f.label + ('required' in f && f.required ? ' *' : '')} hint={'hint' in f ? f.hint : undefined}>
                {f.type === 'select' ? (
                  <Select value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)}>
                    <option value="">—</option>
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </Select>
                ) : f.type === 'textarea' ? (
                  <TextArea value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} />
                ) : (
                  <Input
                    type={f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text'}
                    step={f.type === 'number' ? f.step ?? 'any' : undefined}
                    min={f.type === 'number' ? f.min : undefined}
                    value={String(values[f.name] ?? '')}
                    onChange={(e) => set(f.name, e.target.value)}
                  />
                )}
              </Field>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
