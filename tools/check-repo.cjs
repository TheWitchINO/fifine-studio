// Read the Git index, including staged changes. Never print matching secrets.
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const path=require('node:path').posix;
const git=(args,input)=>execFileSync('git',args,{input,maxBuffer:64*1024*1024,windowsHide:true});
const entries=git(['ls-files','--stage','-z']).toString().split('\0').filter(Boolean).map(line=>{
  const [meta,file]=line.split('\t');
  const [mode,id,stage]=meta.split(' ');
  assert.ok(/^100(644|755)$/.test(mode)&&stage==='0','Unexpected index entry: '+file);
  return {file,id};
});
const packet=git(['cat-file','--batch'],entries.map(e=>e.id+'\n').join(''));
const files=new Map();
let offset=0;
for(const {file,id} of entries){
  const pos=packet.indexOf(10,offset);
  const [oid,type,length]=packet.toString('ascii',offset,pos).split(' ');
  assert.ok(oid===id&&type==='blob'&&Number(length)<=10*1024*1024,file);
  const bytes=packet.subarray(pos+1,pos+1+Number(length));
  offset=pos+2+Number(length);
  assert.ok(!/(^|\/)(target|gen|node_modules|\.env[^/]*|keys|secrets|credentials\.toml|latest\.json)(\/|$)|\.(exe|msi|lnk|bundle|zip|pdb|pfx|p12|dpapi|pem|key|log|private|sqlite|db|dmp)$/i.test(file),'Local artifact: '+file);
  const text=bytes.toString('utf8');
  for(const re of [
    /-----BEGIN (?:OPENSSH |RSA |EC |ENCRYPTED )?PRIVATE KEY-----/,
    /(?:gh[pousr]_[A-Za-z0-9]{32,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[A-Z0-9]{16})/,
    /[a-z]:[\\/]+Users[\\/]+[^%\\/\s]+[\\/]/i,
    /https?:\/\/[^/\s:@]+:[^/\s@]{4,}@/i,
  ])assert.ok(!re.test(text),'Check sensitive content in '+file);
  if(file.endsWith('.json'))JSON.parse(text);
  files.set(file,bytes);
}
const read=file=>{
  assert.ok(files.has(file),'Missing tracked file: '+file);
  return files.get(file).toString('utf8');
};
const {version}=JSON.parse(read('tauri.conf.json'));
assert.match(version,/^\d+\.\d+\.\d+$/);
if(process.env.GITHUB_REF_TYPE==='tag'){
  assert.equal(process.env.GITHUB_REF,'refs/tags/v'+version,'Tag must match Studio version');
  assert.ok(read('docs/RELEASE_NOTES.md').startsWith('# FIFINE Studio '+version+' ·'),'Update release notes');
}
assert.equal(read('Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1],version);
assert.ok(read('Cargo.lock').includes('name = "fifine-studio"\nversion = "'+version+'"'));
assert.ok(read('ui/index.html').includes('id="installedVersion">'+version+'<'));
assert.ok(read('tests/desktop.windows.cjs').includes('getVersion()"),"'+version+'"'));
assert.equal(files.get('src/release.pub')?.length,32,'Expected raw Ed25519 public key');
for(const file of ['tests/spectrum.mp4','icons/icon.ico','icons/icon.png','tools/release.cjs','QUICKSTART.md'])read(file);
for(const [file,bytes] of files){
  if(!file.endsWith('.md'))continue;
  for(const match of bytes.toString().matchAll(/\]\(([^)]+)\)/g)){
    const dest=match[1].split('#')[0];
    if(!dest||/^https?:/.test(dest))continue;
    assert.ok(files.has(path.join(path.dirname(file),dest)),'Missing link in '+file+': '+dest);
  }
}
console.log('Checked '+files.size+' tracked files, version '+version+', local links and public key.');
