import{test}from'node:test';
import assert from'node:assert/strict';
import{readFile,writeFile,mkdir}from'node:fs/promises';
import{spawnSync}from'node:child_process';
import{fileURLToPath,pathToFileURL}from'node:url';
import path from'node:path';
import{randomUUID,generateKeyPairSync}from'node:crypto';
import{createOwnerDatabase}from'./database-harness.mjs';
import{seed,asUser,asWriter,safePayload}from'./fixtures.mjs';
import{applyMigrations}from'../scripts/migrate.mjs';
import{makeRecord,verifyRecords}from'../src/ledger.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=path.resolve(root,'..');
async function previousRunner(){
 const base=path.join(root,'.wo007-runtime','d321848-source');
 for(const name of ['scripts/migrate.mjs','scripts/dev-db.mjs','src/ledger.mjs','src/canonical.mjs','src/payload-policy.mjs','migrations/001_schema.sql','migrations/002_ledger.sql','migrations/003_exclusion.sql','migrations/004_security_fixes.sql']){
  const r=spawnSync('git',['-c','safe.directory='+repo,'-C',repo,'show','d321848:veteranvillage-os/'+name],{windowsHide:true});if(r.status!==0)throw Error('Cannot load baseline source '+name);await mkdir(path.dirname(path.join(base,name)),{recursive:true});await writeFile(path.join(base,name),r.stdout);
 }
 return import(pathToFileURL(path.join(base,'scripts/migrate.mjs')));
}
test('004→005 populated upgrade preserves every existing domain row and original checksums; unsafe legacy streams quarantine',async()=>{
 const db=await createOwnerDatabase();
 try{
  console.log('Upgrade owner:',JSON.stringify(await db.ownerProof()));const previous=await previousRunner();
  const client={query:(sql,params)=>params!==undefined||/^\s*SELECT/i.test(sql)?db.query(sql,params):db.exec(sql)};
  await previous.applyMigrations(client);await db.allowRuntimeRoles();const ids=await seed(db);
  const old=randomUUID(),legacy=randomUUID();
  await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,'2026-03-01T22:00Z','2026-03-02T06:00Z','NIGHT','Old')",[ids.f1,old,ids.sid1]);
  // Preserve an actual defect-bearing 004 stream, not just empty-schema DDL.
  for(const stamp of ['2026-03-01T22:00Z','2026-03-01T23:00Z'])await asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$3,'CLOCK_IN',$4)",[ids.f1,old,ids.sid1,stamp]));
  // Fixture simulates untouched pre-004 legacy columns; no production records involved.
  await db.exec('ALTER TABLE vv.staff_shifts DISABLE TRIGGER freeze_legacy_clock');
  try{await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,clock_in_time,clock_out_time,duty_role_title,station_location)VALUES($1,$2,$3,'2026-03-10T22:00Z','2026-03-11T06:00Z','2026-03-10T22:05Z','2026-03-11T06:01Z','NIGHT','Legacy')",[ids.f1,legacy,ids.sid1]);}finally{await db.exec('ALTER TABLE vv.staff_shifts ENABLE TRIGGER freeze_legacy_clock');}
  const keys=generateKeyPairSync('ed25519');let last;
  for(let i=0;i<2;i++)last=await asWriter(db,ids.staff1,async tx=>{const head=(await tx.query('SELECT * FROM vv.ledger_head($1)',[ids.f1])).rows[0],row=makeRecord({facility_id:ids.f1,actor_id:ids.sid1,actor_role:'SUPER_ADMIN',event_category:'RECORD_CHANGED',key_id:'upgrade',payload:safePayload(ids.v1),sequence_id:head.next_sequence,previous_record_hash:head.previous_hash},keys.privateKey);await tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from(row.canonical_payload_base64,'base64')]);return row;});
  const names=(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='vv' ORDER BY tablename")).rows.map(r=>r.tablename),snapshot=async()=>{
   const result={};for(const n of names)result[n]=(await db.query("SELECT to_jsonb(t)-'clock_event_revision' AS record FROM vv."+n+" t ORDER BY coalesce(to_jsonb(t)->>'id',to_jsonb(t)->>'sequence_id')")).rows;return JSON.stringify(result);
  };
  const before=await snapshot(),hashes=(await db.query('SELECT name,sha256 FROM vv_meta.migrations ORDER BY name')).rows;assert.equal(hashes.length,4);
  await applyMigrations(client);assert.equal(await snapshot(),before,'005 must not rewrite existing business/immutable rows');
  assert.deepEqual((await db.query("SELECT name,sha256 FROM vv_meta.migrations WHERE name<>'005_clock_integrity.sql' ORDER BY name")).rows,hashes);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM vv_meta.migrations')).rows[0].n,5);await applyMigrations(client);assert.equal(await snapshot(),before);
  const exported=(await db.query('SELECT * FROM vv.export_ledger()')).rows.map(r=>r.export_ledger);assert.equal(verifyRecords(exported,new Map([['upgrade',keys.publicKey]]),{sequence_id:last.sequence_id,hash:last.current_record_hash}).records,2);
  await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$3,'CLOCK_OUT',clock_timestamp())",[ids.f1,old,ids.sid1])),/Existing clock history is invalid/);
  for(const shift of [old,legacy])await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_start=scheduled_start+interval '1 day',scheduled_end=scheduled_end+interval '1 day' WHERE id=$1",[shift])),/worked shift are frozen/);
  const fresh=randomUUID();await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,now()-interval '1 hour',now()+interval '7 hours','DUTY','New')",[ids.f1,fresh,ids.sid1]);
  await asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$3,'CLOCK_IN',clock_timestamp())",[ids.f1,fresh,ids.sid1]));
  assert.equal((await db.query('SELECT clock_event_revision::text AS n FROM vv.staff_shifts WHERE id=$1',[fresh])).rows[0].n,'1');
 }finally{await db.close();}
});
