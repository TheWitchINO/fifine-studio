const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const ui = path.resolve('ui');
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url === '/' ? '/index.html' : req.url);
  const file = path.join(ui, name);
  const type = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json','.png':'image/png'}[path.extname(file)];
  if (!file.startsWith(ui + path.sep) || !type || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type': type}).end(fs.readFileSync(file));
});
async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fifine-edge-'));
  const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new','--remote-debugging-port=0','--disable-gpu','--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], {windowsHide:true,stdio:'ignore'});
  let socket;
  try {
    await new Promise(async (resolve,reject) => {
      for(let i=0;i<100;i++) {
        if(fs.existsSync(path.join(profile,'DevToolsActivePort'))) return resolve();
        await new Promise(done=>setTimeout(done,100));
      }
      reject(new Error('Edge debugging port did not start'));
    });
    const port = fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\s/)[0];
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
    let id=0;
    const pending = new Map();
    const exceptions=[];
    socket.onmessage=({data})=>{ const msg=JSON.parse(data); if (msg.id) pending.get(msg.id)?.(msg); if(msg.method==='Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails); };
    const call=(method,params={})=>new Promise((resolve,reject)=>{const key=++id; pending.set(key,msg=>{pending.delete(key); if(msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);}); socket.send(JSON.stringify({id:key,method,params}));});
    const evaluate=async expression=>{const info=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}); if(info.exceptionDetails) throw new Error(info.exceptionDetails.exception?.description ?? info.exceptionDetails.text); return info.result.value;};
    await call('Runtime.enable');
    await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', {source: `
      localStorage.setItem('studio-language','en');
      if(!sessionStorage.getItem('invalid-values-tested')){
        localStorage.setItem('fifine-custom-scenes','[null,{}]');
        localStorage.setItem('fifine-selected-devices','{}');
        localStorage.setItem('studio-rule-log','[null]');
        localStorage.setItem('fifine-favorite-scenes','null');
        sessionStorage.setItem('invalid-values-tested','yes');
      }
      window.mixWrites=[];
      window.audioDesk={
        outputs:[{id:'desk',name:'Speakers (FIFINE AM8 Pro)',default:true},{id:'phones',name:'Headphones',default:false}],
        inputs:[{id:'voice',name:'Microphone (FIFINE AM8 Pro)',default:true}],
        input:{id:'voice',volume:72,muted:false,peak:.24,stereo:null},
        output:{id:'desk',volume:48,muted:false,peak:.53,stereo:[.49,.53]},
        apps:[
          {id:'1',name:'Music',pid:122,active:true,volume:62,muted:false,peak:.26},
          {id:'2',name:'Browser',pid:548,active:false,volume:41,muted:true,peak:0},
          {id:'3',name:'Voice chat',pid:852,active:true,volume:80,muted:false,peak:.17},
          {id:'4',name:'System sounds',pid:0,active:false,volume:20,muted:false,peak:0}
        ]
      };
      window.mixApi=(command,p)=>{
        if(command==='mixer_snapshot'){
          const data=structuredClone(audioDesk);
          if(p.output==='phones'){
            data.output=window.unplugged?null:{id:'phones',volume:12,muted:true,peak:0};
            if(window.unplugged)data.outputs.pop();
            data.apps=[];
          }
          return data;
        }
        const {endpoint,session,action}=p.request;
        mixWrites.push(p.request);
        const row=session?audioDesk.apps.find(a=>a.id===session):[audioDesk.input,audioDesk.output].find(a=>a.id===endpoint);
        if(!row||window.rejectMixer)throw Error('Disconnected');
        row[action.kind==='volume'?'volume':'muted']=action.value;
      };
      window.liveApi=(cmd,p)=>{
        if(cmd==='live_start'){window.running=true;return 74;}
        if(cmd==='live_stop'){window.running=false;return;}
        if(cmd==='live_read')return {active:running,seq:301,targets:[...new Set(sent.filter(r=>r.render?.live===74).map(r=>r.device_id))],frame:Array.from({length:504},(_,i)=>[i%42*5,130,220])};
      };
      window.installAttempts=0;window.padCalls=[]; window.audioCommands=[]; window.sent=[]; window.__TAURI__ = { core: { invoke: async (command,params) => command==='list_devices'&&window.rejectScan ? Promise.reject('Simulated HID failure') :
      command==='check_release'? {version:(window.lastSource=params.address)?'1.1.0':'1.0.0',newer:!!params.address,size:1024}:
      command==='install_release'?(window.installAttempts++,Promise.reject('checksum')):
      command.startsWith('sound_') ? (padCalls.push([command,command==='sound_load'?params.byteLength:params]),null) : command.startsWith('live_') ? liveApi(command,params) : command.startsWith('mixer_') ? mixApi(command,params) : command==='generate_motion'?new Uint8Array((params.poster?1:params.pattern.rate*3)*378).fill(127).buffer : ['send_eq','send_config'].includes(command) ? window.audioCommands.push(params.request) : command === 'set_effect'? window.sent.push(params.request) : command === 'list_devices' ? window.liveDevices || [
        {id:'arm',name:'FREQCHIP-HID',profile_id:'freqchip-hid',status:'connected'},
        {id:'mic',name:'fifine AM8 Pro',profile_id:'am8-pro',status:'connected'}
      ] : null }};
    ` });
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let i=0;i<100;i++) {
      if(await evaluate("!!document.querySelector('#eqPlot .eq-point')")) break;
      if(exceptions.length || i===99) throw new Error(JSON.stringify(exceptions));
      await new Promise(done=>setTimeout(done,100));
    }
    const shot=async(width,height,name)=>{
      await call("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
      await new Promise(resolve=>setTimeout(resolve,480));
      const data=(await call("Page.captureScreenshot",{format:"png"})).data;
      if (process.env.STUDIO_SHOTS) fs.writeFileSync(path.join(process.env.STUDIO_SHOTS,name+'.png'),Buffer.from(data,'base64'));
      const sizes=await evaluate("['.main-panel','.rail','.home-grid'].map(q=>{const el=$(q);return [q,el.clientWidth,el.scrollWidth,el.scrollHeight,el.clientHeight]})");
      for(const [selector,w,sw,sh,h] of sizes) assert.ok(w===sw && (sh===h || (selector==='.main-panel' && !['studio-home','studio-small','studio-wide'].includes(name))),name+selector+" overflow at "+width+JSON.stringify(sizes));
    };
    assert.ok(await evaluate("document.querySelector('[data-view-panel=home].active') !== null"));
    await shot(1440,900,'studio-home');
    await evaluate("document.querySelectorAll('.device-chip')[1].click()");
    assert.equal(await evaluate("$('#homeDeviceName').textContent"),"fifine AM8 Pro");
    assert.ok(await evaluate("$('#homeSceneMeta').textContent.includes('3 × 6')"));
    await shot(1100,700,'studio-small');
    await shot(2560,1590,'studio-wide');
    const view = async (tab, width=1440,height=900) => {
      await evaluate(`selectView('${tab}')`);
      await shot(width,height,tab+'-'+width);
    };
    await view('studio');
    assert.equal(await evaluate("document.querySelectorAll('.scene-thumb canvas').length"),20);
    assert.ok(await evaluate("state.scenes.find(s=>s.name==='Pure white').frames.length===1"));
    await evaluate("$('#openFrames').click()");
    assert.ok(await evaluate("$('.main-panel').scrollTop > 0"));
    await evaluate("$('#backToStage').click()");
    assert.equal(await evaluate("$('.main-panel').scrollTop"),0);
    for (const section of ['motion','devices','colors']) {
      assert.ok(await evaluate(`$('[data-inspect="${section}"]').click(); !$('[data-controls="${section}"]').hidden`));
    }
    await evaluate("$('.scene-favorite').click();$('.filter[data-filter=favorites]').click()");
    assert.equal(await evaluate("document.querySelectorAll('.scene-card').length"),1);
    await evaluate("$('.filter[data-filter=all]').click()");
    await view('mixer');
    const hold=ms=>new Promise(r=>setTimeout(r,ms));
    assert.deepEqual(await evaluate("[mixWrites.length,$('#win-input input').value,$('#win-output input').value,$('#mixRows').childElementCount]"),[0,'72','48',4]);
    await evaluate(`const winSlider=$('#win-output input');
      for(const volume of [32,38,44]){winSlider.value=volume;winSlider.dispatchEvent(new Event('input'));}
      $('#win-input button').click();
      $('#mixRows .win-mute').click();
      $('#mixActive').click();
      $('#mixSearch').value='music';$('#mixSearch').oninput();`);
    await hold(280);
    assert.deepEqual(await evaluate("[$('#mixCount').textContent,mixWrites.length,audioDesk.input.muted,audioDesk.apps[0].muted,audioDesk.output.volume,audioDesk.apps[1].volume]"),['1',3,true,true,44,41]);
    await evaluate(`$('#mixSearch').value='';$('#mixActive').click();
      $('#mixRows input').value=26;$('#mixRows input').dispatchEvent(new Event('input'));`);
    await hold(240);
    assert.deepEqual(await evaluate("mixWrites.at(-1)"),{endpoint:'desk',session:'1',action:{kind:'volume',value:26}});
    await evaluate("audioDesk.input.volume=23;audioDesk.apps.pop();$('#mix-output').value='phones';$('#mix-output').dispatchEvent(new Event('change'))");
    await hold(230);
    assert.deepEqual(await evaluate("[$('#win-input input').value,winSlider.value,$('#mixRows').childElementCount]"),['23','12',0]);
    await evaluate("window.unplugged=true;$('#mixRefresh').click()");
    await hold(220);
    assert.deepEqual(await evaluate("[winSlider.disabled,$('#mix-output').value,mixWrites.length]"),[true,'phones',4]);
    await evaluate("$('#mix-output').value='';$('#mix-output').dispatchEvent(new Event('change'))");
    await hold(240);
    assert.equal(await evaluate("$('#mixRows').childElementCount"),3);
    await evaluate("window.rejectMixer=true;$('#win-output button').click()");
    await hold(240);
    assert.deepEqual(await evaluate("[$('#mixNotice').hidden,$('#win-output button').getAttribute('aria-pressed'),audioDesk.output.muted]"),[false,'false',false]);
    await evaluate("window.rejectMixer=false;$('#mixRefresh').click();$('[data-mix-view=hardware]').click()");
    await shot(1440,900,'mixer-hardware');
    const dial = await evaluate("(() => {const a=$('.level-dial').getBoundingClientRect();return {x:a.x+a.width/2,y:a.y+a.height/2}})()");
    await call('Input.dispatchMouseEvent',{type:'mousePressed',...dial,button:'left',clickCount:1});
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:dial.x,y:dial.y+40,button:'left',buttons:1});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:dial.x,y:dial.y+40,button:'left',clickCount:1});
    assert.equal(await evaluate("$('#inputVolumeValue').textContent"),'60%');
    assert.equal(await evaluate("$('#monitorVolume').value=46; $('#monitorVolume').dispatchEvent(new Event('input')); $('#monitorVolumeValue').textContent"), '46%');
    await evaluate("$('[data-eq-preset=voice]').click()");
    await view('eq');
    const eqEdits=await evaluate(`(()=>{
      const frequency=state.eqPoints[0].frequency;
      $('#eqCapture').click();$('[data-eq-preset=radio]').click();
      const reference=$('#eqReference').getAttribute('d');
      $('#eqSwap').click();
      const a=state.eqPoints.length;
      $('#eqUndo').click();
      const b=state.eqPoints.length;
      $('#eqRedo').click();
      const c=state.eqPoints.length;
      const r=$('#eqPlot').getBoundingClientRect();
      $('#eqPlot').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:r.left+r.width*.5,clientY:r.top+r.height*.5}));
      const added=state.eqPoints.at(-1).frequency;
      $('#eqUndo').click();
      return [a,b,c,!!reference,Math.abs(added-632)<10,frequency===state.eqPoints[0].frequency];
    })()`);
    assert.deepEqual(eqEdits,[3,5,3,true,true,true]);
    await evaluate("$('#eqCopy').click();$('#confirmGo').click()");
    await hold(120);
    assert.deepEqual(await evaluate("[state.eqChannel,state.eqPoints.length]"),['Mic',3]);
    await evaluate("$('#eqUndo').click();$('[data-eq-tab=Music]').click()");
    await view('voice',1100,700);
    await evaluate("$('[data-voice-preset=podcast]').click();$('#vEditEq').click()");
    assert.equal(await evaluate("state.eqChannel"),"Mic");
    await evaluate("$('[data-eq-tab=Music]').click()");
    assert.equal(await evaluate("$('#eqPlot .eq-point').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'})); state.eqPoints[0].gain"),-1.5);
    await view('settings');
    assert.deepEqual(await evaluate(`(async()=>{
      const ids=state.devices.map(d=>d.id);
      window.rejectScan=true;
      const p=refreshDevices(),q=refreshDevices();
      await Promise.all([p,q]);
      const retained=state.devices.map(d=>d.id);
      window.rejectScan=false;await refreshDevices();
      return [p===q,ids.join()===retained.join(),scanFailed];
    })()`),[true,true,false]);
    assert.deepEqual(await evaluate(`(async()=>{
      const url=$('#releaseUrl');
      url.value='https://example.org/latest.json';url.oninput();
      await $('#releaseCheck').onclick();
      const offered=!$('#releaseInstall').hidden;
      const ask=$('#releaseInstall').onclick();$('#studioConfirm').close('cancel');await ask;
      const cancelled=window.installAttempts===0;
      const ok=$('#releaseInstall').onclick();$('#confirmGo').click();await ok;
      const bad=$('.release-status').dataset.state;
      url.value='';url.oninput();await $('#releaseLocal').onclick();
      return [offered,cancelled,window.installAttempts,bad,$('#releaseInstall').hidden,$('#releaseCheck').disabled];
    })()`),[true,true,1,'error',true,true]);
    assert.deepEqual(await evaluate(`(async()=>{
      const src=$('#releaseSource');
      src.value='github';src.onchange();
      await $('#releaseCheck').onclick();
      const offered=!$('#releaseInstall').hidden && $('#releaseUrl').hidden;
      $('#releaseAuto').checked=true;$('#releaseAuto').onchange();
      const saved=JSON.parse(localStorage.getItem('studio-release-source-v1'));
      src.value='https';src.onchange();
      return [window.lastSource,offered,saved.source,saved.auto,$('#releaseAuto').checked,$('#releaseInstall').hidden];
    })()`),['github',true,'github',true,false,true]);
    await view('devices');
    for (const tab of ['studio','mixer','eq','devices','settings']) await view(tab,1100,700);
    await view('studio',2560,1440);
    const isolation=await evaluate(`(async()=>{
      chooseDevice('arm');
      $('#order').value='BGR';$('#gainG').value=73;readCalibration();
      $('#brightness').value=41;$('#speed').value=50;remember();
      $('#profileName').value='Test';$('#saveProfile').click();
      chooseDevice('mic');
      $('#brightness').value=92;
      const micOrder=$('#order').value;
      chooseDevice('arm');
      const arm=[$('#brightness').value,$('#order').value,$('#gainG').value];
      chooseDevice('mic');
      const mic=$('#brightness').value;
      $('#loadProfile').click();
      const profile=$('#brightness').value;
      state.selectedDevices=['arm','mic'];
      state.syncDevices=true; $('#syncLayout').value='span';
      await applyScene();
      const results=window.sent.map(r=>[r.device_id,r.render.segment,r.render.order,r.effect.frames.length===r.render.durations.length]);
      chooseDevice('mic');
      return {arm,mic,micOrder,profile,results};
    })()`);
    assert.deepEqual(isolation,{arm:['41','BGR','73'],mic:'92',micOrder:'RGB',profile:'41',results:[['arm',[0,2],'BGR',true],['mic',[1,2],'RGB',true]]});
    await evaluate("$('#language').value='ru';$('#language').onchange()");
    await evaluate(`chooseDevice('mic');selectView('profiles');
      $('#setName').value='Стрим';$('#captureSet').requestSubmit();
      $('[data-voice-preset=quiet]').click();
      $('#monitorVolume').value='3';$('[data-eq-preset=flat]').click();
      $('#brightness').value=26;$('#setName').value='Вечер';$('#captureSet').requestSubmit();
      window.audioCommands=[];
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'1',ctrlKey:true,bubbles:true}));`);
    assert.equal(await evaluate('VoiceStudio.settings().lowcut'),90);
    assert.deepEqual(await evaluate("[$('#monitorVolume').value,state.eqPoints[0].gain,$('#setTitle').textContent,window.audioCommands.length,window.sent.length]"),['46',-1.5,'Стрим',0,2]);
    assert.deepEqual(await evaluate("$('#setUndo').click();[$('#monitorVolume').value,state.eqPoints[0].gain]"),['3',0]);
    assert.equal(await evaluate('VoiceStudio.settings().lowcut'),95);
    await view('profiles',1100,700);
    await view('profiles',1440,900);
    await evaluate("$('#setLightCheck').checked=false;$('#setMixerCheck').click();$('#setEqCheck').click();$('#setSend').click();");
    assert.ok(await evaluate("$('#studioConfirm').open"));
    await evaluate("$('#studioConfirm').close('cancel')");
    await new Promise(r=>setTimeout(r,80));
    assert.deepEqual(await evaluate('window.audioCommands'),[]);
    await evaluate("$('#setSend').click();$('#confirmGo').click()");
    await new Promise(r=>setTimeout(r,200));
    assert.deepEqual(await evaluate("window.audioCommands.map(c=>[c.device_id,c.command || c.channel])"),['inputVolumn','outputVolumn','mixVolumn','Music','Mic'].map(c=>['mic',c]));
    assert.equal(await evaluate('window.sent.length'),2);
    assert.ok(await evaluate("chooseDevice('arm');$('#setMixerCheck').disabled && $('#setEqCheck').disabled"));
    await evaluate("chooseDevice('mic')");
    await evaluate("selectView('studio');$('#openFrames').click();$('#frameIndex').value=3;$('#frameIndex').onchange({target:$('#frameIndex')});");
    assert.equal(await evaluate("state.editorFrameIndex"),2);
    await evaluate("$('#brushTool').value='line';$('#brushColor').value='#ff0000';$('#brushSize').value='1';$('#frameEditorCanvas').scrollIntoView({block:'center',behavior:'instant'})");
    const pos=await evaluate("(()=>{const r=$('#frameEditorCanvas').getBoundingClientRect();return [r.x+r.width/42,r.y+r.height/12,r.right-r.width/42]})()");
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x:pos[0],y:pos[1],button:'left',clickCount:1});
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:pos[2],y:pos[1],button:'left',buttons:1});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:pos[2],y:pos[1],button:'left',clickCount:1});
    assert.deepEqual(await evaluate("[state.activeScene.kind,state.editorFrameIndex,state.activeScene.frames[2].slice(0,21).every(p=>rgbHex(p)==='#ff0000')]"),['Custom',2,true]);
    assert.deepEqual(await evaluate(`(()=>{
      const i=state.editorFrameIndex;
      $('#addFrame').click();
      const blank=state.activeScene.frames[i+1].every(c=>rgbHex(c)==='#000000');
      $('#prevFrame').click();
      $('#betweenCount').value=3;$('#between').click();
      const color=state.activeScene.frames[i+2][0];
      $('#undoFrame').click();const undo=state.activeScene.frames[i+1][0];
      $('#redoFrame').click();const redo=state.activeScene.frames[i+2][0];
      $('#frameDuration').value=320;$('#frameDuration').dispatchEvent(new Event('change'));
      $('#moveLater').click();
      return [blank,color,undo,redo,state.activeScene.frameDurations[i+2]];
    })()`),[true,[128,0,0],[0,0,0],[128,0,0],320]);
    await evaluate("$('#openFrames').click()");
    await shot(1440,900,'frames');
    await shot(1100,700,'frames-small');
    await evaluate("$('#backToStage').click();$('[data-inspect=patterns]').click();$('[data-pattern=aurora]').click()");
    await new Promise(r=>setTimeout(r,200));
    assert.equal(await evaluate("getTransformedFrames().length>0"),true);
    assert.deepEqual(await evaluate(`(()=>{
      $('#density').value='67';$('#density').oninput({target:$('#density')});remember();
      const effect=buildEffect(),options=optionsFor(selectedDevice(),activeDevices());
      selectView('home');
      const name=$('#homeSceneName').textContent;
      selectView('studio');
      return [effect.frames.length,options.pattern.mode,options.pattern.density,name];
    })()`),[1,'aurora',67,'Аврора']);
    await evaluate("$('#bakePattern').click()");
    assert.deepEqual(await evaluate("[state.activeScene.kind,state.activeScene.frames.length,state.animationMode]"),['Custom',180,'ambient']);
    await evaluate("$('#renameEffect').click();$('#confirmName').value='Pulse 04';$('#confirmGo').click()");
    await new Promise(r=>setTimeout(r,140));
    assert.deepEqual(await evaluate(`(()=>{
      const previous=$('#frameTimeline .selected canvas');
      $('#nextFrame').click();
      const same=$('#frameTimeline canvas')===previous;
      $('#frameIndex').value=176;$('#frameIndex').dispatchEvent(new Event('change'));
      const late=$('#frameTimeline .selected').dataset.frame;
      $('#frameIndex').value=2;$('#frameIndex').dispatchEvent(new Event('change'));
      return [state.activeScene.name,same,late,$('#frameTimeline .selected').dataset.frame];
    })()`),['Pulse 04',true,'175','1']);
    await evaluate("$('#backToStage').click(); $('#saveFrameEdit').click()");
    await view('diagnostics',1440,900);
    await view('studio',1100,700);
    await view('mixer',1100,700);
    await evaluate("window.audioCommands=[];$('#mixCenter').click()");
    await hold(120);
    assert.deepEqual(await evaluate("audioCommands.map(r=>[r.command,r.value])"),[['mixVolumn',50]]);
    await evaluate("$('[data-mix-view=apps]').click();audioDesk.output.volume=48;audioDesk.input.muted=false;audioDesk.input.volume=72;audioDesk.apps[0].muted=false;audioDesk.apps[0].volume=62;audioDesk.apps.push({id:'4',name:'System sounds',pid:0,volume:20,active:false,muted:false,peak:0});$('#mixRefresh').click()");
    await evaluate("selectView('mixer')");
    await shot(1440,900,'mixer-apps-ru');
    await shot(1100,700,'mixer-apps-small');
    assert.equal(await evaluate("$('#mix-output').value"),'');
    await evaluate("$('#mix-output').value='phones';$('#mix-output').dispatchEvent(new Event('change'));window.unplugged=false;");
    await view('devices',1100,700);
    await view('settings',1100,700);
    await view('voice',1440,900);
    await view('voice',1100,700);
    await view('eq',1100,700);
    assert.equal(await evaluate("document.documentElement.lang"),'ru');
    await evaluate("$('#language').value='en';$('#language').onchange()");
    const themes=await evaluate(`[...document.querySelectorAll('.theme-option')].map(button=>{
      button.click();
      return getComputedStyle(document.documentElement).getPropertyValue('--accent');
    })`);
    assert.equal(new Set(themes).size, themes.length);
    await evaluate("applyTheme('graphite')");
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'k',code:'KeyK',modifiers:2});
    assert.equal(await evaluate("document.activeElement.id"), "sceneQuery");
    await evaluate("$('#sceneQuery').value='Fireworks';$('#sceneFinder').requestSubmit()");
    assert.equal(await evaluate("$('.scene-card strong').textContent"),"Fireworks");
    assert.equal(await evaluate("document.activeElement.id"),"librarySearch");
    await evaluate("$('.scene-card').click();selectView('home')");
    assert.equal(await evaluate("$('#homeSceneName').textContent"),"Fireworks");
    await evaluate("state.devices=[];state.selected='';renderDevices()");
    assert.equal(await evaluate("$('#homeDeviceName').textContent"),"No device");
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('[data-view=eq]').click(); document.querySelector('[data-eq-preset=voice]').click()");
    await new Promise(done=>setTimeout(done,350));
    const prior=await evaluate("document.querySelector('#eqCurvePath').getAttribute('d')");
    const coords=await evaluate("(() => {const a=document.querySelector('#eqPlot .eq-point').getBoundingClientRect();return [a.x+a.width/2,a.y+a.height/2]})()");
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x:coords[0],y:coords[1],button:'left',clickCount:1});
    const moves=[];
    for(const delta of [14,39,65]) {
      await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:coords[0]+delta,y:coords[1]-delta/3,button:'left',buttons:1});
      moves.push(await evaluate("Number(document.querySelector('[data-eq=frequency]').value)"));
    }
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:coords[0]+65,y:coords[1]-65/3,button:'left',clickCount:1});
    assert.ok(moves[0]>120 && moves[0]<moves[1] && moves[1]<moves[2], moves.join(','));
    assert.notEqual(await evaluate("document.querySelector('#eqCurvePath').getAttribute('d')"),prior);
    const gif=await evaluate(`(async () => {
      const hex='47494638396101000100800000ff00000000ff21f90400050000002c000000000100010000020244010021f904000f0000002c00000000010001000002024c01003b';
      const bytes=Uint8Array.from(hex.match(/../g),byte=>parseInt(byte,16));
      await importMedia(new File([bytes],'sample.gif',{type:'image/gif'}));
      return {durations:state.activeScene.frameDurations, frames:state.activeScene.frames.map(frame=>frame[0]), status:document.querySelector('#connectionText').textContent};
    })()`);
    assert.deepEqual(gif.durations,[50,150],gif.status);
    assert.deepEqual(gif.frames,[[255,0,0],[0,0,255]]);
    assert.equal(await evaluate("selectView('home'); !$('#homePoster').hidden && $('#homePoster').src.startsWith('data:image/jpeg')"), true);
    assert.equal(await evaluate("ensureEditableScene(); currentSourceScene().kind"), 'Custom');
    const video=await evaluate(`(async () => {
      const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
      const ctx=canvas.getContext('2d');const stream=canvas.captureStream(25);
      if (!MediaRecorder.isTypeSupported('video/mp4')) return {unsupported:true};
      const recorder=new MediaRecorder(stream,{mimeType:'video/mp4'});
      const blob=new Promise(resolve=>recorder.ondataavailable=event=>resolve(event.data));
      recorder.start();let count=0;
      await new Promise(resolve=>{const timer=setInterval(()=>{ctx.fillStyle=count++<6?'red':'blue';ctx.fillRect(0,0,32,32);if(count===113){clearInterval(timer);resolve();}},40);});
      recorder.stop();const data=await blob;stream.getTracks().forEach(track=>track.stop());
      await importMedia(new File([data],'clip.mp4',{type:'video/mp4'}));
      return {kind:state.activeScene.kind, count:state.activeScene.frames.length, status:document.querySelector('#connectionText').textContent};
    })()`);
    if (!video.unsupported) { assert.equal(video.kind,'MP4',video.status); assert.ok(video.count>60); }
    await view('media',1100,700);
    assert.deepEqual(await evaluate(`(async()=>{
      const count=state.media.length;
      $('#clipSearch').value='sample';$('#clipSearch').oninput();
      const found=$('#clipGrid').childElementCount;
      await $('#clipStar').onclick();
      $('#clipType').value='fav';$('#clipType').onchange();
      const favs=$('#clipGrid').childElementCount;
      $('#clipType').value='';$('#clipType').onchange();
      await $('#clipStar').onclick();
      $('#clipStart').value=2;$('#clipStart').dispatchEvent(new Event('input'));
      await $('#clipTrim').onclick();
      const durations=state.media[0].frameDurations;
      const rename=$('#clipRename').onclick();$('#confirmName').value='Test trim';$('#confirmGo').click();await rename;
      const name=$('#clipTitle').textContent;
      localStorage.setItem('fifine-schedule-scene',state.media[0].id);
      await $('#clipDelete').onclick();
      const protectedClip=state.media.length===count+1;
      localStorage.removeItem('fifine-schedule-scene');
      const remove=$('#clipDelete').onclick();$('#confirmGo').click();await remove;
      selectView('studio');
      return [found,favs,durations,name,protectedClip,state.media.length===count];
    })()`),[1,1,[150],'Test trim',true,true]);
    await evaluate("chooseDevice('mic');$('#brightness').value=83;remember();");
    await view('sound',1100,700);
    assert.equal(await evaluate("padCalls.filter(([k,n])=>k==='sound_load'&&n>1).length"),8);
    await evaluate("$('#sbTitle').value='Short intro';$('#sbTitle').dispatchEvent(new Event('change'));$('#sbLoop').click();$('.sb-trigger').click()");
    assert.deepEqual(await evaluate("padCalls.filter(([k])=>k==='sound_play').map(([,p])=>[p.spec.slot,p.spec.title,p.spec.repeat])"),[[0,'Short intro',true]]);
    await evaluate("$('#sbStop').click();$('#sbShortcut').click()");
    assert.deepEqual(await evaluate("[$('#autoAction').value,$('#autoPad').value,padCalls.at(-1)[0]]"),['sound','0','sound_stop']);
    await new Promise(done=>setTimeout(done,150));
    await call('Page.reload',{ignoreCache:true});
    await new Promise(done=>setTimeout(done,500));
    for(let i=0;i<80;i++){
      if(await evaluate("!!document.querySelector('#eqPlot .eq-point')")) break;
      await new Promise(done=>setTimeout(done,100));
    }
    await view('sound',1100,700);
    assert.deepEqual(await evaluate("[$('#sbTitle').value,$('#sbLoop').checked]"),['Short intro',true]);
    await view('mixer',1100,700);
    assert.deepEqual(await evaluate("[$('#mix-output').value,$('#win-output input').value,mixWrites.length]"),['phones','12',0]);
    const restored=await evaluate(`(()=>{
      const mic=[state.selected,$('#brightness').value,$('#order').value];
      chooseDevice('arm');
      return {mic,arm:[$('#brightness').value,$('#order').value],media:state.media.map(s=>s.name),profile:$('#profileList').selectedOptions[0]?.text};
    })()`);
    assert.deepEqual(restored,{mic:['mic','83','RGB'],arm:['41','BGR'],media:video.unsupported?['sample.gif']:['clip.mp4','sample.gif'],profile:'Test'});
    assert.ok(await evaluate("state.scenes.some(s=>s.kind==='Custom' && s.name==='Pulse 04' && s.frames.length===180)"));
    assert.equal(await evaluate("StudioProfiles.library().studio.length"),2);
    await evaluate(`window.copyJson=JSON.stringify(StudioProfiles.library());
      window.pendingMerge=StudioProfiles.merge(new File([copyJson],'backup.json'));void 0;`);
    await new Promise(r=>setTimeout(r,200));
    assert.ok(await evaluate("$('#studioConfirm').open"));
    await evaluate("$('#confirmGo').click();window.pendingMerge");
    assert.deepEqual(await evaluate("[StudioProfiles.library().studio.length, state.media.length, profiles.length, new Set(state.media.map(s=>s.id)).size]"),[4,video.unsupported?2:4,2,video.unsupported?2:4]);
    await evaluate("StudioProfiles.merge(new File(['{}'],'broken.json'))");
    assert.equal(await evaluate("StudioProfiles.library().studio.length"),4);
    assert.deepEqual(exceptions,[]);
    // Rules must bind to a stable profile ID and the checked hardware, not the current selection.
    await evaluate(`chooseDevice('mic');selectView('profiles');
      $('#setPin').click();window.pinned=StudioProfiles.selected().uid;
      $('#setRule').click();$('#autoName').value='Вечерний свет';
      $('#autoKind').value='time';$('#autoTime').value='20:35';
      $('#autoForm').onchange();$('#autoForm').requestSubmit()`);
    assert.ok(await evaluate("$('#studioConfirm').open"));
    await evaluate("$('#confirmGo').click()");
    await new Promise(resolve=>setTimeout(resolve,130));
    assert.equal(await evaluate("document.querySelectorAll('#autoRules button').length"),1);
    await evaluate(`$('#profileTab').click();$('#setDown').click();$('#setRename').click();
      $('#confirmName').value='Desk';$('#confirmGo').click();`);
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(await evaluate("StudioProfiles.entries()[1].uid"),await evaluate("window.pinned"));
    assert.ok(await evaluate("!StudioProfiles.library().studio.some(p=>p.pinned||p.uid)"));
    await evaluate(`chooseDevice('arm');window.sent=[];window.audioCommands=[];$('#rulesTab').click();
      window.before=JSON.stringify(snapshot());window.runs=()=>Automation.tick(new Date(2027,0,4,20,35));
      $('#autoPause').onclick()`);
    await evaluate("runs()");
    assert.equal(await evaluate("window.sent.length"),0);
    await evaluate("$('#autoPause').onclick()");await evaluate("runs()");await evaluate("runs()");
    assert.deepEqual(await evaluate("[sent.map(s=>s.device_id),audioCommands.length,window.before===JSON.stringify(snapshot())]"),[['mic'],0,true]);
    await shot(1100,700,'rules-small');
    await shot(1440,900,'rules');
    await evaluate("Automation.dispatch('quick:'+pinned)");
    assert.equal(await evaluate("$('#setTitle').textContent"),'Desk');
    await evaluate("$('#setCopy').click();$('#confirmGo').click()");
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.ok(await evaluate("StudioProfiles.entries().length===5&&!StudioProfiles.selected().pinned&&StudioProfiles.selected().uid!==pinned"));
    // Exercise native trigger dispatch with mocked HID targets. No real app is observed.
    await evaluate(`$('#rulesTab').click();$('#autoRules button').click();
      $('#autoKind').value='app';$('#autoExe').value='sample.exe';$('#autoForm').onchange();
      $('#autoForm').requestSubmit();$('#confirmGo').click()`);
    await new Promise(resolve=>setTimeout(resolve,80));
    await evaluate("window.sent=[];window.ruleId=JSON.parse(localStorage.getItem('studio-rules-v1')).rules[0].id;Automation.dispatch('app:'+ruleId)");
    assert.deepEqual(await evaluate('sent.map(r=>r.device_id)'),['mic']);
    await evaluate(`$('#autoKind').value='connect';$('#autoForm').onchange();$('#autoForm').requestSubmit();$('#confirmGo').click()`);
    await new Promise(resolve=>setTimeout(resolve,80));
    await evaluate(`state.devices[1].status='preview';Automation.devicesChanged();
      state.devices[1].status='connected';Automation.devicesChanged();Automation.devicesChanged();
      Automation.tick(new Date(2027,0,4,8,2))`);
    assert.deepEqual(await evaluate('sent.map(r=>r.device_id)'),['mic','mic']);
    await evaluate("$('#profileTab').click();$('#setList button:nth-child(2)').click();$('#setDelete').click();$('#confirmGo').click()");
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(await evaluate("JSON.parse(localStorage.getItem('studio-rules-v1')).rules[0].enabled"),false);
    await evaluate("selectView('sound');$('#sbShortcut').click();$('#autoMods').value='Ctrl+Shift';$('#autoKey').value='F10';$('#autoForm').onchange();$('#autoForm').requestSubmit()");
    await new Promise(resolve=>setTimeout(resolve,150));
    assert.deepEqual(await evaluate(`(async()=>{
      const r=JSON.parse(localStorage.getItem('studio-rules-v1')).rules.at(-1);
      const old=sent.length;padCalls.length=0;
      await Automation.dispatch('key:'+r.id);
      return [r.action,r.profile,r.targets.length,padCalls.find(([cmd])=>cmd==='sound_play')?.[1].spec.title,sent.length-old];
    })()`),['sound',null,0,'Short intro',0]);
    await evaluate("state.devices.forEach(d=>d.id='hid-'+d.id);window.liveDevices=state.devices;state.selectedDevices=state.devices.map(d=>d.id);state.selected=state.devices[0].id;window.sent=[];selectView('live');$('[data-arrange=cols]').click();$('#lsStart').onclick()");
    await shot(1100,700,'live-small');
    const map=await evaluate("(()=>{const r=$('#lsMap').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()");
    const moveZone=async(type,fraction)=>call('Input.dispatchMouseEvent',{type,x:map[0]+fraction*map[2],y:map[1]+map[3]*.5,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
    await moveZone('mousePressed',.2);
    await moveZone('mouseMoved',.35);
    await moveZone('mouseReleased',.35);
    assert.equal(await evaluate("LiveSync.zone(state.devices[0]).x"),15);
    await evaluate("$('[data-arrange=cols]').click()");
    await evaluate("$('#lsSend').onclick()");
    assert.deepEqual(await evaluate("sent.map(r=>[r.device_id,r.render.zone.x,r.render.zone.w,r.render.live])"),[['hid-arm',0,50,74],['hid-mic',50,50,74]]);
    assert.ok(await evaluate("sent[0].start_at_ms===sent[1].start_at_ms"));
    await evaluate("selectView('studio');$('#syncLayout').value='map';state.syncDevices=true");
    assert.equal(await evaluate("optionsFor(state.devices[1],state.devices).zone.x"),50);
    assert.ok(await evaluate("window.running"));
    await evaluate("selectView('live');$('#lsStart').onclick()");
    assert.ok(await evaluate("!window.running"));
    assert.deepEqual(exceptions,[]);
    console.log(JSON.stringify({eqDragFrequencies:moves,gif,video}));
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({id:900000,method:'Browser.close'}));
      await new Promise(resolve=>setTimeout(resolve,700));
    }
    socket?.close();
    browser.kill();
    server.close();
    if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('fifine-edge-')) {
      await fs.promises.rm(profile, {recursive:true,force:true,maxRetries:5}).catch(error=>console.warn(error.message));
    }
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
