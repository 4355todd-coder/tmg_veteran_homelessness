import{test}from'node:test';
import assert from'node:assert/strict';
import{readFile}from'node:fs/promises';
import{randomUUID,generateKeyPairSync}from'node:crypto';
import{createOwnerDatabase}from'./database-harness.mjs';
import{migrate,seed,asUser,asWriter,safePayload,baselineUrl}from'./fixtures.mjs';
import{makeRecord}from'../src/ledger.mjs';
// Actual row behavior over every baseline table, not a policy-text-only check.
const reads={locations:['SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE','AUDITOR'],staff_users:['SUPER_ADMIN','AUDITOR'],veterans:['SUPER_ADMIN','CASE_MANAGER','AUDITOR'],bed_assignments:['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR'],resident_consents:['SUPER_ADMIN','CASE_MANAGER','AUDITOR'],staff_shifts:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],staff_breaks:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],coverage_requirements:['SUPER_ADMIN','AUDITOR'],coverage_gap_events:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],presence_logs:['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR'],nightly_checks:['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR'],meal_logs:['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR'],emergency_alerts:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],emergency_dispatch_attempts:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],emergency_acknowledgments:['SUPER_ADMIN','DUTY_OFFICER','AUDITOR'],housing_stabilization_goals:['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR'],housing_barrier_actions:['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR'],housing_decisions:['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR'],transport_requests:['SUPER_ADMIN','CASE_MANAGER','DRIVER','AUDITOR'],resident_admin_tasks:['SUPER_ADMIN','CASE_MANAGER','AUDITOR'],agency_events:['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR','RESIDENT'],feedback_tickets:['AUDITOR'],verifiable_audit_ledger:['SUPER_ADMIN','AUDITOR'],ledger_archive_receipts:['SUPER_ADMIN','AUDITOR'],audit_export_jobs:['SUPER_ADMIN','AUDITOR']};
const residentReads=new Set(['veterans','bed_assignments','resident_consents','presence_logs','nightly_checks','meal_logs','emergency_alerts','housing_stabilization_goals','housing_decisions','transport_requests','resident_admin_tasks','agency_events','feedback_tickets']);
test('Role matrix: 25 baseline tables and staff_clock_events across nine principals',async()=>{
 const db=await createOwnerDatabase();let checks=0;
 try{
  await migrate(db);await db.allowRuntimeRoles();const ids=await seed(db),spec=JSON.parse(await readFile(baselineUrl)),keys=generateKeyPairSync('ed25519');
  console.log('Matrix owner:',JSON.stringify(await db.ownerProof()));console.log('Matrix engine:',(await db.query('SELECT version()')).rows[0].version);
  const fixtures=[];
  for(const [facility,staffUid,staffId,veteran]of [[ids.f1,ids.staff1,ids.sid1,ids.v1],[ids.f2,ids.staff2,ids.sid2,ids.v2]]){
   const refs={staff_users:staffId,veterans:veteran},rows={};
   for(const t of spec.database_schema.tables){
    const n=t.name;
    if(n==='staff_users'||n==='veterans'){rows[n]=(await db.query('SELECT * FROM vv.'+n+' WHERE id=$1',[refs[n]])).rows[0];continue;}
    if(n==='verifiable_audit_ledger'){
     const record=await asWriter(db,staffUid,async tx=>{const head=(await tx.query('SELECT * FROM vv.ledger_head($1)',[facility])).rows[0];const row=makeRecord({facility_id:facility,actor_id:staffId,actor_role:'SUPER_ADMIN',key_id:'matrix',event_category:'RECORD_CHANGED',payload:safePayload(veteran),sequence_id:head.next_sequence,previous_record_hash:head.previous_hash},keys.privateKey);await tx.query('SELECT vv.append_ledger($1,$2)',[facility,Buffer.from(row.canonical_payload_base64,'base64')]);return row;});refs[n]=record.sequence_id;rows[n]=(await db.query('SELECT * FROM vv.'+n+' WHERE sequence_id=$1',[record.sequence_id])).rows[0];continue;
    }
    const values={facility_id:facility,id:randomUUID()};refs[n]=values.id;
    for(const c of t.columns){
     if(c.name==='id')continue;
     const fk=/REFERENCES (\w+)\((\w+)\)/.exec(c.constraints);
     if(fk){if(c.constraints.includes('NOT NULL')||['veteran_id','location_id'].includes(c.name))values[c.name]=refs[fk[1]];continue;}
     if(c.name==='recorded_by'){values[c.name]=staffId;continue;}
     if(c.name==='appeal_information'){values[c.name]='Synthetic review channel';continue;}
     if(!c.constraints.includes('NOT NULL')||c.constraints.includes('DEFAULT'))continue;
     const enums=/\bIN\s*\(([^)]+)\)/.exec(c.constraints),first=enums&&/'([^']+)'/.exec(enums[1]);
     if(first){values[c.name]=first[1];continue;}
     if(c.name==='facility_code'){values[c.name]=(await db.query('SELECT code FROM vv_private.facilities WHERE id=$1',[facility])).rows[0].code;continue;}
     if(c.name==='object_lock_mode'){values[c.name]='COMPLIANCE';continue;}
     if(c.name==='merkle_root'){values[c.name]='a'.repeat(64);continue;}
     if(c.name==='ledger_sequence_from'||c.name==='ledger_sequence_to'){values[c.name]=refs.verifiable_audit_ledger;continue;}
     if(c.type==='UUID')values[c.name]=randomUUID();
     else if(c.type==='BOOLEAN')values[c.name]=false;
     else if(['INTEGER','BIGINT'].includes(c.type))values[c.name]=1;
     else if(c.type==='TIMESTAMPTZ')values[c.name]=new Date(Date.now()+(['scheduled_end','retention_until'].includes(c.name)?3600000:-3600000)).toISOString();
     else if(c.type==='DATE')values[c.name]='2026-11-04';
     else if(c.type==='TIME')values[c.name]=c.name==='end_time'?'12:00:00':'11:00:00';
     else values[c.name]='Synthetic-'+randomUUID();
    }
    const cols=Object.keys(values),sql='INSERT INTO vv.'+n+'('+cols.join(',')+')VALUES('+cols.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING *';
    const create=tx=>tx.query(sql,Object.values(values));
    const r=['resident_consents','housing_decisions','emergency_acknowledgments'].includes(n)?await asUser(db,staffUid,create):await create(db);rows[n]=r.rows[0];
   }
   fixtures.push(rows);
  }
  const principals=[{role:'SUPER_ADMIN',uid:ids.staff1},{role:'AUDITOR',uid:ids.auditor},{role:'RESIDENT',uid:ids.resident1},{role:'ANON',uid:null}];
  for(const role of ['CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE']){const uid=randomUUID(),sid=randomUUID();await db.query('INSERT INTO auth.users VALUES($1)',[uid]);await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role)VALUES($1,$2,$3,'Synthetic Matrix',$4,$5)",[ids.f1,sid,uid,uid+'@example.invalid',role]);await db.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role)VALUES($1,$2,$3)',[ids.f1,uid,role]);principals.push({role,uid,sid});}
  for(const principal of principals)for(const t of spec.database_schema.tables){
   const pk=t.name==='verifiable_audit_ledger'?'sequence_id':'id',other=fixtures[1][t.name],own=fixtures[0][t.name],anon=principal.role==='ANON';
   const user=fn=>asUser(db,principal.uid,fn,'aal2',anon?'anon':'authenticated');
   if(anon)await assert.rejects(user(tx=>tx.query('SELECT * FROM vv.'+t.name)),/permission denied/);
   else{
    const foreign=(await user(tx=>tx.query('SELECT * FROM vv.'+t.name+' WHERE facility_id=$1',[ids.f2]))).rows;assert.equal(foreign.length,0,principal.role+'/'+t.name+' foreign read');
    const visible=(await user(tx=>tx.query('SELECT * FROM vv.'+t.name+' WHERE '+pk+'=$1',[own[pk]]))).rows;
    const expected=reads[t.name].includes(principal.role)||(principal.role==='RESIDENT'&&residentReads.has(t.name));assert.equal(visible.length,expected?1:0,principal.role+'/'+t.name+' local read');
   }checks++;
   try{const r=await user(tx=>tx.query('UPDATE vv.'+t.name+' SET facility_id=facility_id WHERE '+pk+'=$1',[other[pk]]));assert.equal(r.rowCount??r.affectedRows,0);}catch(e){assert.match(e.message,/permission denied|row-level security/);}checks++;
   await assert.rejects(user(tx=>tx.query('DELETE FROM vv.'+t.name+' WHERE '+pk+'=$1',[other[pk]])),/permission denied/);checks++;
   const row={...other};if(pk==='id')row.id=randomUUID();else delete row.sequence_id;delete row.approved_stay_tier;
   const cols=Object.keys(row),params=Object.values(row);
   await assert.rejects(user(tx=>tx.query('INSERT INTO vv.'+t.name+'('+cols.join(',')+')VALUES('+cols.map((_,i)=>'$'+(i+1)).join(',')+')',params)),e=>['42501','P0002'].includes(e.code),principal.role+'/'+t.name+' foreign insert');checks++;
  }
  assert.equal(checks,900);console.log('Matrix executed:',checks,'operation checks across 25 tables and 9 principals; local SELECT adds positive/negative expectations.');

  const clock = (tx, facility, shift, staff, actor, type) => tx.query(
   `INSERT INTO vv.staff_clock_events
    (facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at)
    VALUES ($1,$2,$3,$4,$5,clock_timestamp()) RETURNING id`,
   [facility,shift,staff,actor,type],
  );
  const localShift = fixtures[0].staff_shifts.id;
  const foreignShift = fixtures[1].staff_shifts.id;
  const local = await asUser(db,ids.staff1,tx=>clock(tx,ids.f1,localShift,ids.sid1,ids.sid1,'CLOCK_IN'));
  await asUser(db,ids.staff2,tx=>clock(tx,ids.f2,foreignShift,ids.sid2,ids.sid2,'CLOCK_IN'));
  const localEvent = local.rows[0].id;
  const readers = new Set(['SUPER_ADMIN','DUTY_OFFICER','AUDITOR']);
  for (const {role,uid} of principals) {
   const user = fn => asUser(db,uid,fn,'aal2',role==='ANON'?'anon':'authenticated');
   if (role === 'ANON') {
    await assert.rejects(user(tx=>tx.query('SELECT id FROM vv.staff_clock_events')),/permission denied/);
   } else {
    const foreign = await user(tx=>tx.query('SELECT id FROM vv.staff_clock_events WHERE facility_id=$1',[ids.f2]));
    assert.equal(foreign.rows.length,0,role+' cross-facility clock read');
    const visible = await user(tx=>tx.query('SELECT id FROM vv.staff_clock_events WHERE id=$1',[localEvent]));
    assert.equal(visible.rows.length,readers.has(role)?1:0,role+' local clock read');
   }
   // CLOCK_OUT is a valid next event on the foreign shift. Only authorization should reject it.
   await assert.rejects(user(tx=>clock(tx,ids.f2,foreignShift,ids.sid2,ids.sid2,'CLOCK_OUT')), {code:'42501'});
   await assert.rejects(user(tx=>tx.query('UPDATE vv.staff_clock_events SET effective_at=clock_timestamp() WHERE id=$1',[localEvent])), {code:'42501'});
   await assert.rejects(user(tx=>tx.query('DELETE FROM vv.staff_clock_events WHERE id=$1',[localEvent])), {code:'42501'});
  }
  const employee = principals.find(p=>p.role==='CASE_MANAGER');
  const employeeShift = randomUUID();
  await db.query(`INSERT INTO vv.staff_shifts
   (facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location)
   VALUES ($1,$2,$3,now()-interval '1 hour',now()+interval '7 hours','DUTY','Synthetic')`,
   [ids.f1,employeeShift,employee.sid]);
  await assert.rejects(
   asUser(db,ids.staff1,tx=>clock(tx,ids.f1,employeeShift,employee.sid,ids.sid1,'CLOCK_IN')),
   {code:'42501'},
  );
  const own = await asUser(db,employee.uid,tx=>clock(tx,ids.f1,employeeShift,employee.sid,employee.sid,'CLOCK_IN'));
  const ownRows = await asUser(db,employee.uid,tx=>tx.query('SELECT id FROM vv.staff_clock_events'));
  assert.deepEqual(ownRows.rows.map(r=>r.id),[own.rows[0].id]);
  const withoutMfa = await asUser(db,employee.uid,tx=>tx.query('SELECT id FROM vv.staff_clock_events'),'aal1');
  assert.equal(withoutMfa.rows.length,0);
  await assert.rejects(asUser(db,employee.uid,tx=>clock(tx,ids.f1,employeeShift,employee.sid,employee.sid,'CLOCK_OUT'),'aal1'), {code:'42501'});
 }finally{await db.close();}
});
