// Google sends the browser back here after the consent page. Checks the
// signed state (who started it, which connection, not expired), swaps the
// one-time code for tokens, and stores them encrypted. The browser only ever
// sees a redirect back to HQ with "connected" or an error word — never a
// token.
const { createClient } = require('@supabase/supabase-js');
const {
  config, verifyState, exchangeCode, encrypt, emailFromIdToken, originOf, SCOPES,
  cookieNonce, sameNonce, stateCookie,
} = require('../_lib/google');

const back = (res, origin, result) => {
  res.setHeader('Location', `${origin}/index.html?google=${encodeURIComponent(result)}`);
  return res.status(302).end();
};

module.exports = async function handler(req, res) {
  const origin = originOf(req);
  const cfg = config();
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!cfg || !supabaseUrl || !serviceRoleKey) return back(res, origin, 'not-configured');

  const { code, state, error } = req.query || {};
  if (error) return back(res, origin, 'declined');
  const payload = verifyState(state, cfg.key);
  // Finished in the same browser that pressed Connect? The cookie is one-use.
  const nonce = cookieNonce(req);
  res.setHeader('Set-Cookie', stateCookie('', 0));
  if (!payload || !code || !sameNonce(payload.nonce, nonce)) return back(res, origin, 'expired');

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

  // Still an admin? The state proves who started this, not that they still can.
  const { data: profile } = await admin.from('intern_users').select('role').eq('id', payload.userId).single();
  if (!profile || profile.role !== 'admin') return back(res, origin, 'forbidden');

  const tokens = await exchangeCode(String(code), origin, cfg);
  if (!tokens.ok || !tokens.json.refresh_token) return back(res, origin, 'failed');

  // The person may untick a permission on Google's page; without it the
  // connection would fail later, so say so now.
  const granted = String(tokens.json.scope || '').split(' ');
  const needed = SCOPES[payload.kind].filter(s => s.startsWith('https://'));
  if (!needed.every(s => granted.includes(s))) return back(res, origin, 'missing-permission');

  const now = Date.now();
  const { error: saveError } = await admin.from('google_connections').upsert({
    kind: payload.kind,
    google_email: emailFromIdToken(tokens.json.id_token),
    refresh_token_enc: encrypt(tokens.json.refresh_token, cfg.key),
    access_token_enc: encrypt(tokens.json.access_token, cfg.key),
    expires_at: new Date(now + (Number(tokens.json.expires_in) || 3600) * 1000).toISOString(),
    scopes: granted.join(' '),
    connected_by: payload.userId,
    connected_at: new Date(now).toISOString(),
    revoked_at: null,
    last_error: null,
    updated_at: new Date(now).toISOString(),
  }, { onConflict: 'kind' });
  if (saveError) return back(res, origin, 'failed');

  return back(res, origin, `${payload.kind}-connected`);
};
