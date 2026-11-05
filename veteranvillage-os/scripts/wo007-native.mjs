import {initdb,pg_ctl} from '@embedded-postgres/windows-x64';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,writeFile,realpath,rm,access} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import net from 'node:net';
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url)),out=path.join(root,'remediation/wo007');
await mkdir(path.join(root,'.wo007-runtime'),{recursive:true});await mkdir(out,{recursive:true});
const suites=process.argv.slice(2).length?process.argv.slice(2):['test/database.test.mjs','test/security-regressions.test.mjs','test/migrations.test.mjs','test/role-matrix.test.mjs','test/native-concurrency.test.mjs','test/clock-integrity.test.mjs','test/native-clock-races.test.mjs','test/clock-upgrade.test.mjs'];
const results=[];
const execute=(binary,args,opts={})=>{const r=spawnSync(binary,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:180000,...opts});if(r.error)throw r.error;return r;};
async function cleanStopped(dir){
 const runtime=await realpath(path.join(root,'.wo007-runtime')),target=await realpath(dir);
 if(path.dirname(target).toLowerCase()!==runtime.toLowerCase()||!path.basename(target).startsWith('pg16-'))throw Error('Cleanup path escaped disposable work-order runtime');
 let pid=false;try{await access(path.join(target,'data/postmaster.pid'));pid=true;}catch{}
 if(pid)throw Error('Refusing to remove a running test cluster');
 await rm(target,{recursive:true,force:false,maxRetries:3,retryDelay:200});
}
for(const suite of suites){
 const baseline=suite==='scripts/wo007-baseline-probes.mjs';
 if(!baseline&&!/^test\/[a-z-]+\.test\.mjs$/.test(suite))throw Error('Unexpected native suite');
 const dir=await mkdtemp(path.join(root,'.wo007-runtime','pg16-')),data=path.join(dir,'data'),server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
 let started=false;
 try{
  const init=execute(initdb,['-D',data,'-U','postgres','-A','trust','--no-locale','-E','UTF8']);if(init.status!==0)throw Error('initdb failed: '+init.stderr);
  const start=execute(pg_ctl,['-D',data,'-l',path.join(dir,'server.log'),'-o',`-h 127.0.0.1 -p ${port} -c fsync=off -c max_connections=30`,'-w','-t','30','start'],{stdio:'ignore'});
  if(start.status!==0)throw Error('Local PostgreSQL startup failed: '+start.stderr);started=true;
  const admin=new pg.Client({host:'127.0.0.1',port,user:'postgres',database:'postgres'});await admin.connect();
  const name='vv_wo007_'+randomBytes(8).toString('hex');await admin.query('CREATE DATABASE '+name);await admin.end();
  const result=execute(process.execPath,baseline?[suite]:['--test','--test-concurrency=1','--test-reporter=tap',suite],{env:{...process.env,VV_WO005_ADMIN_URL:`postgresql://postgres@127.0.0.1:${port}/${name}`,VV_WO005_OWNER_PASSWORD:randomBytes(32).toString('hex')}});
  const label=path.basename(suite,'.test.mjs');await writeFile(path.join(out,'native-'+label+'.tap'),result.stdout+result.stderr);
  const count=n=>Number(new RegExp('^# '+n+' (\\d+)','m').exec(result.stdout)?.[1]??0);
  const summary={suite,engine:'PostgreSQL 16.15 native Windows x64',migration_005_sha256:createHash('sha256').update(await readFile(path.join(root,'migrations/005_clock_integrity.sql'))).digest('hex'),exit_code:result.status,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),owner_proof:result.stdout.split('\n').filter(line=>/owner:/i.test(line)||line.includes('Owner proof:')),cluster_stopped:false};results.push(summary);
  console.log(JSON.stringify(summary));if(result.status!==0)process.exitCode=1;
 }finally{
  if(started){const stopped=execute(pg_ctl,['-D',data,'-w','-t','30','-m','fast','stop'],{stdio:'ignore'});if(stopped.status!==0)throw Error('Test server shutdown failed');if(results.at(-1))results.at(-1).cluster_stopped=true;}
  await cleanStopped(dir);if(started&&results.at(-1))results.at(-1).disposable_cluster_removed=true;
 }
}
await writeFile(path.join(out,suites.length===1&&suites[0].includes('baseline')?'native-baseline-results.json':'native-results.json'),JSON.stringify(results,null,2)+'\n');
