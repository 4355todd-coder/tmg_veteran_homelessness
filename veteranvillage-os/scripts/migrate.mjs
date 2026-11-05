import {readFile} from 'node:fs/promises';
import {sha256} from '../src/ledger.mjs';
import {devPool} from './dev-db.mjs';
import {pathToFileURL} from 'node:url';
export const migrationNames=['001_schema.sql','002_ledger.sql','003_exclusion.sql','004_security_fixes.sql','005_clock_integrity.sql'];
export async function applyMigrations(client){
 await client.query('BEGIN');
 try{
  await client.query('SELECT pg_advisory_xact_lock(878500119)');
  await client.query('CREATE SCHEMA IF NOT EXISTS vv_meta');
  await client.query('CREATE TABLE IF NOT EXISTS vv_meta.migrations(name TEXT PRIMARY KEY,sha256 TEXT NOT NULL,applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  for(const name of migrationNames){
   const bytes=await readFile(new URL('../migrations/'+name,import.meta.url)),hash=sha256(bytes);
   const existing=(await client.query('SELECT sha256 FROM vv_meta.migrations WHERE name=$1',[name])).rows[0];
   if(existing){if(existing.sha256!==hash)throw Error('Applied migration checksum changed: '+name);continue;}
   // DDL is bundled into this outer transaction with its checksum history.
   const sql=bytes.toString('utf8').replace(/^BEGIN;\s*$/gm,'').replace(/^COMMIT;\s*$/gm,'');
   await client.query(sql);
   await client.query('INSERT INTO vv_meta.migrations(name,sha256)VALUES($1,$2)',[name,hash]);
  }
  await client.query('COMMIT');
 }catch(error){await client.query('ROLLBACK');throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let pool;try{pool=devPool();const client=await pool.connect();try{await applyMigrations(client);console.log('Development migrations applied/verified');}finally{client.release();}}catch(error){console.error(error.message);process.exitCode=error.message.startsWith('BLOCKED:')?2:1;}finally{await pool?.end();}
}
