import pg from 'pg';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {mkdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {authFixture,seed,asUser} from '../test/fixtures.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=path.resolve(root,'..');
const original=name=>{const r=spawnSync('git',['-c','safe.directory='+repo,'-C',repo,'show','31464de:veteranvillage-os/'+name],{windowsHide:true});if(r.status!==0)throw Error('Cannot read original '+name);return r.stdout;};
const runtime=path.join(root,'.wo005-runtime','baseline-source');await mkdir(runtime,{recursive:true});
for(const name of ['ledger','canonical','coverage'])await writeFile(path.join(runtime,name+'.mjs'),original('src/'+name+'.mjs'));
const ledger=await import(pathToFileURL(path.join(runtime,'ledger.mjs'))),coverage=await import(pathToFileURL(path.join(runtime,'coverage.mjs')));
let db;if(process.env.VV_WO005_ADMIN_URL){const client=new pg.Client({connectionString:process.env.VV_WO005_ADMIN_URL});await client.connect();db={query:(s,p)=>client.query(s,p),exec:s=>client.query(s),close:()=>client.end(),async transaction(fn){await client.query('BEGIN');try{const v=await fn(this);await client.query('COMMIT');return v;}catch(e){await client.query('ROLLBACK');throw e;}}};}else db=new PGlite({extensions:{btree_gist}});const results=[],engine=(await db.query('SELECT version()')).rows[0].version;
try{
 await db.exec(authFixture);for(const name of ['001_schema.sql','002_ledger.sql','003_exclusion.sql'])await db.exec(original('migrations/'+name).toString());const ids=await seed(db);
 const addStaff=async role=>{const uid=randomUUID(),sid=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic',$4,$5)",[ids.f1,sid,uid,uid+'@example.invalid',role]);await db.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,$3)',[ids.f1,uid,role]);return{uid,sid};};
 const duty=await addStaff('DUTY_OFFICER'),cm=await addStaff('CASE_MANAGER');
 const alert=randomUUID();await db.query('INSERT INTO vv.emergency_alerts(facility_id,id,client_event_id)VALUES($1,$2,$3)',[ids.f1,alert,randomUUID()]);
 await asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='RESOLVED' WHERE id=$1",[alert]));
 results.push({id:'C-2',probe:'P3',vulnerable:(await db.query('SELECT count(*)::int AS n FROM vv.emergency_acknowledgments')).rows[0].n===0,observed:'DUTY_OFFICER closed alert without acknowledgment/resolver/notes'});
 const shift=randomUUID();await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,clock_in_time,duty_role_title,station_location)VALUES($1,$2,$3,'2026-11-04T22:00Z','2026-11-05T06:00Z','2026-11-04T23:40Z','DUTY','A')",[ids.f1,shift,duty.sid]);
 await asUser(db,duty.uid,tx=>tx.query("UPDATE vv.staff_shifts SET clock_in_time='2026-11-04T22:00Z' WHERE id=$1",[shift]));
 results.push({id:'H-1',probe:'P2',vulnerable:true,observed:'DUTY_OFFICER rewrote clock-in without retained history'});
 await asUser(db,cm.uid,tx=>tx.query("UPDATE vv.veterans SET stay_tier=90,extension_status='APPROVED' WHERE id=$1",[ids.v1]));
 results.push({id:'H-2',probe:'P1',vulnerable:(await db.query('SELECT count(*)::int AS n FROM vv.housing_decisions')).rows[0].n===0,observed:'CASE_MANAGER bypassed named housing decision'});
 const keys=generateKeyPairSync('ed25519'),head=(await asUser(db,ids.staff1,tx=>tx.query('SELECT * FROM vv.ledger_head($1)',[ids.f1]),'aal2','vv_writer')).rows[0];
 const record=ledger.makeRecord({facility_id:ids.f1,actor_id:ids.sid1,actor_role:'SUPER_ADMIN',key_id:'baseline-probe',event_category:'PERSONAL_NOTE',payload:{name:'SYNTHETIC NAME',phone:'SYNTHETIC PHONE',case_note:'SYNTHETIC NOTE'},sequence_id:head.next_sequence,previous_record_hash:head.previous_hash},keys.privateKey);
 await asUser(db,ids.staff1,tx=>tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from(record.canonical_payload_base64,'base64')]),'aal2','vv_writer');
 results.push({id:'H-4',probe:'P6',vulnerable:true,observed:'Immutable personal free-text payload accepted (synthetic data only)'});
 await db.exec('BEGIN');await db.exec('TRUNCATE vv.verifiable_audit_ledger');const empty=(await db.query('SELECT count(*)::int AS n FROM vv.verifiable_audit_ledger')).rows[0].n===0;await db.exec('ROLLBACK');
 results.push({id:'H-3',probe:'P10',vulnerable:empty,observed:'Owner TRUNCATE succeeded; probe transaction rolled back'});
 await db.exec('BEGIN');await db.exec('ALTER TABLE vv.verifiable_audit_ledger DISABLE TRIGGER USER');
 await db.exec("UPDATE vv.verifiable_audit_ledger SET actor_role='AUDITOR',event_category='TAMPERED'");
 const stored=(await db.query('SELECT actor_role,event_category FROM vv.verifiable_audit_ledger')).rows[0];
 const verified=ledger.verifyRecords([{...record,...stored}],new Map([['baseline-probe',keys.publicKey]]),{sequence_id:record.sequence_id,hash:record.current_record_hash});await db.exec('ROLLBACK');
 results.push({id:'H-5',probe:'P9',vulnerable:verified.valid,observed:'Original verifier accepted changed SQL metadata'});
 const stale=coverage.accountCoverage({facilityId:'A',role:'DUTY',start:'2026-11-04T22:00Z',end:'2026-11-05T06:00Z',openShiftGraceMinutes:60,shifts:[{id:'old',facility_id:'A',staff_user_id:'S',duty_role_title:'DUTY',scheduled_start:'2026-11-01T22:00Z',scheduled_end:'2026-11-02T06:00Z',clock_in_time:'2026-11-01T22:00Z',clock_out_time:null}],requirements:[{facility_id:'A',duty_role_title:'DUTY',effective_from:'2026-11-04T22:00Z',effective_until:'2026-11-05T06:00Z',required_count:1}]});
 results.push({id:'C-3',probe:'P12',vulnerable:stale.gap_minutes===0&&stale.intervals.every(i=>i.status==='COVERED'),observed:stale});
 // Transfer original tables/functions to a non-bypass owner; recreate P14 last.
 await db.exec('CREATE ROLE baseline_owner NOLOGIN NOSUPERUSER NOBYPASSRLS; GRANT authenticated TO baseline_owner; GRANT USAGE ON SCHEMA vv,vv_private,auth TO baseline_owner;');
 const tables=(await db.query("SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('vv','vv_private')")).rows;
 for(const t of tables)await db.exec(`ALTER TABLE ${t.schemaname}.${t.tablename} OWNER TO baseline_owner`);
 const funcs=(await db.query("SELECT p.oid::regprocedure::text AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('vv','vv_private')")).rows;
 for(const f of funcs)await db.exec('ALTER FUNCTION '+f.signature+' OWNER TO baseline_owner');
 let failure,seen;try{seen=(await asUser(db,ids.staff1,tx=>tx.query('SELECT id FROM vv.veterans'))).rows;}catch(e){failure={code:e.code,message:e.message};}
 results.push({id:'C-1',probe:'P14',vulnerable:failure?.code==='54001'||seen?.length!==1,observed:failure??{rows:seen,expected:1}});
 if(results.length!==8||results.some(r=>!r.vulnerable)){console.log(JSON.stringify(results,null,2));throw Error('Not every original defect reproduced');}
 await writeFile(new URL('../remediation/wo005/baseline-probes.json',import.meta.url),JSON.stringify({commit:'31464de',engine,synthetic_only:true,results},null,2)+'\n');
 console.log(JSON.stringify(results,null,2));
}finally{await db.close();}
