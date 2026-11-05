import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {createOwnerDatabase} from './database-harness.mjs';
import {migrate,seed,asUser,asWriter,safePayload} from './fixtures.mjs';
import {accountCoverage} from '../src/coverage.mjs';
import {projectClockEvents} from '../src/clock-events.mjs';
import {makeRecord,verifyRecords} from '../src/ledger.mjs';
import {appendAuthenticated} from '../src/service.mjs';
let db,ids,duty,cm;const keys=generateKeyPairSync('ed25519'),signed=[];
async function addStaff(role){const uid=randomUUID(),sid=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic',$4,$5)",[ids.f1,sid,uid,uid+'@example.invalid',role]);await db.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,$3)',[ids.f1,uid,role]);return{uid,sid};}
before(async()=>{db=await createOwnerDatabase();await migrate(db);await db.allowRuntimeRoles();ids=await seed(db);duty=await addStaff('DUTY_OFFICER');cm=await addStaff('CASE_MANAGER');console.log('Regression owner:',JSON.stringify(await db.ownerProof()));console.log('Regression engine:',(await db.query('SELECT version()')).rows[0].version);});
after(async()=>{await db?.close();});
test('C-1/P14: non-superuser no-bypass owner supports real staff/resident RLS without recursion',async()=>{
 const proof=await db.ownerProof();assert.equal(proof.rolsuper,false);assert.equal(proof.rolbypassrls,false);
 const owners=(await db.query("SELECT DISTINCT r.rolname,r.rolsuper,r.rolbypassrls FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='vv' AND c.relkind='r'")).rows;
 assert.deepEqual(owners,[{rolname:'vv_owner',rolsuper:false,rolbypassrls:false}]);
 for(const uid of [ids.staff1,ids.resident1])assert.equal((await asUser(db,uid,tx=>tx.query('SELECT id FROM vv.veterans'))).rows.length,1);
 assert.equal((await asUser(db,ids.staff1,tx=>tx.query('SELECT id FROM vv.veterans'),'aal1')).rows.length,0);
 assert.equal((await asUser(db,ids.staff2,tx=>tx.query('SELECT id FROM vv.veterans WHERE facility_id=$1',[ids.f1]))).rows.length,0);
});
test('C-2/P3: provider delivery cannot close SOS; human acknowledgment and authenticated resolution required',async()=>{
 const alert=randomUUID();await db.query('INSERT INTO vv.emergency_alerts(facility_id,id,client_event_id)VALUES($1,$2,$3)',[ids.f1,alert,randomUUID()]);
 await asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.emergency_dispatch_attempts(facility_id,alert_id,channel,delivery_state,idempotency_key)VALUES($1,$2,'TWILIO','DELIVERED',$3)",[ids.f1,alert,randomUUID()]));
 for(const state of ['ACKNOWLEDGED','DISPATCHED','RESOLVED','FALSE_ALARM'])await assert.rejects(asUser(db,duty.uid,tx=>tx.query('UPDATE vv.emergency_alerts SET status=$1 WHERE id=$2',[state,alert])),/human acknowledgment/);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.emergency_acknowledgments(facility_id,alert_id,staff_user_id,response_action)VALUES($1,$2,$3,'Synthetic response')",[ids.f1,alert,ids.sid1])),/another staff/);
 await asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.emergency_acknowledgments(facility_id,alert_id,staff_user_id,response_action)VALUES($1,$2,$3,'Synthetic response recorded')",[ids.f1,alert,duty.sid]));
 await asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='ACKNOWLEDGED' WHERE id=$1",[alert]));
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='RESOLVED',resolved_by_staff_id=$1,resolution_notes='Synthetic' WHERE id=$2",[ids.sid1,alert])),/authenticated resolver/);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='RESOLVED',resolved_by_staff_id=$1,resolution_notes=' ' WHERE id=$2",[duty.sid,alert])),/resolver and notes/);
 await asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='RESOLVED',resolved_by_staff_id=$1,resolution_notes='Synthetic response complete' WHERE id=$2",[duty.sid,alert]));
 const state=(await db.query('SELECT * FROM vv.emergency_alerts WHERE id=$1',[alert])).rows[0];assert.equal(state.status,'RESOLVED');assert.equal(state.resolved_by_staff_id,duty.sid);assert.ok(state.resolved_at);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("UPDATE vv.emergency_alerts SET status='ACTIVE' WHERE id=$1",[alert])),/immutable|reset/);
});
const window={facilityId:'A',role:'DUTY',start:'2026-11-04T22:00Z',end:'2026-11-05T06:00Z',openShiftGraceMinutes:60};
const requirement={facility_id:'A',duty_role_title:'DUTY',effective_from:window.start,effective_until:window.end,required_count:1};
test('C-3/P12: three-day stale open clock never reports overnight COVERED',()=>{
 const stale={id:'old',facility_id:'A',staff_user_id:'S',duty_role_title:'DUTY',scheduled_start:'2026-11-01T22:00Z',scheduled_end:'2026-11-02T06:00Z',clock_in_time:'2026-11-01T22:00Z',clock_out_time:null};
 const result=accountCoverage({...window,shifts:[stale],requirements:[requirement]});assert.equal(result.unknown_minutes,480);assert.ok(result.intervals.every(i=>i.status==='UNKNOWN'&&i.actual===0&&i.stale_open_clock));
 assert.throws(()=>accountCoverage({...window,shifts:[{...stale,scheduled_end:null}],requirements:[requirement]}),/scheduled shift/);
 assert.throws(()=>accountCoverage({...window,openShiftGraceMinutes:undefined}),/facility open-shift grace/);
});
test('C-3/P13: overnight unpaid break, valid relief and explicit grace boundary remain correct',()=>{
 const shift={id:'night',facility_id:'A',staff_user_id:'S',duty_role_title:'DUTY',scheduled_start:window.start,scheduled_end:window.end,clock_in_time:window.start,clock_out_time:window.end,breaks:[{started_at:'2026-11-05T01:00Z',ended_at:'2026-11-05T01:30Z',is_paid:false}]};
 const r=accountCoverage({...window,shifts:[shift],requirements:[requirement]});assert.equal(r.gap_minutes,30);assert.equal(r.paid_minutes.S,450);
 const relief={...shift,id:'relief',staff_user_id:'R',clock_in_time:'2026-11-05T01:00Z',clock_out_time:'2026-11-05T01:30Z',breaks:[]};assert.equal(accountCoverage({...window,shifts:[shift,relief],requirements:[requirement]}).gap_minutes,0);
 const bounded=accountCoverage({...window,shifts:[{...shift,clock_out_time:null,scheduled_end:'2026-11-05T00:00Z',breaks:[]}],requirements:[requirement]});assert.equal(bounded.unknown_minutes,300);assert.ok(bounded.intervals.some(i=>i.end==='2026-11-05T01:00:00.000Z'&&i.status==='COVERED'));
});
test('H-1/P2: actual clock and breaks cannot be overwritten; independent supervisor correction preserves original',async()=>{
 const shift=randomUUID(),originalTime=new Date(Date.now()-7200000).toISOString(),correctedTime=new Date(Date.now()-10800000).toISOString();
 await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,now()-interval '4 hours',now()+interval '4 hours','DUTY','A')",[ids.f1,shift,duty.sid]);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query('UPDATE vv.staff_shifts SET clock_in_time=$1 WHERE id=$2',[correctedTime,shift])),/permission denied/);
 await assert.rejects(db.query('UPDATE vv.staff_shifts SET clock_in_time=$1 WHERE id=$2',[correctedTime,shift]),/frozen/);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query('INSERT INTO vv.staff_breaks(facility_id,shift_id,started_at,is_paid)VALUES($1,$2,now(),false)',[ids.f1,shift])),/permission denied/);
 const event=randomUUID();await asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$4,$4,'CLOCK_IN',$5)",[ids.f1,event,shift,duty.sid,originalTime]));
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,event_number,shift_id,staff_user_id,recorded_by,event_type,effective_at) OVERRIDING SYSTEM VALUE VALUES($1,999999,$2,$3,$3,'CLOCK_OUT',now())",[ids.f1,shift,duty.sid])),/permission denied/);
 await assert.rejects(asUser(db,duty.uid,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at,correction_of,correction_reason)VALUES($1,$2,$3,$3,'CORRECTION',$4,$5,'Synthetic correction')",[ids.f1,shift,duty.sid,correctedTime,event])),/Independent supervisor/);
 await asUser(db,ids.staff1,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at,correction_of,correction_reason)VALUES($1,$2,$3,$4,'CORRECTION',$5,$6,'Synthetic supervisor correction')",[ids.f1,shift,duty.sid,ids.sid1,correctedTime,event]));
 const rows=(await db.query('SELECT * FROM vv.staff_clock_events WHERE shift_id=$1 ORDER BY event_number',[shift])).rows.map(e=>({...e,effective_at:e.effective_at.toISOString()}));
 assert.equal(rows.length,2);assert.equal(rows[0].effective_at,originalTime);assert.equal(projectClockEvents({id:shift,facility_id:ids.f1,staff_user_id:duty.sid},rows).clock_in_time,correctedTime);
 await assert.rejects(db.query('UPDATE vv.staff_clock_events SET effective_at=now() WHERE id=$1',[event]),/Immutable/);
});
test('H-2/P1: direct tier/status approval denied; named housing decision alone applies change',async()=>{
 await assert.rejects(asUser(db,cm.uid,tx=>tx.query("UPDATE vv.veterans SET extension_status='APPROVED',stay_tier=90 WHERE id=$1",[ids.v1])),/permission denied/);
 await assert.rejects(db.query("UPDATE vv.veterans SET extension_status='APPROVED',stay_tier=90 WHERE id=$1",[ids.v1]),/named human decision/);
 await assert.rejects(asUser(db,cm.uid,tx=>tx.query("INSERT INTO vv.veterans(facility_id,first_name,last_name,intake_date,stay_tier,extension_status)VALUES($1,'Synthetic','Only',current_date,90,'APPROVED')",[ids.f1])),/standard defaults/);
 await asUser(db,cm.uid,tx=>tx.query("INSERT INTO vv.housing_decisions(facility_id,veteran_id,decision_type,decision,reason,authorized_by,appeal_information,approved_stay_tier)VALUES($1,$2,'EXTENSION','APPROVED','Synthetic decision',$3,'Synthetic review channel',90)",[ids.f1,ids.v1,cm.sid]));
 const r=(await db.query('SELECT stay_tier,extension_status FROM vv.veterans WHERE id=$1',[ids.v1])).rows[0];assert.deepEqual(r,{stay_tier:90,extension_status:'APPROVED'});
 assert.equal((await db.query('SELECT count(*)::int AS n FROM vv.housing_decisions WHERE veteran_id=$1',[ids.v1])).rows[0].n,1);
});
test('H-3/P10: non-superuser table-owner TRUNCATE rejected for all append-only tables',async()=>{
 for(const name of ['verifiable_audit_ledger','ledger_archive_receipts','resident_consents','emergency_acknowledgments','housing_decisions','staff_clock_events','staff_breaks']){
  const before=(await db.query('SELECT count(*)::int AS n FROM vv.'+name)).rows[0].n;
  await assert.rejects(db.exec('TRUNCATE vv.'+name),/Immutable/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM vv.'+name)).rows[0].n,before,name);
 }
});
async function append(payload=safePayload(ids.v1),overrides={}){
 return asWriter(db,ids.staff1,async tx=>{const head=(await tx.query('SELECT * FROM vv.ledger_head($1)',[ids.f1])).rows[0];const row=makeRecord({facility_id:ids.f1,actor_id:ids.sid1,actor_role:'SUPER_ADMIN',key_id:'regression',event_category:'RECORD_CHANGED',payload,sequence_id:head.next_sequence,previous_record_hash:head.previous_hash,...overrides},keys.privateKey);await tx.query('SELECT vv.append_ledger($1,$2)',[ids.f1,Buffer.from(row.canonical_payload_base64,'base64')]);return row;});
}
test('H-4/P6: service and direct SQL reject immutable personal/free-text payloads; allow IDs/keyed digests',async()=>{
 const unsafe=[{name:'SYNTHETIC NAME',phone:'SYNTHETIC PHONE',case_note:'SYNTHETIC NOTE'},{...safePayload(ids.v1),note:'Synthetic note'},{record_id:ids.v1,fields:['name'],field_hmacs:{name:'a'.repeat(64)}}];
 for(const payload of unsafe){await assert.rejects(append(payload),/privacy policy/);await assert.rejects(appendAuthenticated({event:{facility_id:ids.f1,event_category:'RECORD_CHANGED',payload},pool:{connect:()=>{throw Error('Database must not be reached');}}}),/privacy policy|allowlist/);}
 await assert.rejects(append(safePayload(ids.v1),{event_category:'FREE_TEXT'}),/privacy policy/);
 signed.push(await append());
 await assert.rejects(append(safePayload(ids.v1),{amends_sequence_id:'1',amendment_reason:'SYNTHETIC PERSONAL DETAIL'}),/correction reason/);
});
test('M-1/P7: new ledger append rejects backdated timestamp without altering existing records',async()=>{await assert.rejects(append(safePayload(ids.v1),{timestamp_utc:'2001-01-01T00:00:00.000Z'}),/120 second window/);});
test('H-5/P9: complete exported SQL columns bind to signed bytes; any mismatch/omission fails',async()=>{
 signed.push(await append(safePayload(randomUUID())));
 const exported=(await asUser(db,ids.staff1,tx=>tx.query('SELECT * FROM vv.export_ledger()'),'aal2','vv_custodian')).rows.map(r=>r.export_ledger);
 const checkpoint={sequence_id:signed.at(-1).sequence_id,hash:signed.at(-1).current_record_hash},trust=new Map([['regression',keys.publicKey]]);
 assert.equal(verifyRecords(exported,trust,checkpoint).column_binding_verified,true);
 for(const field of ['facility_id','sequence_id','record_uuid','timestamp_utc','actor_id','actor_role','actor_signature_token','event_category','target_veteran_id','amends_sequence_id','amendment_reason','previous_record_hash','current_record_hash']){
  const rows=structuredClone(exported);rows[0][field]='TAMPERED';assert.throws(()=>verifyRecords(rows,trust,checkpoint),undefined,field);
 }
 const omitted=structuredClone(exported);delete omitted[0].actor_role;assert.throws(()=>verifyRecords(omitted,trust,checkpoint),/column\/envelope/);
 await db.transaction(async tx=>{
  await tx.exec('ALTER TABLE vv.verifiable_audit_ledger DISABLE TRIGGER immutable_verifiable_audit_ledger');
  await tx.exec("UPDATE vv.verifiable_audit_ledger SET actor_role='AUDITOR',event_category='TAMPERED' WHERE sequence_id=2");
  const rows=(await tx.query('SELECT * FROM vv.export_ledger()')).rows.map(r=>r.export_ledger);assert.throws(()=>verifyRecords(rows,trust,checkpoint),/column\/envelope/);
  // Restore inside the same isolated test transaction; original external evidence is never touched.
  await tx.exec("UPDATE vv.verifiable_audit_ledger SET actor_role='SUPER_ADMIN',event_category='RECORD_CHANGED' WHERE sequence_id=2");
  await tx.exec('ALTER TABLE vv.verifiable_audit_ledger ENABLE TRIGGER immutable_verifiable_audit_ledger');
 });
 await assert.rejects(asUser(db,ids.staff1,tx=>tx.query('SELECT * FROM vv.export_ledger()')),/permission denied/);
});
