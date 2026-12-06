// Markup for the founder view, in the Audit 2 layout. Every box says its basis
// (cash or billed) and every figure links to the screen it comes from.
// Pure string builders; the numbers come from founderCalc.ts.
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { FOUNDER_PERIODS, type FounderPeriod, type FounderView } from './founderCalc.ts';
import type { TeamDelivery } from './teamCalc.ts';
import { projectStatusLabel } from '@shared/projects/projectStatus.ts';

// Where each figure comes from: page / tab / sub-tab, opened by goToSource().
export const SOURCES = {
  ledger:      'finance/ledger',
  collections: 'finance/receivables/collections',
  payables:    'finance/payables',
  payroll:     'finance/payroll',
  reports:     'finance/analysis/reports',
  projections: 'finance/analysis/projections',
  budget:      'finance/budget',
  users:       'users',
} as const;

const link = (source: string, inner: string) =>
  `<a href="javascript:void(0)" onclick="goToSource('${source}')" style="color:inherit;text-decoration:none">${inner}</a>`;

const money = (n: number) => formatCurrency(n);
const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(0)}%`);

function box(title: string, basis: string, body: string, wide = false): string {
  return `<div class="card" style="padding:14px 16px${wide ? ';grid-column:1/-1' : ''}">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:10px;flex-wrap:wrap">
      <div class="card-title" style="margin:0">${title}</div>
      <span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink-3)">${basis}</span>
    </div>${body}</div>`;
}

function figure(label: string, value: string, source: string, color = '', sub = ''): string {
  return link(source, `<div style="min-width:120px">
    <div class="stat-label">${label}</div>
    <div style="font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:700${color ? `;color:${color}` : ''}">${value}</div>
    ${sub ? `<div style="font-size:10.5px;color:var(--ink-3)">${sub}</div>` : ''}
  </div>`);
}

function line(label: string, value: string, source: string, strong = false): string {
  return link(source, `<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:3px 0${strong ? ';font-weight:700' : ''}">
    <span>${label}</span><span>${value}</span></div>`);
}

function headlineHTML(v: FounderView): string {
  const h = v.headline;
  const runway = h.runwayMonths == null ? 'Not burning' : `${h.runwayMonths.toFixed(1)} months`;
  return box('Headline', `${escapeHtml(v.periodLabel)} · cash and billed, labelled`, `
    <div style="display:flex;gap:18px;flex-wrap:wrap">
      ${figure('Cash on hand', money(h.cash), SOURCES.ledger, 'var(--green)', 'Cash · now')}
      ${figure('Collected', money(h.collected), SOURCES.ledger, '', 'Cash · client money in')}
      ${figure('Billed', money(h.billed), SOURCES.reports, '', 'Billed · statements sent')}
      ${figure('Net operating profit', money(h.netOperatingProfit), SOURCES.reports,
        h.netOperatingProfit >= 0 ? 'var(--green)' : 'var(--red)', 'Billed basis')}
      ${figure('Cash runway', runway, SOURCES.projections, '', 'Last 3 full months')}
    </div>`, true);
}

function actionsHTML(v: FounderView): string {
  const a = v.actions;
  const items = [
    a.chaseToday.count ? line(`${a.chaseToday.count} client${a.chaseToday.count !== 1 ? 's' : ''} to chase today`, money(a.chaseToday.amount), SOURCES.collections) : '',
    a.overdue.count ? line(`${a.overdue.count} statement${a.overdue.count !== 1 ? 's' : ''} overdue 7+ days`, money(a.overdue.amount), SOURCES.collections) : '',
    a.expensesAwaitingApproval.count ? line(`${a.expensesAwaitingApproval.count} expense${a.expensesAwaitingApproval.count !== 1 ? 's' : ''} waiting approval`, money(a.expensesAwaitingApproval.amount), SOURCES.payables) : '',
    a.timesheetsPending ? `<div style="font-size:12px;padding:3px 0">${a.timesheetsPending} timesheet${a.timesheetsPending !== 1 ? 's' : ''} waiting approval <span style="color:var(--ink-3)">(Intern Center)</span></div>` : '',
    a.signupsPending ? line(`${a.signupsPending} new sign-up${a.signupsPending !== 1 ? 's' : ''} to approve`, '', SOURCES.users) : '',
    ...a.retainerBillsDue.map(r => line(`Retainer bill due: ${escapeHtml(r)}`, '', SOURCES.collections)),
  ].filter(Boolean);
  return box('Needs your attention', 'Today', items.length
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0 24px">${items.join('')}</div>`
    : '<div style="font-size:12px;color:var(--ink-3)">Nothing needs you today.</div>', true);
}

