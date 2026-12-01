import { describe, it, expect } from 'vitest';
import type { Budget, CashLedgerEntry, Contract, FinancialAccount, Invoice, SOB } from '@shared/types.ts';
import { financeSnapshot, type SnapshotData } from './snapshotCalc.ts';

const TODAY = '2026-12-10';

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Acme', project_id: 10, status: 'Sent', currency: 'PHP',
  issue_date: '2026-12-02', due_date: '2027-01-01', total_amount: 40000, archived_at: null,
  linked_invoice_id: null, ...over,
} as unknown as SOB);

const data = (over: Partial<SnapshotData> = {}): SnapshotData => ({
  sobs: [], invoices: [], bills: [], contracts: [], ledger: [], projects: [], proposals: [], budgets: [],
  accounts: [{ id: 1, name: 'BPI', type: 'bank', opening_balance: 50000, is_active: true }] as unknown as FinancialAccount[],
  paymentTermDays: 30, ...over,
});

describe('financeSnapshot — the ten numbers', () => {
  const snap = financeSnapshot(data({
    sobs: [sob({}), sob({ id: 2, sob_num: 'SOB-2', issue_date: '2026-10-01', due_date: '2026-10-15', total_amount: 10000 })],
    invoices: [{ id: 5, or_num: 'OR-5', amount: 4000, status: 'Paid', sob_id: 2, archived_at: null, date: '2026-12-05', payment_date: '2026-12-05' } as unknown as Invoice],
    ledger: [
      { id: 1, txn_date: '2026-12-05', category: 'Client Payment', cash_in: 4000, cash_out: 0, account_id: 1 },
      { id: 2, txn_date: '2026-12-06', category: 'Freelancers', cash_out: 8000, cash_in: 0, project_id: 10, account_id: 1 },
    ] as unknown as CashLedgerEntry[],
    contracts: [{ id: 7, client: 'Ongkoleyt', title: 'Retainer', project_id: 20, start_date: '2026-12-01', status: 'Active',
      archived_at: null, billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6 } as unknown as Contract],
    budgets: [{ id: 1, category: 'Revenue Target', period_year: 2026, period_month: 12, amount: 60000 } as Budget],
  }), TODAY);

  it('billed and collected this month are kept apart', () => {
    expect(snap.billedThisMonth).toBe(40000);
    expect(snap.cashCollectedThisMonth).toBe(4000);
  });

  it('outstanding and overdue come from the collections rules', () => {
    expect(snap.outstanding).toBe(40000 + 6000);
    expect(snap.overdue).toBe(6000);
    expect(snap.overdueCount).toBe(1);
  });

  it('recurring revenue and what is contracted but not billed', () => {
    expect(snap.monthlyRecurring).toBe(1500);
    expect(snap.contractedRemaining).toBe(9000);
  });

  it('gross profit for the year on billed revenue', () => {
    expect(snap.grossProfitYTD).toBe(50000 - 8000);
  });

  it('target, committed and gap for this month', () => {
    expect(snap.target).toBe(60000);
    expect(snap.committed).toBe(40000 + 1500);
    expect(snap.gap).toBe(60000 - 41500);
  });

  it('cash now and the 3-month projection', () => {
    expect(snap.currentCash).toBe(50000 + 4000 - 8000);
    expect(snap.projectedCash3).toBe(snap.currentCash + snap.projected3 - snap.projectedExpenses3);
  });
});
