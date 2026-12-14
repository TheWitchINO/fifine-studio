// Trusted Windows signing host only. No signing key is sent to GitHub Actions.
const fs=require('node:fs');
const {join,resolve}=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {names,verifyInput,verifyRun,verifyRepository,repo}=require('./release-input.cjs');
const {version}=require('../tauri.conf.json');
const {setTimeout:wait}=require('node:timers/promises');
const tag='v'+version;
const {setup,portable,source}=names(version);
const execute=(exe,...args)=>execFileSync(exe,args,{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','inherit']}).trim();
const git=(...args)=>execute('git',...args);
const cli=[join(process.env.ProgramFiles || '', 'GitHub CLI/gh.exe'),
  join(process.env.LOCALAPPDATA || '', 'Programs/GitHub CLI/bin/gh.exe')].find(p=>require('node:path').isAbsolute(p)&&fs.existsSync(p)) || 'gh';
const gh=(...args)=>execute(cli,...args,'--repo','github.com/'+repo);
const checkRepo=()=>verifyRepository(JSON.parse(execute(cli,'repo','view','github.com/'+repo,
  '--json','nameWithOwner,visibility,latestRelease')),version);
function checkTag(commit) {
  assert.equal(git('status','--porcelain'),'','Worktree must be clean');
  assert.equal(git('rev-parse','HEAD'),commit);
  assert.equal(git('cat-file','-t','refs/tags/'+tag),'tag','Expected annotated tag');
  assert.equal(git('rev-parse','refs/tags/'+tag+'^{commit}'),commit);
  const remote=git('ls-remote','--tags','https://github.com/'+repo+'.git','refs/tags/'+tag);
  assert.equal(remote,git('rev-parse','refs/tags/'+tag)+'\trefs/tags/'+tag,'Push the matching annotated tag first');
}
async function findBuild(commit) {
  for(let poll=0;poll<200;poll++){
    const runs=JSON.parse(gh('run','list','--workflow','windows.yml','--event','push','--commit',commit,
      '--json','headBranch,headSha,attempt,event,databaseId,conclusion,status'));
    const run=runs.find(item=>item.headBranch===tag);
    if(run?.status==='completed'){
      verifyRun(run,version,commit);
      return run;
    }
    if(!run&&poll>=5)throw Error('Missing Windows checks run for '+tag);
    if(!poll)console.log('Waiting for Windows checks on '+tag);
    await wait(20000);
  }
  throw Error('Timed out waiting for Windows checks');
}
async function main(){
  const [mode,requested,...rest]=process.argv.slice(2);
  assert.ok(['--check','--publish'].includes(mode)&&requested===tag&&!rest.length,
    'Usage: node tools/publish.cjs --check|--publish '+tag);
  const commit=git('rev-parse','HEAD');
  checkTag(commit);
  checkRepo();
  const run=await findBuild(commit);
  const root=fs.mkdtempSync(resolve('..','studio-'+tag+'-'));
  console.log('Working directory: '+root);
  gh('run','download',String(run.databaseId),'--name','windows-x64-'+run.attempt,'--dir',root);
  verifyInput(root,version,commit,run.databaseId);
  checkTag(commit);
  console.log('Verified build '+run.databaseId+' for '+commit);
  if(mode==='--check')return;
  const node=(...args)=>execFileSync(process.execPath,args,{stdio:'inherit'});
  checkRepo();
  node('tools/release.cjs','sign',root);
  const dest=join(root,'github-'+tag);
  node('tools/prepare-release.cjs',root,dest);
  const files=[setup,portable,source,'latest.json','SHA256SUMS.txt'].map(f=>join(dest,'assets',f));
  checkTag(commit);
  checkRepo();
  console.log(gh('release','create',tag,'--verify-tag','--latest','--title','FIFINE Studio '+version+' · Windows x64',
    '--notes-file',join(dest,'release-notes.md'),...files));
}
main().catch(e=>{ console.error(e.message); process.exitCode=1; });