function owedHTML(v: FounderView): string {
  const o = v.owed;
  return box('Money owed to us', 'Billed, not yet collected', `
    ${line('Outstanding', money(o.outstanding), SOURCES.collections, true)}
    ${line(`Overdue (7+ days) · ${o.overdueClients} client${o.overdueClients !== 1 ? 's' : ''}`, money(o.overdue), SOURCES.collections)}
    ${o.top.length ? `<div style="font-size:10.5px;color:var(--ink-3);margin:8px 0 2px">Top ${o.top.length} by amount</div>
      ${o.top.map(t => line(escapeHtml(t.client), money(t.amount), SOURCES.collections)).join('')}` : ''}`);
}

function weOweHTML(v: FounderView): string {
  const w = v.weOwe;
  return box('What we owe', 'Unpaid', `
    ${line('Expenses not yet paid', money(w.expensesDue), SOURCES.payables)}
    ${line('Payroll &amp; contractors', money(w.payrollAndContractors), SOURCES.payroll)}
    ${line('Due in the next 30 days', money(w.next30), SOURCES.payables, true)}`);
}

function trendHTML(trend: FounderView['profit']['trend']): string {
  const max = Math.max(...trend.map(t => Math.abs(t.value)), 1);
  return `<div style="display:flex;gap:6px;align-items:flex-end;height:48px;margin-top:10px" aria-label="Net operating profit, last six months">
    ${trend.map(t => `<div style="flex:1;text-align:center" title="${escapeHtml(t.label)}: ${money(t.value)}">
      <div style="height:${Math.max(2, Math.round((Math.abs(t.value) / max) * 36))}px;background:${t.value >= 0 ? 'var(--green)' : 'var(--red)'};border-radius:2px"></div>
      <div style="font-size:9px;color:var(--ink-3)">${escapeHtml(t.label)}</div></div>`).join('')}
  </div>`;
}

function profitHTML(v: FounderView): string {
  const p = v.profit;
  return box('Profit', `P&amp;L · billed basis · ${escapeHtml(v.periodLabel)}`, `
    ${line('Revenue (billed)', money(p.revenue), SOURCES.reports)}
    ${line('− Direct project costs', money(p.directCosts), SOURCES.reports)}
    ${line(`= Gross profit · ${pct(p.grossMarginPct)} margin`, money(p.grossProfit), SOURCES.reports, true)}
    ${line('− Operating expenses', money(p.operatingExpenses), SOURCES.reports)}
    ${line(`= Net operating profit · ${pct(p.operatingMarginPct)} margin`, money(p.netOperatingProfit), SOURCES.reports, true)}
    ${trendHTML(p.trend)}
    <div style="font-size:10px;color:var(--ink-3)">Net operating profit, last six months</div>`);
}

function salesHTML(v: FounderView): string {
  const s = v.sales;
  if (s.target == null) {
    return box('Sales', escapeHtml(s.monthLabel), `
      ${line('Monthly target', 'Not set', SOURCES.budget)}
      ${line('Committed (billed + retainers due)', money(s.committed), SOURCES.budget)}
      ${line('Won, not yet billed', money(s.expected), SOURCES.budget)}
      ${line('Recurring monthly (MRR)', money(s.monthlyRecurring), SOURCES.collections)}`);
  }
  return box('Sales', escapeHtml(s.monthLabel), `
    ${line('Target', money(s.target), SOURCES.budget)}
    ${line(`Billed this month`, money(s.billed), SOURCES.budget)}
    ${line('+ Retainer fees due', money(s.retainersDue), SOURCES.budget)}
    ${line('+ Won, not yet billed', money(s.expected), SOURCES.budget)}
    ${line('Gap to target', money(s.gap ?? 0), SOURCES.budget, true)}
    ${line('Recurring monthly (MRR)', money(s.monthlyRecurring), SOURCES.collections)}`);
}

