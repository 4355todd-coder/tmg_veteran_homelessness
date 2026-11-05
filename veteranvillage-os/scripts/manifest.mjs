import {readdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {sha256} from '../src/ledger.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const excluded=new Set(['node_modules','.npm-cache','.git','FILE-MANIFEST.json','SHA256SUMS.txt']);
async function walk(directory,relative=''){
 const entries=await readdir(directory,{withFileTypes:true}),files=[];
 for(const entry of entries){if(excluded.has(entry.name))continue;const name=relative+entry.name;
  if(entry.isDirectory())files.push(...await walk(path.join(directory,entry.name),name+'/'));
  else if(entry.isFile()){const bytes=await readFile(path.join(directory,entry.name));files.push({path:name,bytes:bytes.length,sha256:sha256(bytes)});}
 }
 return files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
const files=await walk(root);
if(process.argv.includes('--check')){
 const manifest=JSON.parse(await readFile(path.join(root,'FILE-MANIFEST.json'),'utf8'));
 if(JSON.stringify(manifest.files)!==JSON.stringify(files))throw Error('Artifact manifest mismatch');
 const sums=(await readFile(path.join(root,'SHA256SUMS.txt'),'utf8')).trimEnd().split('\n');
 for(const line of sums){const match=/^([a-f0-9]{64})  (.+)$/.exec(line);if(!match||sha256(await readFile(path.join(root,match[2])))!==match[1])throw Error('SHA256SUMS mismatch');}
 if(sums.length!==files.length+1)throw Error('SHA256SUMS incomplete');
 console.log('Verified '+files.length+' artifact files and manifest SHA-256');
}else{
 const manifest=JSON.stringify({algorithm:'SHA-256',excludes:['node_modules/','.npm-cache/','FILE-MANIFEST.json','SHA256SUMS.txt'],files},null,2)+'\n';
 await writeFile(path.join(root,'FILE-MANIFEST.json'),manifest);
 await writeFile(path.join(root,'SHA256SUMS.txt'),files.map(f=>f.sha256+'  '+f.path).concat(sha256(Buffer.from(manifest))+'  FILE-MANIFEST.json').join('\n')+'\n');
 console.log('Manifested '+files.length+' artifact files');
}
