// Run from the project root. Only the raw public key belongs in the sources.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const dir=path.join(process.env.LOCALAPPDATA,'FifineStudioRelease');
const file=path.join(dir,'ed25519.dpapi'),pub='src/release.pub';
function protect(bytes,operation){
  const cmd='Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";'+
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd());'+
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+
    operation+'($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))';
  return Buffer.from(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],
    {input:bytes.toString('base64'),windowsHide:true,encoding:'utf8'}),'base64');
}
const raw=key=>crypto.createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32);
const version=JSON.parse(fs.readFileSync('tauri.conf.json')).version;
const name='fifine-studio-'+version+'-setup.exe';
const action=process.argv[2];
if(action==='init'){
  if(fs.existsSync(file)||fs.existsSync(pub))throw Error('Release key already initialized');
  const {privateKey}=crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(file,protect(privateKey.export({format:'der',type:'pkcs8'}),'Protect'),{flag:'wx'});
  fs.writeFileSync(pub,raw(privateKey),{flag:'wx'});
}else if(action==='sign'){
  const key=crypto.createPrivateKey({key:protect(fs.readFileSync(file),'Unprotect'),format:'der',type:'pkcs8'});
  if(!raw(key).equals(fs.readFileSync(pub)))throw Error('Wrong release key');
  const root=process.argv[3],data=fs.readFileSync(path.join(root,name));
  const payload=JSON.stringify({product:'com.fifine.studio',target:'windows-x86_64',version,
    size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')});
  const signature=crypto.sign(null,Buffer.from(payload),key);
  if(!crypto.verify(null,Buffer.from(payload),crypto.createPublicKey(key),signature))throw Error('Verification failed');
  fs.writeFileSync(path.join(root,'latest.json'),JSON.stringify({payload,signature:signature.toString('hex')},null,2));
  console.log(payload);
}else throw Error('Usage: node tools/release.cjs init | sign <folder>');
