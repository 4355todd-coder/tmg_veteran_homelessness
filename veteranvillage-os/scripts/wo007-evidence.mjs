import{spawnSync}from'node:child_process';
import{readFile,writeFile,readdir,mkdir,mkdtemp,realpath,rm}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import path from'node:path';
import{sha256}from'../src/ledger.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=path.resolve(root,'..'),out=path.join(root,'remediation/wo007');
const run=(binary,args)=>spawnSync(binary,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:300000});
const json=(name,value)=>writeFile(path.join(out,name),JSON.stringify(value,null,2)+'\n');
const files=(await readdir(path.join(root,'test'))).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>'test/'+n);
// One file per process, no nested test worker: fit a memory-constrained desktop.
await mkdir(path.join(out,'embedded'),{recursive:true});const suites=[];
const flags=['--max-old-space-size=512','--wasm-num-compilation-tasks=1','--liftoff-only','--test-isolation=none','--test','--test-timeout=60000','--test-concurrency=1','--test-reporter=tap'];
for(const file of files){
 const runtime=await realpath(path.join(root,'.wo007-runtime')),dir=await mkdtemp(path.join(runtime,'pglite-'));
 const result=spawnSync(process.execPath,[...flags,file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:300000,env:{...process.env,VV_WO007_PGLITE_DIR:dir}});await writeFile(path.join(out,'embedded',path.basename(file,'.mjs')+'.tap'),result.stdout+result.stderr);
 const target=await realpath(dir);if(path.dirname(target).toLowerCase()!==runtime.toLowerCase()||!path.basename(target).startsWith('pglite-'))throw Error('Cleanup escaped embedded runtime');
 // The only child using this directory has exited, including on initialization failure.
 await rm(target,{recursive:true,force:false,maxRetries:3,retryDelay:200});
 const count=name=>Number(new RegExp('^# '+name+' (\\d+)','m').exec(result.stdout)?.[1]??0);
 const initializationBlocked=result.status!==0&&/WebAssembly.Memory.*could not allocate|out of memory|Array buffer allocation/i.test(result.stdout+result.stderr);
 suites.push({file,status:initializationBlocked?'BLOCKED_RESOURCE':result.status!==0?'FAIL':count('tests')>0&&count('tests')===count('skipped')?'SKIPPED_NATIVE_ONLY':'PASS',exit_code:result.status,error:result.error?.message??null,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled'),owner_proofs:result.stdout.split('\n').filter(s=>/owner:/i.test(s)||s.includes('Owner proof:'))});
 console.log(file+': exit='+result.status+' pass='+count('pass')+' fail='+count('fail')+' skip='+count('skipped'));
}
const sum=k=>suites.reduce((n,s)=>n+s[k],0),summary={engine:'PostgreSQL 18.6 / PGlite 0.5.15, NodeFS disposable disk backing, 8MB shared buffers',node:process.version,execution:'Each file runs sequentially as node '+flags.join(' ')+' <file>',migration_005_sha256:sha256(await readFile(path.join(root,'migrations/005_clock_integrity.sql'))),exit_code:suites.every(s=>s.exit_code===0)?0:1,tests:sum('tests'),pass:sum('pass'),fail:sum('fail'),skipped:sum('skipped'),cancelled:sum('cancelled'),skip_note:'Native-only ledger and clock race tests skip in the embedded run and execute in the separate native report.',suites};await json('embedded-results.json',summary);
summary.status=suites.some(s=>s.status==='FAIL')?'FAIL':suites.some(s=>s.status==='BLOCKED_RESOURCE')?'BLOCKED_RESOURCE':'PASS';
summary.blocked_database_tests=suites.filter(s=>s.status==='BLOCKED_RESOURCE').reduce((n,s)=>n+s.tests,0);
summary.note='Raw failures and process exit codes are retained; initialization-blocked cases and skips are never counted as passes.';await json('embedded-results.json',summary);
const modules=[];for(const dir of ['src','scripts','test'])for(const name of(await readdir(path.join(root,dir))).filter(n=>n.endsWith('.mjs'))){const check=run(process.execPath,['--check',dir+'/'+name]);if(check.status!==0)throw Error('Syntax error '+name+': '+check.stderr);modules.push(dir+'/'+name);}
const generator=run('python',['scripts/generate-schema.py','--check']);if(generator.status!==0)throw Error('Original schema generator no longer reproduces 001');
await json('supplemental-results.json',{javascript_syntax:'PASS',modules,original_schema_regeneration:'PASS'});
const preservation=JSON.parse(await readFile(path.join(out,'preservation-before.json'),'utf8'));
for(const[name,digest]of Object.entries(preservation.files))if(sha256(await readFile(path.join(root,name)))!==digest)throw Error('Protected baseline file changed: '+name);
const inputs=JSON.parse(await readFile(path.join(out,'audit-package.json'),'utf8'));for(const input of inputs.files)if(sha256(await readFile(path.join(out,'claude-input',input.file)))!==input.sha256)throw Error('Reviewer input changed: '+input.file);
const git=args=>spawnSync('git',['-c','safe.directory='+repo,'-C',repo,...args],{encoding:'utf8',windowsHide:true});
if(git(['rev-parse','d321848']).stdout.trim()!=='d32184867024cf2819ae545d6e8f2396fcce603f')throw Error('Baseline commit mismatch');
if(git(['diff','--exit-code','d321848','--','dist','archive','.openai']).status!==0)throw Error('Marketing files changed');
const baseline=await readFile(path.join(root,'baseline/VeteranVillage-OS-v1.2.0-corrected-build-sheet.json')),original=await readFile(path.join(repo,'../VeteranVillage-OS-v1.2.0-corrected-build-sheet.json'));if(!baseline.equals(original)||baseline.length!==48551||sha256(baseline)!=='a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723')throw Error('Authoritative specification changed');
const bundle=await readFile(path.join(repo,'../VeteranVillage-OS-phase1-31464de.bundle'));if(sha256(bundle)!=='fcc7f552af6caf313f0d6fc8a021ab1ea8e904cb3846757687c3bf10ef03cdec')throw Error('Original review bundle changed');
await json('preservation-results.json',{base_commit:preservation.base_commit,protected_files:Object.entries(preservation.files).map(([name,digest])=>({path:name,sha256:digest})),all_51_protected_files_unchanged:true,all_8_reviewer_inputs_unchanged:true,authoritative_baseline_unchanged:true,marketing_unchanged:true,original_bundle_unchanged:true});
const full=run(process.execPath,['scripts/verify.mjs','remediation/wo005/demo-bundle.json','remediation/wo005/demo-public-keys.json','remediation/wo005/demo-checkpoint.json']);await writeFile(path.join(out,'prior-full-export-verifier.log'),full.stdout+full.stderr);if(full.status!==0)throw Error('Prior full-column verifier fixture failed');
const legacy=run(process.execPath,['scripts/verify.mjs','evidence/demo-bundle.json','evidence/demo-trusted-keys.json','evidence/demo-checkpoint.json','--legacy-baseline']);await writeFile(path.join(out,'prior-legacy-verifier.log'),legacy.stdout+legacy.stderr);if(legacy.status!==0)throw Error('Explicit legacy verification failed');
console.log(JSON.stringify({tests:summary,preserved_files:Object.keys(preservation.files).length,preserved_reviewer_inputs:inputs.files.length,full_verifier_exit_code:full.status,legacy_verifier_exit_code:legacy.status},null,2));if(summary.exit_code!==0)process.exitCode=1;
