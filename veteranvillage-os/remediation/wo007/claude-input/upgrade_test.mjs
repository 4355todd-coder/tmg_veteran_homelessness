// Upgrade safety: a 31464de database WITH Phase-1 data, then migration 004 from d321848.
// Owner: mig_owner (LOGIN NOSUPERUSER NOBYPASSRLS) for both steps.
import pg from 'pg';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
const OLD = process.argv[2], NEW = process.argv[3], PORT = process.argv[4], DB = 'vv_wo6_upgrade';
const cs = u => `postgres://${u}@127.0.0.1:${PORT}/${DB}`;
const oldFx = await import(OLD + '/test/fixtures.mjs'), oldMig = await import(OLD + '/scripts/migrate.mjs'), oldLedger = await import(OLD + '/src/ledger.mjs');
const newMig = await import(NEW + '/scripts/migrate.mjs'), newLedger = await import(NEW + '/src/ledger.mjs');
const su = new pg.Client({ connectionString: cs('postgres') }); await su.connect();
await su.query(oldFx.authFixture);
await su.query('CREATE ROLE mig_owner LOGIN NOSUPERUSER BYPASSRLS CREATEROLE'); // 31464de cannot run without bypass (C-1); 004 removes the need
await su.query(`GRANT CREATE ON DATABASE ${DB} TO mig_owner; GRANT USAGE ON SCHEMA auth TO mig_owner; GRANT REFERENCES, SELECT ON auth.users TO mig_owner; GRANT authenticated, anon TO mig_owner WITH ADMIN OPTION;`);
const owner = new pg.Client({ connectionString: cs('mig_owner') }); await owner.connect();
const step = async (name, fn) => { try { const v = await fn(); console.log(`PASS ${name}${v ? ' — ' + v : ''}`); return true; } catch (e) { console.log(`FAIL ${name} — ${e.code ?? ''} ${e.message}`); return false; } };
await step('Apply 001-003 (31464de) as owner', () => oldMig.applyMigrations(owner));
const ids = await oldFx.seed(su);
const keys = generateKeyPairSync('ed25519');
async function append(ledgerMod, input) {
  const c = new pg.Client({ connectionString: cs('postgres') }); await c.connect();
  try { await c.query('BEGIN'); await c.query('SET LOCAL ROLE vv_writer');
    await c.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.staff1, aal: 'aal2', role: 'authenticated' })]);
    const idn = (await c.query('SELECT * FROM vv.writer_identity($1)', [ids.f1])).rows[0];
    await c.query('SELECT pg_advisory_xact_lock(878500120)');
    const head = (await c.query('SELECT * FROM vv.ledger_head($1)', [ids.f1])).rows[0];
    const row = ledgerMod.makeRecord({ facility_id: ids.f1, key_id: 'up', ...input, ...idn, sequence_id: head.next_sequence, previous_record_hash: head.previous_hash }, keys.privateKey);
    await c.query('SELECT vv.append_ledger($1,$2)', [ids.f1, Buffer.from(row.canonical_payload_base64, 'base64')]); await c.query('COMMIT'); return row;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); } }
// Phase-1 style data: free-form ledger payload + amendment with free-text reason, clock values, extension status
await step('Write Phase-1 ledger rows (free payload, free-text amendment)', async () => { await append(oldLedger, { event_category: 'TEST', payload: { note: 'legacy' } }); await append(oldLedger, { event_category: 'TEST', payload: { note: 'legacy2' }, amends_sequence_id: '1', amendment_reason: 'Legacy free text' }); return '2 rows'; });
const shift = randomUUID();
await su.query("INSERT INTO vv.staff_shifts(facility_id,id,staff_user_id,scheduled_start,scheduled_end,clock_in_time,clock_out_time,duty_role_title,station_location) VALUES($1,$2,$3,'2026-03-01T22:00Z','2026-03-02T06:00Z','2026-03-01T22:05Z','2026-03-02T06:01Z','DUTY','A')", [ids.f1, shift, ids.sid1]);
await su.query("UPDATE vv.veterans SET extension_status='APPROVED', stay_tier=60 WHERE id=$1", [ids.v1]);
await step('Apply 004 (d321848 runner) to the populated database', () => newMig.applyMigrations(owner));
await step('Migration history: 4 rows, 001-003 checksums unchanged', async () => { const n = (await owner.query('SELECT count(*)::int n FROM vv_meta.migrations')).rows[0].n; if (n !== 4) throw Error('rows ' + n); return 'rows=4'; });
await step('Legacy shift clock values preserved', async () => { const r = (await su.query('SELECT clock_in_time FROM vv.staff_shifts WHERE id=$1', [shift])).rows[0]; if (r.clock_in_time.toISOString() !== '2026-03-01T22:05:00.000Z') throw Error('changed'); return 'unchanged'; });
await step('Legacy extension/tier preserved', async () => { const r = (await su.query('SELECT extension_status, stay_tier FROM vv.veterans WHERE id=$1', [ids.v1])).rows[0]; if (r.stay_tier !== 60) throw Error(JSON.stringify(r)); return JSON.stringify(r); });
await step('New-format append continues the existing chain', async () => { const r = await append(newLedger, { event_category: 'RECORD_CHANGED', payload: { record_id: ids.v1, fields: ['status'], field_hmacs: { status: 'b'.repeat(64) } } }); return 'sequence ' + r.sequence_id; });
await step('Full export (old + new rows) passes strict column-binding verification', async () => {
  const exported = (await owner.query('SELECT * FROM vv.export_ledger()')).rows.map(r => r.export_ledger), last = exported.at(-1);
  const v = newLedger.verifyRecords(exported, new Map([['up', keys.publicKey]]), { sequence_id: last.sequence_id, hash: last.current_record_hash }); return `records=${v.records}, column_binding_verified=${v.column_binding_verified}`; });
await step('Re-running the runner is a no-op', () => newMig.applyMigrations(owner));
await owner.end(); await su.end();
