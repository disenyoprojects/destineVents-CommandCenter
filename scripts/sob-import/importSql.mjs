// Turns the reviewed historical SOB sheet (handover §2, plan Step 4) into one
// SQL file to run in Supabase. Pure: CSV text in, { errors } or { sql } out.
// Unit-tested in importSql.test.ts.
//
// Two sheets, exported as CSV:
//   statements.csv  sob_num, client, project_code, issue_date, due_date, amount,
//                   currency, outcome, superseded_by, description, notes
//   payments.csv    sob_num, or_num, amount, date, method, reference
//
// Rules:
// - Nothing is written if any row has a problem; every problem is listed with
//   its row number, so the sheet can be fixed and run again.
// - Before writing anything, the file checks the database: if any SOB or OR
//   number in the sheet is already in HQ, or a project code doesn't exist, it
//   stops with the list and changes nothing. That keeps an imported payment
//   from landing on a statement someone already entered by hand, and makes a
//   second run stop instead of doubling anything. Inserts are also guarded.
// - Payments become Paid receipts against their statement (one OR per
//   payment). They are NOT posted to the Cash Ledger here: earlier imports
//   already put 2026 cash there, and posting again would count it twice. The
//   file ends with a check listing imported payments that have no matching
//   ledger row, to post or link by hand.

export const OUTCOMES = {
  'Active':               'Sent',
  'Completed & Paid':     'Paid',
  'Completed but Unpaid': 'Sent',
  'Partially Paid':       'Partially Paid',
  'Cancelled':            'Cancelled',
  'Superseded':           'Superseded',
};

// Minimal RFC 4180 reader: quoted fields, doubled quotes, commas and line
// breaks inside quotes. Returns rows of trimmed strings keyed by header.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header = [], ...body] = rows.filter(r => r.some(c => c.trim() !== ''));
  const keys = header.map(h => h.trim().toLowerCase());
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = s => DATE_RE.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const money = s => Number(String(s).replace(/[₱,\s]/g, ''));
const q = v => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const round2 = n => Math.round(n * 100) / 100;

function checkStatements(statements) {
  const errors = [];
  const seen = new Set();
  statements.forEach((s, i) => {
    const at = `statements row ${i + 2}`;
    if (!s.sob_num) errors.push(`${at}: SOB number is missing`);
    else if (seen.has(s.sob_num)) errors.push(`${at}: ${s.sob_num} appears twice`);
    seen.add(s.sob_num);
    if (!s.client) errors.push(`${at}: client is missing`);
    if (!isDate(s.issue_date)) errors.push(`${at}: issue_date must be YYYY-MM-DD`);
    if (s.due_date && !isDate(s.due_date)) errors.push(`${at}: due_date must be YYYY-MM-DD or blank`);
    if (!(money(s.amount) > 0)) errors.push(`${at}: amount must be above 0`);
    if (s.currency && !['PHP', 'USD'].includes(s.currency.toUpperCase())) errors.push(`${at}: currency must be PHP or USD`);
    if (!(s.outcome in OUTCOMES)) errors.push(`${at}: outcome must be one of: ${Object.keys(OUTCOMES).join(', ')}`);
    if (s.outcome === 'Superseded' && !s.superseded_by && !s.notes) errors.push(`${at}: say which SOB replaced it, or add a note`);
  });
  statements.forEach((s, i) => {
    if (s.superseded_by && !seen.has(s.superseded_by)) {
      errors.push(`statements row ${i + 2}: superseded_by ${s.superseded_by} is not in the sheet`);
    }
  });
  return errors;
}

function checkPayments(statements, payments) {
  const errors = [];
  const bySob = new Map(statements.map(s => [s.sob_num, s]));
  const ors = new Set();
  const paidBySob = new Map();
  payments.forEach((p, i) => {
    const at = `payments row ${i + 2}`;
    if (!bySob.has(p.sob_num)) errors.push(`${at}: SOB ${p.sob_num || '(blank)'} is not in the statements sheet`);
    if (!p.or_num) errors.push(`${at}: OR number is missing`);
    else if (ors.has(p.or_num)) errors.push(`${at}: ${p.or_num} appears twice`);
    ors.add(p.or_num);
    if (!(money(p.amount) > 0)) errors.push(`${at}: amount must be above 0`);
    if (!isDate(p.date)) errors.push(`${at}: date must be YYYY-MM-DD`);
    paidBySob.set(p.sob_num, round2((paidBySob.get(p.sob_num) ?? 0) + (money(p.amount) || 0)));
  });
  statements.forEach((s, i) => {
    const paid = paidBySob.get(s.sob_num) ?? 0;
    const billed = round2(money(s.amount));
    const at = `statements row ${i + 2} (${s.sob_num})`;
    if (paid > billed) errors.push(`${at}: payments add up to ${paid}, more than the ${billed} billed`);
    if (s.outcome === 'Completed & Paid' && paid !== billed) errors.push(`${at}: marked paid, but payments add up to ${paid} of ${billed}`);
    if (s.outcome === 'Partially Paid' && !(paid > 0 && paid < billed)) errors.push(`${at}: marked partially paid, but payments add up to ${paid} of ${billed}`);
    if (['Active', 'Completed but Unpaid'].includes(s.outcome) && paid > 0) errors.push(`${at}: marked unpaid, but has payments — use Partially Paid or Completed & Paid`);
    if (['Cancelled', 'Superseded'].includes(s.outcome) && paid > 0) errors.push(`${at}: ${s.outcome.toLowerCase()} statements can't have payments — record them on the replacing SOB`);
  });
  return errors;
}

