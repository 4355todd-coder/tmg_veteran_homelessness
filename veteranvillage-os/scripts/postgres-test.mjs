import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {devPool} from './dev-db.mjs';
import {applyMigrations} from './migrate.mjs';
import {authFixture,seed} from '../test/fixtures.mjs';
import {appendWithRetry,verifyRecords} from '../src/ledger.mjs';
const report={suite:'native-postgresql16-multisession',status:'BLOCKED',checks:[],reason:null};
let pool;
try{
 pool=devPool();const admin=await pool.connect();let ids;
 try{
  const version=(await admin.query("SELECT current_setting('server_version_num') AS version")).rows[0].version;
  if(Math.floor(Number(version)/10000)!==16)throw Error('BLOCKED: PostgreSQL 16 is required for target-version acceptance');
  const present=(await admin.query("SELECT to_regnamespace('vv') IS NOT NULL OR to_regnamespace('auth') IS NOT NULL AS present")).rows[0].present;
  if(present)throw Error('BLOCKED: fresh empty development database required; no data will be dropped');
  await admin.query(authFixture);
  await applyMigrations(admin);await applyMigrations(admin); // Re-run verifies checksum history without replaying DDL.
  report.checks.push('clean migrations and checksum-verified reapplication');
  ids=await seed(admin);
 }finally{admin.release();}
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const rows=await Promise.all(Array.from({length:32},async(_,index)=>{
  const client=await pool.connect();try{return await appendWithRetry(client,{facility_id:ids.f1,key_id:'native-ephemeral',event_category:'CONCURRENCY_TEST',payload:{index}},privateKey,8,async tx=>{
   await tx.query('SET LOCAL ROLE vv_writer');
   await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.staff1,aal:'aal2',role:'authenticated'})]);
   return (await tx.query('SELECT * FROM vv.writer_identity($1)',[ids.f1])).rows[0];
  });}finally{client.release();}
 }));
 rows.sort((a,b)=>BigInt(a.sequence_id)<BigInt(b.sequence_id)?-1:1);
 const terminal=rows.at(-1);assert.equal(verifyRecords(rows,new Map([['native-ephemeral',publicKey]]),{sequence_id:terminal.sequence_id,hash:terminal.current_record_hash}).records,32);
 report.checks.push('32 appends across up to 10 PostgreSQL sessions: contiguous signed chain');
 const result=await pool.query('SELECT sequence_id::text AS seq,current_record_hash,canonical_payload_bytes FROM vv.verifiable_audit_ledger ORDER BY sequence_id');
 assert.equal(result.rows.length,32);
 for(let i=0;i<32;i++){assert.equal(result.rows[i].current_record_hash,rows[i].current_record_hash);assert.equal(Buffer.from(result.rows[i].canonical_payload_bytes).toString('base64'),rows[i].canonical_payload_base64);}
 report.checks.push('stored SQL hashes/bytes match independently verified records');
 // Race two conflicting historical assignments in separate transactions; exclusion must reject one.
 const loc=randomUUID();await pool.query("INSERT INTO vv.locations(facility_id,id,building_name,room_number,bed_identifier)VALUES($1,$2,'Synthetic','R','B')",[ids.f1,loc]);
 const outcomes=await Promise.allSettled([0,1].map(async()=>{
  const client=await pool.connect();try{await client.query('BEGIN');await client.query("INSERT INTO vv.bed_assignments(facility_id,veteran_id,location_id,assigned_at,released_at)VALUES($1,$2,$3,'2026-01-01T00:00Z','2026-01-02T00:00Z')",[ids.f1,ids.v1,loc]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }));
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.filter(x=>x.status==='rejected'&&['23P01','23505'].includes(x.reason.code)).length,1);
 report.checks.push('multi-session overlapping bed assignment: one succeeds, one constraint rejection');
 report.status='PASS';
}catch(error){report.reason=error.message;report.status=error.message.startsWith('BLOCKED:')?'BLOCKED':'FAIL';process.exitCode=report.status==='BLOCKED'?2:1;}
finally{await pool?.end();await writeFile(new URL('../evidence/native-postgres.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));}
