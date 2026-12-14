const assert=require('node:assert/strict');
const test=require('node:test');
const {validation,due,resolveTargets}=require('../ui/automation.js');
const mic={id:'hid-a',name:'AM8 Pro',profile_id:'am8-pro',status:'connected'};
const arm={id:'hid-b',name:'BM38',profile_id:'freqchip-hid',status:'connected'};
const profile={levels:[20,55,50]};
const rule={name:'Desk',enabled:true,id:'r1',kind:'time',action:'send',targets:[mic],light:true,days:[0,6],time:'08:05'};
test('weekly schedules use local weekdays, minute precision and a persisted run stamp',()=>{
  const jan=day=>new Date(2027,0,day,8,5,50);
  assert.ok(due(rule,jan(4)));
  assert.ok(due(rule,jan(3)));
  assert.ok(!due(rule,jan(5)));
  assert.ok(!due(rule,jan(4),'2027-01-04 08:05'));
  assert.ok(due(rule,jan(11),'2027-01-04 08:05'));
  assert.ok(!due({...rule,enabled:false},jan(4)));
  assert.ok(!due(rule,new Date(2027,0,4,8,6)));
  assert.ok(validation({...rule,days:[]},[],profile));
});
test('pinned targets require all IDs, matching device types and live status',()=>{
  const pair={...rule,targets:[arm,mic]};
  assert.deepEqual(resolveTargets(pair,[mic,arm]),[arm,mic]);
  for(const wrong of [{...mic,status:'preview'},{...mic,id:'hid-c'},{...mic,profile_id:'other'}]){
    assert.equal(resolveTargets(pair,[arm,wrong]),null);
  }
  assert.equal(resolveTargets({...pair,targets:[]},[arm,mic]),null);
});
test('unreviewed level changes and incorrect audio targets are blocked',()=>{
  const audio={...rule,mix:true,eq:true,levels:profile.levels};
  assert.equal(validation(audio,[],profile),'');
  assert.ok(validation({...audio,targets:[arm]},[],profile));
  assert.ok(validation(audio,[],{levels:[20,70,50]}));
  assert.ok(validation(audio,[],undefined));
  assert.ok(validation({...rule,action:'editor'},[],profile));
  assert.equal(validation({...rule,action:'stop'},[],null),'');
});
test('global shortcuts reject duplicates and foreground triggers accept only .exe names',()=>{
  const key={...rule,kind:'key',combo:'Ctrl+Alt+V'};
  assert.equal(validation(key,[key],profile),'');
  assert.ok(validation(key,[{...key,id:'r2'}],profile));
  assert.equal(validation(key,[{...key,id:'r2',enabled:false}],profile),'');
  for(const exe of ['C:/dir/file.exe','dir\\file.exe','*.exe','file','app.exe /arg']){
    assert.ok(validation({...rule,kind:'app',exe},[],profile));
  }
  assert.equal(validation({...rule,kind:'app',exe:'obs64.exe'},[],profile),'');
});
