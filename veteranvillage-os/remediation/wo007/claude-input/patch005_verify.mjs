// Verifies proposed 005 on PostgreSQL 16 with a NOSUPERUSER NOBYPASSRLS owner, on top of d321848's 001-004.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const RUN = process.argv[2], PORT = process.argv[3], DB = 'vv_wo6_patch';
const { authFixture, seed } = await import(RUN + '/test/fixtures.mjs');
const { applyMigrations } = await import(RUN + '/scripts/migrate.mjs');
const cs = u => `postgres://${u}@127.0.0.1:${PORT}/${DB}`;
const su = new pg.Client({ connectionString: cs('postgres') }); await su.connect();
await su.query(authFixture);
await su.query('CREATE ROLE mig_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE');
await su.query(`GRANT CREATE ON DATABASE ${DB} TO mig_owner; GRANT USAGE ON SCHEMA auth TO mig_owner; GRANT REFERENCES, SELECT ON auth.users TO mig_owner; GRANT authenticated, anon TO mig_owner WITH ADMIN OPTION; CREATE SCHEMA extensions AUTHORIZATION mig_owner; CREATE EXTENSION btree_gist WITH SCHEMA extensions;`);
const owner = new pg.Client({ connectionString: cs('mig_owner') }); await owner.connect();
await applyMigrations(owner);
await owner.query(await readFile(new URL('./005_clock_integrity.sql', import.meta.url), 'utf8'));
const ids = await seed(su);
async function staff(role) { const uid = randomUUID(), sid = randomUUID();
  await su.query('INSERT INTO auth.users VALUES($1)', [uid]);
  await su.query('INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role) VALUES($1,$2,$3,$4,$5,$6)', [ids.f1, sid, uid, role, uid + '@example.invalid', role]);
  await su.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role) VALUES($1,$2,$3)', [ids.f1, uid, role]); return { uid, sid }; }
const duty = await staff('DUTY_OFFICER');
async function as(sub, fn) { const c = new pg.Client({ connectionString: cs('postgres') }); await c.connect();
  try { await c.query('BEGIN'); await c.query('SET LOCAL ROLE authenticated');
    await c.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub, aal: 'aal2', role: 'authenticated' })]);
    const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { await c.end(); } }
const out = []; let failed = 0;
const check = async (name, expectOk, fn) => { let ok, d; try { d = await fn(); ok = true; } catch (e) { ok = false; d = `${e.code} ${e.message}`; }
  const pass = ok === expectOk; if (!pass) failed++; out.push(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof d === 'string' ? d : 'ok'}`); console.log(out.at(-1)); };
const shift = randomUUID();
await su.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location) VALUES($1,$2,$3,now()-interval '1 hour',now()+interval '7 hours','DUTY','Front')", [ids.f1, shift, duty.sid]);
const ev = (type, when = 'now()', extra = '') => as(duty.uid, c => c.query(`INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at${extra ? ',is_paid' : ''}) VALUES($1,$2,$3,$3,'${type}',${when}${extra ? ',' + extra : ''}) RETURNING id`, [ids.f1, shift, duty.sid]));
await check('R3 schedule edit allowed before anyone clocks in', true, () => as(duty.uid, c => c.query("UPDATE vv.staff_shifts SET scheduled_end=scheduled_end+interval '30 minutes' WHERE id=$1", [shift])));
await check('R1 self CLOCK_IN backdated 3 hours is rejected', false, () => ev('CLOCK_IN', "now()-interval '3 hours'"));
let clockIn; await check('R1 self CLOCK_IN at current time is accepted', true, async () => { clockIn = (await ev('CLOCK_IN')).rows[0].id; });
await check('R2 second CLOCK_IN is rejected', false, () => ev('CLOCK_IN'));
await check('R2 BREAK_END before BREAK_START is rejected', false, () => ev('BREAK_END'));
await check('R2 BREAK_START (unpaid) accepted', true, () => ev('BREAK_START', 'now()', 'false'));
await check('R2 CLOCK_OUT during open break is rejected', false, () => ev('CLOCK_OUT'));
await check('R2 BREAK_END accepted', true, () => ev('BREAK_END'));
await check('R3 schedule edit after clock-in is rejected', false, () => as(duty.uid, c => c.query("UPDATE vv.staff_shifts SET scheduled_start=scheduled_start-interval '1 day' WHERE id=$1", [shift])));
await check('R3 non-schedule field still editable after clock-in', true, () => as(duty.uid, c => c.query("UPDATE vv.staff_shifts SET station_location='Back' WHERE id=$1", [shift])));
await check('Supervisor correction to a past time still allowed', true, () => as(ids.staff1, c => c.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at,correction_of,correction_reason) VALUES($1,$2,$3,$4,'CORRECTION',now()-interval '2 hours',$5,'Badge reader outage')", [ids.f1, shift, duty.sid, ids.sid1, clockIn])));
await check('R2 CLOCK_OUT accepted after break closed', true, () => ev('CLOCK_OUT'));
await check('R2 any event after CLOCK_OUT is rejected', false, () => ev('BREAK_START', 'now()', 'true'));
await owner.end(); await su.end();
console.log(`\n${out.length - failed}/${out.length} checks pass`); process.exitCode = failed ? 1 : 0;
