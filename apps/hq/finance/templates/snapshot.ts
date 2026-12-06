// The founder's snapshot: ten numbers above the existing Finance cards, in the
// same kpi-board grid. Figures come from snapshotCalc.ts.
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import type { FinanceSnapshot } from '../snapshotCalc.ts';

function card(label: string, value: string, sub = '', color = ''): string {
  return `<div class="stat-card"><div class="stat-label">${label}</div>
    <div class="stat-value" style="font-size:20px${color ? `;color:${color}` : ''}">${value}</div>
    ${sub ? `<div class="stat-change">${sub}</div>` : ''}</div>`;
}

const money = (n: number) => formatCurrency(n);

export function snapshotHTML(s: FinanceSnapshot): string {
  const margin = s.grossMarginYTD == null ? 'No billing yet this year' : `${s.grossMarginYTD.toFixed(1)}% margin · this year`;
  const targetCard = s.target == null
    ? card('Monthly Target', 'Not set', 'Set it under Finance → Budget', 'var(--ink-3)')
    : card('Monthly Target', money(s.target), `${money(s.committed)} committed`);
  const gapCard = s.gap == null
    ? card('Gap to Target', '—', 'No target set', 'var(--ink-3)')
    : card('Gap to Target', money(s.gap), s.gap > 0 ? 'Still to sell this month' : 'Target covered', s.gap > 0 ? 'var(--red)' : 'var(--green)');
  // Ten cards: five to a row on a laptop, so none is left alone on a last row.
  return `<div class="kpi-board" style="margin-bottom:20px;grid-template-columns:repeat(auto-fill, minmax(150px, 1fr))">
    <div class="kpi-group-label">Snapshot<span class="kpi-group-source">Billed ≠ collected ≠ contracted — each shown on its own</span></div>
    ${card('Cash Collected This Month', money(s.cashCollectedThisMonth), 'From clients · Cash Ledger', 'var(--green)')}
    ${card('Billed This Month', money(s.billedThisMonth), 'Statements sent')}
    ${card('Outstanding Receivables', money(s.outstanding), 'Owed to us today')}
    ${card('Overdue Receivables', money(s.overdue), `${s.overdueCount} overdue (7+ days late)`, s.overdue > 0 ? 'var(--red)' : '')}
    ${card('Recurring Revenue', `${money(s.monthlyRecurring)}/mo`, `${money(s.contractedRemaining)} contracted, not billed`)}
    ${card('Projected Collections', money(s.projected3), `Next 3 months · ${money(s.projected6)} over 6`)}
    ${card('Gross Profit', money(s.grossProfitYTD), margin, s.grossProfitYTD >= 0 ? 'var(--green)' : 'var(--red)')}
    ${card('Projected Cash (3 mo)', money(s.projectedCash3), `Now ${money(s.currentCash)} · expenses ${money(s.projectedExpenses3)}`, s.projectedCash3 >= 0 ? '' : 'var(--red)')}
    ${targetCard}
    ${gapCard}
  </div>`;
}
