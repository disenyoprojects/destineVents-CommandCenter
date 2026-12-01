// Disconnects Calendar or Gmail: asks Google to revoke the token, then wipes
// the stored tokens. The row stays (with revoked_at) so Settings can show it
// was disconnected.
//
// POST { kind } with the signed-in admin's token.
const { requireRole } = require('../_lib/auth');
const { config, decrypt, cors, KINDS } = require('../_lib/google');

module.exports = async function handler(req, res) {
  cors(res, 'POST');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const caller = await requireRole(req, ['admin']);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });

  const kind = req.body?.kind;
  if (!KINDS.includes(kind)) return res.status(400).json({ error: 'Choose Calendar or Gmail.' });

  const cfg = config();
  const { data: rows } = await caller.admin.from('google_connections').select('kind, google_email, refresh_token_enc, revoked_at');
  const row = (rows || []).find(r => r.kind === kind);
  // Google's revoke removes HQ's access to the whole Google account, not one
  // service. If the other service is still connected to the same account,
  // only forget this one's tokens here, or it would break too.
  const sharedGrant = (rows || []).some(r =>
    r.kind !== kind && !r.revoked_at && r.refresh_token_enc && r.google_email && r.google_email === row?.google_email);
  if (cfg && row?.refresh_token_enc && !sharedGrant) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: decrypt(row.refresh_token_enc, cfg.key) }),
      });
    } catch {
      // Revoking at Google is best effort; the tokens are wiped here either way.
    }
  }

  const now = new Date().toISOString();
  const { error } = await caller.admin.from('google_connections').update({
    refresh_token_enc: null, access_token_enc: null, expires_at: null,
    revoked_at: now, last_error: null, updated_at: now,
  }).eq('kind', kind);
  if (error) return res.status(500).json({ error: 'Could not disconnect. Please try again.' });
  return res.status(200).json({ ok: true });
};
