import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
export const baselineUrl = new URL('../baseline/VeteranVillage-OS-v1.2.0-corrected-build-sheet.json',import.meta.url);
export const authFixture = `
CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE anon NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
GRANT EXECUTE ON FUNCTION auth.uid(),auth.jwt() TO authenticated,anon;
`;
export async function migrate(db) {
  for(const name of ['001_schema.sql','002_ledger.sql','003_exclusion.sql','004_security_fixes.sql','005_clock_integrity.sql'])await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
}
export async function seed(db) {
  const f1=randomUUID(),f2=randomUUID(),staff1=randomUUID(),staff2=randomUUID(),resident1=randomUUID(),resident2=randomUUID(),v1=randomUUID(),v2=randomUUID(),sid1=randomUUID(),sid2=randomUUID(),auditor=randomUUID(),aid=randomUUID();
  const ids={f1,f2,staff1,staff2,resident1,resident2,v1,v2,sid1,sid2,auditor,aid};
  for(const uid of [staff1,staff2,resident1,resident2,auditor])await db.query('INSERT INTO auth.users(id) VALUES($1)',[uid]);
  await db.query('INSERT INTO vv_private.facilities(id,code) VALUES($1,$2),($3,$4)',[f1,'A-'+f1,f2,'B-'+f2]);
  await db.query("INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role) VALUES($1,$2,$3,'Staff A',$4,'SUPER_ADMIN'),($5,$6,$7,'Staff B',$8,'SUPER_ADMIN'),($1,$9,$10,'Independent Auditor',$11,'AUDITOR')",[f1,sid1,staff1,staff1+'@example.invalid',f2,sid2,staff2,staff2+'@example.invalid',aid,auditor,auditor+'@example.invalid']);
  await db.query("INSERT INTO vv.veterans(facility_id,id,auth_user_id,first_name,last_name,intake_date) VALUES($1,$2,$3,'Synthetic','A','2026-01-01'),($4,$5,$6,'Synthetic','B','2026-01-01')",[f1,v1,resident1,f2,v2,resident2]);
  for(const [f,u,r,v]of [[f1,staff1,'SUPER_ADMIN',null],[f2,staff2,'SUPER_ADMIN',null],[f1,resident1,'RESIDENT',v1],[f2,resident2,'RESIDENT',v2],[f1,auditor,'AUDITOR',null]])await db.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role,resident_id) VALUES($1,$2,$3,$4)',[f,u,r,v]);
  return ids;
}
export async function asUser(db,subject,fn,aal='aal2',role='authenticated') {
  if(!['authenticated','anon','vv_writer','vv_custodian'].includes(role))throw Error('Invalid fixture role');
  return db.transaction(async tx=>{
    await tx.exec('SET LOCAL ROLE '+role);
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:subject,aal,role})]);
    return fn(tx);
  });
}
export const asWriter=(db,subject,fn)=>asUser(db,subject,fn,'aal2','vv_writer');

export const safePayload=(recordId)=>({record_id:recordId,fields:['status'],field_hmacs:{status:'a'.repeat(64)}});
