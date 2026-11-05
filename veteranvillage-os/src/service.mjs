import {authenticate} from './auth.mjs';
import {appendWithRetry} from './ledger.mjs';
import {validateLedgerPayload} from './payload-policy.mjs';

// Backend-only entry point. Dedicated login must be allowed to SET ROLE vv_writer.
// KMS/HSM signer injection is required before production; this development API takes a KeyObject.
export async function appendAuthenticated({pool,token,supabaseUrl,publicKey,privateKey,keyId,event,fetchImpl}) {
  const allowed=new Set(['facility_id','event_category','target_veteran_id','amends_sequence_id','amendment_reason','payload']);
  if(!event||Object.keys(event).some(k=>!allowed.has(k)))throw Error('Untrusted event metadata');
  validateLedgerPayload(event.event_category,event.payload,event.amendment_reason??null);
  const identity=await authenticate({token,supabaseUrl,publicKey,requireMfa:true,fetchImpl});
  const client=await pool.connect();
  try {
    return await appendWithRetry(client,{...event,key_id:keyId},privateKey,8,async tx=>{
      await tx.query('SET LOCAL ROLE vv_writer');
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:identity.userId,aal:identity.aal,role:'authenticated'})]);
      const {rows}=await tx.query('SELECT * FROM vv.writer_identity($1)',[event.facility_id]);
      if(rows.length!==1)throw Error('Staff identity absent or ambiguous');
      return rows[0];
    });
  } finally {client.release();}
}
