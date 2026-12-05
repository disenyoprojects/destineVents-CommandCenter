import { describe, it, expect } from 'vitest';
import type { CashLedgerEntry, Client, Invoice, Project, SOB } from '@shared/types.ts';
import {
  billedRevenueItems, businessPL, monthlyBusinessPL, projectGrossProfit, projectBilling, clientGrossProfit, type PLData,
} from './businessPL.ts';

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Acme', project_id: 10, status: 'Sent',
  issue_date: '2026-03-05', due_date: '2026-04-04', total_amount: 50000,
  linked_invoice_id: null, archived_at: null, ...over,
} as unknown as SOB);

const inv = (over: Partial<Invoice>) => ({
  id: 100, or_num: 'OR-1', client: 'Acme', amount: 10000, status: 'Issued', date: '2026-03-10',
  project_id: null, sob_id: null, archived_at: null, payment_date: null, ...over,
} as unknown as Invoice);

const led = (over: Partial<CashLedgerEntry>) => ({
  id: 1, txn_date: '2026-03-15', category: 'Software', cash_in: 0, cash_out: 0,
  project_id: null, source_type: null, ...over,
} as unknown as CashLedgerEntry);

const projects = [
  { id: 10, name: 'Website', code: 'PRJ-1' },
  { id: 11, name: 'Booking app', code: 'PRJ-2' },
] as unknown as Project[];

const MARCH = { from: '2026-03-01', to: '2026-03-31', projectId: null, category: null };

const data = (over: Partial<PLData> = {}): PLData => ({
  sobs: [], invoices: [], ledger: [], projects, ...over,
});

describe('billedRevenueItems — what counts as billed', () => {
  it('counts a sent statement by its issue date', () => {
    expect(billedRevenueItems([sob({})], [])).toEqual([
      { date: '2026-03-05', amount: 50000, projectId: 10, source: 'SOB-1', inPesos: true },
    ]);
  });

  it('ignores draft, cancelled, superseded and archived statements', () => {
    const items = billedRevenueItems([
      sob({ id: 1, status: 'Draft' }), sob({ id: 2, status: 'Cancelled' }),
      sob({ id: 3, status: 'Superseded' }), sob({ id: 4, archived_at: '2026-03-20' }),
    ], []);
    expect(items).toEqual([]);
  });

  it('counts an issued invoice that has no statement of its own', () => {
    expect(billedRevenueItems([], [inv({})])).toHaveLength(1);
  });

  it('does not count a receipt against a statement a second time', () => {
    expect(billedRevenueItems([sob({})], [inv({ sob_id: 1, status: 'Paid' })])).toHaveLength(1);
  });

  it('ignores draft, cancelled and archived invoices', () => {
    expect(billedRevenueItems([], [
      inv({ id: 1, status: 'Draft' }), inv({ id: 2, status: 'Cancelled' }), inv({ id: 3, archived_at: '2026-03-12' }),
    ])).toEqual([]);
  });

  it('flags a statement with no readable issue date instead of dropping it', () => {
    expect(billedRevenueItems([sob({ issue_date: '—' })], [])[0].date).toBeNull();
  });

  it('flags a statement billed in another currency', () => {
    expect(billedRevenueItems([sob({ currency: 'USD' })], [])[0].inPesos).toBe(false);
  });
});

