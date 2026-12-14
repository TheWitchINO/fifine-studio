const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const crypto = require('node:crypto');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const repo = 'TheWitchINO/fifine-studio';

function names(version) {
  assert.match(version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const base = 'fifine-studio-'+version;
  return {setup:base+'-setup.exe',portable:base+'-portable.zip',source:base+'-source.zip'};
}
function verifyRun(run, version, commit) {
  assert.equal(run.event,'push');
  assert.equal(run.headSha,commit);
  assert.equal(run.headBranch,'v'+version);
  assert.equal(run.conclusion,'success','The Windows build must succeed');
  assert.ok(Number.isSafeInteger(run.databaseId) && Number.isSafeInteger(run.attempt));
}
function verifyInput(dir,version,commit,runId) {
  const {setup,portable} = names(version);
  assert.deepEqual(fs.readdirSync(dir).sort(),[setup,portable,'build.json'].sort());
  for(const name of fs.readdirSync(dir)) assert.ok(fs.lstatSync(join(dir,name)).isFile());
  const info = JSON.parse(fs.readFileSync(join(dir,'build.json')));
  assert.equal(info.version,version);
  assert.equal(info.commit,commit);
  assert.equal(info.ref,'refs/tags/v'+version);
  assert.equal(info.run,String(runId));
  for (const name of [setup,portable]) {
    const bytes=fs.readFileSync(join(dir,name));
    assert.equal(info.hashes[name],sha(bytes),'Artifact checksum mismatch');
    if(name===setup) {
      assert.ok(bytes.length<=128*1024*1024);
      assert.equal(bytes.toString('ascii',0,2),'MZ');
    } else assert.equal(bytes.readUInt32LE(0),0x04034b50);
  }
}
function verifyRepository(info,version) {
  assert.equal(info.nameWithOwner,repo);
  assert.equal(info.visibility,'PRIVATE','Distribution review required before public releases');
  if (info.latestRelease) {
    const latest=info.latestRelease.tagName;
    assert.match(latest,/^v\d+\.\d+\.\d+$/);
    const prev=latest.slice(1).split('.').map(BigInt);
    const diff=version.split('.').map((v,i)=>BigInt(v)-prev[i]).find(v=>v!==0n);
    assert.ok(diff>0n,'Only a newer stable release can become latest');
  }
}
module.exports={sha,names,verifyInput,verifyRun,verifyRepository,repo};
