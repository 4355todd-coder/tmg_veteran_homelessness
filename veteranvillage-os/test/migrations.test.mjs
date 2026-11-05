import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {applyMigrations} from '../scripts/migrate.mjs';
import {authFixture} from './fixtures.mjs';
test('Migration runner: atomic clean apply, checksum reapplication and modified-history rejection',async()=>{
 const db=new PGlite({extensions:{btree_gist}});
 const client={query:(sql,params)=>params!==undefined||/^\s*SELECT/i.test(sql)?db.query(sql,params):db.exec(sql)};
 try{
  await db.exec(authFixture);await applyMigrations(client);await applyMigrations(client);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM vv_meta.migrations')).rows[0].count,3);
  await db.query("UPDATE vv_meta.migrations SET sha256='invalid' WHERE name='001_schema.sql'");
  await assert.rejects(applyMigrations(client),/checksum changed/);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='vv'")).rows[0].count,25);
 }finally{await db.close();}
});
