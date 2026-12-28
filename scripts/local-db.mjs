import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdirSync, readFileSync } from 'node:fs';

export const sqlFiles = dir => readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
export const sql = file => readFileSync(file, 'utf8');

export async function openLocalDb(directory) {
  const db = new PGlite({ dataDir: directory,  extensions: { pgcrypto } });
  if ((await db.query("select to_regclass('auth.users') as users")).rows[0].users) return db;
  await db.transaction(async tx => {
    await tx.exec(sql('scripts/local-auth.sql'));
    for (const file of sqlFiles('supabase/migrations')) {
      let source = sql('supabase/migrations/' + file);
      // No network extensions or scheduled dispatch in the isolated database.
      if (file === '20260901150000_drain_notification_outbox.sql') {
        source = source.replace(/^create extension .*;$/gm, '').replace(/select cron\.unschedule[^]*?comment on function/, 'comment on function');
      }
      try { await tx.exec(source); }
      catch (error) { console.error(file); throw error; }
    }
  });
  return db;
}

export function report(error) {
  console.error(error.message, error.detail ?? '', error.where ?? '', error.hint ?? '');
  if (error.position) console.error(error.query?.slice(Math.max(0,error.position-80),Number(error.position)+100));
  process.exitCode = 1;
}
