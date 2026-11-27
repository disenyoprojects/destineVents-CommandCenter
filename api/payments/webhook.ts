// PayMongo webhook handler — verifies signature and updates payment status.
// PAYMONGO_WEBHOOK_SECRET and SUPABASE_SERVICE_ROLE_KEY must be set in Vercel env vars.
// Disable body parser to get raw body for signature verification.
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!webhookSecret) return res.status(503).json({ error: 'Webhook not configured.' });
  if (!supabaseUrl || !serviceRoleKey) return res.status(503).json({ error: 'Database not configured.' });

  const rawBody = await getRawBody(req);
  const sigHeader = req.headers['paymongo-signature'] ?? '';

  // A live secret key means only live-mode signatures count: a test signature
  // must never be able to mark real invoices paid.
  const liveMode = String(process.env.PAYMONGO_SECRET_KEY || '').startsWith('sk_live_');
  if (!verifySignature(rawBody, sigHeader, webhookSecret, { liveMode })) {
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  const eventType = event?.data?.attributes?.type;
  const eventData = event?.data?.attributes?.data;

  const sb = createClient(supabaseUrl, serviceRoleKey);

  try {
    if (eventType === 'checkout_session.payment.paid') {
      await handleCheckoutPaid(sb, eventData);
    } else if (eventType === 'link.payment.paid') {
      await handleLinkPaid(sb, eventData);
    } else if (eventType === 'payment.failed') {
      await handlePaymentFailed(sb, eventData);
    }
  } catch (e) {
    return res.status(500).json({ error: `Handler error: ${e.message}` });
  }

  return res.status(200).json({ received: true });
};

module.exports.config = { api: { bodyParser: false } };

// Exported for tests. Vercel only reads the handler itself and `config`, so
// extra properties on the exported function are inert in production.
module.exports.linkPaymentDetails = linkPaymentDetails;
module.exports.postInvoiceToLedger = postInvoiceToLedger;
module.exports.handleLinkPaid = handleLinkPaid;
module.exports.handleCheckoutPaid = handleCheckoutPaid;
module.exports.verifySignature = verifySignature;
module.exports.paidCentavos = paidCentavos;

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

// How old a webhook may be. PayMongo signs the delivery time into the header,
// so a much older delivery is a replay of a captured request.
// PayMongo may resend a failed delivery with its original timestamp, so the
// window is generous; every handler is safe to run twice.
const SIGNATURE_TOLERANCE_SECONDS = 3600;

