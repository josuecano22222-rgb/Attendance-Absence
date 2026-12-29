import { describe, it, expect } from 'vitest';
import { validateLeaveApplication, type LeaveValidationContext } from '../../src/domain/leave/validate';
import { planExpiries, balanceOf, type LedgerEntry } from '../../src/domain/leave/ledger';
import { proRataAllocation, planCarryForward } from '../../src/domain/leave/allocation';
import { addDays } from '../../src/domain/dates';

function ctx(overrides: Partial<LeaveValidationContext> = {}): LeaveValidationContext {
  return {
    employee: { status: 'active', joiningDate: '2020-01-01', relievingDate: null, userId: 'u-emp' },
    approverUserId: 'u-mgr',
    applicantUserId: 'u-emp',
    leaveType: { maxContinuousDays: 10, allowNegativeBalance: false, applicableAfterDays: 0, allowOverApplication: false },
    from: '2027-03-01',
    to: '2027-03-03',
    requestedDays: 3,
    balance: 10,
    existing: [],
    presentDates: new Set(),
    blockedDates: new Set(),
    blockOverrideAllowed: false,
    leavePeriod: { from: '2027-01-01', to: '2027-12-31' },
    postingDate: '2027-02-01',
    ...overrides,
  };
}
const codes = (c: LeaveValidationContext) => validateLeaveApplication(c).map((v) => v.code);

describe('validateLeaveApplication', () => {
  it('passes a clean request', () => {
    expect(codes(ctx())).toEqual([]);
  });
  it('reports every violation at once', () => {
    const c = codes(ctx({ employee: { status: 'inactive', joiningDate: '2027-03-05', relievingDate: null, userId: 'u' }, requestedDays: 99, balance: 1, leavePeriod: null }));
    expect(c).toEqual(expect.arrayContaining(['EMPLOYEE_INACTIVE', 'BEFORE_JOINING', 'OUTSIDE_LEAVE_PERIOD', 'MAX_CONTINUOUS_EXCEEDED', 'INSUFFICIENT_BALANCE']));
  });
  it('rejects leave after relieving date', () => {
    expect(codes(ctx({ employee: { status: 'left', joiningDate: '2020-01-01', relievingDate: '2027-02-01', userId: 'u' } }))).toContain('AFTER_RELIEVING');
  });
  it('enforces applicable-after service days', () => {
    expect(codes(ctx({ employee: { status: 'active', joiningDate: '2027-02-20', relievingDate: null, userId: 'u' }, leaveType: { maxContinuousDays: 10, allowNegativeBalance: false, applicableAfterDays: 30, allowOverApplication: false } }))).toContain('APPLICABLE_AFTER');
  });
  it('detects overlap with open or approved leave but ignores rejected/cancelled ones', () => {
    expect(codes(ctx({ existing: [{ from: '2027-03-02', to: '2027-03-05', status: 'approved' }] }))).toContain('OVERLAP');
    expect(codes(ctx({ existing: [{ from: '2027-03-02', to: '2027-03-05', status: 'open' }] }))).toContain('OVERLAP');
    expect(codes(ctx({ existing: [{ from: '2027-03-02', to: '2027-03-05', status: 'rejected' as 'open' }] }))).not.toContain('OVERLAP');
  });
  it('rejects days already marked Present', () => {
    expect(codes(ctx({ presentDates: new Set(['2027-03-02']) }))).toContain('PRESENT_ATTENDANCE_CONFLICT');
  });
  it('allows negative balance only when the leave type permits it', () => {
    expect(codes(ctx({ balance: 1 }))).toContain('INSUFFICIENT_BALANCE');
    expect(codes(ctx({ balance: 1, leaveType: { maxContinuousDays: 10, allowNegativeBalance: true, applicableAfterDays: 0, allowOverApplication: false } }))).not.toContain('INSUFFICIENT_BALANCE');
    expect(codes(ctx({ balance: 1, leaveType: { maxContinuousDays: 10, allowNegativeBalance: false, applicableAfterDays: 0, allowOverApplication: true } }))).not.toContain('INSUFFICIENT_BALANCE');
  });
  it('enforces leave block list unless the applicant is on the allow-list', () => {
    expect(codes(ctx({ blockedDates: new Set(['2027-03-02']) }))).toContain('BLOCKED_DATE');
    expect(codes(ctx({ blockedDates: new Set(['2027-03-02']), blockOverrideAllowed: true }))).not.toContain('BLOCKED_DATE');
    expect(codes(ctx({ blockedDates: new Set(['2027-06-02']) }))).not.toContain('BLOCKED_DATE');
  });
  it('rejects self-approval and allows approver without user link', () => {
    expect(codes(ctx({ approverUserId: 'u-emp' }))).toContain('SELF_APPROVAL');
    expect(codes(ctx({ approverUserId: null }))).not.toContain('SELF_APPROVAL');
  });
});