function statementSql(s) {
  const amount = round2(money(s.amount));
  const note = [`Imported: ${s.outcome}.`, s.notes].filter(Boolean).join(' ');
  return `insert into statements_of_billing
  (sob_num, client, project_id, issue_date, due_date, currency, subtotal, discount, vat_amount, total_amount, status, description, outcome_note)
select ${q(s.sob_num)}, ${q(s.client)}, ${s.project_code ? `(select id from projects where code = ${q(s.project_code)} limit 1)` : 'null'},
  ${q(s.issue_date)}, ${q(s.due_date || null)}, ${q((s.currency || 'PHP').toUpperCase())}, ${amount}, 0, 0, ${amount},
  ${q(OUTCOMES[s.outcome])}, ${q(s.description || null)}, ${q(note)}
where not exists (select 1 from statements_of_billing where sob_num = ${q(s.sob_num)});`;
}

function paymentSql(p) {
  const amount = round2(money(p.amount));
  return `insert into invoices
  (or_num, client, amount, status, date, payment_date, due, project_id, sob_id, payment_method, payment_reference, notes)
select ${q(p.or_num)}, s.client, ${amount}, 'Paid', ${q(p.date)}, ${q(p.date)}, s.due_date, s.project_id, s.id,
  ${q(p.method || null)}, ${q(p.reference || null)}, ${q(`Imported payment against ${p.sob_num}`)}
from statements_of_billing s
where s.sob_num = ${q(p.sob_num)}
  and not exists (select 1 from invoices where or_num = ${q(p.or_num)});`;
}

export function buildImportSql(statementsCsv, paymentsCsv = '') {
  const statements = parseCsv(statementsCsv);
  const payments = paymentsCsv ? parseCsv(paymentsCsv) : [];
  if (!statements.length) return { errors: ['The statements sheet has no rows'] };
  const errors = [...checkStatements(statements), ...checkPayments(statements, payments)];
  if (errors.length) return { errors };

  const sobList = statements.map(s => q(s.sob_num)).join(', ');
  const orList = payments.map(p => q(p.or_num)).join(', ');
  const codes = [...new Set(statements.map(s => s.project_code).filter(Boolean))];
  const guard = `do $$
declare clash text;
begin
  select string_agg(sob_num, ', ') into clash from statements_of_billing where sob_num in (${sobList});
  if clash is not null then
    raise exception 'Already in HQ: %. Remove these from the sheet (or this file was already run). Nothing was changed.', clash;
  end if;${orList ? `
  select string_agg(or_num, ', ') into clash from invoices where or_num in (${orList});
  if clash is not null then
    raise exception 'OR numbers already in HQ: %. Nothing was changed.', clash;
  end if;` : ''}${codes.length ? `
  select string_agg(c, ', ') into clash from unnest(array[${codes.map(q).join(', ')}]) as c
   where not exists (select 1 from projects p where p.code = c);
  if clash is not null then
    raise exception 'Unknown project codes: %. Check the codes on the Projects page. Nothing was changed.', clash;
  end if;` : ''}
end $$;`;
  const supersede = statements.filter(s => s.superseded_by).map(s =>
    `update statements_of_billing set superseded_by = (select id from statements_of_billing where sob_num = ${q(s.superseded_by)})
 where sob_num = ${q(s.sob_num)} and superseded_by is null;`);
  const sql = [
    '-- Historical SOB import — generated by scripts/import-historical-sobs.mjs',
    `-- ${statements.length} statements, ${payments.length} payments. Safe to run twice.`,
    '-- Run in Supabase -> SQL Editor after migrations 021 and 025.',
    'begin;',
    guard,
    ...statements.map(statementSql),
    ...supersede,
    ...payments.map(paymentSql),
    'commit;',
    '',
    '-- Check 1: billed, collected and owed per imported statement.',
    `select s.sob_num, s.client, s.status, s.total_amount as billed,
       coalesce(sum(i.amount) filter (where i.status = 'Paid'), 0) as collected,
       s.total_amount - coalesce(sum(i.amount) filter (where i.status = 'Paid'), 0) as outstanding
  from statements_of_billing s left join invoices i on i.sob_id = s.id
 where s.sob_num in (${sobList})
 group by s.id order by s.issue_date;`,
    '',
    '-- Check 2: imported payments with no Cash Ledger row of the same amount within 3 days.',
    '-- Each one is either missing from the ledger (post it) or recorded under another date.',
    `select i.or_num, i.amount, i.payment_date
  from invoices i
 where i.notes like 'Imported payment against %'
   and not exists (
     select 1 from cash_ledger l
      where l.cash_in = i.amount
        and l.txn_date between i.payment_date::date - 3 and i.payment_date::date + 3)
 order by i.payment_date;`,
    '',
  ].join('\n\n');
  return { sql, counts: { statements: statements.length, payments: payments.length } };
}
