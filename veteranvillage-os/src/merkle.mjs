import { createHash } from 'node:crypto';
const hash = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const leaf = value => {if(!/^[a-f0-9]{64}$/.test(value))throw Error('Invalid leaf hash');return hash(Buffer.from([0]),Buffer.from(value,'hex'));};
const branch = (a,b) => hash(Buffer.from([1]),a,b);
// Odd nodes are promoted, never silently duplicated. Leaves/nodes use separate domains.
export function merkle(hashes) {
  if(!hashes.length)throw Error('Empty batch');
  const levels=[hashes.map(leaf)];
  while(levels.at(-1).length>1){const row=levels.at(-1),next=[];for(let i=0;i<row.length;i+=2)next.push(i+1<row.length?branch(row[i],row[i+1]):row[i]);levels.push(next);}
  return {root:levels.at(-1)[0].toString('hex'),proof(index){
    if(!Number.isInteger(index)||index<0||index>=hashes.length)throw Error('Invalid leaf index');
    const proof=[];for(const row of levels.slice(0,-1)){const sibling=index^1;if(sibling<row.length)proof.push({side:index%2?'left':'right',hash:row[sibling].toString('hex')});index=Math.floor(index/2);}return proof;
  }};
}
export function verifyProof(value,proof,root){
  let node=leaf(value);
  for(const p of proof){if(!['left','right'].includes(p.side)||!/^[a-f0-9]{64}$/.test(p.hash))return false;const sibling=Buffer.from(p.hash,'hex');node=p.side==='left'?branch(sibling,node):branch(node,sibling);}
  return node.toString('hex')===root;
}
export function verifyArchive(records,receipts,externalEvidence){
  if(!records.length||!receipts.length)throw Error('Missing archive receipt');
  let cursor=0;
  for(const receipt of receipts){
    if(receipt.sequence_from!==records[cursor]?.sequence_id)throw Error('Archive gap or overlap');
    const batch=[];while(cursor<records.length&&BigInt(records[cursor].sequence_id)<=BigInt(receipt.sequence_to))batch.push(records[cursor++]);
    if(batch.at(-1)?.sequence_id!==receipt.sequence_to||merkle(batch.map(r=>r.current_record_hash)).root!==receipt.merkle_root)throw Error('Invalid batch receipt');
    if(receipt.object_lock_mode!=='COMPLIANCE'||!receipt.object_version_id||!receipt.object_uri||!Number.isFinite(Date.parse(receipt.retention_until)))throw Error('Invalid retention receipt');
    // Caller must independently verify external evidence. Metadata alone always fails closed.
    const proof=externalEvidence?.get(receipt.object_version_id);
    if(!proof||proof.object_uri!==receipt.object_uri||proof.merkle_root!==receipt.merkle_root||proof.retention_until!==receipt.retention_until||proof.object_lock_mode!=='COMPLIANCE'||proof.storage_verified!==true||proof.tsa_verified!==true)throw Error('External anchor/TSA unverified');
  }
  if(cursor!==records.length)throw Error('Missing archive tail');
  return {external_anchor_verified:true};
}
