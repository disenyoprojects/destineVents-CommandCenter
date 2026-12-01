-- Monthly retainers
--
-- November handover §4. A contract can now be billed a fixed fee every month
-- for a set number of months (Ongkoleyt: ₱1,500 a month, 6-month minimum).
-- Each month's bill is an ordinary Statement of Billing that points back at
-- the contract and the month it covers, so collections and the P&L count it
-- like any other statement. Months not yet billed are never counted as cash or
-- revenue — the app works out what is left (recurringCalc.ts).
--
-- What this adds:
--   1. contracts.billing_type ('one_time' or 'recurring'), monthly_fee,
--      billing_day (1–28) and term_months. Every existing contract stays
--      'one_time'.
--   2. statements_of_billing.contract_id and billing_month (first of the
--      month the statement covers).
--   3. At most one live statement per contract per month, so a month can't be
--      billed twice. A cancelled or superseded one frees the month again.
--
-- Nothing is deleted or rewritten. Safe to re-run.
--
-- Run this in Supabase -> SQL Editor, BEFORE deploying the app version that
-- shows the Retainers panel (it reads and writes these columns).

-- ── 1. Recurring terms on the contract ───────────────────────────────────────
alter table contracts
  add column if not exists billing_type text not null default 'one_time',
  add column if not exists monthly_fee  numeric(14,2),
  add column if not exists billing_day  smallint,
  add column if not exists term_months  smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_billing_type_check') then
    alter table contracts add constraint contracts_billing_type_check
      check (billing_type in ('one_time', 'recurring'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contracts_billing_day_check') then
    alter table contracts add constraint contracts_billing_day_check
      check (billing_day is null or billing_day between 1 and 28);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contracts_term_months_check') then
    alter table contracts add constraint contracts_term_months_check
      check (term_months is null or term_months > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contracts_monthly_fee_check') then
    alter table contracts add constraint contracts_monthly_fee_check
      check (monthly_fee is null or monthly_fee >= 0);
  end if;
end $$;

-- ── 2. Which retainer month a statement bills ────────────────────────────────
alter table statements_of_billing
  add column if not exists contract_id   bigint references contracts(id) on delete set null,
  add column if not exists billing_month date;

create index if not exists sob_contract_id_idx on statements_of_billing (contract_id);

-- ── 3. One live statement per contract per month ─────────────────────────────
create unique index if not exists sob_contract_month_uniq
  on statements_of_billing (contract_id, billing_month)
  where contract_id is not null
    and billing_month is not null
    and archived_at is null
    and status not in ('Cancelled', 'Superseded');

-- ── Check ────────────────────────────────────────────────────────────────────
-- Should list the six new columns.
select table_name, column_name, data_type
  from information_schema.columns
 where (table_name = 'contracts' and column_name in ('billing_type', 'monthly_fee', 'billing_day', 'term_months'))
    or (table_name = 'statements_of_billing' and column_name in ('contract_id', 'billing_month'))
 order by table_name, column_name;
