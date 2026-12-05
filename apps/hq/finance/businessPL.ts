// The business-performance P&L the founder asked for (25 Nov 2026). Pure and
// DOM-free; unit-tested in businessPL.test.ts.
//
//   Revenue (billed)             statements of billing sent + invoices issued
//                                without a statement, by issue date
// − Direct project costs         from the Cash Ledger (plCategories.ts)
// = Gross profit                 (and gross margin %)
// − Operating expenses
// = Net operating profit
// ± Other income / expenses
// = Net profit
//
// Revenue counts when it is billed; costs count when they are paid (the Cash
// Ledger is where every expense lands, once). Cash actually collected is
// reported beside the P&L, never inside it — the founder wants business
// performance and money received kept apart. The cash-basis P&L in
// reportsCalc.ts stays as the second view.
import type { CashLedgerEntry, Client, Invoice, Project, SOB } from '@shared/types.ts';
import { clientKeyFor } from './clientKey.ts';
import { calendarDay } from './arCalc.ts';
import { collectionFor, isBilledSOB, isCoveredBySOB } from './collectionsCalc.ts';
import { plSection, type PLSection } from './plCategories.ts';

export interface PLData {
  sobs: SOB[];
  invoices: Invoice[];
  ledger: CashLedgerEntry[];
  projects: Project[];
}

export interface PLFilter {
  from: string;              // YYYY-MM-DD, inclusive
  to: string;                // YYYY-MM-DD, inclusive
  projectId: number | null;  // one project's billing and costs only
  category: string | null;   // narrows the cost / other lines; revenue is unaffected
}

export interface PLLine {
  label: string;
  amount: number;
}

export interface PLStatement {
  revenue: PLLine[];
  totalRevenue: number;
  directCosts: PLLine[];
  totalDirectCosts: number;
  grossProfit: number;
  grossMarginPct: number | null;
  operatingExpenses: PLLine[];
  totalOperatingExpenses: number;
  netOperatingProfit: number;
  otherIncome: PLLine[];
  totalOtherIncome: number;
  otherExpenses: PLLine[];
  totalOtherExpenses: number;
  netProfit: number;
  cashCollected: number;     // client payments received in the period — beside, not in, the P&L
  notCounted: number;        // billed items left out: no readable date, or not in pesos (see notCountedReason)
}

export interface BilledItem {
  date: string | null;       // null when the document has no readable date
  amount: number;
  projectId: number | null;
  source: string;
  inPesos: boolean;          // false for a statement billed in another currency
}

const CLOSED_INVOICE = ['Draft', 'Cancelled'];

// Every billed amount with the date it was billed. A receipt that collects
// against a billed statement is already inside that statement, so only
// invoices raised on their own are added. Items with no readable date, or in
// another currency, are still returned (flagged) so callers can say how many
// were left out of a total rather than drop them silently.
export function billedRevenueItems(sobs: SOB[], invoices: Invoice[]): BilledItem[] {
  const fromSOBs = sobs
    .filter(isBilledSOB)
    .map(s => ({
      date: calendarDay(s.issue_date), amount: Number(s.total_amount) || 0, projectId: s.project_id ?? null,
      source: s.sob_num, inPesos: !s.currency || s.currency === 'PHP',
    }));
  const fromInvoices = invoices
    .filter(i => !i.archived_at && !CLOSED_INVOICE.includes(i.status) && !isCoveredBySOB(i, sobs))
    .map(i => ({
      date: calendarDay(i.date), amount: Number(i.amount) || 0, projectId: i.project_id ?? null,
      source: i.or_num, inPesos: true,
    }));
  return [...fromSOBs, ...fromInvoices];
}

// A peso amount HQ can place in a period.
const countable = (item: BilledItem) => item.inPesos && item.date !== null;

const inRange = (day: string | null, f: PLFilter) => !!day && day >= f.from && day <= f.to;

