// Which Google services are connected, to which account, and whether they
// need reconnecting. Never returns a token.
const { requireRole } = require('../_lib/auth');
const { config, cors, KINDS } = require('../_lib/google');

module.exports = async function handler(req, res) {
  cors(res, 'GET');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  // Anyone who can sync meetings or send email needs to know whether Google
  // is connected; only an admin can connect or disconnect it.
  const caller = await requireRole(req, ['admin', 'finance_officer', 'team_staff']);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });

  const configured = !!config();
  const { data, error } = await caller.admin
    .from('google_connections')
    .select('kind, google_email, connected_at, revoked_at, last_error');
  if (error) {
    return res.status(503).json({ error: 'Could not read the Google connection. Database migration 026 may not have been run yet.' });
  }

  const status = Object.fromEntries(KINDS.map(kind => {
    const row = (data || []).find(r => r.kind === kind);
    return [kind, {
      connected: !!row && !row.revoked_at && !!row.connected_at,
      email: row?.google_email ?? null,
      connectedAt: row?.connected_at ?? null,
      error: row?.last_error ?? null,
    }];
  }));
  return res.status(200).json({ configured, ...status });
};
