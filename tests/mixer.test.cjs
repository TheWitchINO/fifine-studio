const test=require('node:test');
const assert=require('node:assert/strict');
const mixer=require('../ui/mixer.js');

test('meter scale covers silence to full scale without NaN or overflow',()=>{
  for(const sample of [undefined,null,0,-1,.00001,.001])assert.equal(mixer.db(sample),-60);
  assert.equal(mixer.db(.1),-20);
  assert.ok(Math.abs(mixer.db(.5)+6.0206)<.0001);
  assert.equal(mixer.db(1),0);
  assert.equal(mixer.db(1.1),0);
});
