import { openLocalDb, sqlFiles, sql, report } from './local-db.mjs';

async function run() {
  const db = await openLocalDb();
  for (const file of sqlFiles('supabase/tests')) {
    try {
      await db.exec(sql('supabase/tests/' + file).replace(/^\\(set ON_ERROR_STOP on|timing off)$/gm, ''));
      console.log('PASS', file);
    } catch (error) {
      console.error('FAIL', file);
      report(error);
      await db.exec('rollback');
    }
  }
  await db.close();
}
run().catch(report);
