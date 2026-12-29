/** Allocation math: pro-rata for mid-period joiners and carry-forward limits. */
import { type IsoDate, diffDays, maxDate } from '../dates';

/**
 * Pro-rata allocation. Days remaining from max(joining, period start) to period end,
 * divided by total period days. Rounded DOWN to the nearest 0.5 so an employee is
 * never over-credited.
 */
export function proRataAllocation(
  annualLeaves: number,
  period: { from: IsoDate; to: IsoDate },
  joiningDate: IsoDate,
): number {
  if (annualLeaves <= 0) return 0;
  const periodDays = diffDays(period.from, period.to) + 1;
  const start = maxDate(joiningDate, period.from);
  if (start > period.to) return 0;
  const remainingDays = diffDays(start, period.to) + 1;
  const raw = (annualLeaves * remainingDays) / periodDays;
  return Math.floor(raw * 2) / 2;
}

export interface CarryForwardPlan {
  carriedForward: number;
  expiresOn: IsoDate | null;
}

/**
 * Carry-forward: min(balance, maxCarryForward). Zero when carry-forward is off.
 * Expiry is `expiryDays` after the new period starts; null when expiryDays is null.
 */
export function planCarryForward(
  balance: number,
  opts: { isCarryForward: boolean; maxCarryForward: number | null; expiryDays: number | null },
  newPeriodFrom: IsoDate,
  addDaysFn: (d: IsoDate, n: number) => IsoDate,
): CarryForwardPlan {
  if (!opts.isCarryForward || balance <= 0) return { carriedForward: 0, expiresOn: null };
  const cap = opts.maxCarryForward ?? balance;
  const carried = Math.min(balance, cap);
  return {
    carriedForward: Math.floor(carried * 2) / 2,
    expiresOn: opts.expiryDays === null ? null : addDaysFn(newPeriodFrom, opts.expiryDays),
  };
}
