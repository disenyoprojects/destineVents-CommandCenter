import { describe, it, expect } from 'vitest';
import createLink from './create-link.ts';
import createCheckout from './create-checkout.ts';

const { invoiceProblem } = createLink as unknown as {
  invoiceProblem: (invoice: unknown) => { status: number; error: string } | null;
};
const { checkoutProblem, siteOrigin } = createCheckout as unknown as {
  checkoutProblem: (registration: unknown, event: unknown) => { status: number; error: string } | null;
  siteOrigin: (req: unknown) => string;
};

describe('invoiceProblem — which invoices can get a payment link', () => {
  it('allows an open invoice with an amount', () => {
    expect(invoiceProblem({ id: 1, amount: 5000, status: 'Issued', archived_at: null })).toBeNull();
  });
  it('refuses a missing, archived, paid, cancelled or zero invoice', () => {
    expect(invoiceProblem(null)?.status).toBe(404);
    expect(invoiceProblem({ amount: 5000, status: 'Issued', archived_at: '2026-11-01' })?.status).toBe(409);
    expect(invoiceProblem({ amount: 5000, status: 'Paid' })?.status).toBe(409);
    expect(invoiceProblem({ amount: 5000, status: 'Cancelled' })?.status).toBe(409);
    expect(invoiceProblem({ amount: 0, status: 'Issued' })?.status).toBe(409);
  });
});

describe('checkoutProblem — which registrations can be paid', () => {
  it('allows an unpaid registration for a paid event', () => {
    expect(checkoutProblem({ id: 1, payment_status: 'pending' }, { id: 9, price: 500 })).toBeNull();
  });
  it('refuses a missing or already-paid registration, a missing event, or a free event', () => {
    expect(checkoutProblem(null, { price: 500 })?.status).toBe(404);
    expect(checkoutProblem({ payment_status: 'paid' }, { price: 500 })?.status).toBe(409);
    expect(checkoutProblem({ payment_status: 'pending' }, null)?.status).toBe(404);
    expect(checkoutProblem({ payment_status: 'pending' }, { price: 0 })?.status).toBe(409);
  });
});

describe('siteOrigin — return pages always point at this site', () => {
  it('builds the origin from the forwarded protocol and host', () => {
    expect(siteOrigin({ headers: { 'x-forwarded-proto': 'https', host: 'hq.example.com' } })).toBe('https://hq.example.com');
  });
  it('defaults to https', () => {
    expect(siteOrigin({ headers: { host: 'hq.example.com' } })).toBe('https://hq.example.com');
  });
});
