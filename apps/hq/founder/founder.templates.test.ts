import { describe, it, expect } from 'vitest';
import { founderPageHTML } from './founder.templates.ts';
import type { FounderView } from './founderCalc.ts';

const view: FounderView = {
  periodLabel: 'Dec 2026',
  headline: { cash: 46000, collected: 4000, billed: 40000, netOperatingProfit: 30000, runwayMonths: null },
  actions: {
    chaseToday: { count: 2, amount: 46000 }, overdue: { count: 1, amount: 6000 },
    expensesAwaitingApproval: { count: 0, amount: 0 }, timesheetsPending: 4, signupsPending: 0,
    retainerBillsDue: ['Ongkoleyt <Co> (December 2026)'],
  },
  owed: { outstanding: 46000, overdue: 6000, overdueClients: 1, top: [{ client: 'Acme', amount: 40000 }] },
  weOwe: { expensesDue: 14200, payrollAndContractors: 28000, next30: 26200 },
  profit: {
    revenue: 40000, directCosts: 8000, grossProfit: 32000, operatingExpenses: 2000, netOperatingProfit: 30000,
    grossMarginPct: 80, operatingMarginPct: 75, trend: [{ label: 'Dec', value: 30000 }],
  },
  sales: {
    target: 100000, billed: 40000, retainersDue: 1500, committed: 41500, expected: 0, gap: 58500, pct: 41.5,
    monthlyRecurring: 1500, monthLabel: 'Dec 2026',
  },
  projects: [{ projectId: 10, name: 'Website', client: 'Acme', status: 'Billing', billed: 40000, directCosts: 8000, marginPct: 80, collected: 0 }],
};

describe('founderPageHTML', () => {
  const html = founderPageHTML(view, 'this_month', '9:14 AM');

  it('labels every box with its basis', () => {
    expect(html).toContain('P&amp;L · billed basis');
    expect(html).toContain('Cash · client money in');
    expect(html).toContain('Billed, not yet collected');
  });

  it('links figures to their source screens', () => {
    expect(html).toContain("goToSource('finance/receivables/collections')");
    expect(html).toContain("goToSource('finance/analysis/reports')");
    expect(html).toContain("goToSource('finance/budget')");
  });

  it('shows the action centre, escaping names, and says when cash is not burning', () => {
    expect(html).toContain('2 clients to chase today');
    expect(html).toContain('Ongkoleyt &lt;Co&gt;');
    expect(html).toContain('Not burning');
    expect(html).not.toContain('waiting approval</span><span>₱0');
  });

  it('shows the sales gap with its breakdown', () => {
    expect(html).toContain('+ Retainer fees due');
    expect(html).toContain('Gap to target');
  });
});

describe('teamHTML', () => {
  it('shows on-time %, overdue and hours, and says when dates are estimated', async () => {
    const { teamHTML } = await import('./founder.templates.ts');
    const html = teamHTML({
      tasksDone: 3, onTimePct: 50, estimatedCount: 1, overdueNow: 1, hours: 10,
      people: [{ userId: 'b', name: 'Ben <Dev>', hours: 6, tasksDone: 1, overdue: 1 }],
    }, 'Dec 2026');
    expect(html).toContain('50%');
    expect(html).toContain('Ben &lt;Dev&gt;');
    expect(html).toContain('1 completion date is estimated from');
  });

  it('says so when the Intern Center data could not be read', async () => {
    const { teamHTML } = await import('./founder.templates.ts');
    expect(teamHTML(null, 'Dec 2026')).toContain('could not be loaded');
  });
});
