import { describe, it, expect } from 'vitest';
import type { Contract, Invoice, SOB } from '@shared/types.ts';
import {
  isRetainer, retainerTerm, retainerSchedule, retainerStatus, retainersSummary, retainerSOBDraft,
} from './recurringCalc.ts';

// Ongkoleyt, the handover's live example: ₱1,500 a month, 6-month minimum.
const ongkoleyt = (over: Partial<Contract> = {}) => ({
  id: 7, con_number: 'CON-2026-007', client: 'Ongkoleyt', project_id: 30, title: 'Social media retainer',
  start_date: '2026-09-01', end_date: null, value: 9000, status: 'Active', archived_at: null,
  billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6, ...over,
} as unknown as Contract);

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Ongkoleyt', project_id: 30, status: 'Sent', currency: 'PHP',
  issue_date: '2026-09-05', due_date: '2026-09-20', total_amount: 1500, archived_at: null,
  linked_invoice_id: null, contract_id: 7, billing_month: '2026-09-01', ...over,
} as unknown as SOB);

const paid = (over: Partial<Invoice>) => ({
  id: 100, or_num: 'OR-1', amount: 1500, status: 'Paid', sob_id: 1, archived_at: null,
  date: '2026-09-10', payment_date: '2026-09-10', ...over,
} as unknown as Invoice);

describe('isRetainer / retainerTerm', () => {
  it('a monthly contract with a fee and a start date is a retainer', () => {
    expect(isRetainer(ongkoleyt())).toBe(true);
  });

  it('a one-time contract, or one with no fee or start date, is not', () => {
    expect(isRetainer(ongkoleyt({ billing_type: 'one_time' }))).toBe(false);
    expect(isRetainer(ongkoleyt({ monthly_fee: 0 }))).toBe(false);
    expect(isRetainer(ongkoleyt({ start_date: null }))).toBe(false);
  });

  it('takes the term from the months given, or else from start and end dates', () => {
    expect(retainerTerm(ongkoleyt())).toBe(6);
    expect(retainerTerm(ongkoleyt({ term_months: null, end_date: '2027-02-28' }))).toBe(6);
    expect(retainerTerm(ongkoleyt({ term_months: null, end_date: null }))).toBe(0);
  });
});

describe('retainerSchedule — one bill per month', () => {
  it('lists each month with its billing date', () => {
    const s = retainerSchedule(ongkoleyt());
    expect(s).toHaveLength(6);
    expect(s[0]).toEqual({ index: 1, month: '2026-09-01', billingDate: '2026-09-05' });
    expect(s[5]).toEqual({ index: 6, month: '2027-02-01', billingDate: '2027-02-05' });
  });

  it('bills on the start date\'s day when no billing day is set, never after the 28th', () => {
    expect(retainerSchedule(ongkoleyt({ billing_day: null, start_date: '2026-09-15' }))[1].billingDate).toBe('2026-10-15');
    expect(retainerSchedule(ongkoleyt({ billing_day: null, start_date: '2026-01-31' }))[1].billingDate).toBe('2026-02-28');
  });
});