// Format: t=TIMESTAMP,te=TEST_SIG,li=LIVE_SIG. Checks the signature for the
// mode this deployment runs in, that the delivery is recent, and compares in
// constant time so the signature cannot be guessed byte by byte.
function verifySignature(rawBody, sigHeader, secret, { liveMode = false, now = Date.now() } = {}) {
  const parts = Object.fromEntries(
    String(sigHeader).split(',').map(part => {
      const at = part.indexOf('=');
      return at === -1 ? [part, ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    })
  );
  const timestamp = Number(parts['t']);
  const expected  = liveMode ? parts['li'] : parts['te'];

  if (!Number.isFinite(timestamp) || !expected) return false;
  if (Math.abs(now / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;

  const computed = crypto
    .createHmac('sha256', secret)
    .update(`${parts['t']}.${rawBody}`)
    .digest('hex');

  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

// What the client actually paid, in centavos, from the payment PayMongo
// attaches to a link or checkout session. Null when the payload doesn't say.
function paidCentavos(data) {
  const payments = data?.attributes?.payments;
  const first = Array.isArray(payments) ? payments[0] : null;
  const amount = first?.data?.attributes?.amount ?? first?.attributes?.amount;
  return Number.isFinite(Number(amount)) && amount !== null && amount !== undefined ? Number(amount) : null;
}

const toCentavos = pesos => Math.round(Number(pesos) * 100);

// Today's date in Manila. toISOString() is UTC, which before 8 AM is still
// yesterday — and would date the payment, and the ledger row, a day early.
function manilaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}

// A ticket counts as paid only when the amount matches the event's price —
// checkout links created before the price was fixed on the server could carry
// any amount. A mismatch is kept on the payment record for someone to review.
async function handleCheckoutPaid(sb, sessionData) {
  const externalId = sessionData?.id;
  if (!externalId) return;

  const { data: payment } = await sb
    .from('payments')
    .select('id, reference_id, amount, metadata')
    .eq('external_id', externalId)
    .eq('type', 'event_ticket')
    .single();
  if (!payment?.reference_id) return;

  const { data: registration } = await sb
    .from('event_registrations')
    .select('id, event_id')
    .eq('id', payment.reference_id)
    .single();
  const { data: event } = registration
    ? await sb.from('events').select('id, price').eq('id', registration.event_id).single()
    : { data: null };

  const lineItems = sessionData?.attributes?.line_items;
  const requested = Array.isArray(lineItems)
    ? lineItems.reduce((s, li) => s + Number(li?.amount ?? 0) * Number(li?.quantity ?? 1), 0)
    : null;
  const paid = paidCentavos(sessionData) ?? requested;
  // Sessions created since the server sets the price record it on the
  // payment, so a later price change doesn't reject a correct payment. Older
  // sessions could carry any amount and are checked against the event price.
  const expected = payment.metadata?.server_priced ? toCentavos(payment.amount) : event && toCentavos(event.price);
  const matches = expected !== null && expected !== undefined && paid === expected;

  await sb
    .from('payments')
    .update({ status: matches ? 'paid' : 'amount_mismatch', updated_at: new Date().toISOString() })
    .eq('id', payment.id);

  if (matches) {
    await sb
      .from('event_registrations')
      .update({ payment_status: 'paid' })
      .eq('id', payment.reference_id);
  }
}

// PayMongo reports how the client actually paid (gcash, card, grab_pay …) on the
// payment record attached to the link. Fall back to a generic label rather than
// leaving the Official Receipt blank.
function linkPaymentDetails(linkData) {
  const payments = linkData?.attributes?.payments;
  const first = Array.isArray(payments) ? payments[0] : null;
  const attrs = first?.data?.attributes ?? first?.attributes ?? {};
  const sourceType = attrs?.source?.type ?? null;
  const method = sourceType
    ? `PayMongo (${String(sourceType).replace(/_/g, ' ')})`
    : 'PayMongo';
  return { method, reference: first?.data?.id ?? first?.id ?? linkData?.id ?? null };
}

// An invoice is marked paid only when what the client paid equals the
// invoice amount. Links made before the amount was fixed on the server could
// carry any amount, so a ₱1 payment must not settle a ₱10,000 invoice; the
// mismatch is kept on the payment record for someone to review.
async function handleLinkPaid(sb, linkData) {
  const externalId = linkData?.id;
  if (!externalId) return;

  const { data: payment } = await sb
    .from('payments')
    .select('id, reference_id, amount')
    .eq('external_id', externalId)
    .eq('type', 'invoice')
    .single();

  if (!payment?.reference_id) return;

  const invoiceId = Number(payment.reference_id);
  const { data: current } = await sb
    .from('invoices')
    .select('id, amount, status, archived_at')
    .eq('id', invoiceId)
    .single();
  if (!current) return;

  const setPaymentStatus = status => sb
    .from('payments')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', payment.id);

  const paid = paidCentavos(linkData) ?? Number(linkData?.attributes?.amount);
  if (paid !== toCentavos(current.amount)) { await setPaymentStatus('amount_mismatch'); return; }

  // Money arrived for an invoice that was cancelled or archived after the link
  // went out: the status rules won't let it become Paid, so someone decides.
  if (current.status === 'Cancelled' || current.archived_at) { await setPaymentStatus('needs_review'); return; }

  await setPaymentStatus('paid');

  if (current.status !== 'Paid') {
    // The status rules only allow Paid after Issued, so a draft is issued first.
    if (current.status === 'Draft') {
      const { error } = await sb.from('invoices').update({ status: 'Issued' }).eq('id', invoiceId);
      if (error) throw new Error(`Could not issue invoice ${invoiceId}: ${error.message}`);
    }

    const { method, reference } = linkPaymentDetails(linkData);

    // Marking the invoice Paid is not enough on its own: without the payment
    // details the Official Receipt prints blank rows, and without a Cash Ledger
    // row the whole Finance dashboard behaves as if the money never arrived.
    const { error } = await sb
      .from('invoices')
      .update({
        status:            'Paid',
        payment_date:      manilaToday(),
        payment_method:    method,
        payment_reference: reference,
        received_by:       'PayMongo (online payment)',
      })
      .eq('id', invoiceId);
    if (error) throw new Error(`Could not mark invoice ${invoiceId} paid: ${error.message}`);
  }

  // Always attempted, even when the invoice was already Paid: a retried
  // delivery must still post the ledger row a failed first attempt left
  // behind. postInvoiceToLedger skips a row that already exists.
  const { data: invoice } = await sb.from('invoices').select('*').eq('id', invoiceId).single();
  if (invoice?.status === 'Paid') await postInvoiceToLedger(sb, invoice);
}

// Server-side mirror of syncInvoiceToLedger (apps/hq/finance/ar/ar.ts). The
// browser helper cannot be reused here — it runs on the anon-key client and
// reads window state — so the field values below are kept deliberately identical
// to it. That way, if someone later edits this invoice in the app, the
// client-side sync computes the same row and leaves it alone instead of
// rewriting it.
async function postInvoiceToLedger(sb, invoice) {
  // Idempotent: PayMongo retries webhooks, and a retry must not double-count.
  const { data: existing } = await sb
    .from('cash_ledger')
    .select('id')
    .eq('source_type', 'invoice')
    .eq('source_id', invoice.id);

  if (existing && existing.length > 0) return;

  const { data: accounts, error: acctError } = await sb
    .from('financial_accounts')
    .select('*')
    .order('created_at', { ascending: true });

  if (acctError) throw new Error(`Could not read financial accounts: ${acctError.message}`);

  const account = (accounts ?? []).find(a => a.is_default && a.is_active)
    ?? (accounts ?? []).find(a => a.is_default)
    ?? (accounts ?? []).find(a => a.is_active)
    ?? null;

  if (!account) {
    // Nothing to post into. Retrying will not fix this — someone has to add an
    // account under Finance → Settings — so let the webhook succeed rather than
    // have PayMongo retry until it gives up. Re-saving the invoice in the app
    // posts it once an account exists.
    console.error(
      `Invoice ${invoice.id} paid online but NOT posted to the Cash Ledger: ` +
      'no financial account exists. Add one under Finance → Settings, then ' +
      'reopen and save the invoice.',
    );
    return;
  }

  const { error } = await sb.from('cash_ledger').insert({
    reference_no:   invoice.or_num ?? null,
    txn_date:       invoice.payment_date ?? invoice.date ?? null,
    description:    `Client payment — ${invoice.client ?? 'Invoice'}${invoice.or_num ? ` (${invoice.or_num})` : ''}`,
    project_id:     invoice.project_id ?? null,
    category:       'Client Payment',
    module_source:  'AR',
    payment_method: invoice.payment_method ?? null,
    account_id:     account.id,
    cash_in:        invoice.amount,
    cash_out:       0,
    created_by:     invoice.received_by ?? null,
    source_type:    'invoice',
    source_id:      invoice.id,
  });

  // Throwing here returns a 500 so PayMongo retries — safe, because the
  // existence check above makes a second attempt a no-op.
  if (error) throw new Error(`Could not post invoice ${invoice.id} to ledger: ${error.message}`);
}

async function handlePaymentFailed(sb, paymentData) {
  const metadata = paymentData?.attributes?.metadata ?? {};
  const externalId = paymentData?.id;
  if (!externalId) return;

  await sb
    .from('payments')
    .update({ status: 'failed', updated_at: new Date().toISOString() })
    .eq('external_id', externalId);

  if (metadata.registration_id) {
    await sb
      .from('event_registrations')
      .update({ payment_status: 'failed' })
      .eq('id', metadata.registration_id);
  }
}
