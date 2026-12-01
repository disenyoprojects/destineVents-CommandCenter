// The business P&L as rows × columns (one column per month, plus year to
// date), shared by the Reports screen and its CSV / Excel / print exports so
// they can never disagree. Pure string and data builders.
import { escapeHtml } from '@shared/utils/helpers.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import type { PLLine, PLStatement } from '../businessPL.ts';

export interface PLColumn {
  label: string;
  pl: PLStatement;
}

export type PLRowKind = 'section' | 'line' | 'subtotal' | 'result' | 'percent' | 'note';

export interface PLRow {
  kind: PLRowKind;
  label: string;
  values: (number | null)[];   // one per column; empty for a section heading
}

// Lines appear under their section in every column, even where a month has
// none of them. Labels are gathered from every column, so a line that nets to
// zero for the year still shows the months it moved in.
function lineRows(columns: PLColumn[], pick: (pl: PLStatement) => PLLine[]): PLRow[] {
  const labels = [...new Set(columns.flatMap(c => pick(c.pl).map(l => l.label)))];
  return labels.map(label => ({
    kind: 'line' as const,
    label,
    values: columns.map(c => pick(c.pl).find(l => l.label === label)?.amount ?? 0),
  }));
}

// With a category filter only that category's lines are meaningful: revenue,
// profit and margin would compare the whole of revenue with one cost.
function categoryRows(columns: PLColumn[], category: string): PLRow[] {
  const all = (pl: PLStatement) => [...pl.directCosts, ...pl.operatingExpenses, ...pl.otherIncome, ...pl.otherExpenses];
  const lines = lineRows(columns, all);
  return [
    { kind: 'section', label: `${category} only`, values: [] },
    ...lines,
    { kind: 'subtotal', label: `Total ${category}`, values: columns.map((_, i) => lines.reduce((s, r) => s + (r.values[i] ?? 0), 0)) },
  ];
}

export function plRows(columns: PLColumn[], category: string | null = null): PLRow[] {
  if (category) return categoryRows(columns, category);
  const v = (f: (pl: PLStatement) => number | null) => columns.map(c => f(c.pl));
  return [
    { kind: 'section', label: 'Revenue (billed, VAT-inclusive)', values: [] },
    ...lineRows(columns, pl => pl.revenue),
    { kind: 'subtotal', label: 'Total revenue', values: v(pl => pl.totalRevenue) },
    { kind: 'section', label: 'Direct project costs', values: [] },
    ...lineRows(columns, pl => pl.directCosts),
    { kind: 'subtotal', label: 'Total direct costs', values: v(pl => pl.totalDirectCosts) },
    { kind: 'result', label: 'Gross profit', values: v(pl => pl.grossProfit) },
    { kind: 'percent', label: 'Gross margin', values: v(pl => pl.grossMarginPct) },
    { kind: 'section', label: 'Operating expenses', values: [] },
    ...lineRows(columns, pl => pl.operatingExpenses),
    { kind: 'subtotal', label: 'Total operating expenses', values: v(pl => pl.totalOperatingExpenses) },
    { kind: 'result', label: 'Net operating profit', values: v(pl => pl.netOperatingProfit) },
    { kind: 'section', label: 'Other income and expenses', values: [] },
    ...lineRows(columns, pl => pl.otherIncome),
    ...lineRows(columns, pl => pl.otherExpenses).map(r => ({ ...r, values: r.values.map(x => (x == null ? x : -x)) })),
    { kind: 'result', label: 'Net profit', values: v(pl => pl.netProfit) },
    { kind: 'note', label: 'Cash collected from clients (not part of the P&L)', values: v(pl => pl.cashCollected) },
  ];
}

// For CSV / Excel / print: a header row, then one row per P&L row.
export function plExportRows(columns: PLColumn[], category: string | null = null): (string | number)[][] {
  const header = ['', ...columns.map(c => c.label)];
  const rows = plRows(columns, category).map(r => {
    if (r.kind === 'section') return [r.label.toUpperCase()];
    const values = r.values.map(x => {
      if (x == null) return '';
      return r.kind === 'percent' ? `${x.toFixed(1)}%` : x;
    });
    return [r.label, ...values];
  });
  return [header, ...rows];
}

function cell(row: PLRow, x: number | null): string {
  if (x == null) return '<td class="amount-cell" style="color:var(--ink-3)">—</td>';
  if (row.kind === 'percent') return `<td class="amount-cell" style="color:var(--ink-2)">${x.toFixed(1)}%</td>`;
  const bold = row.kind === 'result' || row.kind === 'subtotal';
  const color = row.kind === 'result' ? (x >= 0 ? 'var(--green)' : 'var(--red)') : row.kind === 'note' ? 'var(--ink-3)' : 'var(--ink)';
  return `<td class="amount-cell" style="color:${color}${bold ? ';font-weight:700' : ''}">${x === 0 && row.kind === 'line' ? '—' : formatCurrency(x)}</td>`;
}

export function plTableHTML(columns: PLColumn[], category: string | null = null): string {
  const head = `<tr><th style="min-width:200px"></th>${columns.map((c, i) =>
    `<th style="text-align:right;white-space:nowrap${i === columns.length - 1 ? ';background:var(--linen-2)' : ''}">${escapeHtml(c.label)}</th>`).join('')}</tr>`;
  const body = plRows(columns, category).map(r => {
    if (r.kind === 'section') {
      return `<tr><td colspan="${columns.length + 1}" style="font-weight:700;color:var(--ink);padding-top:12px;font-size:11px;letter-spacing:.06em;text-transform:uppercase">${escapeHtml(r.label)}</td></tr>`;
    }
    const indent = r.kind === 'line' ? 'padding-left:22px;' : '';
    const weight = r.kind === 'result' || r.kind === 'subtotal' ? 'font-weight:700;' : '';
    const border = r.kind === 'result' ? 'border-top:2px solid var(--ink-4);' : '';
    const italic = r.kind === 'note' ? 'font-style:italic;color:var(--ink-3);' : '';
    return `<tr style="${border}"><td style="${indent}${weight}${italic}">${escapeHtml(r.label)}</td>${r.values.map(x => cell(r, x)).join('')}</tr>`;
  }).join('');
  return `<div style="border:1px solid var(--ink-4);overflow-x:auto">
    <table class="ledger-table"><thead>${head}</thead><tbody>${body}</tbody></table>
  </div>`;
}
