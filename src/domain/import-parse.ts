/**
 * Parses a date cell from an import file. Accepts ISO (YYYY-MM-DD), day-first
 * (DD/MM/YYYY or DD-MM-YYYY, the convention for NL and AR locales), and Excel-style
 * serials already rendered as ISO. Returns null for anything ambiguous or invalid.
 */
import { isIsoDate } from './dates';

export function parseDateCell(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (isIsoDate(v)) return v;
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v);
  if (m) {
    const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : null;
  }
  return null;
}
