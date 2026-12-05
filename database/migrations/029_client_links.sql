-- Link billing records to their client by id, not only by name
--
-- Audit 2, section 3: "Statement / receipt / project → client (by ID) —
-- client profitability that survives renames". Projects, quotations,
-- contracts, statements of billing and receipts store the client as typed
-- text; a client renamed, or a name typed with different spacing or case,
-- split their figures.
--
-- What this does:
--   1. Adds client_id (→ clients.id) beside the existing client name on
--      projects, proposals, contracts, statements_of_billing and invoices.
--      The name column is kept and still shown.
--   2. Fills client_id for existing rows where the name matches exactly one
--      client, ignoring case and extra spaces. Names that match no client, or
--      more than one, are left unlinked and listed by the check below.
--   3. A trigger keeps it filled in: whenever a row is saved with a client
--      name, client_id is set from it — from every screen and the import.
--      Once linked, renaming the client doesn't break the link.
--
-- Nothing is deleted. Safe to re-run. Run in Supabase -> SQL Editor.

create or replace function public.client_id_for(client_name text) returns bigint
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(id) end
    from clients
   where lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))
       = lower(regexp_replace(btrim(client_name), '\s+', ' ', 'g'))
$$;

-- Used only by the triggers below. Not callable through the API: otherwise
-- anyone could test which company names are clients.
revoke execute on function public.client_id_for(text) from public, anon, authenticated;

create or replace function public.trg_link_client_id() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.client is null or btrim(new.client) = '' then
    new.client_id := null;
  elsif tg_op = 'INSERT' or new.client is distinct from old.client or new.client_id is null then
    new.client_id := public.client_id_for(new.client);
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['projects', 'proposals', 'contracts', 'statements_of_billing', 'invoices'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I add column if not exists client_id bigint references clients(id) on delete set null', t);
    execute format('create index if not exists %I on %I (client_id)', t || '_client_id_idx', t);
    execute format('update %I set client_id = public.client_id_for(client) where client_id is null and client is not null', t);
    execute format('drop trigger if exists %I on %I', t || '_link_client', t);
    execute format('create trigger %I before insert or update of client, client_id on %I
                      for each row execute function public.trg_link_client_id()', t || '_link_client', t);
  end loop;
end $$;

-- When a client is added or renamed, records typed with that name and not
-- linked yet are linked now — otherwise a record saved before its client
-- existed would stay unlinked for good.
create or replace function public.trg_clients_relink() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t text;
begin
  foreach t in array array['projects', 'proposals', 'contracts', 'statements_of_billing', 'invoices'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('update %I set client_id = public.client_id_for(client) where client_id is null and client is not null', t);
  end loop;
  return null;
end;
$$;

drop trigger if exists clients_relink on clients;
create trigger clients_relink
  after insert or update of name on clients
  for each statement execute function public.trg_clients_relink();

-- ── Check ────────────────────────────────────────────────────────────────────
-- Client names that couldn't be linked: no client by that name, or two
-- clients sharing it. Fix the name on the record (or merge the clients) and
-- save it again — the trigger links it.
select 'project' as kind, client, count(*) from projects where client is not null and client_id is null group by client
union all
select 'statement', client, count(*) from statements_of_billing where client is not null and client_id is null group by client
union all
select 'receipt', client, count(*) from invoices where client is not null and client_id is null group by client
order by 1, 2;
