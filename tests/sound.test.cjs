const test = require('node:test');
const assert = require('node:assert/strict');
const {factory,convert,packet,peaks} = require('../ui/sound.js');
const {validation} = require('../ui/automation.js');

test('stereo PCM clips peaks and mono duplicates to both channels',()=>{
  const audio={length:2,sampleRate:48000,numberOfChannels:1,getChannelData:i=>i?[0,-1]:[2,-2]};
  assert.deepEqual([...new Int16Array(convert(audio))],[32767,32767,-32767,-32767]);
  assert.deepEqual([...new Int16Array(convert({...audio,numberOfChannels:2}))],[32767,0,-32767,-32767]);
  for (const length of [0,1,48000*30+1])assert.throws(()=>convert({...audio,length}));
  assert.throws(()=>convert({...audio,sampleRate:44100}));
});

test('factory clips are playable and binary packets are addressed by slot',()=>{
  for(let i=0;i<12;i++){
    const pad=factory(i),bytes=packet(i,pad);
    assert.equal(bytes[0],i);
    if(i>=8){assert.equal(pad,null);assert.equal(bytes.length,1);continue;}
    assert.equal(pad.start,0);
    assert.equal(bytes.length,pad.end*4+1);
    assert.ok(peaks(pad).some(v=>v>.1));
    assert.deepEqual(bytes.slice(1),new Uint8Array(pad.pcm));
  }
});

test('pad and stop actions require a user gesture and no profile or HID target',()=>{
  const rule={name:'play',kind:'key',action:'sound',pad:11};
  assert.equal(validation(rule,[]),'');
  assert.equal(validation({...rule,kind:'tray',action:'silence'},[]),'');
  for(const pad of [-1,0.5,12,undefined])assert.ok(validation({...rule,pad},[]));
  for(const kind of ['app','time','startup'])assert.ok(validation({...rule,kind,days:[1],time:'12:00',exe:'obs.exe'},[]));
});
