const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function check(tray){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'fifine-native-'));
 const p=require('node:child_process').spawn(path.resolve(process.env.STUDIO_EXE || "target/release/fifine-studio.exe"),tray?['--tray']:[],{windowsHide:true,stdio:'ignore',env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:folder,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port=0"}});
 let socket;
 const timeout=setTimeout(()=>{socket?.close();p.kill();process.exitCode=1;console.error('timeout')},50000);
 try{
  let page;
  for(let i=0;i<80;i++){
   await wait(125);
   const name=fs.readdirSync(folder,{recursive:true}).find(n=>n.endsWith('DevToolsActivePort'));
   if(!name)continue;
   const port=Number(fs.readFileSync(path.join(folder,name),'utf8').split(/\s/)[0]);
   if(!port)continue;
   const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
   page=pages.find(pg=>pg.type==='page' && pg.url.startsWith('http://tauri.localhost') || pg.url.startsWith('https://tauri.localhost'));
   if(page)break;
  }
  assert.ok(page,'Webview unavailable');
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  await wait(1100);
  const evaluate=expression=>new Promise((resolve,reject)=>{
    socket.onmessage=({data})=>{const msg=JSON.parse(data);if(msg.id===1){const err=msg.result.exceptionDetails; if(err)reject(new Error(err.exception?.description??err.text));else resolve(msg.result.result.value);}};
    socket.send(JSON.stringify({id:1,method:"Runtime.evaluate",params:{expression,awaitPromise:true,returnByValue:true}}));
  });
  for(let i=0;i<60;i++){
    if(await evaluate("!!document.querySelector('#eqPlot .eq-point')"))break;
    if(i===59)console.log(await evaluate("[document.readyState,typeof state,typeof LightStudio,document.querySelector('#connectionText')?.textContent,document.querySelectorAll('.device-chip').length]"));
    await wait(100);
  }
  const result=await evaluate(`(async()=>{const t=window.__TAURI__;const invoke=t.core.invoke;return {visible:await t.window.getCurrentWindow().isVisible(),boot:!!document.querySelector('#eqPlot .eq-point'), startup:await invoke('startup',{enabled:null}),audio:Object.keys(await invoke('audio_levels')),sessions:(await invoke('playback_metrics')).length}})()`);
  console.log({tray,...result});assert.equal(result.visible,!tray);assert.equal(result.sessions,0); assert.ok(result.boot);
  assert.equal(await evaluate("window.__TAURI__.app.getVersion()"),"1.0.0");
  assert.equal(await evaluate(`(()=>{
    document.querySelector('[data-view=profiles]').click();
    document.querySelector('#setName').value='Isolated';
    document.querySelector('#captureSet').requestSubmit();
    document.querySelector('#setLoad').click();
    return document.querySelector('#setTitle').textContent;
  })()`),'Isolated');
  assert.equal(await evaluate("window.__TAURI__.core.invoke('playback_metrics').then(rows=>rows.length)"),0);
  if(tray){
    const duplicate=require('node:child_process').spawnSync(path.resolve(process.env.STUDIO_EXE||'target/release/fifine-studio.exe'),[],{
      timeout:5000,windowsHide:true,env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:folder}
    });
    assert.equal(duplicate.status,0);
    await wait(350);
    assert.equal(await evaluate("window.__TAURI__.window.getCurrentWindow().isVisible()"),true);
    await evaluate("window.__TAURI__.window.getCurrentWindow().close()");
    await wait(300);
    for(const paused of [true,false]){
      await evaluate("window.__TAURI__.event.emit('studio-action','pause-auto')");
      await wait(170);
      assert.deepEqual(await evaluate("window.__TAURI__.window.getCurrentWindow().isVisible().then(v=>[v,Automation.paused()])"),[false,paused]);
    }
  }

  await evaluate(`$('#language').value='ru';$('#language').onchange();selectView('studio');$('[data-inspect=patterns]').click();`);
  for (const mode of ['comet','gradient','scanner','ripple','vortex','twinkle','fireworks','aurora']) {
    await evaluate("$('[data-pattern="+mode+"]').click()");
    let actual;
    for(let i=0;i<50;i++){
      actual=await evaluate(`(()=>{
        const data=LightStudio.preview();
        if(!data)return null;
        const f=data.frames, options=optionsFor(selectedDevice(),activeDevices());
        return [options.pattern.mode,f.length,f[0].length,JSON.stringify(f[0])!==JSON.stringify(f[47]),buildEffect().frames.length];
      })()`);
      if(actual)break;
      await wait(55);
    }
    assert.deepEqual(actual,[mode,180,126,true,1]);
  }
  await wait(180);
  assert.equal(await evaluate("document.querySelectorAll('.motion-tile canvas').length"),8);
  assert.equal(await evaluate("selectView('home');$('#homeSceneName').textContent"),'Аврора');
  await evaluate("selectView('studio')");
  const shot=async(name)=>{
      const result=await new Promise((resolve,reject)=>{
        socket.onmessage=({data})=>{const msg=JSON.parse(data);if(msg.id===2)msg.error?reject(new Error(msg.error.message)):resolve(msg.result.data)};
        socket.send(JSON.stringify({id:2,method:'Page.captureScreenshot',params:{format:'png'}}));
      });
      fs.writeFileSync(path.join(process.env.STUDIO_SHOTS,name+'.png'),Buffer.from(result,'base64'));
    };
  if(!tray){
    await evaluate("selectView('settings');$('#releasePanel').scrollIntoView({block:'center'})");
    await wait(350);
    assert.deepEqual(await evaluate("[$('#installedVersion').textContent,$('#releaseCheck').disabled,$('#releaseAuto').checked,$('#releaseInstall').hidden,$('#releasePanel h2').textContent]"),['1.0.0',true,false,true,'Обновления']);
    assert.equal(await evaluate("invoke('installed_build')"),process.env.STUDIO_INSTALLED==='1');
    assert.equal(await evaluate("$('#releaseEdition').textContent"),process.env.STUDIO_INSTALLED==='1'?'Установленная':'Переносимая');
    if(process.env.STUDIO_SHOTS)await shot('native-updates');
    assert.equal(await evaluate("invoke('check_release',{address:'http://example.org/latest.json'}).catch(e=>String(e))"),'url');
    assert.equal(await evaluate("invoke('install_release',{version:'9.0.0'}).catch(e=>String(e))"),'stale');
    await evaluate("$('#language').value='en';$('#language').dispatchEvent(new Event('change'))");
    assert.equal(await evaluate("$('#releasePanel h2').textContent"),'Software updates');
    await evaluate("$('#language').value='ru';$('#language').dispatchEvent(new Event('change'))");
    await evaluate("selectView('sound')");
    await wait(300);
    assert.equal(await evaluate("$('#sbNotice').textContent"),'');
    assert.equal(await evaluate("document.querySelectorAll('.sb-trigger').length"),12);
    if(process.env.STUDIO_SHOTS)await shot('native-sound');
    // Exercise the real render path with zeroes only. Never send a built-in tone.
    const silent=await evaluate(`(async()=>{
      const snapshot=await invoke('mixer_snapshot',{input:'',output:'',refresh:true});
      if(!snapshot.output)return 'no output';
      let moved=false,finished=false,error=null;
      const off=await window.__TAURI__.event.listen('sound-progress',({payload:p})=>{
        if(p.error)error=p.error;
        if(p.positions[11]>0)moved=true;
        if(moved&&p.positions[11]===null)finished=true;
      });
      const packet=new Uint8Array(1+19200*4);packet[0]=11;
      try{
        await invoke('sound_load',packet);
        await invoke('sound_play',{spec:{slot:11,title:'Silent test',start:0,end:19200,level:0,repeat:false}});
        for(let i=0;i<60&&!finished&&!error;i++)await new Promise(r=>setTimeout(r,50));
        return {moved,finished,error};
      }finally{
        off();
        await invoke('sound_stop',{slot:null});
        await invoke('sound_load',new Uint8Array([11]));
      }
    })()`);
    console.log({silent});
    if(silent!=='no output')assert.deepEqual(silent,{moved:true,finished:true,error:null});
    // Subscribe without turning on the UI playback handler. Use only our own listener.
    const ready=await evaluate(`(async()=>{
      window.deckReceived=[];
      window.offDeck=await window.__TAURI__.event.listen('sound-pad',e=>deckReceived.push(e.payload));
      return invoke('sound_deck',{enabled:true}).then(()=>true,e=>String(e));
    })()`);
    assert.equal(ready,true, String(ready));
    try{
      const exe=path.resolve(process.env.STUDIO_EXE || "target/release/fifine-studio.exe");
      for(const [arg,n] of [['--pad=12',12],['--stop-sounds',0]]){
        const {status}=require('node:child_process').spawnSync(exe,[arg],{timeout:5000,windowsHide:true});
        assert.equal(status,0);
        for(let i=0;i<30;i++){
          if(await evaluate("deckReceived.length>0"))break;
          await wait(50);
        }
        assert.equal(await evaluate("deckReceived.shift()"),n);
      }
    }finally{
      await evaluate("offDeck();invoke('sound_deck',{enabled:false})");
    }
    const original=await evaluate("[innerWidth,innerHeight]");
    assert.equal(await evaluate(`(async()=>{
      const pcm=Soundboard.factory(3).pcm;
      const data=new Uint8Array(44+pcm.byteLength),v=new DataView(data.buffer);
      const str=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
      str(0,'RIFF');v.setUint32(4,data.length-8,true);str(8,'WAVEfmt ');
      v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);
      v.setUint32(24,48000,true);v.setUint32(28,192000,true);
      v.setUint16(32,4,true);v.setUint16(34,16,true);str(36,'data');
      v.setUint32(40,pcm.byteLength,true);data.set(new Uint8Array(pcm),44);
      await Soundboard.loadFile(8,new File([data],'Test.wav',{type:'audio/wav'}));
      return $('#sbNotice').textContent||$('#sbTitle').value;
    })()`),'Test');
    await evaluate("$('#sbOut').value='12000'; $('#sbOut').dispatchEvent(new Event('change')); $('#sbLoop').click(); $('#sbMini').onclick()");
    await wait(350);
    if(process.env.STUDIO_SHOTS)await shot('native-mini');
    assert.deepEqual(await evaluate("[innerWidth,innerHeight,document.body.classList.contains('sb-mini'),$('#sbLoop').checked,$('#sbOut').value]"),[490,395,true,true,'12000']);
    await evaluate("$('#sbPin').onclick()");
    await wait(100);
    assert.equal(await evaluate("$('#sbPin').getAttribute('aria-pressed')"),'true');
    await evaluate("$('#sbFull').onclick()");
    await wait(350);
    assert.deepEqual(await evaluate("[innerWidth,innerHeight]"),original);
    await evaluate("$('#sbShowTools').click()");
    await wait(250);
    if(process.env.STUDIO_SHOTS)await shot('native-integrations');
    assert.deepEqual(await evaluate("[$('#sbTools').hidden,$('#sbObs').checked,$('#sbDeck').checked]"),[false,false,false]);
    await evaluate(`selectView('profiles');$('#setPin').click();$('#setRule').click();
      $('#autoName').value='Рабочее место';$('#autoAction').value='editor';
      $('#autoMods').value='Ctrl+Shift';$('#autoKey').value='F11';
      $('#autoForm').onchange();$('#autoForm').requestSubmit()`);
    await wait(400);
    assert.ok(await evaluate("StudioProfiles.selected().pinned && $('#autoRules button')?.textContent.includes('Ctrl+Shift+F11')"));
    await evaluate(`(async()=>{
      const r=JSON.parse(localStorage.getItem('studio-rules-v1')).rules[0];
      $('#brightness').value=0;
      await window.__TAURI__.event.emit('studio-action','key:'+r.id);
    })()`);
    await wait(300);
    assert.ok(await evaluate("$('#brightness').value===StudioProfiles.selected().draft.brightness && $('#automation').hidden"));
    await evaluate(`$('#rulesTab').click();$('#autoNew').click();
      $('#autoKind').value='time';$('#autoName').value='Вечерняя подсветка';
      $('#autoTime').value='20:30';$('#autoDays').children[5].click();$('#autoDays').children[6].click();
      $('#autoForm').onchange();`);
    await wait(270);
    if(process.env.STUDIO_SHOTS)await shot('native-automation');
    await evaluate("$('#profileTab').click()");
    await wait(160);
    if(process.env.STUDIO_SHOTS)await shot('native-profiles');
    await evaluate("$('#rulesTab').click();$('#autoRules button').click();$('#autoDelete').click();$('#confirmGo').click()");
    await wait(200);
    assert.equal(await evaluate("JSON.parse(localStorage.getItem('studio-rules-v1')).rules.length"),0);
    assert.deepEqual(await evaluate("invoke('playback_metrics')"),[]);
    await evaluate("selectView('mixer')");
    await wait(600);
    const mixer=await evaluate(`(async()=>{
      const snapshot=await invoke('mixer_snapshot',{input:'',output:'',refresh:true});
      const {inputs,outputs,input,output,apps}=snapshot;
      const data=[input,output,...(apps||[])].filter(Boolean);
      const ui=['input','output'].every(side=>{
        const el=$('#win-'+side+' input'),item=snapshot[side];
        return item ? !el.disabled && Number(el.value)===item.volume : el.disabled;
      });
      const other=outputs.find(d=>!d.default);
      let pinned=true;
      if(other){
        const alt=await invoke('mixer_snapshot',{input:'',output:other.id,refresh:true});
        pinned=!alt.output||alt.output.id===other.id;
      }
      const missing=await invoke('mixer_snapshot',{input:'test:missing',output:'test:missing',refresh:true});
      const isolated=!missing.input&&!missing.output&&!missing.apps;
      const invalid=await invoke('mixer_change',{request:{endpoint:'test:missing',session:null,action:{kind:'mute',value:true}}}).then(()=>false,e=>String(e).includes('Device disconnected'));
      return {devices:[inputs.length,outputs.length],sessions:apps?.length,ui,invalid,pinned,isolated,
        valid:data.every(s=>s.id && s.name && s.volume>=0 && s.volume<=100 && typeof s.muted==='boolean'),
        follow:[input,output].every((v,i)=>!v||[inputs,outputs][i].some(d=>d.default&&v.id===d.id))};
    })()`);
    console.log({mixer});
    // Read monitor metadata but never capture the desktop or start an audio stream.
    await evaluate("selectView('live');$('[data-arrange=cols]').click();$('#lsStart').onclick()");
    await wait(1250);
    const live=await evaluate(`(async()=>{
      const displays=await invoke('live_displays');
      const pixels=$('#lsCanvas').getContext('2d').getImageData(0,0,840,240).data;
      return {displays:displays.length,active:$('.rail-icon[data-view=live]').classList.contains('ls-active'),
        coloured:pixels.some((v,i)=>i%4===2&&v>95),fps:$('#lsMeta').textContent};
    })()`);
    console.log({live});assert.ok(live.active&&live.coloured);
    if(process.env.STUDIO_SHOTS)await shot('native-live');
    await evaluate("$('#lsBrightness').value='0';$('#lsBrightness').oninput()");
    await wait(440);
    assert.ok(await evaluate("!$('#lsCanvas').getContext('2d').getImageData(0,0,840,240).data.some((v,i)=>i%4===2&&v>95)"));
    await evaluate("$('#lsBrightness').value='80';$('#lsBrightness').oninput()");
    await evaluate("selectView('home')");
    await wait(170);
    assert.equal(await evaluate("$('.rail-icon[data-view=live]').classList.contains('ls-active')"),false);
    await evaluate("selectView('live');$('[data-feed=screen]').onclick()");
    assert.equal(await evaluate("$('#lsEndpoint').options.length"),live.displays);
    await evaluate("$('[data-feed=audio]').onclick()");
    assert.equal(await evaluate("$('#lsEndpoint').options.length"),mixer.devices[1]);
    await evaluate("$('[data-feed=demo]').click();$('#lsStart').onclick()");
    await wait(200);
    await evaluate("$('#lsStart').onclick()");
    assert.equal(await evaluate("$('.rail-icon[data-view=live]').classList.contains('ls-active')"),false);

    assert.ok(mixer.ui && mixer.pinned && mixer.isolated && mixer.invalid && mixer.valid && mixer.follow);
    // The global editor action intentionally recalled a saved preset. Select the motion to bake.
    await evaluate("selectView('studio');$('[data-pattern=aurora]').click()");
    await wait(250);
  }
  if(!tray && process.env.STUDIO_SHOTS){
    await shot('native-effects');
    await evaluate("$('#bakePattern').click()");
    await wait(350);
    await shot('native-editor');
    assert.deepEqual(await evaluate("[state.activeScene.kind,state.activeScene.frames.length]"),['Custom',180]);
  }
  if(!tray){
    // Exercise the same native worker with a generated input. No microphone,
    // rendering endpoint, file picker or real device is activated by this test.
    await evaluate("selectView('voice')");
    await wait(400);
    assert.deepEqual(await evaluate("[$('#voiceInput').value,$('#voiceOutput').value,$('#voiceRecord').disabled]"),['demo','',true]);
    await evaluate("$('#vEditEq').click();$('[data-eq-preset=voice]').click();selectView('voice');$('[data-voice-preset=podcast]').click()");
    assert.deepEqual(await evaluate("[$('#v-lowcut-value').textContent,$('#v-gain-value').textContent,$('#v-attack-value').textContent]"),['90 Hz','4 dB','8 ms']);
    await evaluate("$('#voiceStart').onclick()");
    await wait(270);
    assert.equal(await evaluate("$('#voiceRecord').disabled"),false);
    await evaluate("$('#voiceRecord').onclick()");
    await wait(950);
    await evaluate("$('#voiceRecord').onclick()");
    await wait(170);
    const voice=await evaluate(`(async()=>{
      const config=VoiceStudio.settings();
      const {eqOn,...params}=config;
      const take=bypass=>invoke('voice_sample',{settings:{...params,bands:state.eqByChannel.Mic,bypass},save:false});
      const a=new Uint8Array(await take(true)),b=new Uint8Array(await take(false));
      const meter=await invoke('voice_meter');
      return {duration:meter.seconds,bytes:a.length,pcm:new DataView(a.buffer).getUint32(24,true),
        different:a.some((v,i)=>v!==b[i]),sameSize:a.length===b.length,monitor:meter.monitor,active:meter.active};
    })()`);
    console.log({voice});
    assert.ok(voice.different && voice.sameSize && voice.active && !voice.monitor && voice.pcm===48000 && voice.duration>.5 && voice.bytes>48044);
    await wait(process.env.STUDIO_SHOTS?4170:300);
    if(process.env.STUDIO_SHOTS)await shot('native-voice');
    await evaluate("$('#vEditEq').click();$('#eqCapture').click();$('[data-eq-preset=radio]').click()");
    await wait(280);
    assert.equal(await evaluate("state.eqChannel"),'Mic');
    if(process.env.STUDIO_SHOTS)await shot('native-eq');
    await evaluate("selectView('home')");
    await wait(160);
    assert.equal(await evaluate("invoke('voice_meter').then(m=>m.active)"),false);
    await evaluate("selectView('voice');$('#vClear').onclick()");
    assert.equal(await evaluate("invoke('voice_meter').then(m=>m.seconds)"),0);
    assert.ok(await evaluate("invoke('voice_sample',{settings:{...VoiceStudio.settings(),bypass:false,bands:[]},save:false}).then(()=>false,e=>String(e).includes('No finished'))"));
    await evaluate("selectView('studio')");
  }
  if(!tray){
    const clip=await evaluate(`(async()=>{
      const hex="47494638396101000100800000ff00000000ff21f90400050000002c000000000100010000020244010021f904000f0000002c00000000010001000002024c01003b";
      const file=new File([Uint8Array.from(hex.match(/../g),v=>parseInt(v,16))],"Pulse.gif");
      const data=new Blob([Uint8Array.from(atob('${fs.readFileSync(path.join(__dirname,'spectrum.mp4')).toString('base64')}'),c=>c.charCodeAt(0))]);
      selectView('media');
      await importMedia([file,new File([data],"Aurora.mp4")]);
      const [v,g]=state.media;
      return {msg:$('#clipStatus').textContent,gif:g?.frameDurations,engines:state.media.map(s=>s.engine),
        count:v?.frames.length,t:v?.frameDurations.reduce((a,b)=>a+b,0),
        top:v?.frames[0][0],bottom:v?.frames[0][125],last:v?.frames.at(-1)[0]};
    })()`);
    console.log(clip);
    assert.deepEqual(clip.engines,['native','native'],clip.msg);
    assert.deepEqual(clip.gif,[50,150]);
    assert.ok(clip.count>15 && clip.t>800 && clip.t<5000);
    assert.ok(clip.top[0]>185 && clip.bottom[1]>185 && clip.last[2]>185);
    await evaluate("$('#clipStart').value=3;$('#clipStart').dispatchEvent(new Event('input'));$('#clipEnd').value=14;$('#clipEnd').dispatchEvent(new Event('input'));");
    await wait(340);
    if(process.env.STUDIO_SHOTS)await shot('native-media');
    assert.deepEqual(await evaluate(`(async()=>{
      await $('#clipTrim').onclick();
      const saved=await mediaStore();
      $('#clipOpen').click();
      const s=currentSourceScene();
      return [saved.length,saved[0].records.length,s.frames.length,state.animationMode,state.source,s.frameDurations[0]===state.media[1].frameDurations[2]];
    })()`),[3,12*382,12,'ambient','media',true]);
    assert.deepEqual(await evaluate(`(async()=>{
      await importMedia(new File([new Uint8Array([0,1,2])],'broken.gif'));
      const failed=$('#clipStatus').textContent.includes('broken.gif');
      const job=importMedia(new File(['sample'],'cancel.mp4'));
      $('#cancelMedia').click();await job;
      return [failed,state.media.length,(await mediaStore()).length,state.mediaImport];
    })()`),[true,3,3,null]);
    // Exercise binary IPC with a bundled preview profile only. No HID path.
    assert.equal(await evaluate(`(async()=>{
      const s=currentSourceScene();
      const request={device_id:'am8-pro',brightness:80,render:{...optionsFor({id:"am8-pro"},[]),durations:[]},
        effect:{id:s.id,name:s.name,fps:60,loop_mode:'loop',frames:[]}};
      await invoke('play_media',StudioMedia.packet({request,treatment:'original',direction:'horizontal',colors:s.colors.map(hexRgb)},StudioMedia.compact(s).records));
      return (await invoke('playback_metrics')).length;
    })()`),0);
    await evaluate("setTimeout(()=>location.reload(),10);void 0");
    await wait(850);
    for(let i=0;i<60;i++){
      if(await evaluate("!!document.querySelector('#eqPlot .eq-point')"))break;
      await wait(100);
    }
    await evaluate("selectView('sound');document.querySelectorAll('.sb-edit')[8].click()");
    assert.deepEqual(await evaluate("[$('#sbTitle').value,$('#sbOut').value,$('#sbLoop').checked,$('#sbNotice').textContent]"),['Test','12000',true,'']);
    assert.deepEqual(await evaluate("selectView('media');state.media.map(s=>s.frames.length)"),[12,32,2]);
    assert.deepEqual(await evaluate("state.media[2].frames[1][0]"),[0,0,255]);
    await evaluate("$('#clipPlay').click()");
    await wait(170);
    assert.ok(await evaluate("Number($('#clipSeek').value)>1"));
    await evaluate("selectView('home')");
  }
  if(!tray){
   await evaluate('window.__TAURI__.window.getCurrentWindow().close()');await wait(400);
   assert.equal(await evaluate('window.__TAURI__.window.getCurrentWindow().isVisible()'),false);
  }
 }finally{clearTimeout(timeout);socket?.close();p.kill();await wait(450);try{fs.rmSync(folder,{recursive:true,maxRetries:3})}catch{}}
}
check(true).then(()=>check(false)).catch(e=>{console.error(e);process.exitCode=1})