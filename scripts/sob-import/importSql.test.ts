import { describe, it, expect } from 'vitest';
import { parseCsv, buildImportSql } from './importSql.mjs';

const HEAD = 'sob_num,client,project_code,issue_date,due_date,amount,currency,outcome,superseded_by,description,notes';
const PAY_HEAD = 'sob_num,or_num,amount,date,method,reference';
const sheet = (...rows: string[]) => [HEAD, ...rows].join('\n');
const pays = (...rows: string[]) => [PAY_HEAD, ...rows].join('\n');

describe('parseCsv', () => {
  it('reads quoted fields with commas, quotes and line breaks', () => {
    const rows = parseCsv('a,b\n"x, y","say ""hi""\nthere"\n');
    expect(rows).toEqual([{ a: 'x, y', b: 'say "hi"\nthere' }]);
  });
});

describe('buildImportSql', () => {
  it('writes a statement and its part payment, guarded so it can run twice', () => {
    const r = buildImportSql(
      sheet('SOB-1,Acme,PRJ-1,2026-03-05,2026-04-04,"50,000",PHP,Partially Paid,,Website,'),
      pays('SOB-1,OR-1,25000,2026-03-10,Bank Transfer,'),
    );
    expect(r.errors).toBeUndefined();
    expect(r.sql).toContain("'Partially Paid'");
    expect(r.sql).toContain('50000');
    expect(r.sql).toContain("where not exists (select 1 from statements_of_billing where sob_num = 'SOB-1')");
    expect(r.sql).toContain("not exists (select 1 from invoices where or_num = 'OR-1')");
    expect(r.sql).not.toMatch(/insert into cash_ledger/);
  });

  it('escapes quotes so a client name cannot break the SQL', () => {
    const r = buildImportSql(sheet("SOB-1,O'Brien'); drop table invoices;--,,2026-03-05,,1000,PHP,Active,,,"));
    expect(r.sql).toContain("'O''Brien''); drop table invoices;--'");
  });

  it('writes nothing and lists every problem with its row', () => {
    const r = buildImportSql(sheet(
      ',Acme,,2026-13-01,,0,EUR,Done,,,',
      'SOB-2,,,2026-03-05,,1000,PHP,Superseded,SOB-9,,',
    ));
    expect(r.sql).toBeUndefined();
    expect(r.errors).toEqual(expect.arrayContaining([
      'statements row 2: SOB number is missing',
      'statements row 2: issue_date must be YYYY-MM-DD',
      'statements row 2: amount must be above 0',
      'statements row 2: currency must be PHP or USD',
      expect.stringContaining('statements row 2: outcome must be one of'),
      'statements row 3: client is missing',
      'statements row 3: superseded_by SOB-9 is not in the sheet',
    ]));
  });

  it('checks the outcome against the payments', () => {
    const paid = buildImportSql(sheet('SOB-1,Acme,,2026-03-05,,1000,PHP,Completed & Paid,,,'), pays('SOB-1,OR-1,600,2026-03-10,,'));
    expect(paid.errors?.[0]).toContain('marked paid, but payments add up to 600 of 1000');
    const over = buildImportSql(sheet('SOB-1,Acme,,2026-03-05,,1000,PHP,Partially Paid,,,'), pays('SOB-1,OR-1,1200,2026-03-10,,'));
    expect(over.errors?.join(' ')).toContain('more than the 1000 billed');
    const unpaid = buildImportSql(sheet('SOB-1,Acme,,2026-03-05,,1000,PHP,Completed but Unpaid,,,'), pays('SOB-1,OR-1,100,2026-03-10,,'));
    expect(unpaid.errors?.[0]).toContain('marked unpaid, but has payments');
  });

  it('refuses payments for unknown statements and repeated OR numbers', () => {
    const r = buildImportSql(sheet('SOB-1,Acme,,2026-03-05,,1000,PHP,Partially Paid,,,'),
      pays('SOB-1,OR-1,100,2026-03-10,,', 'SOB-1,OR-1,100,2026-03-11,,', 'SOB-7,OR-2,100,2026-03-11,,'));
    expect(r.errors).toEqual(expect.arrayContaining([
      'payments row 3: OR-1 appears twice',
      'payments row 4: SOB SOB-7 is not in the statements sheet',
    ]));
  });

  it('links a superseded statement to its replacement', () => {
    const r = buildImportSql(sheet(
      'SOB-1,Acme,,2026-03-05,,1000,PHP,Superseded,SOB-2,,',
      'SOB-2,Acme,,2026-03-20,,1200,PHP,Active,,,',
    ));
    expect(r.sql).toContain("set superseded_by = (select id from statements_of_billing where sob_num = 'SOB-2')");
  });

  it('stops before changing anything if a SOB, OR or project code clashes with the database', () => {
    const r = buildImportSql(sheet('SOB-1,Acme,PRJ-9,2026-03-05,,1000,PHP,Partially Paid,,,'), pays('SOB-1,OR-1,100,2026-03-10,,'));
    const guardAt = r.sql.indexOf('do $$');
    expect(guardAt).toBeGreaterThan(r.sql.indexOf('begin;'));
    expect(guardAt).toBeLessThan(r.sql.indexOf('insert into statements_of_billing'));
    expect(r.sql).toContain("where sob_num in ('SOB-1')");
    expect(r.sql).toContain("where or_num in ('OR-1')");
    expect(r.sql).toContain("unnest(array['PRJ-9'])");
  });
});

