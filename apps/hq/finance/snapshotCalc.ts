// The founder's snapshot at the top of Finance (November handover §9): ten
// numbers that answer what we billed, collected, are owed, have contracted,
// expect next, actually earned and still have to sell. Each comes from the
// module that owns it, so the snapshot can never disagree with the tab it
// summarises. Pure; unit-tested in snapshotCalc.test.ts.
import type { Client, Budget, Contract, Invoice, Project, Proposal, SOB, Bill, CashLedgerEntry, FinancialAccount } from '@shared/types.ts';
import { businessPL } from './businessPL.ts';
import { collectionFor, collectionsSummary, isCoveredBySOB } from './collectionsCalc.ts';
import { isOverdueInvoice, isOutstandingInvoice } from './arCalc.ts';
import { isRetainer, retainerStatus, retainersSummary } from './recurringCalc.ts';
import { forecast, openReceivables } from './forecastCalc.ts';
import { targetProgress } from './targetCalc.ts';

export interface SnapshotData {
  sobs: SOB[];
  invoices: Invoice[];
  bills: Bill[];
  contracts: Contract[];
  ledger: CashLedgerEntry[];
  accounts: FinancialAccount[];
  projects: Project[];
  proposals: Proposal[];
  budgets: Budget[];
  paymentTermDays: number;
  clients?: Client[];
}

export interface FinanceSnapshot {
  cashCollectedThisMonth: number;
  billedThisMonth: number;
  outstanding: number;
  overdue: number;
  overdueCount: number;
  monthlyRecurring: number;
  contractedRemaining: number;
  projected3: number;
  projected6: number;
  grossProfitYTD: number;
  grossMarginYTD: number | null;
  projectedExpenses3: number;
  projectedCash3: number;
  currentCash: number;
  target: number | null;
  committed: number;
  gap: number | null;
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function financeSnapshot(d: SnapshotData, today: string): FinanceSnapshot {
  const year  = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const mm    = today.slice(0, 7);
  const plData = { sobs: d.sobs, invoices: d.invoices, ledger: d.ledger, projects: d.projects };
  const thisMonth = businessPL(plData, { from: `${mm}-01`, to: `${mm}-${lastDay(year, month)}`, projectId: null, category: null });
  const ytd       = businessPL(plData, { from: `${year}-01-01`, to: today, projectId: null, category: null });

  // Pesos only, like outstanding: a USD statement can't be added in as pesos.
  const sobRows = d.sobs
    .filter(s => !s.archived_at && (!s.currency || s.currency === 'PHP'))
    .map(s => collectionFor(s, d.invoices, today));
  const standaloneOverdue = d.invoices.filter(i =>
    isOutstandingInvoice(i) && !isCoveredBySOB(i, d.sobs) && isOverdueInvoice(i, today));
  const sobSummary = collectionsSummary(sobRows);

  const retainers = retainersSummary(d.contracts
    .filter(c => !c.archived_at && isRetainer(c))
    .map(c => retainerStatus(c, d.sobs, d.invoices, today)));
  const [, quarter, half] = forecast(d, today);
  const target = targetProgress(d, year, month);

  return {
    cashCollectedThisMonth: thisMonth.cashCollected,
    billedThisMonth: thisMonth.totalRevenue,
    outstanding: openReceivables(d.sobs, d.invoices, today).reduce((s, r) => s + r.amount, 0),
    overdue: sobSummary.overdue + standaloneOverdue.reduce((s, i) => s + (Number(i.amount) || 0), 0),
    overdueCount: sobSummary.overdueCount + standaloneOverdue.length,
    monthlyRecurring: retainers.monthlyRecurring,
    contractedRemaining: retainers.remainingValue,
    projected3: quarter.expectedCollections,
    projected6: half.expectedCollections,
    grossProfitYTD: ytd.grossProfit,
    grossMarginYTD: ytd.grossMarginPct,
    projectedExpenses3: quarter.projectedExpenses,
    projectedCash3: quarter.projectedCash,
    currentCash: quarter.currentCash,
    target: target.target,
    committed: target.committed,
    gap: target.gap,
  };
}
