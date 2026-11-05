import{spawnSync}from'node:child_process';
import{readFile,writeFile,readdir}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import path from'node:path';
import{generateKeyPairSync,randomUUID,randomBytes}from'node:crypto';
import{sha256,makeRecord,verifyRecords,GENESIS}from'../src/ledger.mjs';
import{fieldHmac}from'../src/payload-policy.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=path.resolve(root,'..'),out=path.join(root,'remediation/wo005');
const run=(binary,args)=>spawnSync(binary,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:180000});
const json=(name,value)=>writeFile(path.join(out,name),JSON.stringify(value,null,2)+'\n');
const files=(await readdir(path.join(root,'test'))).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>'test/'+n);
const tests=run(process.execPath,['--test','--test-concurrency=1','--test-reporter=tap',...files]);
await writeFile(path.join(out,'embedded-tests.tap'),tests.stdout+tests.stderr);
const count=name=>Number(new RegExp('^# '+name+' (\\d+)','m').exec(tests.stdout)?.[1]??0);
const summary={engine:'PostgreSQL 18.6 / PGlite 0.5.15; non-superuser no-bypass owner',migration_004_sha256:sha256(await readFile(path.join(root,'migrations/004_security_fixes.sql'))),node:process.version,exit_code:tests.status,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled'),skip_note:'Native multi-session test intentionally skips in the embedded run; execute test:wo005:native separately.',owner_proofs:tests.stdout.split('\n').filter(s=>/owner:/i.test(s)||s.includes('Owner proof:'))};await json('embedded-results.json',summary);
const checks=[];
for(const dir of ['src','scripts','test'])for(const name of(await readdir(path.join(root,dir))).filter(n=>n.endsWith('.mjs'))){const check=run(process.execPath,['--check',dir+'/'+name]);if(check.status!==0)throw Error('Syntax failure '+name+': '+check.stderr);checks.push(dir+'/'+name);}
const generated=run('python',['scripts/generate-schema.py','--check']);if(generated.status!==0)throw Error('Original schema generator changed output');
await json('supplemental-results.json',{javascript_syntax:'PASS',modules:checks,original_schema_regeneration:'PASS'});
const original=JSON.parse(await readFile(path.join(out,'preservation-before.json'),'utf8')),preserved=[];
for(const[name,hash]of Object.entries(original.original_files)){const current=sha256(await readFile(path.join(root,name)));if(current!==hash)throw Error('Original evidence/migration changed: '+name);preserved.push({path:name,sha256:hash});}
const git=args=>spawnSync('git',['-c','safe.directory='+repo,'-C',repo,...args],{encoding:'utf8',windowsHide:true});
for(const name of ['FILE-MANIFEST.json','SHA256SUMS.txt']){
 const expected=spawnSync('git',['-c','safe.directory='+repo,'-C',repo,'show','31464de:veteranvillage-os/'+name],{windowsHide:true});if(expected.status!==0||!expected.stdout.equals(await readFile(path.join(root,name))))throw Error('Original sidecar changed: '+name);
}
const base=await readFile(path.join(root,'baseline/VeteranVillage-OS-v1.2.0-corrected-build-sheet.json')),external=await readFile(path.join(repo,'../VeteranVillage-OS-v1.2.0-corrected-build-sheet.json'));if(!base.equals(external)||base.length!==48551||sha256(base)!=='a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723')throw Error('Baseline changed');
if(git(['diff','--exit-code','31464de','--','dist','archive','.openai']).status!==0)throw Error('Marketing assets changed');
const bundle=await readFile(path.join(repo,'../VeteranVillage-OS-phase1-31464de.bundle'));if(sha256(bundle)!=='fcc7f552af6caf313f0d6fc8a021ab1ea8e904cb3846757687c3bf10ef03cdec')throw Error('Original bundle changed');
await json('preservation-results.json',{original_commit:git(['rev-parse','31464de']).stdout.trim(),original_files:preserved,original_root_manifests_unchanged:true,authoritative_baseline_unchanged:true,marketing_unchanged:true,original_bundle_unchanged:true,audit_sha256:sha256(await readFile(path.join(out,'CLAUDE_SECURITY_AUDIT_004.txt')))});
// Fresh complete-column demonstration, with synthetic values represented only by HMAC.
const keys=generateKeyPairSync('ed25519'),hmacKey=randomBytes(32),facility=randomUUID(),actor=randomUUID(),bundleRows=[];
for(let i=1;i<=3;i++){const recordId=randomUUID(),payload={record_id:recordId,fields:['status'],field_hmacs:{status:fieldHmac(hmacKey,{facilityId:facility,recordId,field:'status',value:'SYNTHETIC_STATUS_'+i})}};bundleRows.push(makeRecord({facility_id:facility,actor_id:actor,actor_role:'AUDITOR',key_id:'wo005-ephemeral',event_category:'RECORD_CHANGED',payload,sequence_id:String(i),previous_record_hash:bundleRows.at(-1)?.current_record_hash??GENESIS},keys.privateKey));}
const checkpoint={sequence_id:'3',hash:bundleRows.at(-1).current_record_hash};await json('demo-bundle.json',bundleRows);await json('demo-public-keys.json',{'wo005-ephemeral':keys.publicKey.export({type:'spki',format:'pem'})});await json('demo-checkpoint.json',checkpoint);
await json('demo-verification.json',{...verifyRecords(bundleRows,new Map([['wo005-ephemeral',keys.publicKey]]),checkpoint),synthetic_only:true,externally_trusted_checkpoint:false});
const cli=run(process.execPath,['scripts/verify.mjs','remediation/wo005/demo-bundle.json','remediation/wo005/demo-public-keys.json','remediation/wo005/demo-checkpoint.json']);await writeFile(path.join(out,'verifier-cli.log'),cli.stdout+cli.stderr);if(cli.status!==0)throw Error('Complete-column verifier failed');
const legacy=run(process.execPath,['scripts/verify.mjs','evidence/demo-bundle.json','evidence/demo-trusted-keys.json','evidence/demo-checkpoint.json','--legacy-baseline']);await writeFile(path.join(out,'original-evidence-verifier.log'),legacy.stdout+legacy.stderr);if(legacy.status!==0)throw Error('Original evidence no longer verifiable in explicit legacy mode');
console.log(JSON.stringify({tests:summary,preserved_original_files:preserved.length,verifier_exit_code:cli.status,legacy_verifier_exit_code:legacy.status},null,2));if(tests.status!==0)process.exitCode=1;
