// Markup for the Retainers panel on Receivables → Collections: each monthly
// contract with month X of Y, billed, collected, what is left and the next
// bill. The numbers all come from recurringCalc.ts.
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { formatDateShort } from '@shared/utils/dateUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { retainerMonthLabel, type RetainerStatus, type RetainersSummary } from '../recurringCalc.ts';

function nextBillHTML(r: RetainerStatus): string {
  if (!r.nextToBill) {
    return `<span style="color:var(--ink-3)">${r.live ? 'All months billed' : 'Contract not active'}</span>`;
  }
  const late = r.missedMonths > 0
    ? `<div style="font-size:10.5px;color:var(--red)">${r.missedMonths} month${r.missedMonths !== 1 ? 's' : ''} not billed yet</div>`
    : '';
  const color = r.missedMonths > 0 ? 'var(--red)' : r.needsBilling ? 'var(--amber)' : 'var(--ink-2)';
  return `<div style="color:${color}">${formatDateShort(r.nextToBill.billingDate)}</div>
    <div style="font-size:10.5px;color:var(--ink-3)">${retainerMonthLabel(r.nextToBill.month)}</div>${late}`;
}

export function retainerRowHTML(r: RetainerStatus): string {
  const c = r.contract;
  const button = r.nextToBill
    ? `<button class="btn ${r.needsBilling ? 'btn-primary' : 'btn-ghost'}" style="padding:3px 8px;font-size:11px;white-space:nowrap"
        onclick="openSOBForRetainer(${c.id})">Create ${escapeHtml(retainerMonthLabel(r.nextToBill.month).split(' ')[0])} SOB</button>`
    : '';
  return `<tr>
    <td><div style="font-weight:500;color:var(--ink)">${escapeHtml(c.client)}</div>
      <div style="font-size:11px;color:var(--ink-3)">${escapeHtml(c.title)} · ${escapeHtml(c.con_number)}</div></td>
    <td class="amount-cell">${formatCurrency(r.monthlyFee)}</td>
    <td style="white-space:nowrap">Month ${r.monthNumber} of ${r.term}</td>
    <td class="amount-cell">${formatCurrency(r.totalValue)}</td>
    <td class="amount-cell">${formatCurrency(r.billedToDate)}</td>
    <td class="amount-cell" style="color:var(--green)">${formatCurrency(r.collectedToDate)}</td>
    <td class="amount-cell" style="color:var(--ink-3)">${formatCurrency(r.remainingValue)}</td>
    <td style="font-size:12px">${nextBillHTML(r)}</td>
    <td>${button}</td>
  </tr>`;
}

// Empty when there are no retainers, so Collections looks as it did before.
export function retainersPanelHTML(rows: RetainerStatus[], summary: RetainersSummary): string {
  if (!rows.length) return '';
  const toBill = summary.toBill
    ? ` · <strong style="color:var(--amber)">${summary.toBill} to bill now</strong>`
    : '';
  return `<div style="margin-bottom:16px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;flex-wrap:wrap;gap:6px">
      <div style="font-size:12px;font-weight:600;color:var(--ink)">Monthly retainers</div>
      <div style="font-size:11px;color:var(--ink-3)">
        ${summary.active} active · ${formatCurrency(summary.monthlyRecurring)} a month ·
        ${formatCurrency(summary.remainingValue)} contracted, not billed yet${toBill}
      </div>
    </div>
    <div style="border:1px solid var(--ink-4);overflow-x:auto">
      <table class="ledger-table">
        <thead><tr><th>Client / Contract</th><th>Monthly fee</th><th>Progress</th><th>Contract value</th>
          <th>Billed</th><th>Collected</th><th>Left to bill</th><th>Next bill</th><th></th></tr></thead>
        <tbody>${rows.map(retainerRowHTML).join('')}</tbody>
      </table>
    </div>
    <div style="font-size:10.5px;color:var(--ink-3);margin-top:4px">
      Months not billed yet are contracted only — they are not counted as revenue or cash until their statement is sent and paid.
    </div>
  </div>`;
}
