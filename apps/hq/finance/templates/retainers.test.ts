import { describe, it, expect } from 'vitest';
import type { Contract } from '@shared/types.ts';
import { retainerStatus, retainersSummary } from '../recurringCalc.ts';
import { retainersPanelHTML } from './retainers.ts';

const contract = (over: Partial<Contract> = {}) => ({
  id: 7, con_number: 'CON-7', client: 'Ongkoleyt <Co>', title: 'Retainer', project_id: null,
  start_date: '2026-09-01', status: 'Active', archived_at: null,
  billing_type: 'recurring', monthly_fee: 1500, billing_day: 5, term_months: 6, ...over,
} as unknown as Contract);

describe('retainersPanelHTML', () => {
  it('is empty when there are no retainers', () => {
    expect(retainersPanelHTML([], retainersSummary([]))).toBe('');
  });

  it('shows month X of Y, escapes the client and offers the next month\'s bill', () => {
    const rows = [retainerStatus(contract(), [], [], '2026-11-06')];
    const html = retainersPanelHTML(rows, retainersSummary(rows));
    expect(html).toContain('Month 3 of 6');
    expect(html).toContain('Ongkoleyt &lt;Co&gt;');
    expect(html).toContain('openSOBForRetainer(7)');
    expect(html).toContain('Create September SOB');
    expect(html).toContain('3 months not billed yet');
  });

  it('offers no button once the contract has ended', () => {
    const rows = [retainerStatus(contract({ status: 'Completed' }), [], [], '2026-11-06')];
    expect(retainersPanelHTML(rows, retainersSummary(rows))).not.toContain('openSOBForRetainer');
  });
});
