import { describe, it, expect } from 'vitest';
import type {
  Bill, Budget, CashLedgerEntry, Contract, FinancialAccount, Invoice, PayrollRun, Project, SOB,
} from '@shared/types.ts';
import { businessPL, projectGrossProfit } from '@hq/finance/businessPL.ts';
import { targetProgress } from '@hq/finance/targetCalc.ts';
import { founderPeriodRange, founderView, type FounderData } from './founderCalc.ts';

const TODAY = '2026-12-10';

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Acme', project_id: 10, status: 'Sent', currency: 'PHP',
  issue_date: '2026-12-02', due_date: '2027-01-01', total_amount: 40000, archived_at: null,
  linked_invoice_id: null, ...over,
} as unknown as SOB);

const bill = (over: Partial<Bill>) => ({
  id: 1, amount: 5000, status: 'Approved', category: 'Software', due_date: '2026-12-20', archived_at: null, ...over,
} as unknown as Bill);

const data = (over: Partial<FounderData> = {}): FounderData => ({
  sobs: [
    sob({}),
    sob({ id: 2, sob_num: 'SOB-2', client: 'Bloom', issue_date: '2026-10-01', due_date: '2026-10-15', total_amount: 10000 }),
  ],
  invoices: [{ id: 5, or_num: 'OR-5', amount: 4000, status: 'Paid', sob_id: 2, archived_at: null,
    date: '2026-12-05', payment_date: '2026-12-05' } as unknown as Invoice],
  bills: [
    bill({}),
    bill({ id: 2, status: 'For Approval', amount: 1200 }),
    bill({ id: 3, category: 'Freelancers', amount: 8000, due_date: '2027-03-01' }),
    bill({ id: 4, status: 'Paid', amount: 99999 }),
  ],
  payroll: [
    { id: 1, status: 'Pending', net: 20000 } as unknown as PayrollRun,
    { id: 2, status: 'Paid', net: 99999 } as unknown as PayrollRun,
  ],
  contracts: [{ id: 7, client: 'Ongkoleyt', title: 'Retainer', project_id: null, start_date: '2026-12-01', status: 'Active',
    archived_at: null, billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6 } as unknown as Contract],
  ledger: [
    { id: 1, txn_date: '2026-12-05', category: 'Client Payment', cash_in: 4000, cash_out: 0, account_id: 1 },
    { id: 2, txn_date: '2026-12-06', category: 'Freelancers', cash_in: 0, cash_out: 8000, project_id: 10, account_id: 1 },
    { id: 3, txn_date: '2026-12-07', category: 'Software', cash_in: 0, cash_out: 2000, account_id: 1 },
  ] as unknown as CashLedgerEntry[],
  accounts: [{ id: 1, name: 'BPI', type: 'bank', opening_balance: 50000, is_active: true }] as unknown as FinancialAccount[],
  projects: [{ id: 10, name: 'Website', client: 'Acme', status: 'Billing', code: 'PRJ-1' } as unknown as Project],
  proposals: [],
  budgets: [{ id: 1, category: 'Revenue Target', period_year: 2026, period_month: 12, amount: 100000 } as Budget],
  clients: [],
  paymentTermDays: 30,
  pendingSignups: 1,
  pendingTimesheets: 4,
  ...over,
});

describe('founderPeriodRange', () => {
  it('this month, last month (across a year end) and year to date', () => {
    expect(founderPeriodRange('this_month', TODAY)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(founderPeriodRange('last_month', '2027-01-10')).toMatchObject({ from: '2026-12-01', to: '2026-12-31', label: 'Dec 2026' });
    expect(founderPeriodRange('ytd', TODAY)).toMatchObject({ from: '2026-01-01', to: TODAY });
  });
});

describe('founderView — every figure equals its source screen', () => {
  const d = data();
  const v = founderView(d, 'this_month', TODAY);

  it('headline: cash, collected on receipts, billed and net operating profit for the period', () => {
    expect(v.headline.cash).toBe(50000 + 4000 - 8000 - 2000);
    expect(v.headline.collected).toBe(4000);
    expect(v.headline.billed).toBe(businessPL(d, { from: '2026-12-01', to: '2026-12-31', projectId: null, category: null }).totalRevenue);
    expect(v.headline.netOperatingProfit).toBe(40000 - 8000 - 2000);
  });

  it('action centre: who to chase, overdue, approvals, timesheets, sign-ups, retainer bills', () => {
    expect(v.actions.overdue).toEqual({ count: 1, amount: 6000 });
    expect(v.actions.chaseToday.count).toBeGreaterThanOrEqual(1);
    expect(v.actions.expensesAwaitingApproval).toEqual({ count: 1, amount: 1200 });
    expect(v.actions.timesheetsPending).toBe(4);
    expect(v.actions.signupsPending).toBe(1);
    expect(v.actions.retainerBillsDue).toEqual(['Ongkoleyt (December 2026)']);
  });

  it('money owed to us: outstanding, overdue and the biggest debtors', () => {
    expect(v.owed.outstanding).toBe(40000 + 6000);
    expect(v.owed.overdue).toBe(6000);
    expect(v.owed.overdueClients).toBe(1);
    expect(v.owed.top).toEqual([{ client: 'Acme', amount: 40000 }, { client: 'Bloom', amount: 6000 }]);
  });

  it('what we owe: open expenses, payroll and contractors, and the next 30 days', () => {
    expect(v.weOwe.expensesDue).toBe(5000 + 1200 + 8000);
    expect(v.weOwe.payrollAndContractors).toBe(20000 + 8000);
    expect(v.weOwe.next30).toBe(5000 + 1200 + 20000);
  });

  it('profit box matches the business P&L, with margins and a six-month trend', () => {
    expect(v.profit.grossProfit).toBe(32000);
    expect(v.profit.operatingMarginPct).toBeCloseTo((30000 / 40000) * 100);
    expect(v.profit.trend).toHaveLength(6);
    expect(v.profit.trend[5]).toEqual({ label: 'Dec', value: 30000 });
  });

  it('sales box is this month\'s target progress, plus recurring revenue', () => {
    expect(v.sales.gap).toBe(targetProgress(d, 2026, 12).gap);
    expect(v.sales.monthlyRecurring).toBe(1500);
  });

  it('projects table matches Project Profitability, with client and status', () => {
    expect(v.projects.map(p => p.billed)).toEqual(projectGrossProfit(d, { from: '2026-12-01', to: '2026-12-31' }).map(r => r.billed));
    expect(v.projects[0]).toMatchObject({ name: 'Website', client: 'Acme', status: 'Billing' });
  });
});

describe('founderView — same figures as the Finance snapshot', () => {
  it('collected, outstanding and overdue equal the snapshot, stand-alone receipts included', async () => {
    const { financeSnapshot } = await import('@hq/finance/snapshotCalc.ts');
    const d = data({
      invoices: [
        ...data().invoices,
        { id: 9, or_num: 'OR-9', amount: 3000, status: 'Issued', sob_id: null, archived_at: null,
          date: '2026-10-01', due: '2026-10-15', client: 'Solo' } as unknown as Invoice,
      ],
    });
    const v = founderView(d, 'this_month', TODAY);
    const snap = financeSnapshot(d, TODAY);
    expect(v.headline.collected).toBe(snap.cashCollectedThisMonth);
    expect(v.owed.outstanding).toBe(snap.outstanding);
    expect(v.owed.overdue).toBe(snap.overdue);
    expect(v.actions.overdue).toEqual({ count: snap.overdueCount, amount: snap.overdue });
    expect(v.owed.overdueClients).toBe(2);
  });
});