describe('ledger', () => {
  const entry = (p: Partial<LedgerEntry>): LedgerEntry => ({
    id: 'e', employeeId: 'emp', leaveTypeId: 'lt', transactionType: 'allocation', leaves: 0,
    fromDate: '2027-01-01', toDate: null, expiresOn: null, referenceType: 'x', referenceId: 'r', createdAt: '', ...p,
  });
  it('balance equals the sum of entries', () => {
    expect(balanceOf([entry({ leaves: 20 }), entry({ leaves: -3 }), entry({ leaves: -0.5 }), entry({ leaves: 3 })])).toBe(19.5);
  });
  it('plans expiries for due carry-forward batches, bounded by balance', () => {
    const entries = [
      entry({ id: 'cf1', transactionType: 'carry_forward', leaves: 5, expiresOn: '2027-03-31' }),
      entry({ id: 'a', transactionType: 'allocation', leaves: 10 }),
    ];
    const posts = planExpiries(entries, '2027-04-01');
    expect(posts).toEqual([expect.objectContaining({ leaves: -5, referenceId: 'cf1' })]);
    expect(planExpiries(entries, '2027-03-31')).toEqual([]);
  });
  it('never expires more than the balance holds', () => {
    const entries = [
      entry({ id: 'cf1', transactionType: 'carry_forward', leaves: 5, expiresOn: '2027-03-31' }),
      entry({ transactionType: 'application', leaves: -4 }),
    ];
    expect(planExpiries(entries, '2027-04-01')[0]!.leaves).toBe(-1);
  });
  it('does not double-expire a batch already expired', () => {
    const entries = [
      entry({ id: 'cf1', transactionType: 'carry_forward', leaves: 5, expiresOn: '2027-03-31' }),
      entry({ id: 'x', transactionType: 'expiry', leaves: -5, referenceId: 'cf1' }),
    ];
    expect(planExpiries(entries, '2027-04-01')).toEqual([]);
  });
});

describe('allocation', () => {
  it('pro-rates a mid-year joiner and rounds down to 0.5', () => {
    // Joined 2027-07-01 into 2027-01-01..2027-12-31: 184 of 365 days => 12 * 184/365 = 6.05 -> 6.0
    expect(proRataAllocation(12, { from: '2027-01-01', to: '2027-12-31' }, '2027-07-01')).toBe(6);
    expect(proRataAllocation(12, { from: '2027-01-01', to: '2027-12-31' }, '2020-01-01')).toBe(12);
    expect(proRataAllocation(12, { from: '2027-01-01', to: '2027-12-31' }, '2028-01-01')).toBe(0);
    expect(proRataAllocation(0, { from: '2027-01-01', to: '2027-12-31' }, '2027-07-01')).toBe(0);
  });
  it('carry-forward respects the cap and expiry', () => {
    expect(planCarryForward(10, { isCarryForward: true, maxCarryForward: 5, expiryDays: 90 }, '2028-01-01', addDays)).toEqual({ carriedForward: 5, expiresOn: '2028-03-31' });
    expect(planCarryForward(10, { isCarryForward: false, maxCarryForward: 5, expiryDays: 90 }, '2028-01-01', addDays)).toEqual({ carriedForward: 0, expiresOn: null });
    expect(planCarryForward(3, { isCarryForward: true, maxCarryForward: null, expiryDays: null }, '2028-01-01', addDays)).toEqual({ carriedForward: 3, expiresOn: null });
    expect(planCarryForward(-2, { isCarryForward: true, maxCarryForward: null, expiryDays: null }, '2028-01-01', addDays).carriedForward).toBe(0);
  });
});
