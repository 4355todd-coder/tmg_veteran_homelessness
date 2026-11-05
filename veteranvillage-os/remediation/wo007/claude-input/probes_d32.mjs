// WO-006 independent probes against d321848 on native PostgreSQL 16.
// Migrations run as mig_owner (LOGIN NOSUPERUSER NOBYPASSRLS). Reviewer-written; not Codex's tests.
// Outcome labels: FIXED (attack now blocked), STILL OPEN, NEW DEFECT, HOLDS.
import pg from 'pg';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
const RUN = process.argv[2], PORT = process.argv[3], DB = 'vv_wo6_probe';
const { authFixture, seed } = await import(RUN + '/test/fixtures.mjs');
const { applyMigrations } = await import(RUN + '/scripts/migrate.mjs');
const { makeRecord, verifyRecords } = await import(RUN + '/src/ledger.mjs');
const { accountCoverage } = await import(RUN + '/src/coverage.mjs');
const cs = u => `postgres://${u}@127.0.0.1:${PORT}/${DB}`;
const out = [];
const rec = (id, title, outcome, detail) => { out.push({ id, title, outcome, detail }); console.log(`${id} ${outcome}: ${title} — ${detail}`); };
const attempt = async fn => { try { return { ok: true, v: await fn() }; } catch (e) { return { ok: false, e: `${e.code ?? ''} ${e.message}`.trim() }; } };

// ---- setup: non-superuser owner runs all migrations ----
const su = new pg.Client({ connectionString: cs('postgres') }); await su.connect();
await su.query(authFixture);
await su.query('CREATE ROLE mig_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE');
await su.query(`GRANT CREATE ON DATABASE ${DB} TO mig_owner; GRANT USAGE ON SCHEMA auth TO mig_owner; GRANT REFERENCES, SELECT ON auth.users TO mig_owner; GRANT authenticated, anon TO mig_owner WITH ADMIN OPTION; CREATE SCHEMA extensions AUTHORIZATION mig_owner; CREATE EXTENSION btree_gist WITH SCHEMA extensions;`);
const owner = new pg.Client({ connectionString: cs('mig_owner') }); await owner.connect();
const proof = (await owner.query("SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
console.log('owner:', JSON.stringify(proof));
await applyMigrations(owner);
const ids = await seed(su);
async function staff(role) { const uid = randomUUID(), sid = randomUUID();
  await su.query('INSERT INTO auth.users VALUES($1)', [uid]);
  await su.query('INSERT INTO vv.staff_users(facility_id,id,auth_user_id,full_name,email,role) VALUES($1,$2,$3,$4,$5,$6)', [ids.f1, sid, uid, role, uid + '@example.invalid', role]);
  await su.query('INSERT INTO vv_private.memberships(facility_id,auth_user_id,role) VALUES($1,$2,$3)', [ids.f1, uid, role]); return { uid, sid }; }
const duty = await staff('DUTY_OFFICER'), cm = await staff('CASE_MANAGER');
async function as(sub, fn, { role = 'authenticated', aal = 'aal2' } = {}) {
  const c = new pg.Client({ connectionString: cs('postgres') }); await c.connect();
  try { await c.query('BEGIN'); await c.query('SET LOCAL ROLE ' + role);
    await c.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub, aal, role: 'authenticated' })]);
    const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { await c.end(); } }
const safe = id => ({ record_id: id, fields: ['status'], field_hmacs: { status: 'a'.repeat(64) } });

// C-1 / P14
{ const r = await attempt(() => as(ids.staff1, c => c.query('SELECT id FROM vv.veterans')));
  rec('P14', 'Staff read with non-superuser, no-bypass owner', r.ok && r.v.rowCount === 1 && r.v.rows[0].id === ids.v1 ? 'FIXED' : 'FAIL', r.ok ? `rows=${r.v.rowCount}, own facility only` : r.e);
  const r2 = await attempt(() => as(ids.staff2, c => c.query('SELECT id FROM vv.veterans WHERE facility_id=$1', [ids.f1])));
  rec('P14b', 'Facility-2 admin reads facility-1 residents', r2.ok && r2.v.rowCount === 0 ? 'HOLDS' : 'FAIL', r2.ok ? `rows=${r2.v.rowCount}` : r2.e); }
