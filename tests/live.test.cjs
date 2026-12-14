const assert=require('node:assert/strict');
const test=require('node:test');
const {sample,split,valid}=require('../ui/live.js');
test('spatial partitions cover the map without gaps',()=>{
  for(let n=1;n<=20;n++){
    let end=0;
    for(let i=0;i<n;i++){
      const z=split(i,n,'cols');
      assert.ok(valid(z));assert.equal(z.x,end);end+=z.w;
      const r=split(i,n,'rows');assert.equal(r.y,z.x);assert.equal(r.h,z.w);
    }
    assert.equal(end,100);
  }
  assert.ok(!valid({x:70,y:0,w:31,h:100,turn:2}));
  assert.ok(!valid({x:0,y:0,w:100,h:100,turn:4}));
});
test('rotation and strip peak use the mapped area for both resolutions',()=>{
  for(const [w,h] of [[21,6],[42,12]]){
    const frame=Array.from({length:w*h},(_,i)=>[i%w,Math.floor(i/w),0]);
    const zone=split(0,1,'full');
    assert.deepEqual(sample(frame,w,h,zone,0,0,-1),[0,h-1,0]);
    assert.deepEqual(sample(frame,w,h,{...zone,turn:1},0,0),[w-1,0,0]);
    assert.deepEqual(sample(frame,w,h,{...zone,turn:2},0,0),[w-1,h-1,0]);
    assert.deepEqual(sample(frame,w,h,{...zone,turn:3},0,0),[0,h-1,0]);
  }
});
