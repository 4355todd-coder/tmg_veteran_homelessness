import{test,after}from'node:test';
import assert from'node:assert/strict';
import pg from'pg';
import{randomUUID}from'node:crypto';
import{createOwnerDatabase}from'./database-harness.mjs';
import{migrate,seed,asUser}from'./fixtures.mjs';
import{projectClockEvents}from'../src/clock-events.mjs';
const native=Boolean(process.env.VV_WO005_ADMIN_URL);let db,pool,ids,ready;
async function setup(){if(!ready)ready=(async()=>{db=await createOwnerDatabase();await migrate(db);await db.allowRuntimeRoles();ids=await seed(db);const url=new URL(process.env.VV_WO005_ADMIN_URL);url.username='vv_test_runner';url.password=process.env.VV_WO005_OWNER_PASSWORD;pool=new pg.Pool({connectionString:url.href,max:6,statement_timeout:15000});console.log('Clock race owner:',JSON.stringify(await db.ownerProof()));})();return ready;}
after(async()=>{await pool?.end();await db?.close();});
async function fresh(){const uid=randomUUID(),sid=randomUUID(),shift=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic Race',$4,'DUTY_OFFICER')",[ids.f1,sid,uid,uid+'@example.invalid']);await db.query("INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,'DUTY_OFFICER')",[ids.f1,uid]);await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,now()-interval '1 hour',now()+interval '7 hours','DUTY','A')",[ids.f1,shift,sid]);return{uid,sid,shift};}
async function context(client,c,isolation='READ COMMITTED'){await client.query('BEGIN ISOLATION LEVEL '+isolation);await client.query('SET LOCAL ROLE authenticated');await client.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:c.uid,aal:'aal2',role:'authenticated'})]);}
const insert=(tx,c,type,time='clock_timestamp()')=>tx.query('INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at,is_paid)VALUES($1,$2,$3,$3,$4,'+time+',$5) RETURNING *',[ids.f1,c.shift,c.sid,type,type==='BREAK_START'?false:null]);
async function one(c,type){return asUser(db,c.uid,tx=>insert(tx,c,type));}
const barrier=()=>{let count=0,release;const waiting=new Promise(r=>{release=r;});return async()=>{if(++count===2)release();await waiting;};};
const denied=e=>['42501','40001','40P01'].includes(e.code);
test('R2 native: simultaneous CLOCK_IN/CLOCK_OUT/BREAK_START cannot duplicate at any isolation level',{skip:!native},async()=>{
 await setup();let attempts=0;
 for(const isolation of ['READ COMMITTED','REPEATABLE READ','SERIALIZABLE'])for(const type of ['CLOCK_IN','CLOCK_OUT','BREAK_START']){
  const c=await fresh();if(type!=='CLOCK_IN')await one(c,'CLOCK_IN');const meet=barrier();
  const outcomes=await Promise.allSettled([0,1].map(async()=>{const client=await pool.connect();try{await context(client,c,isolation);await client.query('SELECT count(*) FROM vv.staff_clock_events WHERE shift_id=$1',[c.shift]);await meet();const r=await insert(client,c,type);await client.query('COMMIT');return r;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}));
  assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1,isolation+'/'+type);assert.equal(outcomes.filter(o=>o.status==='rejected'&&denied(o.reason)).length,1,isolation+'/'+type);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM vv.staff_clock_events WHERE shift_id=$1 AND event_type=$2',[c.shift,type])).rows[0].n,1);attempts+=2;
 }
 console.log('18 native insert attempts / 9 races: one success and one safe rejection per pair, across three isolation levels.');assert.equal(attempts,18);
});
test('R3 native: first clock and schedule edit serialize; worked schedule cannot move afterward',{skip:!native},async()=>{
 await setup();
 for(const isolation of ['READ COMMITTED','REPEATABLE READ','SERIALIZABLE']){
  const c=await fresh(),meet=barrier();
  const outcomes=await Promise.allSettled(['clock','schedule'].map(async action=>{const tx=await pool.connect();try{await context(tx,c,isolation);await tx.query('SELECT clock_event_revision FROM vv.staff_shifts WHERE id=$1',[c.shift]);await meet();const r=action==='clock'?await insert(tx,c,'CLOCK_IN'):await tx.query("UPDATE vv.staff_shifts SET scheduled_end=scheduled_end+interval '10 minutes' WHERE id=$1 RETURNING clock_event_revision::text AS revision",[c.shift]);await tx.query('COMMIT');return r;}catch(e){await tx.query('ROLLBACK');throw e;}finally{tx.release();}}));
  for(const result of outcomes)if(result.status==='rejected')assert.ok(denied(result.reason),result.reason.message);
  if(outcomes[1].status==='fulfilled')assert.equal(outcomes[1].value.rows[0].revision,'0','Schedule edit must precede first accepted event');
  if(outcomes[0].status==='rejected')await one(c,'CLOCK_IN');
  await assert.rejects(asUser(db,c.uid,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_start=scheduled_start+interval '1 day',scheduled_end=scheduled_end+interval '1 day' WHERE id=$1",[c.shift])),/worked shift are frozen/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM vv.staff_clock_events WHERE shift_id=$1',[c.shift])).rows[0].n,1);
 }
});
test('R2 native: delayed pre-trigger identity allocation cannot invert accepted clock history',{skip:!native},async()=>{
 await setup();const c=await fresh();
 await db.exec("CREATE FUNCTION vv_private.wo007_delayed_time() RETURNS timestamptz LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$ BEGIN PERFORM pg_sleep(0.8); RETURN clock_timestamp(); END $$; REVOKE ALL ON FUNCTION vv_private.wo007_delayed_time() FROM PUBLIC; GRANT EXECUTE ON FUNCTION vv_private.wo007_delayed_time() TO authenticated;");
 const a=await pool.connect(),b=await pool.connect();
 try{
  await context(a,c);await context(b,c);
  const before=BigInt((await db.query('SELECT last_value::text AS n FROM vv.staff_clock_events_event_number_seq')).rows[0].n);
  const pending=insert(a,c,'BREAK_START','vv_private.wo007_delayed_time()').then(value=>({value}),error=>({error}));
  await new Promise(r=>setTimeout(r,150));
  const during=BigInt((await db.query('SELECT last_value::text AS n FROM vv.staff_clock_events_event_number_seq')).rows[0].n);assert.ok(during>before,'Delayed insert must have already allocated its identity default');
  await insert(b,c,'CLOCK_IN');await b.query('COMMIT');const late=await pending;if(late.error)throw late.error;await a.query('COMMIT');
  const rows=(await db.query('SELECT * FROM vv.staff_clock_events WHERE shift_id=$1 ORDER BY event_number',[c.shift])).rows;assert.deepEqual(rows.map(r=>r.event_type),['CLOCK_IN','BREAK_START']);
  assert.ok(projectClockEvents({id:c.shift,facility_id:ids.f1,staff_user_id:c.sid},rows.map(r=>({...r,effective_at:r.effective_at.toISOString()}))).breaks.length===1);
 }catch(e){await a.query('ROLLBACK');await b.query('ROLLBACK');throw e;}finally{a.release();b.release();}
});