// H-2 / P1
{ const r = await attempt(() => as(cm.uid, c => c.query("UPDATE vv.veterans SET extension_status='APPROVED', stay_tier=90 WHERE id=$1", [ids.v1])));
  rec('P1', 'Case manager sets extension/tier directly', r.ok ? 'FAIL' : 'FIXED', r.ok ? `rowCount=${r.v.rowCount}` : r.e);
  const r2 = await attempt(() => owner.query("UPDATE vv.veterans SET stay_tier=90 WHERE id=$1", [ids.v1]));
  rec('P1b', 'Table owner sets stay_tier directly', r2.ok ? 'FAIL' : 'FIXED', r2.ok ? 'owner update succeeded' : r2.e); }
// H-1 / P2 + new clock-event paths
const shift = randomUUID();
await su.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location) VALUES($1,$2,$3,now()-interval '3 hours',now()+interval '5 hours','DUTY','Front')", [ids.f1, shift, duty.sid]);
{ const r = await attempt(() => as(duty.uid, c => c.query("UPDATE vv.staff_shifts SET clock_in_time=now()-interval '3 hours' WHERE id=$1", [shift])));
  rec('P2', 'Duty officer overwrites own clock_in_time', r.ok ? 'FAIL' : 'FIXED', r.ok ? `rowCount=${r.v.rowCount}` : r.e);
  // R1: arrive now, but record a CLOCK_IN effective 3 hours ago (backdated self-entry)
  const r1 = await attempt(() => as(duty.uid, c => c.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at) VALUES($1,$2,$3,$3,'CLOCK_IN',now()-interval '3 hours') RETURNING effective_at, recorded_at", [ids.f1, shift, duty.sid])));
  rec('R1', 'Employee self-records CLOCK_IN backdated 3 hours (no supervisor)', r1.ok ? 'NEW DEFECT' : 'HOLDS', r1.ok ? `accepted: effective_at=${r1.v.rows[0].effective_at.toISOString()}, recorded_at=${r1.v.rows[0].recorded_at.toISOString()}` : r1.e);
  // R2: duplicate CLOCK_IN accepted by the database?
  const r2 = await attempt(() => as(duty.uid, c => c.query("INSERT INTO vv.staff_clock_events(facility_id,shift_id,staff_user_id,recorded_by,event_type,effective_at) VALUES($1,$2,$3,$3,'CLOCK_IN',now())", [ids.f1, shift, duty.sid])));
  rec('R2', 'Employee inserts a second CLOCK_IN on the same shift', r2.ok ? 'NEW DEFECT' : 'HOLDS', r2.ok ? 'accepted by database; projectClockEvents() throws "Duplicate clock-in" for this shift' : r2.e); }
// R3: C-3 bypass by rescheduling a stale shift into tonight
{ const stale = randomUUID();
  await su.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,duty_role_title,station_location) VALUES($1,$2,$3,'2026-03-01T22:00Z','2026-03-02T06:00Z','NIGHT','Front')", [ids.f1, stale, cm.sid]);
  const r = await attempt(() => as(duty.uid, c => c.query("UPDATE vv.staff_shifts SET scheduled_start='2026-03-04T22:00Z', scheduled_end='2026-03-05T06:00Z' WHERE id=$1", [stale])));
  const before = accountCoverage({ facilityId: 'F', role: 'NIGHT', start: '2026-03-04T22:00:00Z', end: '2026-03-05T06:00:00Z', openShiftGraceMinutes: 60,
    shifts: [{ id: 's', facility_id: 'F', duty_role_title: 'NIGHT', staff_user_id: 'S1', scheduled_start: '2026-03-01T22:00:00Z', scheduled_end: '2026-03-02T06:00:00Z', clock_in_time: '2026-03-01T22:00:00Z', clock_out_time: null, breaks: [] }],
    requirements: [{ facility_id: 'F', duty_role_title: 'NIGHT', required_count: 1, effective_from: '2026-01-01T00:00:00Z', effective_until: null }] });
  const after = accountCoverage({ facilityId: 'F', role: 'NIGHT', start: '2026-03-04T22:00:00Z', end: '2026-03-05T06:00:00Z', openShiftGraceMinutes: 60,
    shifts: [{ id: 's', facility_id: 'F', duty_role_title: 'NIGHT', staff_user_id: 'S1', scheduled_start: '2026-03-04T22:00:00Z', scheduled_end: '2026-03-05T06:00:00Z', clock_in_time: '2026-03-01T22:00:00Z', clock_out_time: null, breaks: [] }],
    requirements: [{ facility_id: 'F', duty_role_title: 'NIGHT', required_count: 1, effective_from: '2026-01-01T00:00:00Z', effective_until: null }] });
  const st = o => [...new Set(o.intervals.map(i => i.status))].join(',');
  rec('P12', 'Stale 3-day-old open clock-in, schedule unchanged', st(before) === 'COVERED' ? 'FAIL' : 'FIXED', `status=${st(before)}, unknown_minutes=${before.unknown_minutes}, gap_minutes=${before.gap_minutes}`);
  rec('R3', 'Duty officer moves the stale shift\'s schedule onto tonight', r.ok && st(after) === 'COVERED' ? 'NEW DEFECT' : 'HOLDS', `DB update ${r.ok ? 'accepted (rowCount ' + r.v.rowCount + ', no audit record)' : 'denied: ' + r.e}; engine then reports ${st(after)}, gap_minutes=${after.gap_minutes}`); }
