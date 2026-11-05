import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {canonicalBytes,parseStrict,parseCanonical} from '../src/canonical.mjs';
import {GENESIS,makeRecord,verifyRecords,chainHash} from '../src/ledger.mjs';
import {merkle,verifyProof,verifyArchive} from '../src/merkle.mjs';
const keys=generateKeyPairSync('ed25519'), trust=new Map([['test-key',keys.publicKey]]);
const facility=randomUUID(),actor=randomUUID();
const base={facility_id:facility,actor_id:actor,actor_role:'AUDITOR',event_category:'SYNTHETIC',key_id:'test-key',payload:{x:1},timestamp_utc:'2026-11-04T20:00:00.000Z'};
const first=()=>makeRecord({...base,sequence_id:'1',previous_record_hash:GENESIS},keys.privateKey);
const expected=r=>({sequence_id:r.sequence_id,hash:r.current_record_hash});
test('RFC8785: number serialization, escapes, sorting and recursive objects',()=>{
 const obj=parseStrict('{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"€$\\u000f\\nA\\u0027B\\u0022\\u005c\\\\\\\"/","literals":[null,true,false]}');
 assert.equal(canonicalBytes(obj).toString(),'{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\\"\\\\\\\\\\\"/"}');
 assert.equal(canonicalBytes({z:{b:1,a:2},a:[{d:3,c:4}]}).toString(),'{"a":[{"c":4,"d":3}],"z":{"a":2,"b":1}}');
 assert.equal(canonicalBytes([-0,1e-6,1e-7,1e20,1e21]).toString(),'[0,0.000001,1e-7,100000000000000000000,1e+21]');
});
test('RFC8785: UTF-16 key ordering, no Unicode normalization',()=>{
 const o={'€':1,'\r':2,'דּ':3,'1':4,'😀':5,'\u0080':6,'ö':7};
 assert.deepEqual(Object.keys(parseStrict(canonicalBytes(o).toString())),['1','\r','\u0080','ö','€','😀','דּ']);
 assert.notEqual(canonicalBytes('é').toString(),canonicalBytes('e\u0301').toString());
});
test('RFC8785: reject duplicate keys, invalid Unicode, nonfinite and non-JSON values',()=>{
 for(const s of ['{"a":1,"a":2}','{"a":{"x":1,"x":2}}','{"a":1,"\\u0061":2}','[1,]','{"x":1,}','01','1e400','"\\ud800"','"\\udfff"','true false'])assert.throws(()=>canonicalBytes(parseStrict(s)),undefined,s);
 for(const value of [NaN,Infinity,undefined,1n,()=>1,new Date(),[undefined],Array(2),{toJSON(){return 1;}},new Map()])assert.throws(()=>canonicalBytes(value));
 const obj={};obj.x=obj;assert.throws(()=>canonicalBytes(obj));
 assert.equal(parseStrict('{"__proto__":{"x":1}}').__proto__.x,1);
 assert.throws(()=>parseCanonical(Buffer.from('{ "a": 1 }')),/Noncanonical/);
 assert.throws(()=>parseCanonical(Buffer.from([0xff])),/encoded data/);
});
test('Signed ledger: independent verification and distinct correction preserve original',()=>{
 const a=first(),b=makeRecord({...base,sequence_id:'2',previous_record_hash:a.current_record_hash,amends_sequence_id:'1',amendment_reason:'Correct synthetic payload',payload:{x:2}},keys.privateKey);
 assert.deepEqual(verifyRecords([a,b],trust,expected(b)),{valid:true,records:2,terminal_hash:b.current_record_hash,external_anchor_verified:false,column_binding_verified:true});
 assert.equal(parseCanonical(Buffer.from(a.canonical_payload_base64,'base64')).payload.x,1);
});
test('Signed ledger: detect payload tamper even when attacker recomputes chain hash',()=>{
 const a=first(),e=parseCanonical(Buffer.from(a.canonical_payload_base64,'base64'));e.payload.x=999;const bytes=canonicalBytes(e);
 const altered={...a,canonical_payload_base64:bytes.toString('base64'),current_record_hash:chainHash(GENESIS,bytes)};
 assert.throws(()=>verifyRecords([altered],trust,expected(altered)),/signature/);
});
test('Signed ledger: detect wrong key, sequence gaps, swapped rows, facility changes and tail truncation',()=>{
 const a=first(),b=makeRecord({...base,sequence_id:'2',previous_record_hash:a.current_record_hash},keys.privateKey);
 assert.throws(()=>verifyRecords([a],new Map(),expected(a)),/Untrusted/);
 assert.throws(()=>verifyRecords([a],new Map([['test-key',generateKeyPairSync('ed25519').publicKey]]),expected(a)),/signature/);
 for(const rows of [[b],[b,a],[a,a],[{...a,facility_id:randomUUID()}]])assert.throws(()=>verifyRecords(rows,trust,expected(b)));
 assert.throws(()=>verifyRecords([a],trust,expected(b)),/tail/);
 assert.throws(()=>verifyRecords([a],trust),/checkpoint/);
 const cross=makeRecord({...base,facility_id:randomUUID(),sequence_id:'2',previous_record_hash:a.current_record_hash,amends_sequence_id:'1',amendment_reason:'Cross facility'},keys.privateKey);
 assert.throws(()=>verifyRecords([a,cross],trust,expected(cross)),/Amendment crosses facility/);
});
test('Merkle: all odd/even batch proofs verify and modified sibling fails',()=>{
 for(const size of [1,2,3,4,5,17]){
  const hashes=Array.from({length:size},()=>first().current_record_hash),tree=merkle(hashes);
  for(let i=0;i<size;i++)assert.ok(verifyProof(hashes[i],tree.proof(i),tree.root));
  assert.equal(verifyProof('f'.repeat(64),tree.proof(0),tree.root),false);
 }
});
test('Archive: missing receipts and metadata without external/TSA verification fail closed',()=>{
 const a=first();assert.throws(()=>verifyArchive([a],[]),/Missing/);
 const receipt={sequence_from:'1',sequence_to:'1',merkle_root:merkle([a.current_record_hash]).root,object_lock_mode:'COMPLIANCE',object_uri:'s3://synthetic/batch',object_version_id:'synthetic-v1',retention_until:'2033-01-01T00:00:00Z'};
 assert.throws(()=>verifyArchive([a],[receipt]),/unverified/);
 const simulated=new Map([['synthetic-v1',{...receipt,storage_verified:true,tsa_verified:true}]]);
 assert.ok(verifyArchive([a],[receipt],simulated).external_anchor_verified); // Adapter contract test, not a real anchor.
});