function projectsHTML(v: FounderView): string {
  const rows = v.projects.slice(0, 10);
  const body = rows.length
    ? rows.map(p => `<tr onclick="goToSource('${SOURCES.reports}')" style="cursor:pointer">
        <td style="font-weight:500">${escapeHtml(p.name)}</td>
        <td style="font-size:11px;color:var(--ink-3)">${escapeHtml(p.client)}</td>
        <td class="amount-cell">${money(p.billed)}</td>
        <td class="amount-cell" style="color:var(--red)">${money(p.directCosts)}</td>
        <td class="amount-cell">${pct(p.marginPct)}</td>
        <td class="amount-cell" style="color:var(--ink-3)">${money(p.collected)}</td>
        <td style="font-size:11px">${escapeHtml(projectStatusLabel(p.status))}</td>
      </tr>`).join('')
    : '<tr><td colspan="7"><div class="empty-state">No billing or project costs in this period</div></td></tr>';
  return box('Projects &amp; clients', `Billed basis · ${escapeHtml(v.periodLabel)}`, `
    <div style="overflow-x:auto"><table class="ledger-table">
      <thead><tr><th>Project</th><th>Client</th><th>Billed</th><th>Direct cost</th><th>Margin</th><th>Collected</th><th>Status</th></tr></thead>
      <tbody>${body}</tbody></table></div>
    ${v.projects.length > rows.length ? `<div style="font-size:11px;margin-top:6px">${link(SOURCES.reports, `All ${v.projects.length} projects →`)}</div>` : ''}`, true);
}

// Box ⑧ — from Intern Center tasks and timesheets. Null while loading or when
// the Intern Center data couldn't be read.
export function teamHTML(t: TeamDelivery | null, periodLabel: string): string {
  if (!t) {
    return box('Team delivery', escapeHtml(periodLabel),
      '<div style="font-size:12px;color:var(--ink-3)">Intern Center data could not be loaded.</div>', true);
  }
  const onTime = t.onTimePct == null ? '—' : `${t.onTimePct.toFixed(0)}%`;
  const note = t.estimatedCount
    ? `<div style="font-size:10.5px;color:var(--ink-3);margin-top:4px">${t.estimatedCount} completion date${t.estimatedCount !== 1 ? 's are' : ' is'} estimated from the task's last edit (finished before HQ recorded completion dates), so on-time may read lower than it was.</div>`
    : '';
  const rows = t.people.length
    ? t.people.map(p => `<tr><td>${escapeHtml(p.name)}</td><td class="amount-cell">${p.hours.toFixed(1)}</td>
        <td class="amount-cell">${p.tasksDone}</td>
        <td class="amount-cell" style="${p.overdue ? 'color:var(--red)' : ''}">${p.overdue}</td></tr>`).join('')
    : '<tr><td colspan="4"><div class="empty-state">No tasks or approved hours in this period</div></td></tr>';
  return box('Team delivery', `Intern Center · ${escapeHtml(periodLabel)}`, `
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:10px">
      ${figureStatic('Tasks done on time', onTime, 'Of tasks with a due date')}
      ${figureStatic('Tasks done', String(t.tasksDone))}
      ${figureStatic('Overdue tasks', String(t.overdueNow), 'Open, past due · now', t.overdueNow ? 'var(--red)' : '')}
      ${figureStatic('Hours logged', t.hours.toFixed(1), 'Approved timesheets')}
    </div>
    <div style="overflow-x:auto"><table class="ledger-table">
      <thead><tr><th>Person</th><th>Hours</th><th>Tasks done</th><th>Overdue</th></tr></thead>
      <tbody>${rows}</tbody></table></div>${note}`, true);
}

// Intern Center lives in its own portal, so these figures aren't links.
function figureStatic(label: string, value: string, sub = '', color = ''): string {
  return `<div style="min-width:120px">
    <div class="stat-label">${label}</div>
    <div style="font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:700${color ? `;color:${color}` : ''}">${value}</div>
    ${sub ? `<div style="font-size:10.5px;color:var(--ink-3)">${sub}</div>` : ''}
  </div>`;
}

export function founderPageHTML(v: FounderView, period: FounderPeriod, updatedAt: string, team: TeamDelivery | null = null): string {
  const periods = FOUNDER_PERIODS.map(p =>
    `<option value="${p.key}"${p.key === period ? ' selected' : ''}>${p.label}</option>`).join('');
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      <select class="form-input" id="founder-period" onchange="setFounderPeriod()" style="width:170px">${periods}</select>
      <span style="font-size:11px;color:var(--ink-3)">Updated ${escapeHtml(updatedAt)} · read-only — click a figure to open its screen</span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
      ${headlineHTML(v)}
      ${actionsHTML(v)}
      ${owedHTML(v)}
      ${weOweHTML(v)}
      ${profitHTML(v)}
      ${salesHTML(v)}
      ${projectsHTML(v)}
      ${teamHTML(team, v.periodLabel)}
    </div>`;
}
