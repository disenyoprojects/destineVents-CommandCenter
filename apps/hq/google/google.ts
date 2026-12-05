// Google Calendar and Gmail in HQ (handover §13.4–13.6): the connection bar
// on Meetings, calendar sync after a meeting changes, and the compose →
// review → send flow for email. All Google calls go through the server.
import { toast, openModal, closeModal } from '@hq/core/ui.ts';
import { _userRole } from '@hq/core/state.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import type { Meeting } from '@shared/types.ts';
import { getCurrentUser } from '@shared/core/authService.ts';
import {
  fetchGoogleStatus, googleConnectUrl, disconnectGoogle, syncMeetingToCalendar, sendReviewedEmail,
  type GoogleKind, type GoogleStatus,
} from './googleService.ts';
import { renderEmailTemplate, type EmailContext, type EmailTemplateKey } from './emailTemplates.ts';
import { googleBarHTML, composeFormHTML, reviewEmailHTML, type ComposeState } from './templates.ts';

let _status: GoogleStatus | null = null;
let _statusError: string | null = null;

// Who may do what — the founder's decision (25 Nov), enforced again on the
// server; the screens match so nobody is offered a button that is refused.
//   connect / disconnect Google  admin
//   sync a meeting to Calendar   admin, or the meeting's owner
//   send email                   admin, or a user an admin authorised
const OWNER_ROLES = ['finance_officer', 'team_staff'];
let _me: { id: string; name: string | null; canSendEmail: boolean } | null = null;

export const canManageGoogle = (): boolean => _userRole === 'admin';
const usesGoogle = (): boolean => _userRole === 'admin' || OWNER_ROLES.includes(_userRole);
export const canSendEmail = (): boolean =>
  _userRole === 'admin' || (OWNER_ROLES.includes(_userRole) && !!_me?.canSendEmail);
export const canSyncMeeting = (m: Pick<Meeting, 'owner_id'>): boolean =>
  _userRole === 'admin' || (OWNER_ROLES.includes(_userRole) && !!_me && m.owner_id === _me.id);
export const currentUser = (): { id: string; name: string | null } | null => (_me ? { id: _me.id, name: _me.name } : null);

function renderGoogleBar(): void {
  const el = document.getElementById('meetings-google');
  if (el) el.innerHTML = googleBarHTML(_status, _statusError, canManageGoogle());
}

export async function loadGoogleStatus(): Promise<void> {
  if (!_me) {
    const user = await getCurrentUser();
    _me = user ? { id: user.id, name: user.name ?? null, canSendEmail: !!user.can_send_email } : null;
  }
  if (!usesGoogle()) { renderGoogleBar(); return; }
  const result = await fetchGoogleStatus();
  _status = result.ok ? result.data : null;
  _statusError = result.ok ? null : result.error;
  renderGoogleBar();
}

// For pages other than Meetings, which need to know who may send before
// drawing their buttons.
export async function ensureGoogleLoaded(): Promise<void> {
  if (!_me) await loadGoogleStatus();
}

export const isCalendarConnected = (): boolean => !!_status?.configured && !!_status.calendar.connected;
export const isGmailConnected = (): boolean => !!_status?.configured && !!_status.gmail.connected;

const PURPOSE: Record<GoogleKind, string> = {
  calendar: 'HQ will be allowed to create, change and cancel events on the company calendar. It will not read your other calendars.',
  gmail: 'HQ will be allowed to send emails you have reviewed, from the company address. It cannot read the inbox.',
};

export async function connectGoogle(kind: GoogleKind): Promise<void> {
  if (!confirm(`${PURPOSE[kind]}\n\nYou will be taken to Google to sign in with the company account and approve this.`)) return;
  const result = await googleConnectUrl(kind);
  if (!result.ok) { toast(result.error, 'error'); return; }
  // Only ever leave for Google's own sign-in page.
  if (!result.data.url.startsWith('https://accounts.google.com/')) { toast('Unexpected sign-in address', 'error'); return; }
  window.location.assign(result.data.url);
}

export async function disconnectGoogleAccount(kind: GoogleKind): Promise<void> {
  const name = kind === 'calendar' ? 'Google Calendar' : 'Gmail';
  if (!confirm(`Disconnect ${name}? HQ will stop ${kind === 'calendar' ? 'updating the calendar' : 'sending email'} until it is connected again.`)) return;
  const result = await disconnectGoogle(kind);
  if (!result.ok) { toast(result.error, 'error'); return; }
  toast(`${name} disconnected`, '');
  await loadGoogleStatus();
}

const RETURN_MESSAGES: Record<string, [string, 'success' | 'error']> = {
  'calendar-connected': ['Google Calendar connected', 'success'],
  'gmail-connected':    ['Gmail connected', 'success'],
  'declined':           ['Google connection was cancelled', 'error'],
  'expired':            ['The Google sign-in took too long or was not valid — try Connect again', 'error'],
  'forbidden':          ['Only an admin can connect Google', 'error'],
  'missing-permission': ['Google connected without the permission HQ needs — Connect again and leave the box ticked', 'error'],
  'not-configured':     ['Google is not set up on the server yet', 'error'],
  'failed':             ['Could not finish connecting to Google — please try again', 'error'],
};

