// Google Calendar and Gmail, server side only (November handover §13.4–13.6).
//
// Tokens live in google_connections, encrypted with GOOGLE_TOKEN_KEY (AES-256-
// GCM) before they are stored, in a table the browser cannot read. They are
// never logged and never returned to the browser. Calendar and Gmail are
// separate connections with separate permissions, so either can be granted,
// refused or revoked on its own.
//
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_KEY (32 random
// bytes, base64), optional GOOGLE_CALENDAR_ID (default: the connected
// account's own calendar), plus the Supabase variables auth.js already needs.
// Plain JS like auth.js, so endpoints and vitest can both require it.
const crypto = require('crypto');

// The least Google offers for each job: create/edit events on calendars the
// account can see (not read every calendar), and send mail (not read it).
// openid + email only tell us which account was connected.
const SCOPES = {
  calendar: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'],
  gmail: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'],
};
const KINDS = Object.keys(SCOPES);

const STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function config() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const keyB64 = process.env.GOOGLE_TOKEN_KEY;
  if (!clientId || !clientSecret || !keyB64) return null;
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) return null;
  return { clientId, clientSecret, key };
}

// ── Encryption ──────────────────────────────────────────────────────────────
function encrypt(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}

function decrypt(sealed, key) {
  const [iv, tag, data] = String(sealed).split('.').map(s => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// ── OAuth state: who started the connection, signed so it can't be forged ──
// Signed with a key derived from GOOGLE_TOKEN_KEY, not the encryption key
// itself. The state also carries a nonce that must match a short-lived
// HttpOnly cookie set on the browser that pressed Connect, so a consent link
// that leaks (history, a screenshot) can't be finished from anywhere else.
const STATE_COOKIE = 'hq_google_oauth';
const stateKey = key => crypto.createHmac('sha256', key).update('hq-google-oauth-state').digest();
const newNonce = () => crypto.randomBytes(16).toString('base64url');

function stateCookie(nonce, maxAgeSeconds = STATE_TTL_MS / 1000) {
  return `${STATE_COOKIE}=${nonce}; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function cookieNonce(req) {
  const match = String(req?.headers?.cookie || '').match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;]+)`));
  return match ? match[1] : null;
}

function sameNonce(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function signState(payload, key, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + STATE_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', stateKey(key)).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyState(state, key, now = Date.now()) {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', stateKey(key)).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < now || !KINDS.includes(payload.kind)) return null;
    return payload;
  } catch {
    return null;
  }
}

function redirectUri(origin) {
  return `${origin}/api/google/callback`;
}

function authUrl(kind, origin, state, clientId) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: SCOPES[kind].join(' '),
    access_type: 'offline',
    // Always ask, so Google always returns a refresh token for this kind.
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

// The email inside Google's id_token. It came straight from Google over TLS
// in the token response, so it is read, not re-verified.
function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return payload.email || null;
  } catch {
    return null;
  }
}

// ── Calendar ────────────────────────────────────────────────────────────────
// Google lets us choose the event id (base32hex: a–v, 0–9). Deriving it from
// the meeting id means a retried create lands on the same event — never a
// duplicate (§13.4).
function eventIdFor(meetingId) {
  return `hqmtg${String(meetingId).padStart(6, '0')}`;
}

// Stored times are UTC timestamps; Google is also told the meeting's own
// timezone so invites show the right local time. Only what an attendee may
// see goes in: title, time, place, guests. Notes, outcome and next steps are
// internal and never leave HQ — every guest gets a copy of the event.
function eventBody(meeting) {
  const timeZone = meeting.timezone || 'Asia/Manila';
  const start = meeting.start_datetime;
  const end = meeting.end_datetime || new Date(new Date(start).getTime() + 60 * 60 * 1000).toISOString();
  const attendees = (meeting.participants || [])
    .filter(p => p && p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email))
    .map(p => ({ email: p.email, displayName: p.name || undefined }));
  const body = {
    id: eventIdFor(meeting.id),
    summary: meeting.title || 'Meeting',
    location: meeting.location || undefined,
    start: { dateTime: new Date(start).toISOString(), timeZone },
    end: { dateTime: new Date(end).toISOString(), timeZone },
    attendees,
  };
  // Ask for a Meet link only once. The request id comes from the meeting, so
  // a retry is the same request and Google never swaps the link for a new one.
  if (meeting.wants_meet_link && !meeting.google_meet_link) {
    body.conferenceData = {
      createRequest: { requestId: `hq-meet-${meeting.id}`, conferenceSolutionKey: { type: 'hangoutsMeet' } },
    };
  }
  return body;
}

