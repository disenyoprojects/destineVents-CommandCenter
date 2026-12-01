// Builds the historical SOB import SQL from the reviewed sheets (handover §2).
// It only WRITES a .sql file — it never touches the database. You read it,
// then run it yourself in Supabase -> SQL Editor.
//
//   node scripts/import-historical-sobs.mjs statements.csv payments.csv > import.sql
//
// The column layout is in database/ops/historical-sobs-template/. If any row
// has a problem, nothing is written and every problem is listed.
import { readFileSync } from 'node:fs';
import { buildImportSql } from './sob-import/importSql.mjs';

const [statementsPath, paymentsPath] = process.argv.slice(2);
if (!statementsPath) {
  process.stderr.write('Usage: node scripts/import-historical-sobs.mjs statements.csv [payments.csv] > import.sql\n');
  process.exit(1);
}

try {
  const result = buildImportSql(
    readFileSync(statementsPath, 'utf8'),
    paymentsPath ? readFileSync(paymentsPath, 'utf8') : '',
  );
  if (result.errors) {
    process.stderr.write(`Nothing written — fix these rows and run again:\n${result.errors.map(e => `  • ${e}`).join('\n')}\n`);
    process.exit(2);
  }
  process.stdout.write(result.sql);
  process.stderr.write(`OK: ${result.counts.statements} statements, ${result.counts.payments} payments.\n`);
} catch (error) {
  process.stderr.write(`Could not read the sheets: ${error.message}\n`);
  process.exit(1);
}
