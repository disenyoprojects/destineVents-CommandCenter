// Creates a PayMongo Payment Link for invoice payment.
// PAYMONGO_SECRET_KEY and SUPABASE_SERVICE_ROLE_KEY must be set in Vercel env vars.
//
// Only a signed-in admin or finance officer may create a link, and the amount
// is read from the invoice here on the server. This used to take both the
// invoice id and the amount from the request with no sign-in at all, so anyone
// could create a ₱1 link for any invoice — and paying it marked the whole
// invoice Paid and posted its full amount to the Cash Ledger.
const { requireRole } = require('../_lib/auth');

const CLOSED_STATUSES = ['Paid', 'Cancelled'];

// Validates the invoice a link is asked for. Returns the problem, or null.
function invoiceProblem(invoice) {
  if (!invoice) return { status: 404, error: 'Invoice not found.' };
  if (invoice.archived_at) return { status: 409, error: 'This invoice is archived.' };
  if (CLOSED_STATUSES.includes(invoice.status)) {
    return { status: 409, error: `This invoice is already ${invoice.status.toLowerCase()}.` };
  }
  if (!(Number(invoice.amount) > 0)) return { status: 409, error: 'This invoice has no amount to pay.' };
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey) return res.status(503).json({ error: 'Payment service is not configured.' });

  const caller = await requireRole(req, ['admin', 'finance_officer']);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });
  const sb = caller.admin;

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const invoiceId = Number(body?.invoiceId);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    return res.status(400).json({ error: 'invoiceId is required' });
  }

  const { data: invoice } = await sb
    .from('invoices')
    .select('id, or_num, client, amount, status, archived_at')
    .eq('id', invoiceId)
    .single();
  const problem = invoiceProblem(invoice);
  if (problem) return res.status(problem.status).json({ error: problem.error });

  const amount = Number(invoice.amount);
  const amountCentavos = Math.round(amount * 100);
  const description = `Invoice ${invoice.or_num ?? invoice.id} — ${invoice.client || 'DestineVents client'}`;
  const auth = Buffer.from(`${secretKey}:`).toString('base64');

  try {
    const pmRes = await fetch('https://api.paymongo.com/v1/links', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${auth}`,
      },
      body: JSON.stringify({
        data: {
          attributes: {
            amount: amountCentavos,
            description,
            remarks: `Invoice ID: ${invoiceId}`,
          },
        },
      }),
    });

    const pmData = await pmRes.json();

    if (!pmRes.ok) {
      const msg = pmData?.errors?.[0]?.detail || `PayMongo error ${pmRes.status}`;
      return res.status(pmRes.status).json({ error: msg });
    }

    const link = pmData.data;
    const paymentUrl = link.attributes.checkout_url;
    const linkId = link.id;

    const { data: payment, error: dbError } = await sb
      .from('payments')
      .insert({
        external_id: linkId,
        checkout_url: paymentUrl,
        amount,
        currency: 'PHP',
        status: 'pending',
        type: 'invoice',
        reference_id: String(invoiceId),
        metadata: { invoice_id: invoiceId, created_by: caller.userId },
      })
      .select()
      .single();

    if (dbError) {
      return res.status(500).json({ error: 'Payment link created but could not save payment record.' });
    }

    await sb
      .from('invoices')
      .update({
        payment_id: payment.id,
        payment_url: paymentUrl,
        paymongo_link_id: linkId,
      })
      .eq('id', invoiceId);

    return res.status(200).json({ paymentUrl, paymentId: payment.id, amount });
  } catch (e) {
    return res.status(500).json({ error: `Upstream error: ${e.message}` });
  }
};

module.exports.invoiceProblem = invoiceProblem;