// ── Gmail ───────────────────────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

// "a@x.com, b@y.com" → ['a@x.com', 'b@y.com'], or null if any is not an email.
function parseAddresses(list) {
  const parts = String(list || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
  return parts.every(p => EMAIL_RE.test(p)) ? parts : null;
}

// RFC 2822 message, base64url for the Gmail API. Header values are stripped
// of line breaks so a subject can never smuggle in extra headers.
function rawEmail({ from, to, cc, subject, body }) {
  const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();
  const encodedSubject = `=?UTF-8?B?${Buffer.from(clean(subject), 'utf8').toString('base64')}?=`;
  const headers = [
    from ? `From: ${clean(from)}` : null,
    `To: ${to.join(', ')}`,
    cc && cc.length ? `Cc: ${cc.join(', ')}` : null,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ].filter(Boolean);
  const message = `${headers.join('\r\n')}\r\n\r\n${Buffer.from(String(body || ''), 'utf8').toString('base64')}`;
  return Buffer.from(message, 'utf8').toString('base64url');
}

// ── Tokens ──────────────────────────────────────────────────────────────────
async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

async function exchangeCode(code, origin, cfg) {
  return postForm(TOKEN_URL, {
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret,
    redirect_uri: redirectUri(origin), grant_type: 'authorization_code',
  });
}

// A usable access token for `kind`, refreshed when it is about to expire.
// Resolves { token, email } or { error, status, revoked }. A refresh Google
// refuses with invalid_grant means access was revoked: the connection is
// marked so Settings says "reconnect" instead of failing quietly.
async function accessToken(admin, kind, cfg, now = Date.now()) {
  const { data: row } = await admin.from('google_connections').select('*').eq('kind', kind).maybeSingle();
  if (!row || !row.refresh_token_enc || row.revoked_at) {
    return { status: 409, error: `Google ${kind === 'gmail' ? 'Gmail' : 'Calendar'} is not connected. Connect it under Settings.` };
  }
  if (row.access_token_enc && row.expires_at && new Date(row.expires_at).getTime() - now > 60 * 1000) {
    return { token: decrypt(row.access_token_enc, cfg.key), email: row.google_email };
  }
  const refreshed = await postForm(TOKEN_URL, {
    refresh_token: decrypt(row.refresh_token_enc, cfg.key),
    client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: 'refresh_token',
  });
  if (!refreshed.ok) {
    const revoked = refreshed.json && refreshed.json.error === 'invalid_grant';
    await admin.from('google_connections').update({
      last_error: revoked ? 'Access was revoked or expired — reconnect.' : `Token refresh failed (${refreshed.status}).`,
      revoked_at: revoked ? new Date(now).toISOString() : row.revoked_at,
      updated_at: new Date(now).toISOString(),
    }).eq('kind', kind);
    return { status: 409, revoked, error: revoked
      ? 'Google access was revoked or has expired. Reconnect it under Settings.'
      : 'Could not reach Google. Please try again.' };
  }
  const { access_token, expires_in } = refreshed.json;
  await admin.from('google_connections').update({
    access_token_enc: encrypt(access_token, cfg.key),
    expires_at: new Date(now + (Number(expires_in) || 3600) * 1000).toISOString(),
    last_error: null,
    updated_at: new Date(now).toISOString(),
  }).eq('kind', kind);
  return { token: access_token, email: row.google_email };
}

// Where this request came from, for the OAuth redirect. Same rule as
// create-checkout's siteOrigin: built from the host, never from the body.
function originOf(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

function cors(res, methods) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', `${methods}, OPTIONS`);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

module.exports = {
  SCOPES, KINDS, config, encrypt, decrypt, signState, verifyState, authUrl, redirectUri,
  newNonce, stateCookie, cookieNonce, sameNonce,
  emailFromIdToken, eventIdFor, eventBody, parseAddresses, rawEmail,
  exchangeCode, accessToken, originOf, cors,
};