// C-2 / P3
{ const alert = randomUUID();
  await su.query('INSERT INTO vv.emergency_alerts(facility_id,id,veteran_id,client_event_id) VALUES($1,$2,$3,$4)', [ids.f1, alert, ids.v1, randomUUID()]);
  const r = await attempt(() => as(duty.uid, c => c.query("UPDATE vv.emergency_alerts SET status='RESOLVED', resolved_by_staff_id=$2, resolution_notes='x' WHERE id=$1", [alert, duty.sid])));
  rec('P3', 'SOS RESOLVED with no acknowledgment', r.ok ? 'FAIL' : 'FIXED', r.ok ? `rowCount=${r.v.rowCount}` : r.e);
  const r2 = await attempt(() => as(duty.uid, async c => { await c.query("INSERT INTO vv.emergency_acknowledgments(facility_id,alert_id,staff_user_id,response_action) VALUES($1,$2,$3,'Went to room')", [ids.f1, alert, duty.sid]);
    await c.query("UPDATE vv.emergency_alerts SET status='RESOLVED', resolved_by_staff_id=$2, resolution_notes='Resident safe' WHERE id=$1", [alert, duty.sid]); }));
  rec('P3b', 'Acknowledge then resolve with named resolver and notes', r2.ok ? 'HOLDS' : 'FAIL', r2.ok ? 'accepted (legitimate path works)' : r2.e);
  const r3 = await attempt(() => as(duty.uid, c => c.query("UPDATE vv.emergency_alerts SET status='ACTIVE' WHERE id=$1", [alert])));
  rec('P3c', 'Reopen a resolved alert', r3.ok ? 'FAIL' : 'HOLDS', r3.ok ? 'accepted' : r3.e); }
// Ledger probes (writer path, as a backend would run it)
const keys = generateKeyPairSync('ed25519'); const rows = [];
async function writerAppend(sub, input) {
  return as(sub, async c => {
    const idn = (await c.query('SELECT * FROM vv.writer_identity($1)', [input.facility_id])).rows[0];
    await c.query('SELECT pg_advisory_xact_lock(878500120)');
    const head = (await c.query('SELECT * FROM vv.ledger_head($1)', [input.facility_id])).rows[0];
    const row = makeRecord({ ...input, ...idn, key_id: 'probe', sequence_id: head.next_sequence, previous_record_hash: head.previous_hash }, keys.privateKey);
    await c.query('SELECT vv.append_ledger($1,$2)', [input.facility_id, Buffer.from(row.canonical_payload_base64, 'base64')]);
    return row; }, { role: 'vv_writer' }); }
await su.query('GRANT vv_writer TO postgres'); // superuser test connection may SET ROLE anyway
rows.push(await writerAppend(ids.staff1, { facility_id: ids.f1, event_category: 'RECORD_CHANGED', payload: safe(ids.v1) }));
rows.push(await writerAppend(ids.staff1, { facility_id: ids.f1, event_category: 'RECORD_CHANGED', payload: safe(ids.v1) }));
{ const r = await attempt(() => writerAppend(ids.staff1, { facility_id: ids.f1, event_category: 'RECORD_CHANGED', payload: { full_name: 'Synthetic Person', phone: '555-0100' } }));
  rec('P6', 'Writer appends name/phone in payload', r.ok ? 'FAIL' : 'FIXED', r.ok ? 'accepted' : r.e);
  const hex = Buffer.from('Synthetic Person 555-0100', 'utf8').toString('hex').padEnd(64, '0');
  const r2 = await attempt(() => writerAppend(ids.staff1, { facility_id: ids.f1, event_category: 'RECORD_CHANGED', payload: { record_id: ids.v1, fields: ['status'], field_hmacs: { status: hex } } }));
  if (r2.ok) rows.push(r2.v);
  rec('R4', 'Writer hex-encodes "Synthetic Person 555-0100" into a field_hmacs slot', r2.ok ? 'RESIDUAL (Low)' : 'HOLDS', r2.ok ? 'accepted: the schema cannot tell a real HMAC from hex-encoded text' : r2.e);
  const r3 = await attempt(() => writerAppend(ids.staff1, { facility_id: ids.f1, event_category: 'RECORD_CHANGED', timestamp_utc: '2001-01-01T00:00:00.000Z', payload: safe(ids.v1) }));
  rec('P7', 'Writer appends event dated 2001-01-01', r3.ok ? 'FAIL' : 'FIXED', r3.ok ? 'accepted' : r3.e);
  const r4 = await attempt(() => writerAppend(ids.staff2, { facility_id: ids.f2, event_category: 'RECORD_CHANGED', payload: safe(ids.v2) }));
  if (r4.ok) rows.push(r4.v);
  rec('P8', 'Writer session asserts facility-2 staff identity with no token', r4.ok ? 'STILL OPEN' : 'HOLDS', r4.ok ? 'accepted (backend-asserted identity, documented trust boundary)' : r4.e); }
