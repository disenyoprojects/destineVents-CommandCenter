// Starts connecting the company Google account: returns the Google consent
// page to send the browser to. Calendar and Gmail are connected separately
// (§13.6), each asking only for its own permission.
//
// POST { kind: 'calendar' | 'gmail' } with the signed-in admin's token.
const { requireRole } = require('../_lib/auth');
const { config, signState, authUrl, originOf, cors, KINDS, newNonce, stateCookie } = require('../_lib/google');

// Only an admin connects or disconnects the company account.
const CONNECT_ROLES = ['admin'];

module.exports = async function handler(req, res) {
  cors(res, 'POST');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const cfg = config();
  if (!cfg) return res.status(503).json({ error: 'Google is not set up yet — the Google keys are missing on the server.' });

  const caller = await requireRole(req, CONNECT_ROLES);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });

  const kind = req.body?.kind;
  if (!KINDS.includes(kind)) return res.status(400).json({ error: 'Choose Calendar or Gmail.' });

  const nonce = newNonce();
  const state = signState({ kind, userId: caller.userId, nonce }, cfg.key);
  res.setHeader('Set-Cookie', stateCookie(nonce));
  return res.status(200).json({ url: authUrl(kind, originOf(req), state, cfg.clientId) });
};
