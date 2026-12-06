import { describe, it, expect } from 'vitest';
import { projectPaymentsCell } from './projects.templates.ts';

describe('projectPaymentsCell — what the client has paid, in one line', () => {
  it('says when nothing is billed yet', () => {
    expect(projectPaymentsCell(undefined)).toContain('Not billed yet');
    expect(projectPaymentsCell({ billed: 0, collected: 0, receipts: 0 })).toContain('Not billed yet');
  });

  it('shows paid of billed with a progress bar and the receipt count', () => {
    const html = projectPaymentsCell({ billed: 20000, collected: 8000, receipts: 1 });
    expect(html).toContain('₱8,000');
    expect(html).toContain('of ₱20,000');
    expect(html).toContain('width:40%');
    expect(html).toContain('1 receipt<');
  });

  it('says paid in full, however many receipts it took', () => {
    const html = projectPaymentsCell({ billed: 20000, collected: 20000, receipts: 2 });
    expect(html).toContain('Paid in full');
    expect(html).toContain('2 receipts');
  });
});
