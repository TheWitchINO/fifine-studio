// Compare declared Windows dependency licenses without embedding any local paths.
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const metadata=JSON.parse(execFileSync('cargo',['metadata','--locked','--format-version','1',
  '--filter-platform','x86_64-pc-windows-msvc'],{maxBuffer:32*1024*1024}));
const rows=metadata.packages.filter(p=>p.id!==metadata.resolve.root).map(p=>{
  const license=p.license || (p.license_file?'See package license file':'REVIEW');
  return '| ['+p.name+'](https://crates.io/crates/'+p.name+'/'+p.version+') | '+p.version+' | '+license+' |';
}).sort();
const text=['# Windows x64 · Rust dependencies','',
  'Declared licenses from Cargo metadata, including build dependencies. Packages: '+rows.length+'.',
  'This inventory does not replace required license texts, copyright notices or a distribution review.',
  '', '| Crate | Version | Declared license |','| --- | --- | --- |',...rows,''].join('\n');
const dest='docs/DEPENDENCIES.md';
if(process.argv.includes('--check')){
  if(fs.readFileSync(dest,'utf8').replaceAll('\r\n','\n')!==text)throw Error('Refresh docs/DEPENDENCIES.md with node tools/dependencies.cjs');
}else fs.writeFileSync(dest,text);
console.log('Windows dependencies: '+rows.length);