function sumLines(map: Map<string, number>): PLLine[] {
  return [...map.entries()]
    .map(([label, amount]) => ({ label, amount }))
    .filter(l => l.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
}

const total = (lines: PLLine[]) => lines.reduce((s, l) => s + l.amount, 0);

export function businessPL(data: PLData, f: PLFilter): PLStatement {
  const projectName = (id: number | null) =>
    id == null ? 'No project' : data.projects.find(p => p.id === id)?.name ?? `Project ${id}`;

  // Revenue, by project (keyed by id, so two projects sharing a name stay apart).
  const revenueById = new Map<number | null, number>();
  let notCounted = 0;
  for (const item of billedRevenueItems(data.sobs, data.invoices)) {
    if (f.projectId != null && item.projectId !== f.projectId) continue;
    if (!item.inPesos) { if (item.date === null || inRange(item.date, f)) notCounted++; continue; }
    if (item.date === null) { notCounted++; continue; }
    if (!inRange(item.date, f)) continue;
    revenueById.set(item.projectId, (revenueById.get(item.projectId) ?? 0) + item.amount);
  }
  const revenueMap = new Map<string, number>();
  for (const [id, amount] of revenueById) {
    const name = projectName(id);
    const label = revenueMap.has(name) && id != null ? `${name} (#${id})` : name;
    revenueMap.set(label, (revenueMap.get(label) ?? 0) + amount);
  }

  // Costs and other income/expenses, by category, from the ledger.
  const sections: Record<Exclude<PLSection, 'revenue' | 'excluded'>, Map<string, number>> = {
    direct: new Map(), operating: new Map(), other_income: new Map(), other_expense: new Map(),
  };
  let cashCollected = 0;
  for (const e of data.ledger) {
    const day = calendarDay(e.txn_date);
    if (!inRange(day, f)) continue;
    if (f.projectId != null && e.project_id !== f.projectId) continue;
    const label = e.category || 'Uncategorized';

    const cashIn = Number(e.cash_in) || 0;
    if (cashIn > 0) {
      const section = plSection(e.category, 'in', e.project_id ?? null);
      if (section === 'revenue') cashCollected += cashIn;
      else if (section === 'other_income' && (f.category == null || f.category === label)) {
        sections.other_income.set(label, (sections.other_income.get(label) ?? 0) + cashIn);
      }
    }

    const cashOut = Number(e.cash_out) || 0;
    if (cashOut > 0 && (f.category == null || f.category === label)) {
      const section = plSection(e.category, 'out', e.project_id ?? null);
      if (section !== 'excluded' && section !== 'revenue' && section !== 'other_income') {
        sections[section].set(label, (sections[section].get(label) ?? 0) + cashOut);
      }
    }
  }

  const revenue = sumLines(revenueMap);
  const directCosts = sumLines(sections.direct);
  const operatingExpenses = sumLines(sections.operating);
  const otherIncome = sumLines(sections.other_income);
  const otherExpenses = sumLines(sections.other_expense);

  const totalRevenue = total(revenue);
  const totalDirectCosts = total(directCosts);
  const totalOperatingExpenses = total(operatingExpenses);
  const totalOtherIncome = total(otherIncome);
  const totalOtherExpenses = total(otherExpenses);
  const grossProfit = totalRevenue - totalDirectCosts;
  const netOperatingProfit = grossProfit - totalOperatingExpenses;

  return {
    revenue, totalRevenue,
    directCosts, totalDirectCosts,
    grossProfit,
    grossMarginPct: totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : null,
    operatingExpenses, totalOperatingExpenses,
    netOperatingProfit,
    otherIncome, totalOtherIncome,
    otherExpenses, totalOtherExpenses,
    netProfit: netOperatingProfit + totalOtherIncome - totalOtherExpenses,
    cashCollected,
    notCounted,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function monthRange(year: number, month: number): { from: string; to: string } {
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
}

// One P&L per month from January to `throughMonth`, and the year to date.
export function monthlyBusinessPL(
  data: PLData,
  year: number,
  throughMonth: number,
  filters: Pick<PLFilter, 'projectId' | 'category'>,
): { months: { month: number; pl: PLStatement }[]; ytd: PLStatement } {
  const months = Array.from({ length: throughMonth }, (_, i) => i + 1).map(month => ({
    month,
    pl: businessPL(data, { ...monthRange(year, month), ...filters }),
  }));
  const ytd = businessPL(data, { from: `${year}-01-01`, to: monthRange(year, throughMonth).to, ...filters });
  return { months, ytd };
}

export interface ProjectGrossProfit {
  projectId: number;
  name: string;
  code: string;
  billed: number;
  directCosts: number;
  grossProfit: number;
  marginPct: number | null;
  collected: number;
}

// Billed revenue against direct costs for every project with either in the
// period, best contributor first — so a big project with thin margins doesn't
// look better than a small one that pays. Collections are shown alongside.
export function projectGrossProfit(data: PLData, f: Pick<PLFilter, 'from' | 'to'>): ProjectGrossProfit[] {
  const range = { ...f, projectId: null, category: null };
  const rows = new Map<number, { billed: number; directCosts: number; collected: number }>();
  const row = (id: number) => rows.get(id) ?? { billed: 0, directCosts: 0, collected: 0 };

  for (const item of billedRevenueItems(data.sobs, data.invoices)) {
    if (item.projectId == null || !countable(item) || !inRange(item.date, range)) continue;
    rows.set(item.projectId, { ...row(item.projectId), billed: row(item.projectId).billed + item.amount });
  }
  for (const e of data.ledger) {
    if (e.project_id == null || !inRange(calendarDay(e.txn_date), range)) continue;
    if (plSection(e.category, 'out', e.project_id) !== 'direct') continue;
    rows.set(e.project_id, { ...row(e.project_id), directCosts: row(e.project_id).directCosts + (Number(e.cash_out) || 0) });
  }
  for (const i of data.invoices) {
    if (i.project_id == null || i.status !== 'Paid' || i.archived_at) continue;
    if (!inRange(calendarDay(i.payment_date ?? i.date), range)) continue;
    rows.set(i.project_id, { ...row(i.project_id), collected: row(i.project_id).collected + (Number(i.amount) || 0) });
  }

  return [...rows.entries()]
    .map(([projectId, v]) => {
      const project = data.projects.find(p => p.id === projectId);
      const grossProfit = v.billed - v.directCosts;
      return {
        projectId,
        name: project?.name ?? `Project ${projectId}`,
        code: project ? (project.code || `P-${project.id}`) : '',
        billed: v.billed,
        directCosts: v.directCosts,
        grossProfit,
        marginPct: v.billed > 0 ? (grossProfit / v.billed) * 100 : null,
        collected: v.collected,
      };
    })
    .filter(r => r.billed !== 0 || r.directCosts !== 0 || r.collected !== 0)
    .sort((a, b) => b.grossProfit - a.grossProfit);
}

export interface ClientGrossProfit {
  client: string;
  projects: number;
  billed: number;
  directCosts: number;
  grossProfit: number;
  marginPct: number | null;
  collected: number;
}

// The same figures added up per client (handover §7: compare clients by
// contribution, not just sales). A project linked to a client record
// (client_id, migration 029) is grouped by that client, under its current
// name, so a rename doesn't split it; otherwise by the typed name, treating
// differences in case or spacing as one client.
export function clientGrossProfit(
  rows: ProjectGrossProfit[], projects: Project[], clients: Client[] = [],
): ClientGrossProfit[] {
  const byKey = new Map<string, ClientGrossProfit>();
  for (const r of rows) {
    const project = projects.find(p => p.id === r.projectId);
    const key = project?.client?.trim() || project?.client_id != null
      ? clientKeyFor(project?.client, project?.client_id, clients)
      : 'no client';
    const linked = key.startsWith('#') ? clients.find(c => `#${c.id}` === key) : undefined;
    const name = linked?.name ?? (project?.client?.trim() || 'No client');
    const cur = byKey.get(key) ?? { client: name, projects: 0, billed: 0, directCosts: 0, grossProfit: 0, marginPct: null, collected: 0 };
    byKey.set(key, {
      ...cur,
      projects: cur.projects + 1,
      billed: cur.billed + r.billed,
      directCosts: cur.directCosts + r.directCosts,
      grossProfit: cur.grossProfit + r.grossProfit,
      collected: cur.collected + r.collected,
    });
  }
  return [...byKey.values()]
    .map(c => ({ ...c, marginPct: c.billed > 0 ? (c.grossProfit / c.billed) * 100 : null }))
    .sort((a, b) => b.grossProfit - a.grossProfit);
}

export interface ProjectBilling {
  projectId: number | null;
  name: string;
  billed: number;
  collected: number;
  outstanding: number;
}

// All-time billing per project: what was billed, what has been collected, and
// what is still owed — owed worked out exactly as the Collections tab does
// (statement balances, plus invoices issued without a statement). Drafts,
// cancelled and archived documents count for nothing.
export function projectBilling(data: Pick<PLData, 'sobs' | 'invoices' | 'projects'>, today: string): ProjectBilling[] {
  const rows = new Map<number | null, { billed: number; collected: number; outstanding: number }>();
  const add = (id: number | null, field: 'billed' | 'collected' | 'outstanding', amount: number) => {
    const cur = rows.get(id) ?? { billed: 0, collected: 0, outstanding: 0 };
    rows.set(id, { ...cur, [field]: cur[field] + amount });
  };

  // All time, so a statement with no issue date still counts as billed here
  // (it already counts as owed). Statements in another currency are left out
  // of peso totals entirely.
  for (const item of billedRevenueItems(data.sobs, data.invoices)) {
    if (item.inPesos) add(item.projectId, 'billed', item.amount);
  }
  for (const i of data.invoices) {
    if (i.status === 'Paid' && !i.archived_at) add(i.project_id ?? null, 'collected', Number(i.amount) || 0);
  }
  for (const s of data.sobs.filter(isBilledSOB)) {
    if (s.currency && s.currency !== 'PHP') continue;
    add(s.project_id ?? null, 'outstanding', collectionFor(s, data.invoices, today).outstanding);
  }
  for (const i of data.invoices) {
    if (i.archived_at || ['Draft', 'Cancelled', 'Paid'].includes(i.status) || isCoveredBySOB(i, data.sobs)) continue;
    add(i.project_id ?? null, 'outstanding', Number(i.amount) || 0);
  }

  return [...rows.entries()]
    .map(([projectId, v]) => ({
      projectId,
      name: projectId == null ? 'No project' : data.projects.find(p => p.id === projectId)?.name ?? `Project ${projectId}`,
      ...v,
    }))
    .filter(r => r.billed || r.collected || r.outstanding)
    .sort((a, b) => b.billed - a.billed);
}
