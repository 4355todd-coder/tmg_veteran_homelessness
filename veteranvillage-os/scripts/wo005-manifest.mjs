import{readdir,readFile,writeFile}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import path from'node:path';
import{sha256}from'../src/ledger.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),out=path.join(root,'remediation/wo005');
const excluded=new Set(['node_modules','.npm-cache','.wo005-runtime','.git']);
const sidecars=new Set(['remediation/wo005/FILE-MANIFEST.json','remediation/wo005/SHA256SUMS.txt']);
async function walk(dir,relative=''){
 const result=[];for(const e of await readdir(dir,{withFileTypes:true})){if(excluded.has(e.name))continue;const name=relative+e.name;if(sidecars.has(name))continue;if(e.isDirectory())result.push(...await walk(path.join(dir,e.name),name+'/'));else if(e.isFile()){const bytes=await readFile(path.join(dir,e.name));result.push({path:name,bytes:bytes.length,sha256:sha256(bytes)});}}
 return result.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
const files=await walk(root);
if(process.argv.includes('--check')){
 const expected=JSON.parse(await readFile(path.join(out,'FILE-MANIFEST.json'),'utf8'));if(JSON.stringify(files)!==JSON.stringify(expected.files))throw Error('WO005 artifact inventory/hash mismatch');
 const lines=(await readFile(path.join(out,'SHA256SUMS.txt'),'utf8')).trimEnd().split('\n');if(lines.length!==files.length+1)throw Error('Incomplete hash list');
 for(const line of lines){const[digest,name]=line.split('  ');if(sha256(await readFile(path.join(root,name)))!==digest)throw Error('Hash mismatch: '+name);}console.log('Verified '+files.length+' project files, including preserved baseline evidence and new remediation artifacts');
}else{
 const manifest=JSON.stringify({work_order:'005',base_commit:'31464dec7c8e50e32c145f0a86d2df818932828f',algorithm:'SHA-256',files},null,2)+'\n';await writeFile(path.join(out,'FILE-MANIFEST.json'),manifest);await writeFile(path.join(out,'SHA256SUMS.txt'),files.map(f=>f.sha256+'  '+f.path).concat(sha256(Buffer.from(manifest))+'  remediation/wo005/FILE-MANIFEST.json').join('\n')+'\n');console.log('Manifested '+files.length+' project files');
}
