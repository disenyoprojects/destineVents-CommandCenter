// Creates a PayMongo Checkout Session for event ticket payment.
// PAYMONGO_SECRET_KEY and SUPABASE_SERVICE_ROLE_KEY must be set in Vercel env vars.
//
// Attendees register without an account, so this stays open — but everything
// that decides what they pay comes from the database, not the request: the
// price from the event, the description from its name, and the return pages
// from this site's own address. It used to take the amount and the return
// URLs from the request, so a ticket could be bought for ₱1.
const { createClient } = require('@supabase/supabase-js');

// The site's own origin, for the success and cancel pages. Vercel sets
// x-forwarded-proto; the host header is the deployment's own domain.
function siteOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}

// Validates the registration and its event. Returns the problem, or null.
function checkoutProblem(registration, event) {
  if (!registration) return { status: 404, error: 'Registration not found.' };
  if (registration.payment_status === 'paid') return { status: 409, error: 'This registration is already paid.' };
  if (!event) return { status: 404, error: 'Event not found.' };
  if (!(Number(event.price) > 0)) return { status: 409, error: 'This event is free — no payment needed.' };
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!secretKey) return res.status(503).json({ error: 'Payment service is not configured.' });
  if (!supabaseUrl || !serviceRoleKey) return res.status(503).json({ error: 'Database service is not configured.' });

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const registrationId = Number(body?.registrationId);
  if (!Number.isInteger(registrationId) || registrationId <= 0) {
    return res.status(400).json({ error: 'registrationId is required' });
  }

  const sb = createClient(supabaseUrl, serviceRoleKey);
  const { data: registration } = await sb
    .from('event_registrations')
    .select('id, event_id, payment_status')
    .eq('id', registrationId)
    .single();
  const { data: event } = registration
    ? await sb.from('events').select('id, name, price').eq('id', registration.event_id).single()
    : { data: null };
  const problem = checkoutProblem(registration, event);
  if (problem) return res.status(problem.status).json({ error: problem.error });

  const amount = Number(event.price);
  const amountCentavos = Math.round(amount * 100);
  const description = `Event ticket — ${event.name}`;
  const origin = siteOrigin(req);
  const auth = Buffer.from(`${secretKey}:`).toString('base64');

  try {
    const pmRes = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${auth}`,
      },
      body: JSON.stringify({
        data: {
          attributes: {
            billing: { name: 'DestineVents Event Attendee' },
            line_items: [{
              currency: 'PHP',
              amount: amountCentavos,
              name: description,
              quantity: 1,
            }],
            payment_method_types: ['gcash', 'card', 'paymaya', 'grab_pay'],
            success_url: `${origin}/payment-success.html?ref=${registrationId}&type=event`,
            cancel_url: `${origin}/register.html?event=${event.id}&cancelled=1`,
            description,
            metadata: {
              type: 'event_ticket',
              event_id: String(event.id),
              registration_id: String(registrationId),
            },
          },
        },
      }),
    });

    const pmData = await pmRes.json();

    if (!pmRes.ok) {
      const msg = pmData?.errors?.[0]?.detail || `PayMongo error ${pmRes.status}`;
      return res.status(pmRes.status).json({ error: msg });
    }

    const session = pmData.data;
    const checkoutUrl = session.attributes.checkout_url;
    const externalId = session.id;

    const { data: payment, error: dbError } = await sb
      .from('payments')
      .insert({
        external_id: externalId,
        checkout_url: checkoutUrl,
        amount,
        currency: 'PHP',
        status: 'pending',
        type: 'event_ticket',
        reference_id: String(registrationId),
        // server_priced: the amount above came from the event, not the request,
        // so the webhook can trust it even if the event's price changes later.
        metadata: { event_id: event.id, registration_id: registrationId, server_priced: true },
      })
      .select()
      .single();

    if (dbError) {
      return res.status(500).json({ error: 'Checkout session created but could not save payment record.' });
    }

    await sb
      .from('event_registrations')
      .update({ payment_id: payment.id, payment_status: 'pending' })
      .eq('id', registrationId);

    return res.status(200).json({ checkoutUrl, paymentId: payment.id });
  } catch (e) {
    return res.status(500).json({ error: `Upstream error: ${e.message}` });
  }
};

module.exports.checkoutProblem = checkoutProblem;
module.exports.siteOrigin = siteOrigin;
