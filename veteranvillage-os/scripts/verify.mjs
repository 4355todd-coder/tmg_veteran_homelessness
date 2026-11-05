import {readFile} from 'node:fs/promises';
import {createPublicKey} from 'node:crypto';
import {parseStrict} from '../src/canonical.mjs';
import {verifyRecords} from '../src/ledger.mjs';
try{
 const [bundlePath,keysPath,checkpointPath]=process.argv.slice(2);
 if(!checkpointPath)throw Error('Usage: node scripts/verify.mjs bundle.json trusted-public-keys.json trusted-checkpoint.json');
 const [bundle,keys,checkpoint]=await Promise.all([bundlePath,keysPath,checkpointPath].map(async p=>parseStrict(await readFile(p,'utf8'))));
 const trusted=new Map(Object.entries(keys).map(([id,pem])=>[id,createPublicKey(pem)]));
 console.log(JSON.stringify(verifyRecords(bundle,trusted,checkpoint),null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
