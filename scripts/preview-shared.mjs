import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { openLocalDb, sqlFiles, sql, report } from './local-db.mjs';

import { sample, seed } from './shared-sample.mjs';

const origin = 'http://127.0.0.1:8427';
const api = '127.0.0.1:8418';
const hash = createHash('sha256').update(seed).update(sql('scripts/local-auth.sql'));
for (const f of sqlFiles('supabase/migrations')) hash.update(sql('supabase/migrations/' + f));
const directory = '.expo/shared-db/' + hash.digest('hex').slice(0,16);

// Reserve the loopback port before opening the single-writer data directory.
let db;
const server = createServer(async (req,res)=>{
  if (req.headers.host!==api || req.headers.origin!==origin || req.url!=='/sample') return res.writeHead(403).end();
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if (req.method==='OPTIONS') return res.writeHead(204).end();
  if (!db || req.method!=='POST' || req.headers['content-type']!=='application/json') return res.writeHead(400).end();
  try {
    let body='';
    for await (const chunk of req) {
      body+=chunk;
      if (body.length>2048) throw Error('Invalid sample request');
    }
    const state = await db.transaction(tx=>sample(tx,JSON.parse(body)));
    res.end(JSON.stringify(state));
  } catch (e) {
    console.error(e.message,e.where);
    res.writeHead(400).end(JSON.stringify({error:e.message}));
  }
});
server.listen(8418,'127.0.0.1',async ()=>{
  try {
    mkdirSync('.expo/shared-db',{recursive:true});
    db=await openLocalDb(directory);
    if (!(await db.query('select id from leagues')).rows.length) await db.transaction(tx=>tx.exec(seed));
    console.log(directory,origin+'/shared-seat-preview');
    const expo=spawn(process.execPath,['node_modules/expo/bin/cli','start','--web','--localhost','--port','8427'],{
      stdio:'inherit',env:{...process.env,CI:'1',SEVENBAM_LOCAL_WEB:'1',EXPO_NO_TELEMETRY:'1',EXPO_OFFLINE:'1',
        EXPO_NO_DOTENV:'1',EXPO_PUBLIC_SUPABASE_URL:'https://preview.invalid',EXPO_PUBLIC_SUPABASE_ANON_KEY:'preview-only',
        EXPO_PUBLIC_SHARED_SEAT_PREVIEW:'1'}
    });
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>expo.kill(signal));
    expo.on('exit',async code=>{server.close();await db.close();process.exitCode=code??0;});
  } catch(e) { report(e);server.close();await db?.close(); }
});
