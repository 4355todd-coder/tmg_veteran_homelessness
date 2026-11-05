import {createHmac} from 'node:crypto';
import {canonicalBytes} from './canonical.mjs';
const categories=Object.freeze({
 RECORD_CHANGED:['status','is_active','assigned_case_manager_id'],
 SOS_ACKNOWLEDGED:['status','response_action'],
 CLOCK_EVENT_RECORDED:['event_type','effective_at','is_paid'],
 HOUSING_DECISION_RECORDED:['decision','stay_tier','extension_status']
});
export function validateLedgerPayload(category,payload,reason=null){
 const allowed=categories[category];
 if(!allowed||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).sort().join(',')!=='field_hmacs,fields,record_id')throw Error('Ledger payload privacy policy rejected');
 if(typeof payload.record_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.record_id)||!Array.isArray(payload.fields)||payload.fields.length<1||payload.fields.length>allowed.length||new Set(payload.fields).size!==payload.fields.length||payload.fields.some(f=>!allowed.includes(f)))throw Error('Ledger payload field allowlist rejected');
 const hashes=payload.field_hmacs;
 if(!hashes||typeof hashes!=='object'||Array.isArray(hashes)||Object.keys(hashes).sort().join(',')!==[...payload.fields].sort().join(',')||Object.values(hashes).some(h=>typeof h!=='string'||!/^[a-f0-9]{64}$/.test(h)))throw Error('Ledger keyed digest schema rejected');
 if(reason!==null&&!['DATA_CORRECTION','TIME_CORRECTION','DECISION_CORRECTION'].includes(reason))throw Error('Ledger correction reason code required');
 canonicalBytes(payload);return true;
}
// Keys must be server-held and scoped/rotated under the approved key policy.
export function fieldHmac(key,{facilityId,recordId,field,value}){
 if(!Buffer.isBuffer(key)||key.length<32)throw Error('HMAC key must contain at least 32 random bytes');
 return createHmac('sha256',key).update(canonicalBytes({domain:'VeteranVillage:field:v1',facility_id:facilityId,record_id:recordId,field,value})).digest('hex');
}
