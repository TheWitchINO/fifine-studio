const assert = require('node:assert/strict');
const test = require('node:test');
const { decodeLibrary } = require('../ui/library.js');
const scene = {id:'custom-1',kind:'Custom',name:'Test',colors:['#55dd00','#bbaacc'],
  frames:[Array.from({length:126},()=>[8,5,200])],frameDurations:[67]};
const draft = {scene:scene.id,colors:scene.colors,source:'effect',brightness:'0',speed:'50',colorMode:'original',
  direction:'horizontal',loopMode:'pingpong',animationMode:'ambient',previewLayout:'auto',frameRate:60,syncDevices:true,layout:'mirror',reactive:false};
const profile = {name:'Game',draft,levels:[0,80,40],eq:{Music:[],Mic:[{filter_type:1,q:.9,frequency:120,gain:-3}]}};
const data=()=>structuredClone({version:4,scenes:[scene],media:[],favorites:[scene.id],studio:[profile],lights:[{name:'RGB',draft}]});
test('read version 3 scene libraries',()=>{
  const result=decodeLibrary({version:3,scenes:[scene],media:[],favorites:['preset-1']},['preset-1']);
  assert.deepEqual(result.studio,[]);
  assert.equal(result.scenes[0].frames[0][24][2],200);
});
test('preserve profile settings and remap colliding scene IDs together',()=>{
  const result=decodeLibrary(data(),[scene.id]);
  assert.notEqual(result.scenes[0].id,scene.id);
  for(const id of [result.studio[0].draft.scene,result.lights[0].draft.scene,result.favorites[0]])assert.equal(id,result.scenes[0].id);
  assert.deepEqual(result.studio[0].levels,[0,80,40]);
  assert.equal(result.studio[0].draft.brightness,'0');
});
test('reject invalid libraries before storage',()=>{
  for(const corrupt of [d=>d.version=9,d=>d.scenes[0].frames[0].pop(),d=>d.scenes[0].frames[0][1][0]=-1,
    d=>d.scenes[0].frameDurations=[-1],d=>d.studio[0].levels=[0,255,90],d=>d.studio[0].draft.scene='missing',
    d=>d.studio[0].eq.Mic[0].gain=500,d=>d.scenes[0].colors[0]='url(file:foo)',d=>d.studio[0].draft.speed='0',
    d=>d.scenes.push(scene),d=>d.scenes[0].kind='Preset']){
    const copy=data();corrupt(copy);assert.throws(()=>decodeLibrary(copy,[]));
  }
});
test('restore only known properties, never hardware switches',()=>{
  const copy=data();copy.studio[0].phantom=true;copy.scenes[0].presetFile='bad';
  const restored=decodeLibrary(copy,[]);
  assert.ok(!('phantom' in restored.studio[0]) && !('presetFile' in restored.scenes[0]));
});
test('voice profile imports DSP settings without routing or recording data',()=>{
  const cfg={trim:0,lowcut:75,gate:-58,deess:2,threshold:-18,ratio:2,attack:12,release:160,gain:2,ceiling:-1,eqOn:true};
  const copy=data();
  copy.studio[0].voice={...cfg,input:'test-id',monitor:true,recording:[0,1]};
  assert.deepEqual(decodeLibrary(copy,[]).studio[0].voice,cfg);
  copy.studio[0].voice.ratio=11;
  assert.throws(()=>decodeLibrary(copy,[]));
});
