import { describe, it, expect } from 'vitest';
import type { Bill, CashLedgerEntry, Contract, FinancialAccount, Invoice, SOB } from '@shared/types.ts';
import { addMonthsToDay, forecast, openReceivables, type ForecastData } from './forecastCalc.ts';

const TODAY = '2026-12-01';

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Acme', project_id: 10, status: 'Sent', currency: 'PHP',
  issue_date: '2026-11-20', due_date: '2026-12-20', total_amount: 40000, archived_at: null,
  linked_invoice_id: null, ...over,
} as unknown as SOB);

const bill = (over: Partial<Bill>) => ({
  id: 1, amount: 5000, status: 'Approved', due_date: '2026-12-15', date: '2026-12-01', archived_at: null, ...over,
} as unknown as Bill);

const retainer = (over: Partial<Contract> = {}) => ({
  id: 7, client: 'Ongkoleyt', title: 'Retainer', project_id: 20, start_date: '2026-12-01', status: 'Active',
  archived_at: null, billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6, ...over,
} as unknown as Contract);

const led = (over: Partial<CashLedgerEntry>) => ({
  id: 1, txn_date: '2026-11-10', category: 'Software', cash_in: 0, cash_out: 0, account_id: 1, ...over,
} as unknown as CashLedgerEntry);

const data = (over: Partial<ForecastData> = {}): ForecastData => ({
  sobs: [], invoices: [] as Invoice[], bills: [], contracts: [], ledger: [],
  accounts: [{ id: 1, name: 'BPI', type: 'bank', opening_balance: 100000, is_active: true }] as unknown as FinancialAccount[],
  paymentTermDays: 30, ...over,
});

describe('addMonthsToDay', () => {
  it('moves a date by whole months, keeping it inside short months', () => {
    expect(addMonthsToDay('2026-12-01', 3)).toBe('2027-03-01');
    expect(addMonthsToDay('2026-08-31', 1)).toBe('2026-09-30');
  });
});

describe('openReceivables — what clients still owe and when', () => {
  it('lists open statements and stand-alone invoices with their due dates', () => {
    const r = openReceivables(
      [sob({}), sob({ id: 2, status: 'Draft' })],
      [{ id: 9, or_num: 'OR-9', amount: 3000, status: 'Issued', due: '2027-01-10', sob_id: null, archived_at: null } as unknown as Invoice],
      TODAY,
    );
    expect(r).toEqual([
      { amount: 40000, due: '2026-12-20', source: 'SOB-1' },
      { amount: 3000, due: '2027-01-10', source: 'OR-9' },
    ]);
  });
});

describe('forecast — next month, quarter, 6 months', () => {
  it('keeps billed, contracted, receivables and cash apart', () => {
    const [month] = forecast(data({ sobs: [sob({})], contracts: [retainer()] }), TODAY);
    expect(month.label).toBe('Next Month');
    expect(month.receivables).toBe(40000);
    expect(month.contracted).toBe(1500);            // Dec retainer month, not billed yet
    expect(month.expectedCollections).toBe(40000);  // the Dec retainer fee is due in January
    expect(month.currentCash).toBe(100000);
  });

  it('a longer window collects more retainer months and later receivables', () => {
    const quarter = forecast(data({ sobs: [sob({ due_date: '2027-02-01' })], contracts: [retainer()] }), TODAY)[1];
    expect(quarter.contracted).toBe(4500);
    expect(quarter.expectedCollections).toBe(40000 + 3000);  // Dec and Jan fees fall due by 1 March
  });

  it('overdue amounts are expected in the first window', () => {
    const [month] = forecast(data({ sobs: [sob({ due_date: '2026-10-01' })] }), TODAY);
    expect(month.expectedCollections).toBe(40000);
  });

  it('expenses are the past monthly average plus unpaid bills due in the window', () => {
    const [month, quarter] = forecast(data({
      ledger: [led({ cash_out: 20000, txn_date: '2026-10-10' }), led({ id: 2, cash_out: 10000, txn_date: '2026-11-10' })],
      bills: [bill({}), bill({ id: 2, due_date: '2027-02-01' }), bill({ id: 3, status: 'Paid' }), bill({ id: 4, status: 'Rejected' })],
    }), TODAY);
    expect(month.averageExpenses).toBe(15000);
    expect(month.pendingBills).toBe(5000);
    expect(month.projectedExpenses).toBe(20000);
    expect(quarter.pendingBills).toBe(10000);
    expect(quarter.projectedExpenses).toBe(45000 + 10000);
  });

  it('projected cash = cash now + expected collections − projected expenses', () => {
    const [month] = forecast(data({ sobs: [sob({})], bills: [bill({})] }), TODAY);
    expect(month.projectedCash).toBe(100000 + 40000 - 5000);
  });

  it('keeps the old past-average revenue as a reference line', () => {
    const [month] = forecast(data({ ledger: [led({ category: 'Client Payment', cash_in: 30000 })] }), TODAY);
    expect(month.averageRevenue).toBe(30000);
  });
});
