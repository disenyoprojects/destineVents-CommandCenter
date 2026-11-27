-- Access rules, duplicate-safe ledger, and collision-free record ids
--
-- Audit 1 (26 Nov 2026), P0-3, P0-4 and P0-7, applying the founder's access
-- decision of 25 Nov:
--   Admin            everything
--   Finance Officer  invoices, collections, expenses, receipts (and the
--                    statements, ledger and reports they need) — NOT payroll
--   Payroll          admin only
--   External acct.   read-only finance, no payroll (pending founder's OK)
--   Supervisor       no finance access (pending founder's OK) — Intern Center only
--   Interns, unapproved sign-ups: no HQ data
--
-- What this changes:
--   1. Users: only an admin can change anyone's role or remove a user (a
--      supervisor could make themselves admin). Unapproved sign-ups can only
--      see their own row, not every user's name and email.
--   2. Finance tables: statements of billing, invoices, expenses, purchase
--      orders, payments and their line items were either admin-only (so the
--      Finance Officer saw empty screens) or open to every logged-in user,
--      interns and unapproved sign-ups included. Now: admin + finance officer
--      manage; external accountant reads. Payroll and BIR filings stay admin-only.
--   3. Ledger, accounts, founder capital, budgets, receipts: supervisors no
--      longer read them.
--   4. Clients, projects, quotations, contracts: admin manages; the finance
--      officer reads them (to bill), and may update a project (billing moves
--      its stage).
--   5. Activity logs: only finance roles read or write them. Intern Center
--      audit entries can only be written in your own name.
--   6. A Cash Ledger entry can be posted only once per source document.
--   7. New records get ids from a counter instead of the clock — two records
--      saved in the same second used to clash.
--   8. Only an admin can change a user's role, email, required hours or
--      completion date (users still edit their own name, school, program).
--   9. Payroll rows in the Cash Ledger are admin-only, like payroll itself.
--  10. A public event registration can't be created already marked paid.
--
-- Safe to re-run. Run in Supabase -> SQL Editor, BEFORE deploying the matching
-- app version (it sends the user's sign-in with payment links and AI requests).

-- ── Role groups ──────────────────────────────────────────────────────────────
create or replace function public.is_finance_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_user_role() in ('admin', 'finance_officer')
$$;

create or replace function public.is_finance_reader() returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_user_role() in ('admin', 'finance_officer', 'external_accountant')
$$;

-- ── 1. Users ─────────────────────────────────────────────────────────────────
drop policy if exists "read_all_users" on intern_users;
create policy "read_all_users" on intern_users for select to authenticated
  using (id = auth.uid() or coalesce(public.current_user_role(), 'pending') <> 'pending');

drop policy if exists "admin_write_users" on intern_users;
create policy "admin_write_users" on intern_users for all to authenticated
  using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

-- ── 2. Finance documents ─────────────────────────────────────────────────────
-- Drops every earlier policy on these tables by name, then applies one pair.
do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'statements_of_billing', 'sob_line_items', 'invoices', 'invoice_line_items',
    'bills', 'purchase_orders', 'purchase_order_line_items'
  ]
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on %I', p.policyname, t);
    end loop;
    execute format('alter table %I enable row level security', t);
    execute format($f$create policy "finance_manage" on %I for all to authenticated
      using (public.is_finance_manager()) with check (public.is_finance_manager())$f$, t);
    execute format($f$create policy "finance_read" on %I for select to authenticated
      using (public.is_finance_reader())$f$, t);
  end loop;
end $$;

-- Payments: written only by the server (service role); finance roles read.
drop policy if exists "payments_read_authenticated" on payments;
drop policy if exists "finance_read" on payments;
create policy "finance_read" on payments for select to authenticated
  using (public.is_finance_reader());

-- ── 3. Ledger, accounts, founder capital, budgets — no supervisor ────────────
do $$
declare
  t text;
begin
  foreach t in array array['financial_accounts', 'cash_ledger', 'founder_capital', 'budgets'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists "finance_write" on %I', t);
    execute format('drop policy if exists "finance_read" on %I', t);
    execute format('drop policy if exists "admin_only" on %I', t);
    execute format($f$create policy "finance_write" on %I for all to authenticated
      using (public.is_finance_manager()) with check (public.is_finance_manager())$f$, t);
    execute format($f$create policy "finance_read" on %I for select to authenticated
      using (public.is_finance_reader())$f$, t);
  end loop;
end $$;

-- Receipts (migration 022): same readers, minus supervisor.
drop policy if exists "finance_attachments_read" on finance_attachments;
create policy "finance_attachments_read" on finance_attachments
  for select to authenticated
  using (
    public.is_finance_reader()
    and (record_type <> 'bill' or exists (select 1 from bills b where b.id = record_id))
  );

drop policy if exists "finance_receipts_select" on storage.objects;
create policy "finance_receipts_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and public.is_finance_reader());

-- ── 4. Clients, projects, quotations, contracts ──────────────────────────────
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['clients', 'projects', 'proposals', 'proposal_line_items', 'contracts'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on %I', p.policyname, t);
    end loop;
    execute format('alter table %I enable row level security', t);
    execute format($f$create policy "admin_manage" on %I for all to authenticated
      using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin')$f$, t);
    execute format($f$create policy "finance_read" on %I for select to authenticated
      using (public.is_finance_reader())$f$, t);
  end loop;
end $$;

-- Raising a statement moves the project along the billing pipeline.
drop policy if exists "finance_update_projects" on projects;
create policy "finance_update_projects" on projects for update to authenticated
  using (public.is_finance_manager()) with check (public.is_finance_manager());

-- ── 5. Activity and audit logs ───────────────────────────────────────────────
drop policy if exists "Authenticated users can read activity logs" on document_activity_logs;
drop policy if exists "Authenticated users can insert activity logs" on document_activity_logs;
drop policy if exists "finance_read" on document_activity_logs;
drop policy if exists "finance_insert" on document_activity_logs;
create policy "finance_read" on document_activity_logs for select to authenticated
  using (public.is_finance_reader());
create policy "finance_insert" on document_activity_logs for insert to authenticated
  with check (public.is_finance_manager());

drop policy if exists "auth_insert_logs" on intern_audit_logs;
create policy "auth_insert_logs" on intern_audit_logs for insert to authenticated
  with check (performed_by = auth.uid());

-- ── 6. One ledger entry per source document ──────────────────────────────────
-- If duplicates already exist the index is skipped and listed below — fix by
-- hand (archive the extra row), then re-run.
do $$
begin
  if not exists (
    select 1 from cash_ledger
     where source_type is not null and source_id is not null
     group by source_type, source_id having count(*) > 1
  ) then
    create unique index if not exists cash_ledger_one_per_source
      on cash_ledger (source_type, source_id)
      where source_type is not null and source_id is not null;
  else
    raise notice 'Duplicate ledger postings exist — unique index NOT created. See the check below.';
  end if;
end $$;

-- ── 7. Record ids from a counter, not the clock ──────────────────────────────
-- Each table keeps every existing id. The counter starts above both the
-- highest id and the current clock value, so new ids never meet old ones.
do $$
declare
  t text;
  seq text;
  start_at bigint;
begin
  foreach t in array array[
    'clients', 'proposals', 'partners', 'invoices', 'bills', 'payroll_runs', 'documents',
    'projects', 'impact_entries', 'meetings', 'events', 'event_registrations',
    'bir_filings', 'budgets', 'cash_ledger', 'financial_accounts', 'founder_capital'
  ]
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Only tables whose id still defaults to the clock.
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = t and column_name = 'id'
         and column_default ilike '%epoch%'
    ) then continue; end if;

    seq := t || '_id_seq';
    execute format('select greatest(coalesce(max(id), 0), extract(epoch from now())::bigint) + 1 from %I', t)
      into start_at;
    execute format('create sequence if not exists %I start with %s', seq, start_at);
    execute format('alter sequence %I owned by %I.id', seq, t);
    -- The public event sign-up form inserts without logging in (anon), so every
    -- role that may insert needs to be able to draw the next id.
    execute format('grant usage, select on sequence %I to anon, authenticated, service_role', seq);
    execute format('alter table %I alter column id set default nextval(%L)', t, seq);
  end loop;
end $$;

-- ── 8. Fields only an admin may change on a user ─────────────────────────────
-- A user may edit their own name, school and program (intern_update_own_profile)
-- but not their role, email, required hours, completion date or requested role.
-- Server-side calls (signup trigger, /api/admin/*) have no signed-in user and
-- are left alone.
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
  or new.requested_role is distinct from old.requested_role then
    raise exception 'Only an admin can change a user''s role, email, required hours or completion.';
  end if;
  return new;
end;
$$;

drop trigger if exists intern_users_admin_fields on intern_users;
create trigger intern_users_admin_fields
  before update on intern_users
  for each row execute function public.trg_intern_users_admin_fields();

-- ── 9. Payroll stays admin-only inside the Cash Ledger too ───────────────────
-- Each payroll run posts a ledger row naming the person and their pay, so the
-- ledger policies above exclude those rows for everyone but an admin.
drop policy if exists "finance_write" on cash_ledger;
drop policy if exists "finance_read" on cash_ledger;
create policy "finance_write" on cash_ledger for all to authenticated
  using (public.is_finance_manager()
         and (source_type is distinct from 'payroll' or public.current_user_role() = 'admin'))
  with check (public.is_finance_manager()
         and (source_type is distinct from 'payroll' or public.current_user_role() = 'admin'));
create policy "finance_read" on cash_ledger for select to authenticated
  using (public.is_finance_reader()
         and (source_type is distinct from 'payroll' or public.current_user_role() = 'admin'));

-- ── 10. Public event sign-up can't arrive already "paid" ─────────────────────
-- Visitors register without logging in. They could send payment_status 'paid'
-- themselves and skip paying; now a new registration can only be unpaid.
do $$
begin
  if to_regclass('public.event_registrations') is null then return; end if;
  drop policy if exists "public_register" on event_registrations;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'event_registrations'
                and column_name = 'payment_status') then
    create policy "public_register" on event_registrations for insert to anon
      with check ((payment_status is null or payment_status = 'pending') and payment_id is null);
  else
    create policy "public_register" on event_registrations for insert to anon
      with check (true);
  end if;
end $$;

-- ── Checks (read-only) — read these after running ────────────────────────────

-- a) Every rule on event registrations. If one lets "anon" SELECT, it exposes
--    every registrant's name, email and phone — tell Gab before deploying.
select policyname, roles, cmd from pg_policies where tablename = 'event_registrations';

-- b) Duplicate ledger postings (expect no rows).
select source_type, source_id, count(*) as rows
  from cash_ledger
 where source_type is not null and source_id is not null
 group by source_type, source_id
having count(*) > 1;

-- c) Tables whose id still comes from the clock (expect no rows).
select table_name
  from information_schema.columns
 where table_schema = 'public' and column_name = 'id' and column_default ilike '%epoch%';

-- d) Every role in use, so the access rules above can be checked against real accounts.
select role, count(*) as users from intern_users group by role order by role;
