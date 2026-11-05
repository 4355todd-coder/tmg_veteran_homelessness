import{test}from'node:test';
import assert from'node:assert/strict';
import pg from'pg';
import{generateKeyPairSync,randomUUID}from'node:crypto';
import{createOwnerDatabase}from'./database-harness.mjs';
import{migrate,seed,safePayload}from'./fixtures.mjs';
import{appendWithRetry,verifyRecords}from'../src/ledger.mjs';
test('Native: 32 writers × three isolation levels plus bounded hostile advisory-lock contention',{skip:!process.env.VV_WO005_ADMIN_URL},async()=>{
 const db=await createOwnerDatabase();let pool;
 try{
  await migrate(db);await db.allowRuntimeRoles();const ids=await seed(db),keys=generateKeyPairSync('ed25519'),records=[];
  console.log('Concurrency owner:',JSON.stringify(await db.ownerProof()));
  const url=new URL(process.env.VV_WO005_ADMIN_URL);url.username='vv_test_runner';url.password=process.env.VV_WO005_OWNER_PASSWORD;
  pool=new pg.Pool({connectionString:url.href,max:10,connectionTimeoutMillis:5000,statement_timeout:30000});
  const prepare=async client=>{
   await client.query('SET LOCAL ROLE vv_writer');await client.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.staff1,aal:'aal2',role:'authenticated'})]);
   return(await client.query('SELECT * FROM vv.writer_identity($1)',[ids.f1])).rows[0];
  };
  for(const isolation of ['READ COMMITTED','REPEATABLE READ','SERIALIZABLE']){
   const more=await Promise.all(Array.from({length:32},async()=>{const client=await pool.connect();try{await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL '+isolation);return await appendWithRetry(client,{facility_id:ids.f1,key_id:'native',event_category:'RECORD_CHANGED',payload:safePayload(randomUUID())},keys.privateKey,64,prepare);}finally{client.release();}}));
   more.sort((a,b)=>BigInt(a.sequence_id)<BigInt(b.sequence_id)?-1:1);records.push(...more);
   assert.equal(verifyRecords(records,new Map([['native',keys.publicKey]]),{sequence_id:records.at(-1).sequence_id,hash:records.at(-1).current_record_hash}).records,records.length);
   console.log(isolation+': 32 signed appends, up to 10 independent non-superuser sessions, contiguous chain PASS');
  }
  const blocker=await pool.connect(),waiting=await pool.connect();
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(878500120)');
   const start=Date.now();await assert.rejects(appendWithRetry(waiting,{facility_id:ids.f1,key_id:'native',event_category:'RECORD_CHANGED',payload:safePayload(randomUUID())},keys.privateKey,1,prepare),e=>e.code==='55P03');assert.ok(Date.now()-start<6000);
   await blocker.query('ROLLBACK');
  }finally{blocker.release();waiting.release();}
  const exported=(await db.query('SELECT * FROM vv.export_ledger()')).rows.map(r=>r.export_ledger);
  assert.equal(verifyRecords(exported,new Map([['native',keys.publicKey]]),{sequence_id:records.at(-1).sequence_id,hash:records.at(-1).current_record_hash}).records,96);
 }finally{await pool?.end();await db.close();}
});
