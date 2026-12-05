// Puts one HQ meeting on the company Google Calendar, or cancels it there.
// One-way: HQ -> Google (§13.4). The event id comes from the meeting id, so a
// retry updates the same event instead of creating a second one. Invites go
// to every participant with an email; a Meet link is added only if asked for.
//
// POST { meetingId, action: 'upsert' | 'cancel' } with an admin's token.
const { requireRole } = require('../_lib/auth');
const { config, accessToken, eventIdFor, eventBody, cors } = require('../_lib/google');

// The founder's decision (25 Nov): admin manages every meeting; finance
// officers and team staff manage the meetings they own (migration 027).
const MEETING_ROLES = ['admin', 'finance_officer', 'team_staff'];

// May this caller change this meeting on Google? Exported for tests.
function canSync(caller, meeting) {
  return caller.role === 'admin' || (!!meeting && meeting.owner_id === caller.userId);
}
// Which calendar meetings go on: the connected account's own ('primary') or
// a shared one, by its calendar id (the founder decides — Google checklist,
// decision 1). Set GOOGLE_CALENDAR_ID in Vercel; read per request.
const api = () =>
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || 'primary')}/events`;

// Why this meeting can't be sent to Google, or null.
function calendarProblem(meeting, action) {
  if (!meeting) return { status: 404, error: 'Meeting not found.' };
  if (action === 'cancel') return null;
  if (!meeting.start_datetime) return { status: 409, error: 'Give the meeting a start time before adding it to Google Calendar.' };
  if (meeting.status === 'Cancelled') return { status: 409, error: 'This meeting is cancelled — it is removed from Google Calendar instead.' };
  if (meeting.end_datetime && new Date(meeting.end_datetime) <= new Date(meeting.start_datetime)) {
    return { status: 409, error: 'The meeting ends before it starts.' };
  }
  return null;
}

async function google(method, url, token, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

// Update the event if it exists, otherwise create it with our id. A create
// that hits 409 means the id exists (perhaps cancelled earlier): update it
// back to confirmed.
async function upsertEvent(meeting, token) {
  const id = eventIdFor(meeting.id);
  const body = eventBody(meeting);
  const query = '?conferenceDataVersion=1&sendUpdates=all';
  let r = await google('PATCH', `${api()}/${id}${query}`, token, { ...body, status: 'confirmed' });
  if (r.status === 404) {
    r = await google('POST', `${api()}${query}`, token, body);
    if (r.status === 409) r = await google('PATCH', `${api()}/${id}${query}`, token, { ...body, status: 'confirmed' });
  }
  return r;
}

async function cancelEvent(meeting, token) {
  const r = await google('DELETE', `${api()}/${eventIdFor(meeting.id)}?sendUpdates=all`, token);
  // Already gone counts as done.
  return [404, 410].includes(r.status) ? { ok: true, status: r.status, json: {} } : r;
}

module.exports = async function handler(req, res) {
  cors(res, 'POST');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const cfg = config();
  if (!cfg) return res.status(503).json({ error: 'Google is not set up yet — the Google keys are missing on the server.' });

  const caller = await requireRole(req, MEETING_ROLES);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });
  const { admin } = caller;

  const meetingId = Number(req.body?.meetingId);
  const action = req.body?.action === 'cancel' ? 'cancel' : 'upsert';
  if (!Number.isInteger(meetingId) || meetingId <= 0) return res.status(400).json({ error: 'Which meeting?' });

  const { data: meeting } = await admin.from('meetings').select('*').eq('id', meetingId).maybeSingle();
  if (meeting && !canSync(caller, meeting)) {
    return res.status(403).json({ error: 'Only the meeting owner or an admin can update it on Google Calendar.' });
  }
  const problem = calendarProblem(meeting, action);
  if (problem) return res.status(problem.status).json({ error: problem.error });

  const fail = async (message, status = 502) => {
    await admin.from('meetings').update({ sync_status: 'error', sync_error: message }).eq('id', meetingId);
    return res.status(status).json({ error: message });
  };

  await admin.from('meetings').update({ sync_status: 'pending', sync_error: null }).eq('id', meetingId);
  const auth = await accessToken(admin, 'calendar', cfg);
  if (auth.error) return fail(auth.error, auth.status);

  let r;
  try {
    r = action === 'cancel' ? await cancelEvent(meeting, auth.token) : await upsertEvent(meeting, auth.token);
  } catch {
    return fail('Could not reach Google Calendar. Please try again.');
  }
  if (!r.ok) {
    const reason = r.json?.error?.message ? `: ${String(r.json.error.message).slice(0, 200)}` : '';
    return fail(`Google Calendar refused the change (${r.status})${reason}`);
  }

  const update = action === 'cancel'
    ? { sync_status: 'synced', sync_error: null, synced_at: new Date().toISOString(), google_meet_link: null }
    : {
        sync_status: 'synced', sync_error: null, synced_at: new Date().toISOString(),
        google_event_id: r.json.id ?? eventIdFor(meetingId),
        calendar_event_link: r.json.htmlLink ?? meeting.calendar_event_link,
        google_meet_link: meeting.wants_meet_link ? (r.json.hangoutLink ?? meeting.google_meet_link) : meeting.google_meet_link,
      };
  await admin.from('meetings').update(update).eq('id', meetingId);
  return res.status(200).json({ ok: true, ...update });
};

module.exports.calendarProblem = calendarProblem;
module.exports.canSync = canSync;
