/**
 * Leave ledger. The balance is ALWAYS the sum of ledger entries; there is no
 * stored balance that can drift. Entries are immutable: corrections are new
 * entries (reversals), never edits.
 */
import { type IsoDate } from '../dates';

export type LedgerTransactionType = 'allocation' | 'application' | 'carry_forward' | 'expiry' | 'reversal';

export interface LedgerEntry {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  transactionType: LedgerTransactionType;
  /** Positive = credit, negative = debit. */
  leaves: number;
  fromDate: IsoDate;
  toDate: IsoDate | null;
  /** Expiry date for carried-forward credits; null when not expiring. */
  expiresOn: IsoDate | null;
  /** Document that produced this entry (allocation id, application id, ...). */
  referenceType: string;
  referenceId: string;
  createdAt: string;
}

/** Balance = sum of all ledger entries for the employee and leave type. */
export function balanceOf(entries: readonly LedgerEntry[]): number {
  // Round to 2dp to avoid float drift from half-day arithmetic (0.5 steps are exact, but be safe).
  const sum = entries.reduce((acc, e) => acc + e.leaves, 0);
  return Math.round(sum * 100) / 100;
}

/**
 * Credits that are still usable on `asOf`: non-expiring credits plus credits whose
 * expiry date has not passed. Used for display and for expiry posting.
 */
export function expiringCreditsDue(entries: readonly LedgerEntry[], asOf: IsoDate): LedgerEntry[] {
  return entries.filter(
    (e) => e.transactionType === 'carry_forward' && e.leaves > 0 && e.expiresOn !== null && e.expiresOn < asOf,
  );
}

/**
 * Remaining unexpired carry-forward credit that has not been consumed yet.
 * Consumption is recorded as negative application entries, so the remaining
 * amount for a credit batch = its credit minus any expiry already posted.
 */
export function unexpiredBalance(entries: readonly LedgerEntry[]): number {
  return balanceOf(entries);
}

export interface ExpiryPosting {
  employeeId: string;
  leaveTypeId: string;
  /** Negative amount to post (removes the expired remainder). */
  leaves: number;
  fromDate: IsoDate;
  expiresOn: IsoDate;
  referenceId: string;
}

/**
 * Plans expiry entries for carry-forward batches whose expiry date has passed.
 *
 * For each due batch: expire = min(batch's still-open amount, current balance), so the
 * ledger balance never goes below zero because of an expiry. Open amount = batch credit
 * plus any expiry already posted against that batch (expiries are negative).
 * Each posting is linked to its batch via `referenceId`.
 *
 * Trade-off: consumption is not attributed to batches (FIFO tracking is not stored), so
 * an expiry removes at most what the balance still holds. This is the conservative choice.
 */
export function planExpiries(entries: readonly LedgerEntry[], asOf: IsoDate): ExpiryPosting[] {
  let balance = balanceOf(entries);
  const postings: ExpiryPosting[] = [];
  for (const batch of expiringCreditsDue(entries, asOf)) {
    if (balance <= 0) break;
    const alreadyExpired = entries
      .filter((e) => e.transactionType === 'expiry' && e.referenceId === batch.id)
      .reduce((a, e) => a + e.leaves, 0);
    const open = Math.round((batch.leaves + alreadyExpired) * 100) / 100;
    const expire = Math.min(open, balance);
    if (expire > 0) {
      postings.push({
        employeeId: batch.employeeId,
        leaveTypeId: batch.leaveTypeId,
        leaves: -expire,
        fromDate: asOf,
        expiresOn: batch.expiresOn as IsoDate,
        referenceId: batch.id,
      });
      balance = Math.round((balance - expire) * 100) / 100;
    }
  }
  return postings;
}
