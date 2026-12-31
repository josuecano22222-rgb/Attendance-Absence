import { useState, type FormEvent } from 'react';
import { Button, Field, Input, Notice, TextArea } from './ui';
import { LinkedSelect } from './LinkedSelect';
import { emitTableMutated, useDataEntryDraft } from './DataEntrySurface';
import { errorText } from '../lib/api';
import { useI18n } from '../lib/i18n';

export interface FormField {
  name: string;
  label: string;
  type: 'text' | 'email' | 'number' | 'date' | 'time' | 'select' | 'checkbox' | 'textarea' | 'color' | 'password';
  required?: boolean;
  options?: { value: string; label: string; labelAr?: string; sublabel?: string }[];
  extensible?: boolean;
  min?: number;
  max?: number;
  step?: number | 'any';
  hint?: string;
  placeholder?: string;
  span?: 1 | 2;
}

export type FieldDef = FormField;

export function FormView({
  fields,
  initial,
  hostTable,
  submitLabel = 'Save',
  onSubmit,
  onCancel,
  allowSaveAndNew = false,
}: {
  fields: FormField[];
  initial?: Record<string, unknown>;
  hostTable?: string;
  submitLabel?: string;
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
  onCancel?: () => void;
  allowSaveAndNew?: boolean;
}) {
  const { tr, t } = useI18n();
  const draftRef = useDataEntryDraft();
  const buildDefaults = () => {
    const out: Record<string, unknown> = {};
    for (const f of fields) out[f.name] = initial?.[f.name] ?? (f.type === 'checkbox' ? false : '');
    return out;
  };
  const [values, setValues] = useState<Record<string, unknown>>(() => draftRef?.current ?? buildDefaults());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: string, v: unknown) =>
    setValues((s) => {
      const next = { ...s, [k]: v };
      if (draftRef) draftRef.current = next;
      return next;
    });

  const runSave = async (resetAfter: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const cleaned: Record<string, unknown> = {};
      for (const f of fields) {
        const v = values[f.name];
        if (f.type === 'number') cleaned[f.name] = v === '' || v === null || v === undefined ? undefined : Number(v);
        else if (f.type === 'checkbox') cleaned[f.name] = Boolean(v);
        else cleaned[f.name] = v === '' ? null : v;
      }
      await onSubmit(cleaned);
      if (hostTable) emitTableMutated(hostTable);
      if (resetAfter) {
        const fresh = buildDefaults();
        if (draftRef) draftRef.current = fresh;
        setValues(fresh);
      } else if (draftRef) {
        draftRef.current = null;
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handle = async (e: FormEvent) => {
    e.preventDefault();
    await runSave(false);
  };

  return (
    <form onSubmit={handle} className="space-y-4">
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.name} className={f.span === 2 ? 'sm:col-span-2' : ''}>
            {f.type === 'checkbox' ? (
              <label className="flex items-center gap-2 pt-5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={Boolean(values[f.name])}
                  onChange={(e) => set(f.name, e.target.checked)}
                />
                {tr(f.label)}
              </label>
            ) : (
              <Field label={`${tr(f.label)}${f.required ? ' *' : ''}`} hint={f.hint ? tr(f.hint) : undefined}>
                {f.type === 'select' ? (
                  <LinkedSelect
                    value={String(values[f.name] ?? '')}
                    onChange={(nv) => set(f.name, nv)}
                    options={(f.options ?? []).map((o) => ({
                      value: o.value,
                      label: o.label,
                      labelAr: o.labelAr,
                      sublabel: o.sublabel,
                    }))}
                    fieldKey={f.name}
                    hostTable={hostTable}
                    extensible={f.extensible}
                    required={f.required}
                  />
                ) : f.type === 'textarea' ? (
                  <TextArea
                    required={f.required}
                    value={String(values[f.name] ?? '')}
                    placeholder={f.placeholder ? tr(f.placeholder) : undefined}
                    onChange={(e) => set(f.name, e.target.value)}
                  />
                ) : (
                  <Input
                    type={f.type}
                    required={f.required}
                    min={f.min}
                    max={f.max}
                    step={f.step ?? (f.type === 'number' ? 'any' : undefined)}
                    value={String(values[f.name] ?? '')}
                    placeholder={f.placeholder ? tr(f.placeholder) : undefined}
                    onChange={(e) => set(f.name, e.target.value)}
                  />
                )}
              </Field>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            {t('common.cancel', 'Cancel')}
          </Button>
        )}
        {allowSaveAndNew && (
          <Button variant="secondary" disabled={busy} onClick={() => void runSave(true)}>
            {t('form.saveAndNew', 'Save & add another')}
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={busy}>
          {tr(submitLabel)}
        </Button>
      </div>
    </form>
  );
}