// H-5 / P9: owner rewrites columns; independent verifier on full export
{ await owner.query('ALTER TABLE vv.verifiable_audit_ledger DISABLE TRIGGER immutable_verifiable_audit_ledger');
  await owner.query("UPDATE vv.verifiable_audit_ledger SET actor_role='AUDITOR', event_category='SOS_ACKNOWLEDGED' WHERE sequence_id=2");
  await owner.query('ALTER TABLE vv.verifiable_audit_ledger ENABLE TRIGGER immutable_verifiable_audit_ledger');
  const exported = (await owner.query('SELECT * FROM vv.export_ledger()')).rows.map(r => r.export_ledger);
  const last = exported.at(-1);
  const v = await attempt(async () => verifyRecords(exported, new Map([['probe', keys.publicKey]]), { sequence_id: last.sequence_id, hash: last.current_record_hash }));
  rec('P9', 'Owner rewrites actor_role/event_category of seq 2; verify full export', v.ok ? 'FAIL' : 'FIXED', v.ok ? 'verifier still valid' : v.e);
  const legacy = await attempt(async () => verifyRecords(exported, new Map([['probe', keys.publicKey]]), { sequence_id: last.sequence_id, hash: last.current_record_hash }, { legacy: true }));
  rec('R5', 'Same tampered export verified with --legacy-baseline flag', legacy.ok ? 'RESIDUAL (Low)' : 'HOLDS', legacy.ok ? `valid=true, column_binding_verified=${legacy.v.column_binding_verified}: legacy mode cannot see column tampering` : legacy.e); }
// H-3 / P10
for (const t of ['verifiable_audit_ledger', 'emergency_acknowledgments', 'staff_clock_events', 'housing_decisions']) {
  const r = await attempt(() => owner.query(`TRUNCATE vv.${t} CASCADE`));
  rec('P10', `Owner TRUNCATE vv.${t}`, r.ok ? 'FAIL' : 'FIXED', r.ok ? 'succeeded' : r.e); }
// Remaining Medium/Low
{ const q = () => as(duty.uid, c => c.query("INSERT INTO vv.meal_logs(facility_id,veteran_id,meal_slot,source) VALUES($1,$2,'DINNER_6PM','FREEZER')", [ids.f1, ids.v1]));
  await q(); await q(); const n = (await su.query("SELECT count(*)::int n FROM vv.meal_logs WHERE veteran_id=$1", [ids.v1])).rows[0].n;
  rec('P4', 'Replay same meal submission twice', n > 1 ? 'STILL OPEN' : 'FIXED', `rows=${n}`);
  const r = await attempt(() => as(duty.uid, c => c.query("INSERT INTO vv.presence_logs(facility_id,veteran_id,status,verification_source) VALUES($1,$2,'AWAY_GENERAL','VOLUNTARY_GEOFENCE')", [ids.f1, ids.v1])));
  rec('P5', 'Geofence presence with no consent', r.ok ? 'STILL OPEN' : 'FIXED', r.ok ? 'accepted' : r.e);
  const r2 = await attempt(() => as(ids.resident1, c => c.query("INSERT INTO vv.feedback_tickets(facility_id,veteran_id,ticket_type,category,details) VALUES($1,$2,'COMPLAINT','STAFF_CONDUCT','synthetic')", [ids.f1, ids.v1]), { aal: 'aal1' }));
  rec('P11', 'Resident files a complaint', r2.ok ? 'FIXED' : 'STILL OPEN', r2.ok ? 'accepted' : r2.e); }
await owner.end(); await su.end();
await writeFile(new URL('./probes-d32-results.json', import.meta.url), JSON.stringify({ commit: 'd32184867024cf2819ae545d6e8f2396fcce603f', owner: proof, results: out }, null, 2) + '\n');
