import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerDatabase} from './database-harness.mjs';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { generateKeyPairSync,randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { authFixture,migrate,seed,asUser,asWriter,baselineUrl,safePayload } from './fixtures.mjs';
import { makeRecord,verifyRecords } from '../src/ledger.mjs';
import { appendAuthenticated } from '../src/service.mjs';
let db, ids;
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
before(async()=>{db=await createOwnerDatabase();await migrate(db);await db.allowRuntimeRoles();ids=await seed(db);console.log('Owner proof:',JSON.stringify(await db.ownerProof()));console.log('Database:',(await db.query('SELECT version()')).rows[0].version);});
after(async()=>{await db?.close();});
test('SQL: 25 baseline tables retain RLS; only identity lookup tables have documented FORCE exceptions',async()=>{
 const spec=JSON.parse(await readFile(baselineUrl));
 const rows=(await db.query("SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='vv' AND c.relkind='r'")).rows;
 assert.equal(rows.length,26);
 for(const t of spec.database_schema.tables){const r=rows.find(r=>r.relname===t.name);assert.ok(r.relrowsecurity,t.name);assert.equal(r.relforcerowsecurity,!['staff_users','veterans'].includes(t.name),t.name);const cols=(await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema='vv' AND table_name=$1",[t.name])).rows.map(r=>r.column_name);for(const c of t.columns)assert.ok(cols.includes(c.name),t.name+'.'+c.name);assert.ok(cols.includes('facility_id'));}
});
test('SQL: staff and residents cannot read another facility or resident',async()=>{
 for(const [uid,expected]of [[ids.staff1,ids.v1],[ids.staff2,ids.v2],[ids.resident1,ids.v1],[ids.resident2,ids.v2]]){
  const rows=await asUser(db,uid,async tx=>(await tx.query('SELECT id FROM vv.veterans')).rows);assert.deepEqual(rows.map(r=>r.id),[expected]);
 }
 const other=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[other]);
 const v=randomUUID();await db.query("INSERT INTO vv.veterans(facility_id,id,auth_user_id,first_name,last_name,intake_date)VALUES($1,$2,$3,'Other','Resident','2026-01-01')",[ids.f1,v,other]);
 assert.equal((await asUser(db,ids.resident1,async tx=>(await tx.query('SELECT id FROM vv.veterans WHERE id=$1',[v])).rows)).length,0);
});
test('SQL: staff MFA, active membership and active staff identity are enforced',async()=>{
 assert.equal((await asUser(db,ids.staff1,async tx=>(await tx.query('SELECT * FROM vv.veterans')).rows,'aal1')).length,0);
 await db.query('UPDATE vv_private.memberships SET active=false WHERE auth_user_id=$1',[ids.staff1]);
 assert.equal((await asUser(db,ids.staff1,async tx=>(await tx.query('SELECT * FROM vv.veterans')).rows)).length,0);
 await db.query('UPDATE vv_private.memberships SET active=true WHERE auth_user_id=$1',[ids.staff1]);
 await db.query('UPDATE vv.staff_users SET is_active=false WHERE id=$1',[ids.sid1]);
 assert.equal((await asUser(db,ids.staff1,async tx=>(await tx.query('SELECT * FROM vv.veterans')).rows)).length,0);
 await db.query('UPDATE vv.staff_users SET is_active=true WHERE id=$1',[ids.sid1]);
});
test('SQL: anonymous, role escalation, direct ledger inserts and destructive grants denied',async()=>{
 await assert.rejects(asUser(db,null,tx=>tx.query('SELECT * FROM vv.veterans'),'aal1','anon'),/permission denied/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("UPDATE vv.staff_users SET role='AUDITOR' WHERE id=$1",[ids.sid1])),/permission denied/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,'SUPER_ADMIN')",[ids.f2,ids.staff1])),/permission denied/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('DELETE FROM vv.veterans WHERE id=$1',[ids.v1])),/permission denied/);
 // Check privilege catalog; never execute a destructive TRUNCATE.
 assert.equal((await db.query("SELECT has_table_privilege('authenticated','vv.veterans','TRUNCATE') AS allowed")).rows[0].allowed,false);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('INSERT INTO vv.verifiable_audit_ledger(facility_id)VALUES($1)',[ids.f1])),/permission denied/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('SELECT * FROM vv.ledger_head($1)',[ids.f1])),/permission denied/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from('{}')])),/permission denied/);
});
test('SQL: cross-facility insert, foreign keys and facility reassignment denied',async()=>{
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.meal_logs(facility_id,veteran_id,meal_slot,source) VALUES($1,$2,'BREAKFAST_8AM','FREEZER')",[ids.f2,ids.v2])),/row-level security/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.meal_logs(facility_id,veteran_id,meal_slot,source) VALUES($1,$2,'BREAKFAST_8AM','FREEZER')",[ids.f1,ids.v2])),/foreign key/);
 await assert.rejects(asUser(db,ids.resident1,tx=>tx.query("INSERT INTO vv.meal_logs(facility_id,veteran_id,meal_slot,source) VALUES($1,$2,'BREAKFAST_8AM','FREEZER')",[ids.f1,ids.v1])),/row-level security/);
 await assert.rejects(db.query('UPDATE vv.veterans SET facility_id=$1 WHERE id=$2',[ids.f2,ids.v1]),/Facility reassignment/);
});
test('SQL: staff cannot inspect confidential complaints; subject auditor is excluded',async()=>{
 const ticket=randomUUID();
 await db.query("INSERT INTO vv.feedback_tickets(facility_id,id,veteran_id,subject_staff_id,ticket_type,category,details,admin_restricted)VALUES($1,$2,$3,$4,'COMPLAINT','STAFF_CONDUCT','Synthetic complaint',true)",[ids.f1,ticket,ids.v1,ids.sid1]);
 assert.equal((await asUser(db,ids.staff1,async tx=>(await tx.query('SELECT id FROM vv.feedback_tickets')).rows)).length,0);
 assert.equal((await asUser(db,ids.resident1,async tx=>(await tx.query('SELECT id FROM vv.feedback_tickets')).rows)).length,1);
 assert.equal((await asUser(db,ids.auditor,async tx=>(await tx.query('SELECT id FROM vv.feedback_tickets')).rows)).length,1);
 await db.query('UPDATE vv.feedback_tickets SET subject_staff_id=$1 WHERE id=$2',[ids.aid,ticket]);
 assert.equal((await asUser(db,ids.auditor,async tx=>(await tx.query('SELECT id FROM vv.feedback_tickets')).rows)).length,0);
});
test('SQL: database rejects historical bed overlap and conflicting shifts',async()=>{
 const location=randomUUID();await db.query("INSERT INTO vv.locations(facility_id,id,building_name,room_number,bed_identifier)VALUES($1,$2,'Synthetic','1','A')",[ids.f1,location]);
 await db.query("INSERT INTO vv.bed_assignments(facility_id,veteran_id,location_id,assigned_at,released_at)VALUES($1,$2,$3,'2026-01-01Z','2026-01-03Z')",[ids.f1,ids.v1,location]);
 await assert.rejects(db.query("INSERT INTO vv.bed_assignments(facility_id,veteran_id,location_id,assigned_at,released_at)VALUES($1,$2,$3,'2026-01-02Z','2026-01-04Z')",[ids.f1,ids.v1,location]),/Overlapping|exclusion/);
 await db.query("INSERT INTO vv.staff_shifts(facility_id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,'2026-01-01T22:00Z','2026-01-02T06:00Z','DUTY','A')",[ids.f1,ids.sid1]);
 await assert.rejects(db.query("INSERT INTO vv.staff_shifts(facility_id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,'2026-01-02T02:00Z','2026-01-02T07:00Z','DUTY','A')",[ids.f1,ids.sid1]),/Conflicting|exclusion/);
});
test('SQL: named housing approver, appeal, consent recorder and immutable consent enforced',async()=>{
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.housing_decisions(facility_id,veteran_id,decision_type,decision,reason,authorized_by,appeal_information)VALUES($1,$2,'EXIT','DENIED','Synthetic',$3,'Appeal')",[ids.f1,ids.v1,ids.aid])),/Named human approver/);
 await asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.housing_decisions(facility_id,veteran_id,decision_type,decision,reason,authorized_by,appeal_information,approved_stay_tier)VALUES($1,$2,'EXTENSION','APPROVED','Synthetic',$3,'Contact review office',90)",[ids.f1,ids.v1,ids.sid1]));
 await asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.resident_consents(facility_id,veteran_id,consent_type,policy_version,decision,recorded_by,channel)VALUES($1,$2,'VOICE','1','GRANTED',$3,'ASSISTED')",[ids.f1,ids.v1,ids.sid1]));
 await assert.rejects(db.query("UPDATE vv.resident_consents SET decision='WITHDRAWN'"),/Immutable/);
});
const records=[];
async function append(tx,overrides={}) {
 const head=(await tx.query('SELECT * FROM vv.ledger_head($1)',[ids.f1])).rows[0];
 const row=makeRecord({facility_id:ids.f1,actor_id:ids.sid1,actor_role:'SUPER_ADMIN',key_id:'dev-1',event_category:'RECORD_CHANGED',payload:safePayload(ids.v1),sequence_id:head.next_sequence,previous_record_hash:head.previous_hash,...overrides},privateKey);
 await tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from(row.canonical_payload_base64,'base64')]);return row;
}
test('SQL: append authenticates actor, denies foreign facility and retries stale head',async()=>{
 await assert.rejects(asWriter(db,ids.resident1,tx=>append(tx)),/MFA staff/);
 await assert.rejects(asWriter(db,ids.staff1,tx=>append(tx,{actor_id:ids.aid})),/identity/);
 await assert.rejects(asWriter(db,ids.staff2,tx=>append(tx)),/MFA staff/);
 records.push(await asWriter(db,ids.staff1,tx=>append(tx)));
 await assert.rejects(asWriter(db,ids.staff1,tx=>tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from(records[0].canonical_payload_base64,'base64')])),/Stale chain head/);
});
test('SQL: queued concurrent callers preserve one chain in embedded single-session engine',async()=>{
 const more=await Promise.all(Array.from({length:20},(_,i)=>asWriter(db,ids.staff1,tx=>append(tx,{payload:safePayload(randomUUID())}))));records.push(...more);
 const expected={sequence_id:records.at(-1).sequence_id,hash:records.at(-1).current_record_hash};
 assert.equal(verifyRecords(records,new Map([['dev-1',publicKey]]),expected).records,21);
 const stored=(await db.query('SELECT sequence_id::text,current_record_hash,canonical_payload_bytes FROM vv.verifiable_audit_ledger ORDER BY vv.verifiable_audit_ledger.sequence_id')).rows;
 assert.equal(stored.length,21);for(let i=0;i<stored.length;i++){assert.equal(Buffer.from(stored[i].canonical_payload_bytes).toString('base64'),records[i].canonical_payload_base64,'bytes sequence '+stored[i].sequence_id);assert.equal(stored[i].current_record_hash,records[i].current_record_hash,'hash sequence '+stored[i].sequence_id);}
});
test('SQL: ledger/receipts reject mutations, rollback leaves no sequence gap, amendment appends',async()=>{
 await assert.rejects(db.query("UPDATE vv.verifiable_audit_ledger SET actor_role='AUDITOR' WHERE sequence_id=1"),/Immutable/);
 await assert.rejects(db.query('DELETE FROM vv.verifiable_audit_ledger WHERE sequence_id=1'),/Immutable/);
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('INSERT INTO vv.ledger_archive_receipts(facility_id)VALUES($1)',[ids.f1])),/permission denied/);
 await assert.rejects(asWriter(db,ids.staff1,async tx=>{await append(tx);throw Error('intentional rollback');}),/intentional rollback/);
 const amend=await asWriter(db,ids.staff1,tx=>append(tx,{amends_sequence_id:'1',amendment_reason:'DATA_CORRECTION'}));records.push(amend);assert.equal(amend.sequence_id,'22');
 assert.ok(verifyRecords(records,new Map([['dev-1',publicKey]]),{sequence_id:amend.sequence_id,hash:amend.current_record_hash}).valid);
 const receipt=randomUUID();
 await db.query("INSERT INTO vv.ledger_archive_receipts(facility_id,id,ledger_sequence_from,ledger_sequence_to,merkle_root,object_uri,object_version_id,retention_until,object_lock_mode)VALUES($1,$2,1,22,$3,'s3://synthetic-only/batch','synthetic-version','2033-01-01T00:00Z','COMPLIANCE')",[ids.f1,receipt,'0'.repeat(64)]);
 await assert.rejects(db.query("UPDATE vv.ledger_archive_receipts SET object_version_id='changed' WHERE id=$1",[receipt]),/Immutable/);
});
test('SQL: driver and auditor cannot perform case-manager writes or inspect unrelated resident profiles',async()=>{
 const uid=randomUUID(),sid=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);
 await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic Driver',$4,'DRIVER')",[ids.f1,sid,uid,uid+'@example.invalid']);
 await db.query("INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,'DRIVER')",[ids.f1,uid]);
 assert.equal((await asUser(db,uid,async tx=>(await tx.query('SELECT * FROM vv.veterans')).rows)).length,0);
 for(const subject of [uid,ids.auditor])await assert.rejects(asUser(db,subject,tx=>tx.query("INSERT INTO vv.housing_decisions(facility_id,veteran_id,decision_type,decision,reason,authorized_by,appeal_information)VALUES($1,$2,'EXIT','DENIED','Synthetic',$3,'Appeal')",[ids.f1,ids.v1,subject===uid?sid:ids.aid])),/row-level security/);
});
test('Service: verified mock provider identity is bound to SQL staff and signed append',async()=>{
 const claims={sub:ids.staff1,exp:4102444800,iss:'https://synthetic.supabase.co/auth/v1',role:'authenticated',aal:'aal2'};
 const token='e30.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.c2ln';
 const client={query:(sql,params)=>db.query(sql,params),release(){}};
 const options={pool:{connect:async()=>client},token,supabaseUrl:'https://synthetic.supabase.co',publicKey:'synthetic',privateKey,keyId:'dev-1',event:{facility_id:ids.f1,event_category:'RECORD_CHANGED',payload:safePayload(ids.v1)},fetchImpl:async()=>({ok:true,json:async()=>({id:ids.staff1})})};
 const row=await appendAuthenticated(options);records.push(row);
 assert.equal(row.sequence_id,'23');assert.ok(verifyRecords(records,new Map([['dev-1',publicKey]]),{sequence_id:row.sequence_id,hash:row.current_record_hash}).valid);
 await assert.rejects(appendAuthenticated({...options,event:{...options.event,actor_id:ids.aid}}),/Untrusted event metadata/);
});
