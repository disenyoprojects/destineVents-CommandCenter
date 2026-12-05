// The founder view (Audit 2, Phase 5): one page, in the order the founder asks
// the questions. Every figure is taken from the module that owns it — the
// business P&L, collections, retainers, target, ledger — so it always equals
// the same figure on its source screen. Pure; unit-tested in founderCalc.test.ts.
import type {
  Bill, Budget, CashLedgerEntry, Client, Contract, FinancialAccount, Invoice, PayrollRun, Project, Proposal, SOB,
} from '@shared/types.ts';
import { businessPL, projectGrossProfit } from '@hq/finance/businessPL.ts';
import { addDays, collectionFor, isCoveredBySOB } from '@hq/finance/collectionsCalc.ts';
import { calendarDay, isOutstandingInvoice, isOverdueInvoice } from '@hq/finance/arCalc.ts';
import { cashPosition, projectionMetrics } from '@hq/finance/ledgerCalc.ts';
import { isRetainer, retainerStatus, retainersSummary, retainerMonthLabel } from '@hq/finance/recurringCalc.ts';
import { targetProgress, type TargetProgress } from '@hq/finance/targetCalc.ts';
import { financeSnapshot } from '@hq/finance/snapshotCalc.ts';

export type FounderPeriod = 'this_month' | 'last_month' | 'ytd';

export const FOUNDER_PERIODS: ReadonlyArray<{ key: FounderPeriod; label: string }> = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'ytd',        label: 'Year to date' },
];

export interface FounderData {
  sobs: SOB[];
  invoices: Invoice[];
  bills: Bill[];
  payroll: PayrollRun[];
  contracts: Contract[];
  ledger: CashLedgerEntry[];
  accounts: FinancialAccount[];
  projects: Project[];
  proposals: Proposal[];
  budgets: Budget[];
  clients: Client[];
  paymentTermDays: number;
  pendingSignups: number;
  pendingTimesheets: number;
}

export interface Amount { count: number; amount: number }

