-- Meeting owners and authorised email senders
--
-- The founder's access decision (25 Nov):
--   "Meetings: Meeting owners can manage their own meetings; Admin can manage
--    all meetings."
--   "Email sending: Admin and specifically authorized users only."
--
-- What this does:
--   1. Finance officers and team staff may see, create and edit the meetings
--      they own (meetings.owner_id = themselves). Admins keep full access.
--      Deleting stays admin-only; an owner cancels instead, which keeps the
--      record. Nobody but an admin can hand a meeting to someone else.
--   2. An owner may write and read the activity log of their own meetings, so
--      creating, editing and cancelling stays on the audit trail.
--   3. intern_users.can_send_email — off for everyone. An admin turns it on
--      per person (Users page). Only an admin can change it. The server checks
--      it on every send (api/google/gmail-send.ts).
--   4. A sender can read the emails they sent.
--
-- Run after 023, 024 and 026. Nothing is deleted. Safe to re-run.
-- Run this in Supabase -> SQL Editor, BEFORE deploying the app version that
-- opens Meetings to finance officers and team staff.

-- Roles that may own meetings, besides admin.
create or replace function public.is_meeting_owner_role() returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_user_role() in ('finance_officer', 'team_staff')
$$;

-- ── 1. Meetings: owners manage their own ─────────────────────────────────────
drop policy if exists "meetings_owner_select" on meetings;
drop policy if exists "meetings_owner_insert" on meetings;
drop policy if exists "meetings_owner_update" on meetings;
create policy "meetings_owner_select" on meetings for select to authenticated
  using (public.is_meeting_owner_role() and owner_id = auth.uid());
create policy "meetings_owner_insert" on meetings for insert to authenticated
  with check (public.is_meeting_owner_role() and owner_id = auth.uid());
create policy "meetings_owner_update" on meetings for update to authenticated
  using (public.is_meeting_owner_role() and owner_id = auth.uid())
  with check (public.is_meeting_owner_role() and owner_id = auth.uid());

-- An owner can also read the client and quotation their own meetings are
-- about (team staff can't read those lists otherwise), so the meeting shows
-- and keeps them.
drop policy if exists "meeting_owner_read_client" on clients;
create policy "meeting_owner_read_client" on clients for select to authenticated
  using (public.is_meeting_owner_role()
         and exists (select 1 from meetings m where m.client_id = clients.id and m.owner_id = auth.uid()));
drop policy if exists "meeting_owner_read_proposal" on proposals;
create policy "meeting_owner_read_proposal" on proposals for select to authenticated
  using (public.is_meeting_owner_role()
         and exists (select 1 from meetings m where m.proposal_id = proposals.id and m.owner_id = auth.uid()));

-- ── 2. Their meetings' activity log ──────────────────────────────────────────
-- Only the actions an owner can take, and only in their own name — so an
-- owner can't write "deleted by Admin" into the trail.
drop policy if exists "meeting_owner_insert" on document_activity_logs;
drop policy if exists "meeting_owner_read" on document_activity_logs;
create policy "meeting_owner_insert" on document_activity_logs for insert to authenticated
  with check (
    doc_type = 'meeting' and public.is_meeting_owner_role()
    and action in ('created', 'updated', 'cancelled')
    and performed_by in (select u.name from intern_users u where u.id = auth.uid()
                         union select u.email from intern_users u where u.id = auth.uid())
    and exists (select 1 from meetings m where m.id = doc_id and m.owner_id = auth.uid()));
create policy "meeting_owner_read" on document_activity_logs for select to authenticated
  using (
    doc_type = 'meeting' and public.is_meeting_owner_role()
    and exists (select 1 from meetings m where m.id = doc_id and m.owner_id = auth.uid()));

-- ── 3. Who may send email ────────────────────────────────────────────────────
alter table intern_users add column if not exists can_send_email boolean not null default false;

-- Same as migration 024, with can_send_email added to the admin-only fields.
create or replace function public.trg_intern_users_admin_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.current_user_role() = 'admin' then
    return new;
  end if;
  if new.role           is distinct from old.role
  or new.email          is distinct from old.email
  or new.required_hours is distinct from old.required_hours
  or new.completed_at   is distinct from old.completed_at
  or new.requested_role is distinct from old.requested_role
  or new.can_send_email is distinct from old.can_send_email then
    raise exception 'Only an admin can change a user''s role, email, required hours, completion or email permission.';
  end if;
  return new;
end;
$$;

-- ── 4. Senders see what they sent ────────────────────────────────────────────
drop policy if exists "email_own_read" on email_activity;
create policy "email_own_read" on email_activity for select to authenticated
  using (sent_by = auth.uid());

-- ── Check ────────────────────────────────────────────────────────────────────
-- Should list the three meeting owner policies.
select policyname, cmd from pg_policies
 where schemaname = 'public' and tablename = 'meetings' order by policyname;