describe('retainerStatus — month X of Y, billed, collected, remaining', () => {
  it('counts only statements actually sent, and only receipts actually paid', () => {
    const r = retainerStatus(ongkoleyt(), [
      sob({ id: 1, billing_month: '2026-09-01' }),
      sob({ id: 2, billing_month: '2026-10-01', issue_date: '2026-10-05' }),
      sob({ id: 3, billing_month: '2026-11-01', status: 'Draft' }),
    ], [paid({ sob_id: 1 })], '2026-11-02');
    expect(r.monthNumber).toBe(3);
    expect(r.term).toBe(6);
    expect(r.totalValue).toBe(9000);
    expect(r.billedToDate).toBe(3000);
    expect(r.collectedToDate).toBe(1500);
    expect(r.outstanding).toBe(1500);
    expect(r.remainingValue).toBe(6000);
  });

  it('never counts future months as billed or collected', () => {
    const r = retainerStatus(ongkoleyt(), [], [], '2026-09-01');
    expect(r.billedToDate).toBe(0);
    expect(r.collectedToDate).toBe(0);
    expect(r.remainingValue).toBe(9000);
  });

  it('next to bill is the first month without a statement, drafts included', () => {
    const r = retainerStatus(ongkoleyt(), [
      sob({ id: 1, billing_month: '2026-09-01' }),
      sob({ id: 3, billing_month: '2026-10-01', status: 'Draft' }),
    ], [], '2026-10-20');
    expect(r.nextToBill).toEqual({ index: 3, month: '2026-11-01', billingDate: '2026-11-05' });
  });

  it('a cancelled statement leaves its month still to bill', () => {
    const r = retainerStatus(ongkoleyt(), [sob({ billing_month: '2026-09-01', status: 'Cancelled' })], [], '2026-09-02');
    expect(r.nextToBill?.month).toBe('2026-09-01');
    expect(r.missedMonths).toBe(0);
  });

  it('flags the bill from 7 days before its billing date', () => {
    const bills = [sob({ billing_month: '2026-09-01' })];
    expect(retainerStatus(ongkoleyt(), bills, [], '2026-09-27').needsBilling).toBe(false);
    expect(retainerStatus(ongkoleyt(), bills, [], '2026-09-28').needsBilling).toBe(true);
  });

  it('counts months whose billing date passed with no statement', () => {
    const r = retainerStatus(ongkoleyt(), [], [], '2026-11-06');
    expect(r.missedMonths).toBe(3);
    expect(r.needsBilling).toBe(true);
  });

  it('shows month 0 before the start, and stops at the last month', () => {
    expect(retainerStatus(ongkoleyt(), [], [], '2026-08-15').monthNumber).toBe(0);
    expect(retainerStatus(ongkoleyt(), [], [], '2027-06-01').monthNumber).toBe(6);
  });

  it('nothing more to bill once every month is billed, or the contract ended', () => {
    const all = retainerSchedule(ongkoleyt()).map((m, i) => sob({ id: i + 1, billing_month: m.month }));
    expect(retainerStatus(ongkoleyt(), all, [], '2027-02-10').nextToBill).toBeNull();
    const ended = retainerStatus(ongkoleyt({ status: 'Terminated' }), [], [], '2026-10-01');
    expect(ended.nextToBill).toBeNull();
    expect(ended.needsBilling).toBe(false);
    expect(ended.missedMonths).toBe(0);
  });

  it('ignores statements of other contracts and archived ones', () => {
    const r = retainerStatus(ongkoleyt(), [
      sob({ id: 1, contract_id: 8 }), sob({ id: 2, archived_at: '2026-09-09' }),
    ], [], '2026-09-10');
    expect(r.billedToDate).toBe(0);
  });
});

describe('retainersSummary', () => {
  it('adds up monthly recurring revenue and what is still to bill on live retainers', () => {
    const live  = retainerStatus(ongkoleyt(), [sob({})], [], '2026-09-10');
    const ended = retainerStatus(ongkoleyt({ id: 8, status: 'Completed' }), [], [], '2026-09-10');
    expect(retainersSummary([live, ended])).toEqual({
      active: 1, monthlyRecurring: 1500, remainingValue: 7500, toBill: 0,
    });
  });
});

describe('retainerSOBDraft — the statement for one month', () => {
  it('bills the monthly fee, dated on the billing date, linked to the contract and month', () => {
    const d = retainerSOBDraft(ongkoleyt(), { index: 3, month: '2026-11-01', billingDate: '2026-11-05' }, '2026-11-01');
    expect(d.sob).toMatchObject({
      client: 'Ongkoleyt', project_id: 30, contract_id: 7, billing_month: '2026-11-01',
      issue_date: '2026-11-05', currency: 'PHP', status: 'Draft',
    });
    expect(d.items).toEqual([{ description: 'Social media retainer — November 2026 (month 3 of 6)', quantity: 1, unit_price: 1500, vat_rate: 0 }]);
  });

  it('a late bill is dated today, not in the past, and goes out as Sent', () => {
    const d = retainerSOBDraft(ongkoleyt(), { index: 1, month: '2026-09-01', billingDate: '2026-09-05' }, '2026-10-02');
    expect(d.sob.issue_date).toBe('2026-10-02');
    expect(d.sob.status).toBe('Sent');
  });
});

describe('unbilledMonths — drafts', () => {
  it('a draft holds its month for what to bill next, but not for the money figures', async () => {
    const { unbilledMonths } = await import('./recurringCalc.ts');
    const draft = [sob({ billing_month: '2026-09-01', status: 'Draft' })];
    expect(unbilledMonths(ongkoleyt(), draft)[0].month).toBe('2026-10-01');
    expect(unbilledMonths(ongkoleyt(), draft, false)[0].month).toBe('2026-09-01');
  });
});

