import { describe, it, expect } from 'vitest';
import type { PLStatement } from '../businessPL.ts';
import { plRows, plExportRows, plTableHTML } from './businessPL.ts';

const pl = (over: Partial<PLStatement> = {}): PLStatement => ({
  revenue: [], totalRevenue: 0, directCosts: [], totalDirectCosts: 0, grossProfit: 0, grossMarginPct: null,
  operatingExpenses: [], totalOperatingExpenses: 0, netOperatingProfit: 0,
  otherIncome: [], totalOtherIncome: 0, otherExpenses: [], totalOtherExpenses: 0, netProfit: 0, cashCollected: 0, notCounted: 0,
  ...over,
});

const jan = pl({ revenue: [{ label: 'Website', amount: 10000 }], totalRevenue: 10000, grossProfit: 10000, grossMarginPct: 100, netOperatingProfit: 10000, netProfit: 10000 });
const feb = pl({ operatingExpenses: [{ label: 'Software', amount: 1000 }], totalOperatingExpenses: 1000, netOperatingProfit: -1000, netProfit: -1000 });
const ytd = pl({
  revenue: [{ label: 'Website', amount: 10000 }], totalRevenue: 10000, grossProfit: 10000, grossMarginPct: 100,
  operatingExpenses: [{ label: 'Software', amount: 1000 }], totalOperatingExpenses: 1000, netOperatingProfit: 9000, netProfit: 9000,
});
const columns = [{ label: 'Jan', pl: jan }, { label: 'Feb', pl: feb }, { label: '2026 YTD', pl: ytd }];

describe('plRows', () => {
  it('lists every line in every month, with zero where a month has none', () => {
    const software = plRows(columns).find(r => r.label === 'Software');
    expect(software?.values).toEqual([0, 1000, 1000]);
  });

  it('runs top to bottom from revenue to net profit, with cash collected last and apart', () => {
    const labels = plRows(columns).filter(r => r.kind !== 'line').map(r => r.label);
    expect(labels).toEqual([
      'Revenue (billed, VAT-inclusive)', 'Total revenue', 'Direct project costs', 'Total direct costs', 'Gross profit', 'Gross margin',
      'Operating expenses', 'Total operating expenses', 'Net operating profit', 'Other income and expenses', 'Net profit',
      'Cash collected from clients (not part of the P&L)',
    ]);
  });
});

describe('plExportRows', () => {
  it('starts with the column headings and shows margins as percentages', () => {
    const rows = plExportRows(columns);
    expect(rows[0]).toEqual(['', 'Jan', 'Feb', '2026 YTD']);
    expect(rows.find(r => r[0] === 'Gross margin')).toEqual(['Gross margin', '100.0%', '', '100.0%']);
  });
});

describe('plTableHTML', () => {
  it('shows line labels as text, never as markup', () => {
    const html = plTableHTML([{ label: 'All time', pl: pl({ revenue: [{ label: '<b>X</b>', amount: 1 }], totalRevenue: 1 }) }]);
    expect(html).not.toContain('<b>X</b>');
  });
});

describe('plRows with a category filter', () => {
  it('shows only that category with its own total — no revenue or profit lines', () => {
    const rows = plRows(columns, 'Software');
    expect(rows.map(r => r.label)).toEqual(['Software only', 'Software', 'Total Software']);
    expect(rows[2].values).toEqual([0, 1000, 1000]);
  });
});
