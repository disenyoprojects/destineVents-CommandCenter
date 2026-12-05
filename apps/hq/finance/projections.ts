import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { _ledger, _accounts, _sobs, _invoices, _bills, _contracts } from '@hq/core/state.ts';
import { projectionMetrics } from './ledgerCalc.ts';
import { forecast, type ForecastPeriod } from './forecastCalc.ts';

function pct(value: number | null): string {
  if (value === null) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function runway(months: number | null): string {
  if (months === null) return '∞';
  return `${months.toFixed(1)} mo`;
}

function metricCard(label: string, value: string, color = ''): string {
  return `<div class="stat-card">
    <div class="stat-label">${label}</div>
    <div class="stat-value" style="font-size:20px${color ? `;color:${color}` : ''}">${value}</div>
  </div>`;
}

// One column per window; rows keep billed, contracted, owed and cash apart.
function forecastTableHTML(periods: ForecastPeriod[]): string {
  const row = (label: string, pick: (p: ForecastPeriod) => number, style = '', hint = '') => `<tr>
    <td style="${style}">${label}${hint ? `<div style="font-size:10.5px;color:var(--ink-3);font-weight:400">${hint}</div>` : ''}</td>
    ${periods.map(p => `<td class="amount-cell" style="${style}">${formatCurrency(pick(p))}</td>`).join('')}
  </tr>`;
  return `<div style="border:1px solid var(--ink-4);overflow-x:auto;margin-bottom:6px">
    <table class="ledger-table">
      <thead><tr><th></th>${periods.map(p => `<th style="text-align:right">${p.label}</th>`).join('')}</tr></thead>
      <tbody>
        ${row('Cash now', p => p.currentCash, 'font-weight:600')}
        ${row('Owed to us today', p => p.receivables, '', 'Open statements and invoices')}
        ${row('Contracted, not billed yet', p => p.contracted, '', 'Retainer months billed in this window')}
        ${row('+ Expected collections', p => p.expectedCollections, 'color:var(--green)', 'Amounts owed falling due, plus retainer fees falling due')}
        ${row('− Projected expenses', p => p.projectedExpenses, 'color:var(--red)', 'Past monthly average plus unpaid bills due')}
        ${row('= Projected cash', p => p.projectedCash, 'font-weight:700;border-top:2px solid var(--ink-4)')}
      </tbody>
    </table>
  </div>
  <div style="font-size:10.5px;color:var(--ink-3);margin-bottom:20px">
    Contracted money is not cash until it is billed and paid. Expenses lean high: a bill already entered may also be part of the past average.
  </div>`;
}

export function renderProjections(): void {
  const container = document.getElementById('ftab-projections');
  if (!container) return;

  const m = projectionMetrics(_ledger, _accounts, localISODate());
  const burnColor = m.monthlyBurnRate > 0 ? 'var(--red)' : 'var(--green)';
  const profitColor = m.avgNetProfit >= 0 ? 'var(--green)' : 'var(--red)';

  const emptyNote = m.monthsObserved === 0
    ? `<div class="empty-state" style="margin-bottom:16px">No ledger history yet — projections appear once you record cash entries.</div>`
    : '';

  const forecastRows = m.periods.map(p => `<tr>
    <td style="font-weight:500;color:var(--ink)">${p.label}</td>
    <td class="amount-cell" style="color:var(--green)">${formatCurrency(p.projectedRevenue)}</td>
    <td class="amount-cell" style="color:var(--red)">${formatCurrency(p.projectedExpenses)}</td>
    <td class="amount-cell" style="font-weight:600">${formatCurrency(p.projectedCash)}</td>
  </tr>`).join('');

  const periods = forecast({
    sobs: _sobs, invoices: _invoices, bills: _bills, contracts: _contracts,
    ledger: _ledger, accounts: _accounts, paymentTermDays: APP_SETTINGS.finance.paymentTermDays,
  }, localISODate());

  container.innerHTML = `
    <div class="card-title" style="margin-bottom:4px">Forecast from bills, retainers and receivables</div>
    <div style="font-size:11px;color:var(--ink-3);margin-bottom:10px">What is billed, contracted and owed today, and when it should come in.</div>
    ${forecastTableHTML(periods)}
    <div class="card-title" style="margin-bottom:4px">Past averages (reference)</div>
    <div style="font-size:11px;color:var(--ink-3);margin-bottom:12px">Auto-generated from Cash Ledger history — read only. Based on ${m.monthsObserved} month${m.monthsObserved === 1 ? '' : 's'} of data.</div>
    ${emptyNote}
    <div class="finance-stat-grid" style="margin-bottom:16px">
      ${metricCard('Current Cash', formatCurrency(m.currentCash), 'var(--green)')}
      ${metricCard('Avg Monthly Revenue', formatCurrency(m.avgMonthlyRevenue))}
      ${metricCard('Avg Monthly Expenses', formatCurrency(m.avgMonthlyExpenses))}
      ${metricCard('Avg Net Profit', formatCurrency(m.avgNetProfit), profitColor)}
      ${metricCard('Monthly Burn Rate', formatCurrency(m.monthlyBurnRate), burnColor)}
      ${metricCard('Cash Runway', runway(m.cashRunwayMonths))}
      ${metricCard('Revenue Growth', pct(m.revenueGrowthPct))}
      ${metricCard('Expense Growth', pct(m.expenseGrowthPct))}
    </div>
    <div class="card-title" style="margin-bottom:8px">If every month were average</div>
    <div style="border:1px solid var(--ink-4);overflow-x:auto">
      <table class="ledger-table">
        <thead><tr>
          <th>Period</th><th>Projected Revenue</th><th>Projected Expenses</th><th>Projected Cash Balance</th>
        </tr></thead>
        <tbody>${forecastRows}</tbody>
      </table>
    </div>`;
}
