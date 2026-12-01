// Markup for the Google connection bar, the email compose and review screens,
// and the email history list. Pure string builders.
import { escapeHtml } from '@shared/utils/helpers.ts';
import type { EmailActivity, Meeting } from '@shared/types.ts';
import type { GoogleConnection, GoogleKind, GoogleStatus } from './googleService.ts';
import { EMAIL_TEMPLATES, type EmailTemplateKey } from './emailTemplates.ts';

const WHAT: Record<GoogleKind, { name: string; why: string }> = {
  calendar: { name: 'Google Calendar', why: 'Puts HQ meetings on the company calendar and sends the invites.' },
  gmail:    { name: 'Gmail',           why: 'Sends emails you review in HQ from the company address. HQ never reads the inbox.' },
};

function connectionHTML(kind: GoogleKind, c: GoogleConnection, canManage: boolean): string {
  const state = c.connected
    ? `<span style="color:var(--green)">● Connected</span>${c.email ? ` as ${escapeHtml(c.email)}` : ''}`
    : c.error
      ? `<span style="color:var(--red)">● Needs reconnecting</span> — ${escapeHtml(c.error)}`
      : '<span style="color:var(--ink-3)">○ Not connected</span>';
  const button = !canManage ? ''
    : c.connected
      ? `<button class="btn btn-ghost btn-sm" onclick="disconnectGoogleAccount('${kind}')">Disconnect</button>`
      : `<button class="btn btn-primary btn-sm" onclick="connectGoogle('${kind}')">${c.error ? 'Reconnect' : 'Connect'}</button>`;
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 0">
    <div style="font-size:12px"><strong>${WHAT[kind].name}</strong> · ${state}
      <div style="font-size:10.5px;color:var(--ink-3)">${WHAT[kind].why}</div></div>
    ${button}
  </div>`;
}

// Shown above the Meetings tabs. Empty for people who can't manage it.
export function googleBarHTML(status: GoogleStatus | null, error: string | null, canManage: boolean): string {
  if (!canManage) return '';
  const body = error
    ? `<div style="font-size:12px;color:var(--ink-3)">${escapeHtml(error)}</div>`
    : !status
      ? '<div style="font-size:12px;color:var(--ink-3)">Checking Google connection…</div>'
      : !status.configured
        ? '<div style="font-size:12px;color:var(--ink-3)">Google is not set up on the server yet (the Google keys are missing). Meetings still save in HQ as usual.</div>'
        : connectionHTML('calendar', status.calendar, canManage) + connectionHTML('gmail', status.gmail, canManage);
  return `<div style="border:1px solid var(--ink-4);border-radius:4px;padding:8px 12px;margin-bottom:12px">${body}</div>`;
}

const SYNC_BADGE: Record<string, { label: string; color: string }> = {
  synced:     { label: 'On Google Calendar', color: 'var(--green)' },
  pending:    { label: 'Syncing…',           color: 'var(--amber)' },
  error:      { label: 'Sync failed',        color: 'var(--red)' },
};

// A small line under a meeting row. Nothing for a meeting never sent.
export function syncStatusHTML(m: Meeting): string {
  const badge = m.sync_status ? SYNC_BADGE[m.sync_status] : undefined;
  if (!badge) return '';
  const title = m.sync_status === 'error' && m.sync_error ? ` title="${escapeHtml(m.sync_error)}"` : '';
  return `<div style="font-size:10px;color:${badge.color}"${title}>${badge.label}</div>`;
}

export interface ComposeState {
  to: string;
  cc: string;
  subject: string;
  body: string;
  template: EmailTemplateKey;
  about: string;          // e.g. "Client: Acme" — shown, not sent
}

export function composeFormHTML(s: ComposeState): string {
  const templateOpts = EMAIL_TEMPLATES
    .map(t => `<option value="${t.key}"${t.key === s.template ? ' selected' : ''}>${escapeHtml(t.label)}</option>`).join('');
  return `<div class="form-grid">
    <div class="form-group full" style="font-size:11px;color:var(--ink-3)">${escapeHtml(s.about)} · sent from the company Gmail after you review it</div>
    <div class="form-group full"><div class="form-label">Template</div>
      <select class="form-input" id="em-template" onchange="applyEmailTemplate()">${templateOpts}</select></div>
    <div class="form-group full"><div class="form-label">To *</div>
      <input class="form-input" id="em-to" value="${escapeHtml(s.to)}" placeholder="name@company.com, separate several with commas"/></div>
    <div class="form-group full"><div class="form-label">Cc</div>
      <input class="form-input" id="em-cc" value="${escapeHtml(s.cc)}" placeholder="Optional"/></div>
    <div class="form-group full"><div class="form-label">Subject *</div>
      <input class="form-input" id="em-subject" value="${escapeHtml(s.subject)}"/></div>
    <div class="form-group full"><div class="form-label">Message *</div>
      <textarea class="form-input" id="em-body" rows="12">${escapeHtml(s.body)}</textarea></div>
  </div>`;
}

// The last look before sending: exactly what Gmail will be given.
export function reviewEmailHTML(s: ComposeState): string {
  const row = (label: string, value: string) =>
    `<div style="display:grid;grid-template-columns:70px 1fr;gap:8px;font-size:12px;margin-bottom:6px">
      <div style="color:var(--ink-3)">${label}</div><div style="color:var(--ink);word-break:break-word">${escapeHtml(value)}</div></div>`;
  return `<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:4px;padding:8px 12px;margin-bottom:12px;font-size:12px;color:#92400e">
      Check the recipients, subject and message. Pressing <strong>Send now</strong> sends it from the company Gmail — it cannot be unsent.
    </div>
    ${row('To', s.to)}
    ${s.cc ? row('Cc', s.cc) : ''}
    ${row('Subject', s.subject)}
    <div style="border:1px solid var(--ink-4);border-radius:4px;padding:10px 12px;font-size:12px;white-space:pre-wrap;max-height:320px;overflow:auto">${escapeHtml(s.body)}</div>
    <div style="margin-top:10px"><button class="btn btn-ghost btn-sm" onclick="backToEmailEdit()">← Back to edit</button></div>`;
}

export function emailHistoryHTML(items: EmailActivity[]): string {
  if (!items.length) return '<div style="font-size:12px;color:var(--ink-3)">No emails sent from HQ yet.</div>';
  return items.map(e => `<div style="border-bottom:1px solid var(--ink-4);padding:6px 0;font-size:12px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <strong>${escapeHtml(e.subject)}</strong>
        <span style="color:var(--ink-3);font-size:11px">${escapeHtml(new Date(e.sent_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }))}</span>
      </div>
      <div style="color:var(--ink-3);font-size:11px">To ${escapeHtml(e.to_addresses)}${e.sent_by_name ? ` · sent by ${escapeHtml(e.sent_by_name)}` : ''}</div>
    </div>`).join('');
}
