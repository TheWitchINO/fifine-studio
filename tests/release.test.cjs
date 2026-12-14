const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {repo,verifyRun,verifyInput,verifyRepository,sha,names}=require('../tools/release-input.cjs');
const version='1.10.0',commit='a'.repeat(40);
test('release accepts only the expected private repository and increasing stable versions',()=>{
  const info={visibility:'PRIVATE',nameWithOwner:repo,latestRelease:{tagName:'v1.9.9'}};
  verifyRepository(info,version);
  for (const change of [{visibility:'PUBLIC'},{nameWithOwner:'fork/studio'},{latestRelease:{tagName:'v1.10.0'}},{latestRelease:{tagName:'v2.0.0'}}])
    assert.throws(()=>verifyRepository({...info,...change},version));
  for (const bad of ['1.0','1.2.3-beta','../1.0.0','01.1.1'])assert.throws(()=>names(bad));
});
test('release requires successful tag push on the expected commit',()=>{
  const run={attempt:1,databaseId:55,event:'push',headSha:commit,headBranch:'v'+version,conclusion:'success'};
  verifyRun(run,version,commit);
  for(const change of [{headSha:'other'},{headBranch:'main'},{event:'pull_request'},{conclusion:'failure'}])
    assert.throws(()=>verifyRun({...run,...change},version,commit));
});
test('reject wrong build, extra assets or altered installer before signing',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'studio-release-'));
  const {setup,portable}=names(version);
  const files={[setup]:Buffer.from('MZtest'),[portable]:Buffer.from('504b0304','hex')};
  const info={version,commit,ref:'refs/tags/v'+version,run:'55',hashes:{}};
  t.after(()=>{
    for(const f of [setup,portable,'build.json','extra'])fs.rmSync(join(dir,f),{force:true});
    fs.rmdirSync(dir);
  });
  for (const [file,bytes] of Object.entries(files)){
    fs.writeFileSync(join(dir,file),bytes);
    info.hashes[file]=sha(bytes);
  }
  fs.writeFileSync(join(dir,'build.json'),JSON.stringify(info));
  const check=()=>verifyInput(dir,version,commit,55);
  check();
  assert.throws(()=>verifyInput(dir,version,commit,77));
  fs.writeFileSync(join(dir,'extra'),'');
  assert.throws(check);
  fs.unlinkSync(join(dir,'extra'));
  fs.appendFileSync(join(dir,setup),'changed');
  assert.throws(check,/checksum/);
});
