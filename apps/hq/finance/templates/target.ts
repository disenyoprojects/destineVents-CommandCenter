// The sales target panel at the top of Finance → Budget: Target, Committed,
// Expected and Gap for the period picked. Numbers come from targetCalc.ts.
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import type { TargetProgress } from '../targetCalc.ts';
import { summaryCard } from './reports.ts';

export function targetPanelHTML(p: TargetProgress, scope: string, action: string): string {
  const head = `<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;flex-wrap:wrap;gap:6px">
      <div style="font-size:12px;font-weight:600;color:var(--ink)">Sales target · ${escapeHtml(scope)}</div>
      ${action}
    </div>`;
  if (p.target == null) {
    return `<div style="margin-bottom:20px">${head}
      <div style="font-size:12px;color:var(--ink-3)">No sales target set for this period.
        Committed so far: <strong>${formatCurrency(p.committed)}</strong> · expected from won quotations: <strong>${formatCurrency(p.expected)}</strong>.</div>
    </div>`;
  }
  const pct = p.pct == null ? '' : `${Math.round(p.pct)}% of target`;
  return `<div style="margin-bottom:20px">${head}
    <div class="finance-stat-grid">
      ${summaryCard('Target', p.target)}
      ${summaryCard('Committed', p.committed, {
        color: 'var(--green)',
        sub: `${pct}${p.retainersDue ? ` · incl. ${formatCurrency(p.retainersDue)} retainers due` : ''}`,
      })}
      ${summaryCard('Expected', p.expected, { color: 'var(--blue)', sub: 'Won quotations not billed yet' })}
      ${summaryCard('Gap to target', p.gap ?? 0, {
        color: p.gap ? 'var(--red)' : 'var(--green)',
        sub: !p.gap ? 'Target covered' : p.gapAfterExpected
          ? `${formatCurrency(p.gapAfterExpected)} even if all expected is billed`
          : 'Covered if expected work is billed',
      })}
    </div>
    <div style="font-size:10.5px;color:var(--ink-3);margin-top:4px">
      Committed = billed in this period + retainer months due and not billed yet. Gap = target − committed. Expected is all won work not billed yet, whenever it is billed.
    </div>
  </div>`;
}
