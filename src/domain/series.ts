/** Number series formatting, e.g. "EMP-0001". Sequence numbers are issued by the repository in a transaction. */
export function formatSeries(prefix: string, n: number, width = 4): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('Series number must be a positive integer');
  return `${prefix}-${String(n).padStart(width, '0')}`;
}
