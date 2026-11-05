import{readFile,writeFile,mkdir}from'node:fs/promises';
import{spawnSync}from'node:child_process';
import{fileURLToPath,pathToFileURL}from'node:url';
import path from'node:path';
import{randomUUID}from'node:crypto';
import{createOwnerDatabase}from'../test/database-harness.mjs';
import{seed,asUser}from'../test/fixtures.mjs';
import{projectClockEvents}from'../src/clock-events.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=path.resolve(root,'..'),runtime=path.join(root,'.wo007-runtime');await mkdir(runtime,{recursive:true});
const original=spawnSync('git',['-c','safe.directory='+repo,'-C',repo,'show','d321848:veteranvillage-os/src/coverage.mjs'],{windowsHide:true});if(original.status!==0)throw Error('Cannot read baseline coverage source');
await writeFile(path.join(runtime,'baseline-coverage.mjs'),original.stdout);const{accountCoverage}=await import(pathToFileURL(path.join(runtime,'baseline-coverage.mjs')));
const db=await createOwnerDatabase(),results=[];
try{
 for(const name of ['001_schema.sql','002_ledger.sql','003_exclusion.sql','004_security_fixes.sql'])await db.exec(await readFile(path.join(root,'migrations',name),'utf8'));
 await db.allowRuntimeRoles();const ids=await seed(db),uid=randomUUID(),sid=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);
 await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic Duty',$4,'DUTY_OFFICER')",[ids.f1,sid,uid,uid+'@example.invalid']);await db.query("INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,'DUTY_OFFICER')",[ids.f1,uid]);
 const shift=randomUUID();await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,now()-interval '3 hours',now()+interval '5 hours','DUTY','A')",[ids.f1,shift,sid]);
 const insert=(id,type,when)=>asUser(db,uid,tx=>tx.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)VALUES($1,$2,$3,$3,$4,$5) RETURNING id",[ids.f1,id,sid,type,when]));
 await insert(shift,'CLOCK_IN',new Date(Date.now()-10800000).toISOString());results.push({id:'R1',vulnerable:true,observed:'Employee inserted own CLOCK_IN three hours in the past without supervisor'});
 await insert(shift,'CLOCK_IN',new Date().toISOString());const duplicates=(await db.query('SELECT * FROM vv.staff_clock_events WHERE shift_id=$1 ORDER BY event_number',[shift])).rows;
 results.push({id:'R2',vulnerable:duplicates.length===2,observed:'Second CLOCK_IN accepted with distinct UUID; two original clock-ins retained'});
 const old=randomUUID();await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,'2026-03-01T22:00Z','2026-03-02T06:00Z','NIGHT','A')",[ids.f1,old,sid]);await insert(old,'CLOCK_IN','2026-03-01T22:00:00.000Z');
 const query=async()=>{const s=(await db.query('SELECT * FROM vv.staff_shifts WHERE id=$1',[old])).rows[0],events=(await db.query('SELECT * FROM vv.staff_clock_events WHERE shift_id=$1 ORDER BY event_number',[old])).rows;return projectClockEvents({...s,scheduled_start:s.scheduled_start.toISOString(),scheduled_end:s.scheduled_end.toISOString()},events.map(e=>({...e,effective_at:e.effective_at.toISOString()})));};
 const opts={facilityId:ids.f1,role:'NIGHT',start:'2026-03-04T22:00Z',end:'2026-03-05T06:00Z',openShiftGraceMinutes:60,requirements:[{facility_id:ids.f1,duty_role_title:'NIGHT',effective_from:'2026-03-01T00:00Z',effective_until:null,required_count:1}]};
 const before=accountCoverage({...opts,shifts:[await query()]});await asUser(db,uid,tx=>tx.query("UPDATE vv.staff_shifts SET scheduled_start='2026-03-04T22:00Z',scheduled_end='2026-03-05T06:00Z' WHERE id=$1",[old]));const after=accountCoverage({...opts,shifts:[await query()]});
 results.push({id:'R3',vulnerable:after.intervals.every(i=>i.status==='COVERED'),before,after,observed:'Worked shift rescheduled; original old clock now falsely covers a later night'});
 // Independently check the supplied proposal's empty-stream NULL edge, without touching it.
 await db.exec(await readFile(path.join(root,'remediation/wo007/claude-input/005_clock_integrity.sql'),'utf8'));
 const fresh=randomUUID();await db.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)VALUES($1,$2,$3,'2026-03-10T22:00Z','2026-03-11T06:00Z','DUTY','A')",[ids.f1,fresh,sid]);
 let accepted=false;try{await insert(fresh,'CLOCK_OUT',new Date().toISOString());accepted=true;}catch{}
 const report={base_commit:'d32184867024cf2819ae545d6e8f2396fcce603f',engine:(await db.query('SELECT version()')).rows[0].version,owner:await db.ownerProof(),synthetic_only:true,results,proposal_empty_stream_clock_out_accepted:accepted};
 await writeFile(path.join(root,'remediation/wo007/'+(process.env.VV_WO005_ADMIN_URL?'baseline-native-probes.json':'baseline-embedded-probes.json')),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));if(results.some(r=>!r.vulnerable))process.exitCode=1;
}finally{await db.close();}
