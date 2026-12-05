import { describe, it, expect } from 'vitest';
import type { Budget, Contract, Invoice, Project, Proposal, SOB } from '@shared/types.ts';
import { REVENUE_TARGET, monthlyTarget, periodTarget, targetProgress, type TargetData } from './targetCalc.ts';

const budget = (over: Partial<Budget>) => ({
  id: 1, category: REVENUE_TARGET, period_year: 2026, period_month: 11, amount: 100000, notes: null, ...over,
} as Budget);

const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', client: 'Acme', project_id: 10, status: 'Sent', currency: 'PHP',
  issue_date: '2026-11-05', due_date: '2026-12-05', total_amount: 30000, archived_at: null,
  linked_invoice_id: null, ...over,
} as unknown as SOB);

const proposal = (over: Partial<Proposal>) => ({
  id: 50, name: 'Website', status: 'Won', value: 0, total_amount: 80000, archived_at: null, ...over,
} as unknown as Proposal);

const project = (over: Partial<Project>) => ({ id: 10, name: 'Website', proposal_id: 50, ...over } as unknown as Project);

const retainer = (over: Partial<Contract> = {}) => ({
  id: 7, client: 'Ongkoleyt', title: 'Retainer', project_id: 20, start_date: '2026-09-01', status: 'Active',
  archived_at: null, billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6, ...over,
} as unknown as Contract);

const data = (over: Partial<TargetData> = {}): TargetData => ({
  budgets: [], sobs: [], invoices: [] as Invoice[], contracts: [], proposals: [], projects: [], ...over,
});

describe('monthlyTarget / periodTarget', () => {
  it('uses the month\'s own target', () => {
    expect(monthlyTarget([budget({})], 2026, 11)).toBe(100000);
  });

  it('falls back to a twelfth of the yearly target', () => {
    expect(monthlyTarget([budget({ period_month: null, amount: 1200000 })], 2026, 11)).toBe(100000);
  });

  it('is null when no target is set, and ignores expense budgets', () => {
    expect(monthlyTarget([budget({ category: 'Software' })], 2026, 11)).toBeNull();
  });

  it('a whole year adds up the twelve months', () => {
    expect(periodTarget([budget({ period_month: null, amount: 1200000 }), budget({ id: 2, amount: 50000 })], 2026, null))
      .toBe(1200000 - 100000 + 50000);
  });
});

describe('targetProgress — target, committed, expected, gap', () => {
  it('committed is what was billed this month plus retainer months due and not billed yet', () => {
    const r = targetProgress(data({
      budgets: [budget({})],
      sobs: [sob({}), sob({ id: 2, issue_date: '2026-10-30' })],
      contracts: [retainer()],
    }), 2026, 11);
    expect(r.billed).toBe(30000);
    expect(r.retainersDue).toBe(1500);
    expect(r.committed).toBe(31500);
  });

  it('a retainer month already billed is counted once, as billed', () => {
    const r = targetProgress(data({
      sobs: [sob({ id: 3, project_id: 20, contract_id: 7, billing_month: '2026-11-01', total_amount: 1500 })],
      contracts: [retainer()],
    }), 2026, 11);
    expect(r.billed).toBe(1500);
    expect(r.retainersDue).toBe(0);
  });

  it('expected is won quotations not billed yet', () => {
    const r = targetProgress(data({
      sobs: [sob({ issue_date: '2026-08-01' })],
      proposals: [proposal({}), proposal({ id: 51, status: 'Sent' }), proposal({ id: 52, total_amount: 20000 })],
      projects: [project({})],
    }), 2026, 11);
    expect(r.expected).toBe(50000 + 20000);
  });

  it('a won quotation for a retainer is not counted again on top of its retainer months', () => {
    const r = targetProgress(data({
      proposals: [proposal({ id: 60, total_amount: 9000 })],
      projects: [project({ id: 20, proposal_id: 60 })],
      contracts: [retainer()],
    }), 2026, 11);
    expect(r.expected).toBe(0);
  });

  it('Audit 2 acceptance example: target 100k, billed 30k, retainer 0, won-not-billed 25k → gap 45k', () => {
    const r = targetProgress(data({
      budgets: [budget({})], sobs: [sob({})], proposals: [proposal({ total_amount: 25000 })],
    }), 2026, 11);
    expect(r.committed).toBe(30000);
    expect(r.expected).toBe(25000);
    expect(r.gap).toBe(45000);
  });

  it('gap is target less committed and expected, never below zero', () => {
    const r = targetProgress(data({ budgets: [budget({})], sobs: [sob({})], proposals: [proposal({ total_amount: 40000 })] }), 2026, 11);
    expect(r.gap).toBe(30000);
    expect(r.pct).toBeCloseTo(70);
    const over = targetProgress(data({ budgets: [budget({ amount: 10000 })], sobs: [sob({})] }), 2026, 11);
    expect(over.gap).toBe(0);
  });

  it('with no target, there is no gap to show', () => {
    const r = targetProgress(data({ sobs: [sob({})] }), 2026, 11);
    expect(r.target).toBeNull();
    expect(r.gap).toBeNull();
  });

  it('a draft retainer bill keeps its month counted as due until it is sent', () => {
    const r = targetProgress(data({
      sobs: [sob({ id: 3, project_id: 20, contract_id: 7, billing_month: '2026-11-01', total_amount: 1500, status: 'Draft' })],
      contracts: [retainer()],
    }), 2026, 11);
    expect(r.billed).toBe(0);
    expect(r.retainersDue).toBe(1500);
  });

  it('a retainer with no project is matched to its won quotation by client, not counted twice', () => {
    const r = targetProgress(data({
      proposals: [proposal({ id: 60, client: 'Ongkoleyt', total_amount: 9000 })],
      contracts: [retainer({ project_id: null })],
    }), 2026, 11);
    expect(r.expected).toBe(0);
  });
});
