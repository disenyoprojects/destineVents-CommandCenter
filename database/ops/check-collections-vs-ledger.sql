-- Do Collections and the Cash Ledger agree?
--
-- November handover §12: "Collections reconcile with the Cash Ledger". Every
-- Paid receipt (invoice / OR) should have exactly one Cash Ledger row posted
-- from it (source_type = 'invoice'), for the same amount, and no ledger row
-- should point at a receipt that is not Paid.
--
-- This file is READ-ONLY. It changes nothing. Run it in Supabase -> SQL Editor
-- and read each result. Empty results for 2, 3 and 4 mean everything agrees.

-- 1. Month by month: money collected on receipts vs money in the ledger from
--    receipts. The two columns should match; "difference" should be 0.
with collected as (
  select to_char(coalesce(payment_date::date, date::date), 'YYYY-MM') as month, sum(amount) as on_receipts
    from invoices
   where status = 'Paid' and archived_at is null
   group by 1
), posted as (
  select to_char(txn_date, 'YYYY-MM') as month, sum(cash_in) as in_ledger
    from cash_ledger
   where source_type = 'invoice'
   group by 1
)
select coalesce(c.month, p.month) as month,
       coalesce(c.on_receipts, 0) as on_receipts,
       coalesce(p.in_ledger, 0)   as in_ledger,
       coalesce(c.on_receipts, 0) - coalesce(p.in_ledger, 0) as difference
  from collected c full join posted p on p.month = c.month
 order by 1;

-- 2. Paid receipts with NO ledger row. Fix: open the receipt in Receivables
--    and save it again — saving posts it. (Historical imports are listed here
--    on purpose; see import-historical-sobs: link or post them by hand.)
select i.id, i.or_num, i.client, i.amount, i.payment_date
  from invoices i
 where i.status = 'Paid' and i.archived_at is null
   and not exists (select 1 from cash_ledger l where l.source_type = 'invoice' and l.source_id = i.id)
 order by i.payment_date;

-- 3. Ledger rows whose amount differs from their receipt.
select l.id as ledger_id, i.or_num, i.amount as receipt_amount, l.cash_in as ledger_amount, l.txn_date
  from cash_ledger l
  join invoices i on i.id = l.source_id
 where l.source_type = 'invoice'
   and l.cash_in <> i.amount
 order by l.txn_date;

-- 4. Ledger rows posted from a receipt that is no longer Paid, archived, or
--    gone. These count cash the receivables screens no longer show.
select l.id as ledger_id, l.source_id as invoice_id, i.or_num, i.status, i.archived_at, l.cash_in, l.txn_date
  from cash_ledger l
  left join invoices i on i.id = l.source_id
 where l.source_type = 'invoice'
   and (i.id is null or i.status <> 'Paid' or i.archived_at is not null)
 order by l.txn_date;

-- 5. For information: client money in the ledger NOT linked to any receipt
--    (typed in by hand, or from the earlier 2026 spreadsheet import). Not an
--    error by itself — but if the same payment also has a receipt, it is
--    counted twice.
select l.id, l.txn_date, l.category, l.cash_in, l.description
  from cash_ledger l
 where coalesce(l.source_type, '') <> 'invoice'
   and l.category in ('Client Payment', 'Sales', 'Affiliate Sales', 'Team Fee')
   and l.cash_in > 0
 order by l.txn_date;
