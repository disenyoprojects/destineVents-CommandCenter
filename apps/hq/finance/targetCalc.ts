// Monthly sales target (November handover §8): Target, Committed, Expected and
// Gap to target. The target is kept as a budget line under the reserved
// category REVENUE_TARGET — a whole-year line, a month's own line, or both —
// so the Budget screen sets it with no new table.
//
//   Committed = billed in the period (statements sent, receipts issued on
//               their own) + retainer months due in the period, not billed yet
//   Expected  = won quotations not billed yet, less retainer months already
//               contracted for the same project
//   Gap       = Target − Committed − Expected, never below zero
//
// This is the founder's formula (25 Nov): Sales Gap = Target − (bills sent
// this month + retainer fees due + won quotations not yet billed), and the
// Audit 2 acceptance example: target 100k, billed 30k, won-not-billed 25k →
// gap 45k. Expected is the whole backlog of won work not yet billed, not only
// this month's — the gap answers "how much more must still be sold".
//
// Each peso is counted once: a retainer month moves from "due" to "billed"
// when its statement is sent (a draft still counts as due), and a won
// quotation only counts the part no statement or retainer covers — matched
// through its project, or for a retainer with no project, through its client.
// Pure and DOM-free; unit-tested in targetCalc.test.ts.
import type { Budget, Contract, Invoice, Project, Proposal, SOB } from '@shared/types.ts';
import { isBilledSOB } from './collectionsCalc.ts';
import { billedRevenueItems } from './businessPL.ts';
import { isRetainer, unbilledMonths } from './recurringCalc.ts';

export const REVENUE_TARGET = 'Revenue Target';

export interface TargetData {
  budgets: Budget[];
  sobs: SOB[];
  invoices: Invoice[];
  contracts: Contract[];
  proposals: Proposal[];
  projects: Project[];
}

export interface TargetProgress {
  target: number | null;
  billed: number;
  retainersDue: number;
  committed: number;
  expected: number;
  gap: number | null;     // target − committed − expected
  pct: number | null;     // committed + expected as a share of target
}

const targets = (budgets: Budget[], year: number) =>
  budgets.filter(b => b.category === REVENUE_TARGET && b.period_year === year);

// A month's own target, or else a twelfth of the year's.
export function monthlyTarget(budgets: Budget[], year: number, month: number): number | null {
  const lines = targets(budgets, year);
  const own = lines.filter(b => b.period_month === month);
  if (own.length) return own.reduce((s, b) => s + (b.amount || 0), 0);
  const annual = lines.filter(b => b.period_month == null);
  return annual.length ? annual.reduce((s, b) => s + (b.amount || 0), 0) / 12 : null;
}

// One month, or (month null) the twelve months added up.
export function periodTarget(budgets: Budget[], year: number, month: number | null): number | null {
  if (month != null) return monthlyTarget(budgets, year, month);
  const months = Array.from({ length: 12 }, (_, i) => monthlyTarget(budgets, year, i + 1));
  return months.every(m => m == null) ? null : months.reduce<number>((s, m) => s + (m ?? 0), 0);
}

function periodRange(year: number, month: number | null): { from: string; to: string } {
  if (month == null) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const mm = String(month).padStart(2, '0');
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-31` };
}

// Contracted but not yet billed, per project: a won quotation's expected
// amount must not count these months a second time.
function retainerBacklogByProject(contracts: Contract[], sobs: SOB[]): Map<number, number> {
  const backlog = new Map<number, number>();
  for (const c of contracts.filter(x => !x.archived_at && isRetainer(x) && x.project_id != null)) {
    const amount = unbilledMonths(c, sobs, false).length * (c.monthly_fee ?? 0);
    backlog.set(c.project_id as number, (backlog.get(c.project_id as number) ?? 0) + amount);
  }
  return backlog;
}

// By client record when linked (migration 029), otherwise by typed name.
const clientKey = (name: string | null | undefined, id?: number | null) =>
  id != null ? `#${id}` : (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// A retainer with no project can't be matched by project, so its billed and
// still-to-bill amounts are matched to the won quotation by client instead.
function unlinkedRetainerByClient(contracts: Contract[], sobs: SOB[]): Map<string, number> {
  const covered = new Map<string, number>();
  for (const c of contracts.filter(x => !x.archived_at && isRetainer(x) && x.project_id == null)) {
    const billed = sobs.filter(s => s.contract_id === c.id && isBilledSOB(s)).reduce((sum, s) => sum + (s.total_amount || 0), 0);
    const amount = billed + unbilledMonths(c, sobs, false).length * (c.monthly_fee ?? 0);
    const key = clientKey(c.client, c.client_id);
    covered.set(key, (covered.get(key) ?? 0) + amount);
  }
  return covered;
}

function expectedFromWon(data: TargetData): number {
  const billedByProject = new Map<number, number>();
  for (const item of billedRevenueItems(data.sobs, data.invoices)) {
    if (!item.inPesos || item.projectId == null) continue;
    billedByProject.set(item.projectId, (billedByProject.get(item.projectId) ?? 0) + item.amount);
  }
  const backlog = retainerBacklogByProject(data.contracts, data.sobs);
  const byClient = new Map(unlinkedRetainerByClient(data.contracts, data.sobs));
  return data.proposals
    .filter(p => p.status === 'Won' && !p.archived_at)
    .reduce((sum, p) => {
      const quoted  = Number(p.total_amount ?? p.value) || 0;
      const project = data.projects.find(x => x.proposal_id === p.id);
      const viaProject = project ? (billedByProject.get(project.id) ?? 0) + (backlog.get(project.id) ?? 0) : 0;
      // Each unlinked retainer peso covers one quotation only.
      const left = Math.max(0, quoted - viaProject);
      const key = clientKey(p.client, p.client_id);
      const viaClient = Math.min(left, byClient.get(key) ?? 0);
      if (viaClient) byClient.set(key, (byClient.get(key) ?? 0) - viaClient);
      return sum + left - viaClient;
    }, 0);
}

export function targetProgress(data: TargetData, year: number, month: number | null): TargetProgress {
  const { from, to } = periodRange(year, month);
  const billed = billedRevenueItems(data.sobs, data.invoices)
    .filter(i => i.inPesos && i.date != null && i.date >= from && i.date <= to)
    .reduce((s, i) => s + i.amount, 0);
  const retainersDue = data.contracts
    .filter(c => !c.archived_at && isRetainer(c))
    .reduce((s, c) => s + unbilledMonths(c, data.sobs, false)
      .filter(m => m.billingDate >= from && m.billingDate <= to).length * (c.monthly_fee ?? 0), 0);
  const committed = billed + retainersDue;
  const expected  = expectedFromWon(data);
  const target    = periodTarget(data.budgets, year, month);
  return {
    target,
    billed,
    retainersDue,
    committed,
    expected,
    gap: target == null ? null : Math.max(0, target - committed - expected),
    pct: target ? ((committed + expected) / target) * 100 : null,
  };
}
