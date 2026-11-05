import { createHash, sign, verify, randomUUID } from 'node:crypto';
import { canonicalBytes, parseCanonical } from './canonical.mjs';
import {validateLedgerPayload} from './payload-policy.mjs';

export const GENESIS = '0'.repeat(64);
export const DOMAIN = Buffer.from('VeteranVillage-OS:ledger:v1\0', 'utf8');
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function chainHash(previous, bytes) {
  if (!/^[a-f0-9]{64}$/.test(previous)) throw Error('Invalid previous hash');
  return sha256(Buffer.concat([DOMAIN, Buffer.from(previous, 'hex'), Buffer.from(bytes)]));
}
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const integer = x => typeof x === 'string' && /^[1-9]\d*$/.test(x) && BigInt(x) <= 9223372036854775807n;
const roles = ['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR'];
const fields = ['version','facility_id','record_uuid','timestamp_utc','actor_id','actor_role','event_category','target_veteran_id','amends_sequence_id','amendment_reason','payload','key_id','sequence_id','previous_record_hash','signature'].sort();
export function validateEnvelope(e) {
  if (Object.keys(e).sort().join('|') !== fields.join('|') || e.version !== 1 || !uuid(e.facility_id) || !uuid(e.record_uuid) || !uuid(e.actor_id) || !roles.includes(e.actor_role) || !integer(e.sequence_id)) throw Error('Envelope schema invalid');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.timestamp_utc) || !Number.isFinite(Date.parse(e.timestamp_utc)) || new Date(e.timestamp_utc).toISOString() !== e.timestamp_utc) throw Error('UTC timestamp required');
  if (typeof e.event_category !== 'string' || !e.event_category.trim() || typeof e.key_id !== 'string' || !e.key_id.trim() || typeof e.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(e.signature)) throw Error('Invalid signature metadata');
  if (Buffer.from(e.signature,'base64').toString('base64')!==e.signature) throw Error('Noncanonical signature encoding');
  if (!e.payload || Array.isArray(e.payload) || typeof e.payload !== 'object' || !/^[a-f0-9]{64}$/.test(e.previous_record_hash)) throw Error('Payload or chain invalid');
  if (e.target_veteran_id !== null && !uuid(e.target_veteran_id)) throw Error('Invalid resident target');
  if (e.amends_sequence_id === null) { if (e.amendment_reason !== null) throw Error('Unexpected amendment reason'); }
  else if (!integer(e.amends_sequence_id) || BigInt(e.amends_sequence_id) >= BigInt(e.sequence_id) || typeof e.amendment_reason !== 'string' || !e.amendment_reason.trim()) throw Error('Invalid amendment');
}
export function makeRecord(input, privateKey) {
  const unsigned = { version: 1, record_uuid: randomUUID(), timestamp_utc: new Date().toISOString(), target_veteran_id: null, amends_sequence_id: null, amendment_reason: null, ...input };
  if ('signature' in unsigned) throw Error('Caller cannot supply signature');
  const signature = sign(null, canonicalBytes(unsigned), privateKey).toString('base64');
  const e = { ...unsigned, signature }; validateEnvelope(e);
  const bytes = canonicalBytes(e);
  return { ...Object.fromEntries(['sequence_id','facility_id','record_uuid','timestamp_utc','actor_id','actor_role','event_category','target_veteran_id','amends_sequence_id','amendment_reason','previous_record_hash'].map(k=>[k,e[k]])),actor_signature_token:e.signature,current_record_hash: chainHash(e.previous_record_hash, bytes), canonical_payload_base64: bytes.toString('base64') };
}

// expected checkpoint must come from a separately trusted custodian/anchor, not this bundle.
export function verifyRecords(records, trustedKeys, expected, {legacy=false}={}) {
  if (!expected || !integer(expected.sequence_id) || !/^[a-f0-9]{64}$/.test(expected.hash)) throw Error('Trusted terminal checkpoint required');
  let previous = GENESIS, sequence = 1n; const seen = new Map(), ids = new Set();
  for (const row of records) {
    const bytes = Buffer.from(row.canonical_payload_base64, 'base64');
    if (bytes.toString('base64') !== row.canonical_payload_base64) throw Error('Invalid base64');
    const e = parseCanonical(bytes); validateEnvelope(e);
    if(!legacy){
      for(const key of ['facility_id','sequence_id','record_uuid','timestamp_utc','actor_id','actor_role','event_category','target_veteran_id','amends_sequence_id','amendment_reason','previous_record_hash']){
        if(!Object.hasOwn(row,key)||row[key]!==e[key])throw Error('Ledger column/envelope mismatch: '+key);
      }
      if(row.actor_signature_token!==e.signature)throw Error('Ledger column/envelope mismatch: actor_signature_token');
    }
    if (e.sequence_id !== String(sequence) || row.sequence_id !== e.sequence_id || e.previous_record_hash !== previous || row.facility_id !== e.facility_id) throw Error('Chain order or facility mismatch');
    if (ids.has(e.record_uuid)) throw Error('Duplicate record UUID'); ids.add(e.record_uuid);
    if (e.amends_sequence_id !== null && seen.get(e.amends_sequence_id) !== e.facility_id) throw Error('Amendment crosses facility or references absent record');
    const key = trustedKeys.get(e.key_id);
    if (!key) throw Error('Untrusted signing key');
    const { signature, ...unsigned } = e;
    if (!verify(null, canonicalBytes(unsigned), key, Buffer.from(signature,'base64'))) throw Error('Invalid Ed25519 signature');
    previous = chainHash(previous, bytes);
    if (row.current_record_hash !== previous) throw Error('Record hash mismatch');
    seen.set(e.sequence_id,e.facility_id); sequence++;
  }
  if (expected.sequence_id !== String(sequence - 1n) || expected.hash !== previous) throw Error('Missing tail or checkpoint mismatch');
  return { valid: true, records: records.length, terminal_hash: previous, external_anchor_verified: false,column_binding_verified:!legacy };
}

// client is a dedicated PostgreSQL connection with an already validated user context.
// Each conflict retries the entire read/sign/append transaction, producing fresh bytes.
export async function appendWithRetry(client, input, privateKey, attempts = 8, prepare = async () => ({})) {
  validateLedgerPayload(input.event_category,input.payload,input.amendment_reason??null);
  for (let retry = 0; retry < attempts; retry++) {
    await client.query('BEGIN');
    try {
      await client.query("SET LOCAL lock_timeout='2s'");
      const identity = await prepare(client);
      // Function locks globally. Lock first so the signed sequence and prior hash cannot race.
      await client.query('SELECT pg_advisory_xact_lock(878500120)');
      // Head is exposed through an authenticated, restricted function; no global table SELECT.
      const { rows } = await client.query('SELECT * FROM vv.ledger_head($1)', [input.facility_id]);
      const row = makeRecord({ ...input, ...identity, sequence_id: rows[0].next_sequence, previous_record_hash: rows[0].previous_hash }, privateKey);
      await client.query('SELECT vv.append_ledger($1,$2)', [input.facility_id, Buffer.from(row.canonical_payload_base64,'base64')]);
      await client.query('COMMIT'); return row;
    } catch (error) {
      await client.query('ROLLBACK');
      const staleSnapshot=error.code==='23505'&&['verifiable_audit_ledger_pkey','ledger_one_successor'].includes(error.constraint);
      if ((!['40001','40P01'].includes(error.code)&&!staleSnapshot) || retry + 1 === attempts) throw error;
    }
  }
  throw Error('Append retry exhausted');
}