export interface FounderView {
  periodLabel: string;
  headline: { cash: number; collected: number; billed: number; netOperatingProfit: number; runwayMonths: number | null };
  actions: {
    chaseToday: Amount;
    overdue: Amount;
    expensesAwaitingApproval: Amount;
    timesheetsPending: number;
    signupsPending: number;
    retainerBillsDue: string[];        // "Ongkoleyt (December 2026)"
  };
  owed: { outstanding: number; overdue: number; overdueClients: number; top: { client: string; amount: number }[] };
  weOwe: { expensesDue: number; payrollAndContractors: number; next30: number };
  profit: {
    revenue: number; directCosts: number; grossProfit: number; operatingExpenses: number;
    netOperatingProfit: number; grossMarginPct: number | null; operatingMarginPct: number | null;
    trend: { label: string; value: number }[];
  };
  sales: TargetProgress & { monthlyRecurring: number; monthLabel: string };
  projects: {
    projectId: number; name: string; client: string; status: string;
    billed: number; directCosts: number; marginPct: number | null; collected: number;
  }[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CLOSED_BILL = ['Paid', 'Cancelled', 'Rejected'];
// Money owed to the people who deliver the work (Audit 2 KPI).
const TEAM_CATEGORIES = ['Team Fee', 'Freelancers', 'Team Expenses'];
const UNPAID_PAYROLL = (r: PayrollRun) => !['Paid', 'Cancelled', 'Draft'].includes(r.status);

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthRange = (y: number, m: number) => {
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(lastDay(y, m)).padStart(2, '0')}` };
};

export function founderPeriodRange(period: FounderPeriod, today: string): { from: string; to: string; label: string } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  if (period === 'ytd') return { from: `${y}-01-01`, to: today, label: `Year to date ${y}` };
  if (period === 'last_month') {
    const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    return { ...monthRange(py, pm), label: `${MONTHS[pm - 1]} ${py}` };
  }
  return { ...monthRange(y, m), label: `${MONTHS[m - 1]} ${y}` };
}

const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

// Net operating profit for each of the last six months, oldest first.
function profitTrend(d: FounderData, today: string) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.UTC(y, m - 6 + i, 1));
    const yy = date.getUTCFullYear();
    const mm = date.getUTCMonth() + 1;
    const pl = businessPL(d, { ...monthRange(yy, mm), projectId: null, category: null });
    return { label: MONTHS[mm - 1], value: pl.netOperatingProfit };
  });
}

// Statements in pesos, with billed / collected / owed — as on Collections.
function pesoRows(d: FounderData, today: string) {
  return d.sobs
    .filter(s => !s.archived_at && (!s.currency || s.currency === 'PHP'))
    .map(s => collectionFor(s, d.invoices, today));
}

// Outstanding and overdue are the Finance snapshot's own figures — statements
// and stand-alone receipts, pesos only — so the two pages never disagree.
type Snapshot = ReturnType<typeof financeSnapshot>;

function actions(d: FounderData, today: string, snap: Snapshot): FounderView['actions'] {
  const rows = pesoRows(d, today);
  const chase = rows.filter(r => r.needsAttention);
  const forApproval = d.bills.filter(b => !b.archived_at && b.status === 'For Approval');
  const retainerBillsDue = d.contracts
    .filter(c => !c.archived_at && isRetainer(c))
    .map(c => retainerStatus(c, d.sobs, d.invoices, today))
    .filter(r => r.needsBilling && r.nextToBill)
    .map(r => `${r.contract.client} (${retainerMonthLabel(r.nextToBill!.month)})`);
  return {
    chaseToday: { count: chase.length, amount: sum(chase, r => r.outstanding) },
    overdue: { count: snap.overdueCount, amount: snap.overdue },
    expensesAwaitingApproval: { count: forApproval.length, amount: sum(forApproval, b => b.amount || 0) },
    timesheetsPending: d.pendingTimesheets,
    signupsPending: d.pendingSignups,
    retainerBillsDue,
  };
}

function owed(d: FounderData, today: string, snap: Snapshot): FounderView['owed'] {
  const rows = pesoRows(d, today);
  const byClient = new Map<string, number>();
  for (const r of rows.filter(x => x.outstanding > 0)) {
    const client = r.sob.client ?? 'Unknown';
    byClient.set(client, (byClient.get(client) ?? 0) + r.outstanding);
  }
  const overdueClients = new Set([
    ...rows.filter(r => r.status === 'Overdue').map(r => r.sob.client ?? 'Unknown'),
    ...d.invoices.filter(i => isOutstandingInvoice(i) && !isCoveredBySOB(i, d.sobs) && isOverdueInvoice(i, today))
      .map(i => i.client ?? 'Unknown'),
  ]).size;
  return {
    outstanding: snap.outstanding,
    overdue: snap.overdue,
    overdueClients,
    top: [...byClient.entries()].map(([client, amount]) => ({ client, amount }))
      .sort((a, b) => b.amount - a.amount).slice(0, 5),
  };
}

function weOwe(d: FounderData, today: string): FounderView['weOwe'] {
  const open = d.bills.filter(b => !b.archived_at && !CLOSED_BILL.includes(b.status));
  const payroll = d.payroll.filter(UNPAID_PAYROLL);
  const in30 = addDays(today, 30);
  // No due date: treated as due now rather than never.
  const dueSoon = open.filter(b => { const due = calendarDay(b.due_date); return !due || due <= in30; });
  return {
    expensesDue: sum(open, b => b.amount || 0),
    payrollAndContractors: sum(payroll, r => r.net || 0)
      + sum(open.filter(b => TEAM_CATEGORIES.includes(b.category ?? '')), b => b.amount || 0),
    next30: sum(dueSoon, b => b.amount || 0) + sum(payroll, r => r.net || 0),
  };
}

export function founderView(d: FounderData, period: FounderPeriod, today: string): FounderView {
  const range = founderPeriodRange(period, today);
  const pl = businessPL(d, { from: range.from, to: range.to, projectId: null, category: null });
  const snap = financeSnapshot(d, today);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const retainers = retainersSummary(d.contracts
    .filter(c => !c.archived_at && isRetainer(c))
    .map(c => retainerStatus(c, d.sobs, d.invoices, today)));
  const projectRows = projectGrossProfit(d, range).map(r => {
    const p = d.projects.find(x => x.id === r.projectId);
    return {
      projectId: r.projectId, name: r.name, client: p?.client ?? '—', status: p?.status ?? '—',
      billed: r.billed, directCosts: r.directCosts, marginPct: r.marginPct, collected: r.collected,
    };
  });

  return {
    periodLabel: range.label,
    headline: {
      cash: cashPosition(d.ledger, d.accounts).total,
      // Client money in on the Cash Ledger, as the Finance snapshot counts it.
      collected: pl.cashCollected,
      billed: pl.totalRevenue,
      netOperatingProfit: pl.netOperatingProfit,
      runwayMonths: projectionMetrics(d.ledger, d.accounts, today).cashRunwayMonths,
    },
    actions: actions(d, today, snap),
    owed: owed(d, today, snap),
    weOwe: weOwe(d, today),
    profit: {
      revenue: pl.totalRevenue,
      directCosts: pl.totalDirectCosts,
      grossProfit: pl.grossProfit,
      operatingExpenses: pl.totalOperatingExpenses,
      netOperatingProfit: pl.netOperatingProfit,
      grossMarginPct: pl.grossMarginPct,
      operatingMarginPct: pl.totalRevenue > 0 ? (pl.netOperatingProfit / pl.totalRevenue) * 100 : null,
      trend: profitTrend(d, today),
    },
    // The sales target is monthly, so the box always shows this month.
    sales: { ...targetProgress(d, y, m), monthlyRecurring: retainers.monthlyRecurring, monthLabel: `${MONTHS[m - 1]} ${y}` },
    projects: projectRows,
  };
}
