import { describe, it, expect } from 'vitest';
import type { Invoice, Payment } from '@shared/types.ts';
import { paymentsToReviewHTML } from './collections.ts';

const payment = (over: Partial<Payment> = {}) => ({
  id: 'p1', external_id: 'link_1', checkout_url: null, amount: 1, currency: 'PHP',
  status: 'amount_mismatch', type: 'invoice', reference_id: '7', metadata: null,
  created_at: '2026-11-27T01:00:00Z', updated_at: '2026-11-27T01:00:00Z', ...over,
} as Payment);
const invoice = { id: 7, or_num: 'OR-2026-012', client: '<b>Acme</b>', amount: 10000 } as unknown as Invoice;

describe('paymentsToReviewHTML', () => {
  it('shows nothing when no online payment needs review', () => {
    expect(paymentsToReviewHTML([], [invoice])).toBe('');
  });

  it('names the invoice, the amount received and why it was not applied', () => {
    const html = paymentsToReviewHTML([payment()], [invoice]);
    expect(html).toContain('1 online payment needs review');
    expect(html).toContain('OR-2026-012');
    expect(html).toContain('amount did not match');
  });

  it('says when the invoice was cancelled instead', () => {
    expect(paymentsToReviewHTML([payment({ status: 'needs_review' })], [invoice])).toContain('cancelled or archived');
  });

  it('shows client names as text, never as markup', () => {
    expect(paymentsToReviewHTML([payment()], [invoice])).not.toContain('<b>Acme</b>');
  });
});
