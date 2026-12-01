// Build an isolated copy. The pinned upstream submodule is never edited.
import {createHash} from 'node:crypto';
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const requirements=JSON.parse(readFileSync(path.join(root,'port/target-requirements.json'),'utf8'));
const inventory=JSON.parse(readFileSync(path.join(root,'port/upstream-files.json'),'utf8'));
const variant=process.argv[2]??'host';
if(!['host','sim','prepare'].includes(variant)) throw Error('Use host, sim or prepare');
const upstream=path.join(root,'upstream/stack-chan');
const hash=data=>createHash('sha256').update(data).digest('hex');
if(inventory.commit!==requirements.upstream.commit) throw Error('Upstream inventory does not match target requirements');
for(const [name,sha] of Object.entries(inventory.files)) {
  if(hash(readFileSync(path.join(upstream,name)))!==sha) throw Error('Pinned upstream changed: '+name);
}
function filesUnder(directory,prefix='') {
  return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const name=path.join(prefix,entry.name);
    return entry.isDirectory()?filesUnder(path.join(directory,entry.name),name):[name];
  });
}
const overlay=path.join(root,'port/overlay');
const patch=path.join(root,'port/patches/sanny-v2.1.0.patch');
const overlayFiles=filesUnder(overlay).sort();
const fingerprint=hash(JSON.stringify(inventory)+readFileSync(patch)+overlayFiles.map(name=>name+hash(readFileSync(path.join(overlay,name)))).join(''));
const destination=path.resolve(process.env.SANNY_BUILD_ROOT??path.join(os.tmpdir(),'sc-'+fingerprint.slice(0,8)));
if(destination===root||destination===upstream||upstream.startsWith(destination+path.sep)) throw Error('Build directory would overlap source');
if(process.platform==='win32'&&destination.length>62) throw Error('Set SANNY_BUILD_ROOT to a short path, for example C:\\dev\\sc');
const marker=path.join(destination,'.sanny-build.json');
if(existsSync(destination)&&!existsSync(marker)) throw Error('Build directory exists without a Sanny marker; choose a new directory');
if(existsSync(marker)&&JSON.parse(readFileSync(marker,'utf8')).fingerprint!==fingerprint) throw Error('Source changed; choose a new SANNY_BUILD_ROOT to preserve the old build');
function run(executable,args,cwd) {
  const result=spawnSync(executable,args,{cwd,env:process.env,stdio:'inherit'});
  if(result.error) throw result.error;
  if(result.status!==0) throw Error(executable+' failed: '+result.status);
}
if(!existsSync(marker)) {
  mkdirSync(destination,{recursive:true});
  for(const name of Object.keys(inventory.files)) {
    const output=path.join(destination,name);
    mkdirSync(path.dirname(output),{recursive:true});
    cpSync(path.join(upstream,name),output);
  }
  run('git',['init','-q'],destination);
  run('git',['apply','--whitespace=nowarn',patch],destination);
  // Copy explicitly so cloud-backed source folders use the same reliable path
  // as the upstream inventory instead of the Windows recursive-copy fast path.
  for (const name of overlayFiles) {
    const output = path.join(destination, name);
    mkdirSync(path.dirname(output), {recursive:true});
    cpSync(path.join(overlay, name), output);
  }
  writeFileSync(marker,JSON.stringify({fingerprint,upstream:inventory.commit},null,2));
}
console.log('Prepared:',destination);
if(variant==='prepare') process.exit(0);
if(!process.env.MODDABLE) throw Error('Set MODDABLE to the SDK '+requirements.upstream.sdk+' checkout');
if(readFileSync(path.join(process.env.MODDABLE,'tools/VERSION'),'utf8').trim()!==requirements.upstream.sdk) throw Error('SDK version mismatch');
const firmware=path.join(destination,'firmware');
function npm(command) {
  if(process.platform==='win32') run(process.env.ComSpec??'cmd.exe',['/d','/s','/c',command],firmware);
  else run('npm',command.split(' ').slice(1),firmware);
}
if(!existsSync(path.join(firmware,'node_modules/typescript'))) npm('npm ci --ignore-scripts');
if(process.platform==='win32'&&variant==='sim') process.env.CL=[process.env.CL,'/std:c11'].filter(Boolean).join(' ');
npm(variant==='sim'?'npm run build:sanny:sim':'npm run build:sanny');