describe('businessPL — the founder\'s P&L for one period', () => {
  const march = data({
    sobs: [sob({})],
    ledger: [
      led({ id: 1, category: 'Client Payment', cash_in: 25000 }),               // cash, not revenue here
      led({ id: 2, category: 'Freelancers', cash_out: 12000, project_id: 10 }),  // direct
      led({ id: 3, category: 'Software', cash_out: 3000 }),                      // operating
      led({ id: 4, category: 'Grant', cash_in: 5000 }),                          // other income
      led({ id: 5, category: 'Bank Charges', cash_out: 200 }),                   // other expense
      led({ id: 6, category: 'Founder Capital', cash_in: 80000 }),               // excluded
      led({ id: 7, category: 'Payroll', cash_out: 9000, source_type: 'payroll' }), // operating
    ],
  });

  it('builds every line from billed revenue down to net profit', () => {
    const pl = businessPL(march, MARCH);
    expect(pl.totalRevenue).toBe(50000);
    expect(pl.totalDirectCosts).toBe(12000);
    expect(pl.grossProfit).toBe(38000);
    expect(pl.grossMarginPct).toBeCloseTo(76);
    expect(pl.totalOperatingExpenses).toBe(12000);
    expect(pl.netOperatingProfit).toBe(26000);
    expect(pl.totalOtherIncome).toBe(5000);
    expect(pl.totalOtherExpenses).toBe(200);
    expect(pl.netProfit).toBe(30800);
  });

  it('shows revenue by project', () => {
    expect(businessPL(march, MARCH).revenue).toEqual([{ label: 'Website', amount: 50000 }]);
  });

  it('keeps cash collected beside the P&L, not inside it', () => {
    expect(businessPL(march, MARCH).cashCollected).toBe(25000);
  });

  it('counts only what falls inside the period', () => {
    const pl = businessPL(march, { ...MARCH, from: '2026-04-01', to: '2026-04-30' });
    expect(pl.totalRevenue).toBe(0);
    expect(pl.totalOperatingExpenses).toBe(0);
  });

  it('narrows to one project: its billing and its costs only', () => {
    const pl = businessPL(march, { ...MARCH, projectId: 10 });
    expect(pl.totalRevenue).toBe(50000);
    expect(pl.totalDirectCosts).toBe(12000);
    expect(pl.totalOperatingExpenses).toBe(0);
  });

  it('narrows the cost lines to one category, leaving revenue as is', () => {
    const pl = businessPL(march, { ...MARCH, category: 'Software' });
    expect(pl.totalRevenue).toBe(50000);
    expect(pl.totalOperatingExpenses).toBe(3000);
    expect(pl.totalDirectCosts).toBe(0);
  });

  it('leaves USD and undated statements out of peso revenue, and counts them so the screen can say so', () => {
    const pl = businessPL(data({
      sobs: [sob({ id: 1 }), sob({ id: 2, currency: 'USD', total_amount: 5000 }), sob({ id: 3, issue_date: null })],
    }), MARCH);
    expect(pl.totalRevenue).toBe(50000);
    expect(pl.notCounted).toBe(2);
  });

  it('keeps two projects with the same name on separate lines', () => {
    const pl = businessPL(data({
      sobs: [sob({ id: 1, project_id: 10 }), sob({ id: 2, project_id: 12, total_amount: 7000 })],
      projects: [...projects, { id: 12, name: 'Website', code: 'PRJ-3' } as unknown as Project],
    }), MARCH);
    expect(pl.revenue).toHaveLength(2);
  });

  it('has no margin when nothing was billed', () => {
    expect(businessPL(data(), MARCH).grossMarginPct).toBeNull();
  });
});

describe('monthlyBusinessPL — months side by side, plus year to date', () => {
  const year = data({
    sobs: [sob({ id: 1, issue_date: '2026-01-10', total_amount: 10000 }), sob({ id: 2, issue_date: '2026-03-10', total_amount: 30000 })],
    ledger: [led({ txn_date: '2026-02-01', category: 'Software', cash_out: 1000 })],
  });

  it('gives one P&L per month up to the month asked for', () => {
    const r = monthlyBusinessPL(year, 2026, 3, { projectId: null, category: null });
    expect(r.months.map(m => m.month)).toEqual([1, 2, 3]);
    expect(r.months.map(m => m.pl.totalRevenue)).toEqual([10000, 0, 30000]);
  });

  it('year to date equals the months added up', () => {
    const r = monthlyBusinessPL(year, 2026, 3, { projectId: null, category: null });
    expect(r.ytd.totalRevenue).toBe(40000);
    expect(r.ytd.netProfit).toBe(r.months.reduce((s, m) => s + m.pl.netProfit, 0));
  });
});

