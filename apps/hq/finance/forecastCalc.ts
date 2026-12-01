// Projections from what is actually on the books (November handover §6),
// for the next month, quarter and 6 months. Before this the Projections tab
// only multiplied the past monthly average; that figure stays as a reference.
//
//   Contracted          retainer months billed in the window, not billed yet
//   Receivables         what clients owe today (open statements and
//                       stand-alone invoices)
//   Expected collections receivables falling due in the window (overdue
//                       ones included) + retainer fees falling due in it
//   Projected expenses  past monthly average + unpaid bills due in the window
//   Projected cash      cash now + expected collections − projected expenses
//
// Billed, contracted, owed and cash are kept as separate figures, never one
// blended "revenue". Expenses lean pessimistic: a bill already on file may
// also be part of the past average. Pure; unit-tested in forecastCalc.test.ts.
import type { Bill, CashLedgerEntry, Contract, FinancialAccount, Invoice, SOB } from '@shared/types.ts';
import { addDays, collectionFor, isBilledSOB, isCoveredBySOB } from './collectionsCalc.ts';
import { isOutstandingInvoice, calendarDay } from './arCalc.ts';
import { isRetainer, unbilledMonths } from './recurringCalc.ts';
import { projectionMetrics } from './ledgerCalc.ts';

export interface ForecastData {
  sobs: SOB[];
  invoices: Invoice[];
  bills: Bill[];
  contracts: Contract[];
  ledger: CashLedgerEntry[];
  accounts: FinancialAccount[];
  paymentTermDays: number;
}

export interface Receivable {
  amount: number;
  due: string | null;
  source: string;
}

export interface ForecastPeriod {
  label: string;
  months: number;
  end: string;
  currentCash: number;
  contracted: number;
  receivables: number;
  expectedCollections: number;
  averageExpenses: number;
  pendingBills: number;
  projectedExpenses: number;
  projectedCash: number;
  averageRevenue: number;    // the old past-average figure, for reference
}

const WINDOWS: ReadonlyArray<{ label: string; months: number }> = [
  { label: 'Next Month',    months: 1 },
  { label: 'Next Quarter',  months: 3 },
  { label: 'Next 6 Months', months: 6 },
];

const CLOSED_BILL = ['Paid', 'Cancelled', 'Rejected'];

// Same day N months on, or the month's last day when it is shorter.
export function addMonthsToDay(isoDate: string, months: number): string {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7)) - 1 + months;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(Number(isoDate.slice(8, 10)), lastDay);
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Everything clients owe today, in pesos, with when it falls due.
export function openReceivables(sobs: SOB[], invoices: Invoice[], today: string): Receivable[] {
  const fromSOBs = sobs
    .filter(s => isBilledSOB(s) && (!s.currency || s.currency === 'PHP'))
    .map(s => ({ amount: collectionFor(s, invoices, today).outstanding, due: calendarDay(s.due_date), source: s.sob_num }));
  const fromInvoices = invoices
    .filter(i => isOutstandingInvoice(i) && !isCoveredBySOB(i, sobs))
    .map(i => ({ amount: Number(i.amount) || 0, due: calendarDay(i.due), source: i.or_num }));
  return [...fromSOBs, ...fromInvoices].filter(r => r.amount > 0);
}

// Unbilled retainer months: when each will be billed, and when it falls due.
function retainerMonths(data: ForecastData) {
  return data.contracts
    .filter(c => !c.archived_at && isRetainer(c))
    .flatMap(c => unbilledMonths(c, data.sobs, false).map(m => ({
      fee: c.monthly_fee ?? 0, billingDate: m.billingDate, due: addDays(m.billingDate, data.paymentTermDays),
    })));
}

const sum = <T>(items: T[], pick: (x: T) => number) => items.reduce((s, x) => s + pick(x), 0);

export function forecast(data: ForecastData, today: string): ForecastPeriod[] {
  const history     = projectionMetrics(data.ledger, data.accounts);
  const receivables = openReceivables(data.sobs, data.invoices, today);
  const retainers   = retainerMonths(data);
  const openBills   = data.bills.filter(b => !b.archived_at && !CLOSED_BILL.includes(b.status));
  const owed        = sum(receivables, r => r.amount);

  return WINDOWS.map(w => {
    const end = addMonthsToDay(today, w.months);
    // No due date: counted in the first window rather than never.
    const dueBy = (day: string | null) => day == null || day <= end;
    const expectedCollections = sum(receivables.filter(r => dueBy(r.due)), r => r.amount)
      + sum(retainers.filter(r => r.due <= end), r => r.fee);
    const averageExpenses = history.avgMonthlyExpenses * w.months;
    const pendingBills = sum(openBills.filter(b => dueBy(calendarDay(b.due_date))), b => b.amount || 0);
    const projectedExpenses = averageExpenses + pendingBills;
    return {
      label: w.label,
      months: w.months,
      end,
      currentCash: history.currentCash,
      contracted: sum(retainers.filter(r => r.billingDate <= end), r => r.fee),
      receivables: owed,
      expectedCollections,
      averageExpenses,
      pendingBills,
      projectedExpenses,
      projectedCash: history.currentCash + expectedCollections - projectedExpenses,
      averageRevenue: history.avgMonthlyRevenue * w.months,
    };
  });
}
