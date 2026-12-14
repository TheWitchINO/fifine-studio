// Run from the repository root. CI uses the pinned Tauri CLI via Node 24.
const fs = require('node:fs');
const {join,basename} = require('node:path');
const {execFileSync} = require('node:child_process');
const {version} = require('../tauri.conf.json');
const {sha, names} = require('./release-input.cjs');
const out = 'artifacts/windows';
const {setup, portable} = names(version);
function build(...args) {
  const ci = process.argv.includes('--ci');
  const fixedArgs = ['build',...args,'--','--locked'];
  if (ci) {
    // All command fragments are constants. No tag names, paths or user input.
    execFileSync('cmd.exe',['/d','/s','/c','npm.cmd exec --yes --package=@tauri-apps/cli@2.12.5 -- tauri '+fixedArgs.join(' ')],{stdio:'inherit'});
  } else execFileSync('cargo',['tauri',...fixedArgs],{stdio:'inherit'});
}
fs.mkdirSync('artifacts',{recursive:true});
fs.mkdirSync(out); // never include stale packages
build('--no-bundle');
if (!fs.readFileSync('target/release/fifine-studio.exe').includes('__TAURI_BUNDLE_TYPE_VAR_UNK')) throw Error('Expected unpatched portable build');
// NSIS bundling marks the executable as installed. Archive the unpatched copy first.
const portableFiles=['target/release/fifine-studio.exe','QUICKSTART.md','NOTICE.md','docs/DEPENDENCIES.md'];
const stage=fs.mkdtempSync('artifacts/portable-');
try {
  for (const file of portableFiles) fs.copyFileSync(file,join(stage,basename(file)));
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:STUDIO_STAGE,$env:STUDIO_PORTABLE)"],
    {env:{...process.env,STUDIO_STAGE:stage,STUDIO_PORTABLE:join(out, portable)},stdio:'inherit'});
} finally {
  for (const file of portableFiles) fs.rmSync(join(stage,basename(file)),{force:true});
  fs.rmdirSync(stage);
}
build('--bundles','nsis');
fs.copyFileSync('target/release/bundle/nsis/FIFINE Studio_'+version+'_x64-setup.exe',join(out,setup));
const commit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const info = {version,commit,ref:process.env.GITHUB_REF || 'local',run:process.env.GITHUB_RUN_ID || 'local',
  hashes:Object.fromEntries([setup,portable].map(name=>[name,sha(fs.readFileSync(join(out,name)))]))};
fs.writeFileSync(join(out,'build.json'),JSON.stringify(info,null,2)+'\n');
console.log(info);
