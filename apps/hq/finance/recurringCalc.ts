// Monthly retainers (November handover §4): a contract billed a fixed fee each
// month for a set number of months — Ongkoleyt, ₱1,500 a month for six, is the
// live example. Each month's bill is an ordinary Statement of Billing linked
// back through statements_of_billing.contract_id / billing_month (migration
// 025), so collections, the P&L and receivables pick it up with no special
// case. Months not yet billed are contracted, never cash or revenue.
// Pure and DOM-free; unit-tested in recurringCalc.test.ts.
import type { Contract, Invoice, SOB, SOBLineItem } from '@shared/types.ts';
import { addDays, isBilledSOB, sobCollected } from './collectionsCalc.ts';

export interface RetainerMonth {
  index: number;         // 1-based: month X of Y
  month: string;         // first of the month, YYYY-MM-01
  billingDate: string;   // the day that month's statement is due to go out
}

export interface RetainerStatus {
  contract: Contract;
  term: number;
  monthlyFee: number;
  totalValue: number;
  monthNumber: number;       // 0 before it starts, never more than term
  billedToDate: number;
  collectedToDate: number;
  outstanding: number;
  remainingValue: number;    // contracted but not billed yet
  nextToBill: RetainerMonth | null;
  needsBilling: boolean;     // next bill is within 7 days, or late
  missedMonths: number;      // billing date passed with no statement
  live: boolean;
}

// The handover's ladder: prepare the statement 7 days before it is due.
const PREPARE_DAYS_BEFORE = 7;
const LIVE_STATUSES = ['Signed', 'Active'];
// Statements that took a month's slot. A cancelled or superseded one frees it.
const VOID_STATUSES = ['Cancelled', 'Superseded'];

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function addMonths(monthISO: string, n: number): string {
  const y = Number(monthISO.slice(0, 4));
  const m = Number(monthISO.slice(5, 7)) - 1 + n;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12 + 1;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

const monthsBetween = (fromISO: string, toISO: string): number =>
  (Number(toISO.slice(0, 4)) - Number(fromISO.slice(0, 4))) * 12
  + Number(toISO.slice(5, 7)) - Number(fromISO.slice(5, 7));

export function isRetainer(c: Contract): boolean {
  return c.billing_type === 'recurring' && (c.monthly_fee ?? 0) > 0 && !!c.start_date;
}

// The months given, or else the calendar months from start to end inclusive.
export function retainerTerm(c: Contract): number {
  if (c.term_months && c.term_months > 0) return c.term_months;
  if (!c.start_date || !c.end_date) return 0;
  return Math.max(0, monthsBetween(c.start_date, c.end_date) + 1);
}

// Capped at the 28th so every month has the day.
function billingDay(c: Contract): number {
  const day = c.billing_day ?? Number((c.start_date ?? '').slice(8, 10));
  return Math.min(28, Math.max(1, day || 1));
}

export function retainerSchedule(c: Contract): RetainerMonth[] {
  if (!c.start_date) return [];
  const first = `${c.start_date.slice(0, 7)}-01`;
  const day = String(billingDay(c)).padStart(2, '0');
  return Array.from({ length: retainerTerm(c) }, (_, i) => {
    const month = addMonths(first, i);
    return { index: i + 1, month, billingDate: `${month.slice(0, 7)}-${day}` };
  });
}

function contractSOBs(c: Contract, sobs: SOB[]): SOB[] {
  return sobs.filter(s => s.contract_id === c.id && !s.archived_at);
}

// Months of a live retainer that have no statement yet, past and future —
// what is contracted but not billed. Empty once the contract has ended.
//
// `draftHoldsMonth`: for deciding what to bill next, a draft already holds its
// month (so nobody makes a second one). For the money figures it must not: a
// draft is not billed (isBilledSOB), so its month stays contracted until the
// statement is sent — otherwise it would vanish from every total in between.
export function unbilledMonths(c: Contract, sobs: SOB[], draftHoldsMonth = true): RetainerMonth[] {
  if (!LIVE_STATUSES.includes(c.status)) return [];
  const holds = (s: SOB) => !VOID_STATUSES.includes(s.status) && (draftHoldsMonth || isBilledSOB(s));
  const taken = new Set(contractSOBs(c, sobs).filter(holds)
    .map(s => (s.billing_month ?? '').slice(0, 7)));
  return retainerSchedule(c).filter(m => !taken.has(m.month.slice(0, 7)));
}

export function retainerStatus(c: Contract, sobs: SOB[], invoices: Invoice[], today: string): RetainerStatus {
  const schedule   = retainerSchedule(c);
  const term       = schedule.length;
  const monthlyFee = c.monthly_fee ?? 0;
  const billed     = contractSOBs(c, sobs).filter(isBilledSOB);

  const billedToDate    = billed.reduce((s, x) => s + (x.total_amount || 0), 0);
  const collectedToDate = billed.reduce((s, x) => s + sobCollected(x, invoices), 0);
  const thisMonth       = `${today.slice(0, 7)}-01`;
  const live            = LIVE_STATUSES.includes(c.status);
  const unbilled        = unbilledMonths(c, sobs);
  const nextToBill      = unbilled[0] ?? null;

  return {
    contract: c,
    term,
    monthlyFee,
    totalValue: monthlyFee * term,
    monthNumber: schedule.filter(m => m.month <= thisMonth).length,
    billedToDate,
    collectedToDate,
    outstanding: Math.max(0, billedToDate - collectedToDate),
    remainingValue: Math.max(0, monthlyFee * term - billedToDate),
    nextToBill,
    needsBilling: !!nextToBill && today >= addDays(nextToBill.billingDate, -PREPARE_DAYS_BEFORE),
    missedMonths: unbilled.filter(m => m.billingDate < today).length,
    live,
  };
}

export interface RetainersSummary {
  active: number;
  monthlyRecurring: number;
  remainingValue: number;
  toBill: number;
}

export function retainersSummary(rows: RetainerStatus[]): RetainersSummary {
  const live = rows.filter(r => r.live);
  return {
    active: live.length,
    monthlyRecurring: live.reduce((s, r) => s + r.monthlyFee, 0),
    remainingValue: live.reduce((s, r) => s + r.remainingValue, 0),
    toBill: live.filter(r => r.needsBilling).length,
  };
}

export function retainerMonthLabel(monthISO: string): string {
  return `${MONTH_NAMES[Number(monthISO.slice(5, 7)) - 1]} ${monthISO.slice(0, 4)}`;
}

// The statement for one month. Sent once its billing date has come (a bill
// made late is dated today rather than back-dated); a draft when prepared
// ahead of that date, so it isn't counted before its month.
export function retainerSOBDraft(
  c: Contract, m: RetainerMonth, today: string,
): { sob: Partial<SOB>; items: SOBLineItem[] } {
  const description = `${c.title} — ${retainerMonthLabel(m.month)} (month ${m.index} of ${retainerTerm(c)})`;
  return {
    sob: {
      client: c.client,
      project_id: c.project_id,
      contract_id: c.id,
      billing_month: m.month,
      issue_date: m.billingDate < today ? today : m.billingDate,
      currency: 'PHP',
      status: m.billingDate <= today ? 'Sent' : 'Draft',
      description,
    },
    items: [{ description, quantity: 1, unit_price: c.monthly_fee ?? 0, vat_rate: 0 }],
  };
}