// After the Google consent page, the server sends the browser back with
// ?google=<result>. Say what happened and tidy the address bar.
export function handleGoogleReturn(): void {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('google');
  if (!result) return;
  const [message, kind] = RETURN_MESSAGES[result] ?? RETURN_MESSAGES.failed;
  toast(message, kind);
  params.delete('google');
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
}

// Best effort: the meeting is already saved in HQ. When Calendar isn't
// connected this does nothing; when Google refuses, the meeting shows "Sync
// failed" with a Retry.
export async function syncMeeting(
  id: number, action: 'upsert' | 'cancel', announce = false, ownerId: string | null = null,
): Promise<void> {
  if (!canSyncMeeting({ owner_id: ownerId }) || !isCalendarConnected()) {
    if (announce) toast('Connect Google Calendar first (top of the Meetings page)', 'error');
    return;
  }
  const result = await syncMeetingToCalendar(id, action);
  if (!result.ok) { toast(`Saved in HQ, but Google Calendar was not updated: ${result.error}`, 'error'); return; }
  if (announce) toast(action === 'cancel' ? 'Removed from Google Calendar' : 'Google Calendar updated', 'success');
}

// ── Email: compose → review → send ───────────────────────────────────────────

interface ComposeOptions {
  to: string;
  about: string;
  template: EmailTemplateKey;
  context: Omit<EmailContext, 'companyName' | 'senderName'>;
  clientId?: number | null;
  proposalId?: number | null;
  meetingId?: number | null;
  onSent?: () => void;
}

let _compose: ComposeState | null = null;
let _composeOpts: ComposeOptions | null = null;
let _senderName: string | null = null;
let _sending = false;

const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';

function templateContext(): EmailContext {
  return { ...(_composeOpts?.context ?? {}), companyName: APP_SETTINGS.company.name, senderName: _senderName };
}

export async function openEmailCompose(opts: ComposeOptions): Promise<void> {
  // Opened from a page other than Meetings, the status may not be loaded yet.
  if (!_status) await loadGoogleStatus();
  if (!canSendEmail()) { toast('You are not authorised to send email from HQ — ask an admin', 'error'); return; }
  if (!isGmailConnected()) { toast('Connect Gmail first (top of the Meetings page)', 'error'); return; }
  const user = await getCurrentUser();
  _senderName = user?.name ?? null;
  _composeOpts = opts;
  const draft = renderEmailTemplate(opts.template, templateContext());
  _compose = { to: opts.to, cc: '', subject: draft.subject, body: draft.body, template: opts.template, about: opts.about };
  openModal('New email', composeFormHTML(_compose), reviewEmail, 'Review →');
}

export function applyEmailTemplate(): void {
  const key = val('em-template') as EmailTemplateKey;
  const draft = renderEmailTemplate(key, templateContext());
  (document.getElementById('em-subject') as HTMLInputElement).value = draft.subject;
  (document.getElementById('em-body') as HTMLTextAreaElement).value = draft.body;
}

function readCompose(): ComposeState | null {
  if (!_compose) return null;
  return {
    ..._compose,
    template: val('em-template') as EmailTemplateKey,
    to: val('em-to').trim(),
    cc: val('em-cc').trim(),
    subject: val('em-subject').trim(),
    body: val('em-body'),
  };
}

export function reviewEmail(): void {
  const next = readCompose();
  if (!next) return;
  if (!next.to) { toast('Enter who to send it to', 'error'); return; }
  if (!next.subject) { toast('Add a subject', 'error'); return; }
  if (!next.body.trim()) { toast('The message is empty', 'error'); return; }
  _compose = next;
  openModal('Review email before sending', reviewEmailHTML(next), sendEmailNow, 'Send now');
}

export function backToEmailEdit(): void {
  if (_compose) openModal('New email', composeFormHTML(_compose), reviewEmail, 'Review →');
}

export async function sendEmailNow(): Promise<void> {
  if (!_compose || !_composeOpts || _sending) return;
  _sending = true;
  try {
    const result = await sendReviewedEmail({
      to: _compose.to, cc: _compose.cc || undefined, subject: _compose.subject, body: _compose.body,
      template: _compose.template, clientId: _composeOpts.clientId ?? null,
      proposalId: _composeOpts.proposalId ?? null, meetingId: _composeOpts.meetingId ?? null,
    });
    if (!result.ok) { toast(result.error, 'error'); return; }
    toast(result.data.warning ?? 'Email sent', result.data.warning ? 'error' : 'success');
    const onSent = _composeOpts.onSent;
    _compose = null;
    _composeOpts = null;
    closeModal();
    onSent?.();
  } finally {
    _sending = false;
  }
}
