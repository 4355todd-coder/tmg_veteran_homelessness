import{test,before,after}from'node:test';
import assert from'node:assert/strict';
import{randomUUID}from'node:crypto';
import{createOwnerDatabase}from'./database-harness.mjs';
import{migrate,seed,asUser}from'./fixtures.mjs';
import{projectClockEvents}from'../src/clock-events.mjs';
import{accountCoverage}from'../src/coverage.mjs';
let db,ids;
before(async()=>{db=await createOwnerDatabase();await migrate(db);await db.allowRuntimeRoles();ids=await seed(db);console.log('Clock integrity owner:',JSON.stringify(await db.ownerProof()));});
after(async()=>{await db?.close();});
async function fresh(role='DUTY_OFFICER'){
 const uid=randomUUID(),sid=randomUUID(),shift=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);
 await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic Clock',$4,$5)",[ids.f1,sid,uid,uid+'@example.invalid',role]);await db.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,$3)',[ids.f1,uid,role]);
 await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,now()-interval '1 hour',now()+interval '7 hours','DUTY','Front')",[ids.f1,shift,sid]);return{uid,sid,shift};
}
const insert=(ctx,type,seconds=0,extra={})=>asUser(db,extra.uid??ctx.uid,tx=>{
 const data={facility_id:ids.f1,shift_id:ctx.shift,staff_user_id:ctx.sid,recorded_by:extra.recorded_by??ctx.sid,event_type:type,...extra};delete data.uid;delete data.recorded_by_override;
 const columns=Object.keys(data),params=Object.values(data);params.push(seconds);
 return tx.query('INSERT INTO vv.staff_clock_events('+columns.join(',')+',effective_at)VALUES('+columns.map((_,i)=>'$'+(i+1)).join(',')+',clock_timestamp()+($'+params.length+"::int*interval '1 second')) RETURNING *",params);
});
const rows=async ctx=>(await db.query('SELECT * FROM vv.staff_clock_events WHERE shift_id=$1 ORDER BY event_number',[ctx.shift])).rows;
test('R1: self-recorded three-hour clock-in and any late ordinary event are rejected',async()=>{
 const c=await fresh();await assert.rejects(insert(c,'CLOCK_IN',-10800),/Late clock entry/);assert.equal((await rows(c)).length,0);
 await insert(c,'CLOCK_IN',-240);await assert.rejects(insert(c,'CLOCK_OUT',-600),/Late clock entry/);assert.equal((await rows(c)).length,1);
});
test('R1: current/within-window clock-in works; forged past correction, future stamp and recorded time fail',async()=>{
 const c=await fresh();const original=(await insert(c,'CLOCK_IN')).rows[0];
 await assert.rejects(insert(c,'CORRECTION',-7200,{correction_of:original.id,correction_reason:'Synthetic self correction'}),/Independent supervisor/);
 const future=await fresh();await assert.rejects(insert(future,'CLOCK_IN',180),/Future clock/);
 await assert.rejects(insert(future,'CLOCK_IN',0,{recorded_at:new Date(0).toISOString()}),/permission denied/);
 await assert.rejects(asUser(db,c.uid,tx=>tx.query('UPDATE vv.staff_shifts SET clock_event_revision=0 WHERE id=$1',[c.shift])),/permission denied/);
 await assert.rejects(asUser(db,c.uid,tx=>tx.query("INSERT INTO vv.staff_shifts(facility_id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location,clock_event_revision)VALUES($1,$2,now()+interval '1 day',now()+interval '1 day 8 hours','DUTY','Forged',99)",[ids.f1,c.sid])),/permission denied/);
});
test('R1: independent supervisor may append a past correction; original stays intact and chronology is protected',async()=>{
 const c=await fresh(),original=(await insert(c,'CLOCK_IN',-60)).rows[0];await insert(c,'CLOCK_OUT');
 await insert(c,'CORRECTION',-7200,{uid:ids.staff1,recorded_by:ids.sid1,correction_of:original.id,correction_reason:'Synthetic badge outage'});
 const history=await rows(c);assert.equal(history.length,3);assert.equal(history[0].effective_at.toISOString(),original.effective_at.toISOString());assert.equal(history[2].correction_of,original.id);
 await assert.rejects(insert(c,'CORRECTION',30,{uid:ids.staff1,recorded_by:ids.sid1,correction_of:original.id,correction_reason:'Synthetic invalid order'}),/chronological/);
 const outsider=await fresh('CASE_MANAGER');await assert.rejects(insert(c,'CORRECTION',-7200,{uid:outsider.uid,recorded_by:outsider.sid,correction_of:original.id,correction_reason:'Synthetic wrong supervisor'}),/Independent supervisor/);
});
test('R2: an empty stream accepts only CLOCK_IN (NULL-state regression)',async()=>{
 for(const type of ['CLOCK_OUT','BREAK_START','BREAK_END']){const c=await fresh();await assert.rejects(insert(c,type,0,type==='BREAK_START'?{is_paid:false}:{}),/not allowed after no events/);assert.equal((await rows(c)).length,0);}
});
test('R2: legal break lifecycle works; duplicate/out-of-order/terminal events cannot create history',async()=>{
 const c=await fresh();const original=(await insert(c,'CLOCK_IN')).rows[0];
 await assert.rejects(insert(c,'CLOCK_IN'),/not allowed after CLOCK_IN/);
 await assert.rejects(insert(c,'BREAK_END'),/not allowed/);
 await insert(c,'BREAK_START',0,{is_paid:false});await assert.rejects(insert(c,'BREAK_START',0,{is_paid:false}),/not allowed/);await assert.rejects(insert(c,'CLOCK_OUT'),/not allowed/);
 await insert(c,'BREAK_END');await assert.rejects(insert(c,'BREAK_END'),/not allowed/);await insert(c,'CLOCK_OUT');
 for(const type of ['CLOCK_IN','CLOCK_OUT','BREAK_END'])await assert.rejects(insert(c,type),/not allowed after CLOCK_OUT/);
 await assert.rejects(insert(c,'CLOCK_IN',0,{id:original.id}),/not allowed|duplicate key/);
 const history=await rows(c);assert.equal(history.length,4);for(let i=1;i<history.length;i++)assert.ok(BigInt(history[i].event_number)>BigInt(history[i-1].event_number));
 assert.equal((await db.query('SELECT clock_event_revision::text AS revision FROM vv.staff_shifts WHERE id=$1',[c.shift])).rows[0].revision,'4');
});
test('R2: timely timestamps still must be chronological; rollback does not consume state',async()=>{
 const c=await fresh();await insert(c,'CLOCK_IN');await assert.rejects(insert(c,'BREAK_START',-30,{is_paid:false}),/chronological/);
 await assert.rejects(asUser(db,c.uid,async tx=>{await tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$3,'CLOCK_OUT',clock_timestamp())",[ids.f1,c.shift,c.sid]);throw Error('Synthetic rollback');}),/Synthetic rollback/);
 assert.equal((await rows(c)).length,1);await insert(c,'CLOCK_OUT');assert.equal((await rows(c)).length,2);
});
test('R3: unused schedule can change; worked start/end/employee/coverage role freeze; station stays editable',async()=>{
 const c=await fresh();await asUser(db,c.uid,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_end=scheduled_end+interval '30 minutes' WHERE id=$1",[c.shift]));await insert(c,'CLOCK_IN');
 const before=(await db.query('SELECT * FROM vv.staff_shifts WHERE id=$1',[c.shift])).rows[0];
 for(const assignment of ["scheduled_start=scheduled_start+interval '1 day'","scheduled_end=scheduled_end+interval '1 day'","duty_role_title='NIGHT'"])await assert.rejects(asUser(db,c.uid,tx=>tx.query('UPDATE vv.staff_shifts SET '+assignment+' WHERE id=$1',[c.shift])),/worked shift are frozen/);
 await assert.rejects(db.query('UPDATE vv.staff_shifts SET staff_user_id=$1 WHERE id=$2',[ids.sid1,c.shift]),/worked shift are frozen/);
 await asUser(db,c.uid,tx=>tx.query("UPDATE vv.staff_shifts SET station_location='Back' WHERE id=$1",[c.shift]));
 const after=(await db.query('SELECT * FROM vv.staff_shifts WHERE id=$1',[c.shift])).rows[0];assert.equal(after.scheduled_start.toISOString(),before.scheduled_start.toISOString());assert.equal(after.scheduled_end.toISOString(),before.scheduled_end.toISOString());assert.equal(after.station_location,'Back');
});
test('R3: legacy clock columns and legacy breaks freeze schedules without rewriting them',async()=>{
 const legacy=await fresh();await db.exec('ALTER TABLE vv.staff_shifts DISABLE TRIGGER freeze_legacy_clock');
 try{await db.query("UPDATE vv.staff_shifts SET clock_in_time=now()-interval '3 days' WHERE id=$1",[legacy.shift]);}finally{await db.exec('ALTER TABLE vv.staff_shifts ENABLE TRIGGER freeze_legacy_clock');}
 await assert.rejects(asUser(db,legacy.uid,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_start=now(),scheduled_end=now()+interval '8 hours' WHERE id=$1",[legacy.shift])),/worked shift are frozen/);
 const breaks=await fresh();await db.query('INSERT INTO vv.staff_breaks(facility_id,shift_id,started_at,is_paid)VALUES($1,$2,now(),false)',[ids.f1,breaks.shift]);
 await assert.rejects(asUser(db,breaks.uid,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_end=scheduled_end+interval '1 hour' WHERE id=$1",[breaks.shift])),/worked shift are frozen/);
});
test('R3: relabeling an old open clock cannot turn an unattended night into COVERED',()=>{
 const start='2026-03-04T22:00Z',end='2026-03-05T06:00Z',stale={id:'stale',facility_id:'A',staff_user_id:'S',duty_role_title:'NIGHT',scheduled_start:start,scheduled_end:end,clock_in_time:'2026-03-01T22:00Z',clock_out_time:null};
 const opts={facilityId:'A',role:'NIGHT',start,end,openShiftGraceMinutes:60,requirements:[{facility_id:'A',duty_role_title:'NIGHT',effective_from:start,effective_until:end,required_count:1}]};
 const result=accountCoverage({...opts,shifts:[stale]});assert.equal(result.unknown_minutes,480);assert.ok(result.intervals.every(i=>i.status==='UNKNOWN'&&i.actual===0));
 const actual={...stale,id:'real',staff_user_id:'R',clock_in_time:start,clock_out_time:end};assert.equal(accountCoverage({...opts,shifts:[stale,actual]}).unknown_minutes,0);
});
test('R1/R2: event projection preserves overnight unpaid break and original immutable entries',()=>{
 const shift={id:'night',facility_id:'A',staff_user_id:'S',duty_role_title:'NIGHT',scheduled_start:'2026-03-04T22:00Z',scheduled_end:'2026-03-05T06:00Z'};
 const items=[['CLOCK_IN','2026-03-04T22:00Z'],['BREAK_START','2026-03-05T01:00Z'],['BREAK_END','2026-03-05T01:30Z'],['CLOCK_OUT','2026-03-05T06:00Z']].map(([event_type,effective_at],i)=>({id:String(i),event_number:String(i+1),facility_id:'A',shift_id:'night',staff_user_id:'S',recorded_by:'S',event_type,effective_at,...(event_type==='BREAK_START'?{is_paid:false}:{})}));
 const copy=JSON.stringify(items),projected=projectClockEvents(shift,items),r=accountCoverage({facilityId:'A',role:'NIGHT',start:shift.scheduled_start,end:shift.scheduled_end,openShiftGraceMinutes:60,shifts:[projected],requirements:[{facility_id:'A',duty_role_title:'NIGHT',effective_from:shift.scheduled_start,effective_until:shift.scheduled_end,required_count:1}]});assert.equal(r.gap_minutes,30);assert.equal(r.paid_minutes.S,450);assert.equal(JSON.stringify(items),copy);
});
