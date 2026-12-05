// Sends one email from the company Gmail, after a person has reviewed it
// (§13.5). Nothing is ever sent automatically: the browser must send
// `reviewed: true`, which only the review screen's Send button does. The
// email is logged to email_activity only after Gmail confirms it went, so a
// failed send is never recorded as sent.
//
// POST { to, cc?, subject, body, template?, clientId?, proposalId?, meetingId?, reviewed: true }
const { requireRole } = require('../_lib/auth');
const { config, accessToken, parseAddresses, rawEmail, cors } = require('../_lib/google');

// The founder's decision (25 Nov): admin, and users an admin has authorised
// (intern_users.can_send_email, migration 027).
const EMAIL_ROLES = ['admin', 'finance_officer', 'team_staff'];
const MAX_SUBJECT = 300;
const MAX_BODY = 50000;
const MAX_RECIPIENTS = 20;

const optionalId = v => (v == null || v === '' ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);

// What is wrong with the email as sent, or null. Returns the cleaned email.
function emailProblem(input) {
  if (!input || input.reviewed !== true) return { status: 400, error: 'Review the email before sending it.' };
  const to = parseAddresses(input.to);
  const cc = input.cc ? parseAddresses(input.cc) : [];
  if (!to || !to.length) return { status: 400, error: 'Enter a valid email address to send to.' };
  if (!cc) return { status: 400, error: 'One of the Cc addresses is not a valid email.' };
  if (to.length + cc.length > MAX_RECIPIENTS) return { status: 400, error: `At most ${MAX_RECIPIENTS} recipients per email.` };
  const subject = String(input.subject || '').trim();
  const body = String(input.body || '');
  if (!subject) return { status: 400, error: 'Add a subject.' };
  if (subject.length > MAX_SUBJECT) return { status: 400, error: 'The subject is too long.' };
  if (!body.trim()) return { status: 400, error: 'The email is empty.' };
  if (body.length > MAX_BODY) return { status: 400, error: 'The email is too long.' };
  const ids = ['clientId', 'proposalId', 'meetingId'].map(k => optionalId(input[k]));
  if (ids.some(Number.isNaN)) return { status: 400, error: 'Unknown client, quotation or meeting.' };
  const [clientId, proposalId, meetingId] = ids;
  const template = input.template ? String(input.template).slice(0, 60) : null;
  return { email: { to, cc, subject, body, template, clientId, proposalId, meetingId } };
}

module.exports = async function handler(req, res) {
  cors(res, 'POST');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const cfg = config();
  if (!cfg) return res.status(503).json({ error: 'Google is not set up yet — the Google keys are missing on the server.' });

  const caller = await requireRole(req, EMAIL_ROLES);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });

  if (caller.role !== 'admin') {
    const { data: me } = await caller.admin.from('intern_users').select('can_send_email').eq('id', caller.userId).single();
    if (!me?.can_send_email) return res.status(403).json({ error: 'You are not authorised to send email from HQ. Ask an admin.' });
  }

  const checked = emailProblem(req.body);
  if (checked.error) return res.status(checked.status).json({ error: checked.error });
  const { email } = checked;

  const auth = await accessToken(caller.admin, 'gmail', cfg);
  if (auth.error) return res.status(auth.status).json({ error: auth.error });

  let sent;
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: rawEmail({ from: auth.email, ...email }) }),
    });
    sent = { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
  } catch {
    return res.status(502).json({ error: 'Could not reach Gmail. The email was NOT sent.' });
  }
  if (!sent.ok) {
    return res.status(502).json({ error: `Gmail refused the email (${sent.status}). It was NOT sent.` });
  }

  const { data: me } = await caller.admin.from('intern_users').select('name, email').eq('id', caller.userId).single();
  const { error: logError } = await caller.admin.from('email_activity').insert({
    client_id: email.clientId, proposal_id: email.proposalId, meeting_id: email.meetingId,
    to_addresses: email.to.join(', '), cc_addresses: email.cc.length ? email.cc.join(', ') : null,
    subject: email.subject, body: email.body, template: email.template,
    sent_by: caller.userId, sent_by_name: me?.name ?? me?.email ?? null,
    gmail_message_id: sent.json.id ?? null,
  });
  return res.status(200).json({
    ok: true,
    id: sent.json.id ?? null,
    warning: logError ? 'The email was sent, but it could not be saved to the email history.' : null,
  });
};

module.exports.emailProblem = emailProblem;
