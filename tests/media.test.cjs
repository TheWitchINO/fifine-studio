const assert=require('node:assert/strict');
const test=require('node:test');
const media=require('../ui/media.js');
const clip=()=>({id:'media-demo',kind:'GIF',name:'test.gif',colors:['#ff0000','#0000ff'],
  frameDurations:[50,150,33.333],frames:[0,1,2].map(n=>Array.from({length:126},(_,i)=>[n,i,255]))});

test('legacy clips, compact storage, binary IPC and JSON backup preserve RGB and timing',()=>{
  const s=clip();
  assert.equal(media.inflate(s),s);
  const packed=media.compact(s);
  assert.equal(packed.records.length,382*3);
  assert.equal(packed.frames,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(media.inflate(structuredClone(packed)))),s);
  const header={name:'Яркость'};
  const data=media.packet(header,packed.records);
  const offset=new DataView(data.buffer).getUint32(0,true)+4;
  assert.deepEqual(JSON.parse(new TextDecoder().decode(data.slice(4,offset))),header);
  assert.deepEqual(data.slice(offset),packed.records);
});
test('seeking uses cumulative time and exact boundaries',()=>{
  const t=media.timeline(clip().frameDurations);
  assert.deepEqual([0,49.999,50,199,200,t.total].map(t.index),[0,0,1,1,2,2]);
});
test('ranges are inclusive independent copies',()=>{
  const original=clip();
  const copy=media.segment(original,2,3);
  assert.deepEqual(copy.frames,original.frames.slice(1));
  assert.deepEqual(copy.frameDurations,[150,33.333]);
  assert.notEqual(copy.id,original.id);
  assert.throws(()=>media.segment(original,0,2));
  assert.throws(()=>media.segment(original,3,2));
  assert.throws(()=>media.segment(original,1,4));
});
test('invalid record lengths and damaged import are rejected',()=>{
  assert.throws(()=>media.inflate({records:new Uint8Array(381)}));
  assert.throws(()=>media.unpack(new ArrayBuffer(16)));
});
