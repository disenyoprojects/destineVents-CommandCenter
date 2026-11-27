import { sb } from '@shared/core/supabase';
import { handleServiceError } from '@shared/core/serviceError.ts';
import type { Payment } from '@shared/types';

// The server reads the price, description and return pages from the event
// itself; only which registration is being paid is sent from here.
export async function createEventCheckout(params: {
  registrationId: number;
}): Promise<{ checkoutUrl: string; paymentId: string } | null> {
  try {
    const res = await fetch('/api/payments/create-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId: params.registrationId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data as { checkoutUrl: string; paymentId: string };
  } catch (error) {
    handleServiceError('createEventCheckout', error as { message?: string });
    return null;
  }
}

// Signed-in admin or finance officer only. The server takes the amount from
// the invoice, so only which invoice is sent from here.
export async function createInvoicePaymentLink(params: {
  invoiceId: number;
}): Promise<{ paymentUrl: string; paymentId: string; amount: number } | null> {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Your session has expired. Please sign in again.');
    const res = await fetch('/api/payments/create-link', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ invoiceId: params.invoiceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data as { paymentUrl: string; paymentId: string; amount: number };
  } catch (error) {
    handleServiceError('createInvoicePaymentLink', error as { message?: string });
    return null;
  }
}

// Online payments a person has to look at: the amount didn't match what was
// owed, or the invoice was cancelled after the link went out (webhook.ts).
export async function fetchPaymentsToReview(): Promise<Payment[]> {
  const { data, error } = await sb
    .from('payments')
    .select('*')
    .in('status', ['amount_mismatch', 'needs_review'])
    .order('updated_at', { ascending: false });
  if (error) { handleServiceError('fetchPaymentsToReview', error); return []; }
  return (data ?? []) as Payment[];
}

export async function fetchPaymentById(id: string): Promise<Payment | null> {
  const { data, error } = await sb.from('payments').select('*').eq('id', id).single();
  if (error) { handleServiceError('fetchPaymentById', error); return null; }
  return data as Payment;
}
