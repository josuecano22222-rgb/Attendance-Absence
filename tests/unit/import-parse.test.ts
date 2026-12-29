import { describe, it, expect } from 'vitest';
import { parseDateCell } from '../../src/domain/import-parse';

describe('parseDateCell', () => {
  it('accepts ISO and day-first formats', () => {
    expect(parseDateCell('2027-03-05')).toBe('2027-03-05');
    expect(parseDateCell('05/03/2027')).toBe('2027-03-05');
    expect(parseDateCell('5-3-2027')).toBe('2027-03-05');
  });
  it('rejects invalid or empty values', () => {
    expect(parseDateCell('')).toBeNull();
    expect(parseDateCell('31/02/2027')).toBeNull();
    expect(parseDateCell('March 5 2027')).toBeNull();
  });
});
