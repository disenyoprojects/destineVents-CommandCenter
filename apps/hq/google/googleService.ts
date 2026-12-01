// Calls to the Google endpoints in api/google. The browser never holds a
// Google token: it sends the signed-in user's Supabase token, and the server
// does the rest.
import { sb } from '@shared/core/supabase';
import { logger } from '@shared/utils/logger.ts';
import type { EmailActivity } from '@shared/types.ts';

export type GoogleKind = 'calendar' | 'gmail';

export interface GoogleConnection {
  connected: boolean;
  email: string | null;
  connectedAt: string | null;
  error: string | null;
}

export interface GoogleStatus {
  configured: boolean;
  calendar: GoogleConnection;
  gmail: GoogleConnection;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

async function googleApi<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return { ok: false, status: 401, error: 'Your session has expired. Please sign in again.' };
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = payload?.error || `Google request failed (error ${res.status}).`;
      logger.error(path, error, payload);
      return { ok: false, status: res.status, error };
    }
    return { ok: true, data: payload as T };
  } catch (error) {
    logger.error(path, 'network error', error);
    return { ok: false, status: 0, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

export const fetchGoogleStatus = () => googleApi<GoogleStatus>('GET', '/api/google/status');

export const googleConnectUrl = (kind: GoogleKind) =>
  googleApi<{ url: string }>('POST', '/api/google/connect', { kind });

export const disconnectGoogle = (kind: GoogleKind) =>
  googleApi<{ ok: true }>('POST', '/api/google/disconnect', { kind });

export const syncMeetingToCalendar = (meetingId: number, action: 'upsert' | 'cancel') =>
  googleApi<{ ok: true; sync_status: string; google_meet_link?: string | null }>(
    'POST', '/api/google/calendar-sync', { meetingId, action });

export interface OutgoingEmail {
  to: string;
  cc?: string;
  subject: string;
  body: string;
  template?: string | null;
  clientId?: number | null;
  proposalId?: number | null;
  meetingId?: number | null;
}

// `reviewed: true` is added here and only here, by the review screen's Send.
export const sendReviewedEmail = (email: OutgoingEmail) =>
  googleApi<{ ok: true; id: string | null; warning: string | null }>(
    'POST', '/api/google/gmail-send', { ...email, reviewed: true });

// Sent emails for one client, quotation or meeting, newest first. Readable
// by admins and finance roles (migration 026); empty if it isn't run yet.
export async function fetchEmailHistory(
  filter: { clientId?: number; proposalId?: number; meetingId?: number },
): Promise<EmailActivity[]> {
  let query = sb.from('email_activity').select('*').order('sent_at', { ascending: false }).limit(50);
  if (filter.clientId != null) query = query.eq('client_id', filter.clientId);
  if (filter.proposalId != null) query = query.eq('proposal_id', filter.proposalId);
  if (filter.meetingId != null) query = query.eq('meeting_id', filter.meetingId);
  const { data, error } = await query;
  if (error) { logger.error('fetchEmailHistory', error.message, error); return []; }
  return (data ?? []) as EmailActivity[];
}
