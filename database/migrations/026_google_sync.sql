-- Google Calendar and Gmail — connection, meeting sync status, email log
--
-- November handover §13.4–13.6. HQ connects to the company Google account
-- from the server only (api/google/*). Nothing here is readable from the
-- browser except what a user is allowed to see.
--
-- What this adds:
--   1. google_connections — one row per connected service ('calendar',
--      'gmail'): which Google account, the tokens (encrypted by the server with
--      GOOGLE_TOKEN_KEY before they are stored), the permissions granted, and
--      whether access was revoked. Row level security is on with NO policies,
--      so only the server's service-role key can read or write it. Tokens never
--      reach the browser.
--   2. meetings: wants_meet_link, sync_status ('not_synced', 'pending',
--      'synced', 'error'), sync_error, synced_at. google_event_id,
--      google_meet_link and calendar_event_link already exist.
--   3. email_activity — one row per email Gmail confirmed as sent: to, cc,
--      subject, body, template, who sent it, when, and the client / quotation /
--      meeting it was about. Written only by the server after Google confirms
--      the send, so a failed send is never logged as sent. Read by admins and
--      finance roles.
--
-- Nothing existing is changed or removed. Safe to re-run.
-- Run this in Supabase -> SQL Editor, BEFORE deploying the app version with
-- Settings -> Google connection.

-- ── 1. Connections (server only) ─────────────────────────────────────────────
create table if not exists google_connections (
  kind              text primary key check (kind in ('calendar', 'gmail')),
  google_email      text,
  refresh_token_enc text,
  access_token_enc  text,
  expires_at        timestamptz,
  scopes            text,
  connected_by      uuid references auth.users(id) on delete set null,
  connected_at      timestamptz,
  revoked_at        timestamptz,
  last_error        text,
  updated_at        timestamptz not null default now()
);

alter table google_connections enable row level security;
-- Deliberately no policies: only the service role (the server) gets in.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'google_connections' loop
    execute format('drop policy if exists %I on google_connections', p.policyname);
  end loop;
end $$;

-- ── 2. Meeting sync status ───────────────────────────────────────────────────
alter table meetings
  add column if not exists wants_meet_link boolean not null default false,
  add column if not exists sync_status     text    not null default 'not_synced',
  add column if not exists sync_error      text,
  add column if not exists synced_at       timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'meetings_sync_status_check') then
    alter table meetings add constraint meetings_sync_status_check
      check (sync_status in ('not_synced', 'pending', 'synced', 'error'));
  end if;
end $$;

-- ── 3. Email log ─────────────────────────────────────────────────────────────
create table if not exists email_activity (
  id               bigint generated always as identity primary key,
  client_id        bigint,
  proposal_id      bigint,
  meeting_id       bigint,
  to_addresses     text        not null,
  cc_addresses     text,
  subject          text        not null,
  body             text        not null,
  template         text,
  sent_by          uuid references auth.users(id) on delete set null,
  sent_by_name     text,
  sent_at          timestamptz not null default now(),
  gmail_message_id text
);

create index if not exists email_activity_client_idx   on email_activity (client_id);
create index if not exists email_activity_proposal_idx on email_activity (proposal_id);
create index if not exists email_activity_meeting_idx  on email_activity (meeting_id);

alter table email_activity enable row level security;
drop policy if exists "email_read" on email_activity;
-- Read only. Rows are written by the server after Gmail confirms the send.
create policy "email_read" on email_activity for select to authenticated
  using (public.current_user_role() = 'admin' or public.is_finance_reader());

-- ── Check ────────────────────────────────────────────────────────────────────
-- Should return 3 rows, each with rowsecurity = true.
select tablename, rowsecurity from pg_tables
 where schemaname = 'public' and tablename in ('google_connections', 'email_activity', 'meetings')
 order by tablename;