describe('projectGrossProfit — which projects really make money', () => {
  it('compares billed revenue with direct costs per project, with margin and cash collected', () => {
    const rows = projectGrossProfit(data({
      sobs: [sob({ id: 1, project_id: 10, total_amount: 50000 }), sob({ id: 2, project_id: 11, total_amount: 20000 })],
      invoices: [inv({ id: 5, sob_id: 1, project_id: 10, status: 'Paid', amount: 30000, payment_date: '2026-03-20' })],
      ledger: [
        led({ category: 'Freelancers', cash_out: 10000, project_id: 10 }),
        led({ category: 'Freelancers', cash_out: 18000, project_id: 11 }),
      ],
    }), MARCH);
    expect(rows).toEqual([
      { projectId: 10, name: 'Website', code: 'PRJ-1', billed: 50000, directCosts: 10000, grossProfit: 40000, marginPct: 80, collected: 30000 },
      { projectId: 11, name: 'Booking app', code: 'PRJ-2', billed: 20000, directCosts: 18000, grossProfit: 2000, marginPct: 10, collected: 0 },
    ]);
  });
});

describe('projectBilling — billed, collected and still owed per project', () => {
  it('works out what is owed the same way as Collections, ignoring drafts and cancelled invoices', () => {
    const rows = projectBilling(data({
      sobs: [sob({ id: 1, project_id: 10, total_amount: 50000 })],
      invoices: [
        inv({ id: 5, sob_id: 1, project_id: 10, status: 'Paid', amount: 20000 }),
        inv({ id: 6, project_id: 11, status: 'Issued', amount: 8000 }),
        inv({ id: 7, project_id: 11, status: 'Cancelled', amount: 99999 }),
        inv({ id: 8, project_id: 11, status: 'Draft', amount: 99999 }),
      ],
    }), '2026-03-20');
    expect(rows).toEqual([
      { projectId: 10, name: 'Website', billed: 50000, collected: 20000, outstanding: 30000 },
      { projectId: 11, name: 'Booking app', billed: 8000, collected: 0, outstanding: 8000 },
    ]);
  });
});

describe('clientGrossProfit — which clients really make money', () => {
  it('adds up each client\'s projects, treating spelling of case and spaces as one client', () => {
    const clientProjects = [
      { id: 10, name: 'Website', client: 'Acme Corp' },
      { id: 11, name: 'App', client: ' acme  corp ' },
      { id: 12, name: 'Event', client: 'Bloom' },
      { id: 13, name: 'Internal', client: null },
    ] as unknown as Project[];
    const row = (projectId: number, billed: number, directCosts: number, collected = 0) =>
      ({ projectId, name: '', code: '', billed, directCosts, grossProfit: billed - directCosts, marginPct: null, collected });
    const rows = clientGrossProfit([row(10, 50000, 10000, 20000), row(11, 20000, 5000), row(12, 30000, 33000), row(13, 0, 2000)], clientProjects);
    expect(rows).toEqual([
      { client: 'Acme Corp', projects: 2, billed: 70000, directCosts: 15000, grossProfit: 55000, marginPct: (55000 / 70000) * 100, collected: 20000 },
      { client: 'No client', projects: 1, billed: 0, directCosts: 2000, grossProfit: -2000, marginPct: null, collected: 0 },
      { client: 'Bloom', projects: 1, billed: 30000, directCosts: 33000, grossProfit: -3000, marginPct: -10, collected: 0 },
    ]);
  });
});

describe('clientGrossProfit — linked clients survive a rename', () => {
  it('groups projects linked to the same client record under its current name', () => {
    const linkedProjects = [
      { id: 10, name: 'Website', client: 'Acme Corp', client_id: 3 },
      { id: 11, name: 'App', client: 'ACME (old name)', client_id: 3 },
    ] as unknown as Project[];
    const clients = [{ id: 3, name: 'Acme Holdings' }] as unknown as Client[];
    const row = (projectId: number, billed: number) =>
      ({ projectId, name: '', code: '', billed, directCosts: 0, grossProfit: billed, marginPct: null, collected: 0 });
    const rows = clientGrossProfit([row(10, 1000), row(11, 500)], linkedProjects, clients);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client: 'Acme Holdings', projects: 2, billed: 1500 });
  });
});
