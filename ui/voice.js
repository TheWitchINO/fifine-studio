// Keep A/B references and bounded history separate for each HID draft and channel.
const EqEditor=(()=>{
  const histories=new Map();
  const copy=bands=>bands.map(b=>({...b}));
  function stack(channel=state.eqChannel){
    const id=JSON.stringify([state.selected,channel]);
    if(!histories.has(id))histories.set(id,{undo:[],redo:[],last:copy(state.eqByChannel?.[channel]||[]),reference:null});
    return histories.get(id);
  }
  function remember(channel=state.eqChannel){
    const h=stack(channel), bands=state.eqByChannel[channel];
    if(JSON.stringify(h.last)===JSON.stringify(bands))return;
    h.undo.push(h.last);
    if(h.undo.length>60)h.undo.shift();
    h.redo=[];
    h.last=copy(bands);
    buttons();
  }
  function buttons(){
    const h=stack();
    $('#eqUndo').disabled=!h.undo.length;
    $('#eqRedo').disabled=!h.redo.length;
    $('#eqSwap').disabled=!h.reference;
    $('#eqReference').setAttribute('d',h.reference?eqResponse(h.reference,240):'');
    $('#eqReference').toggleAttribute('hidden',!h.reference);
    setText('#eqCopy',state.eqChannel==='Music'?'Copy to Mic':'Copy to Music');
  }
  function sync(){
    if(!state.eqByChannel)return;
    const h=stack();
    if(JSON.stringify(h.last)!==JSON.stringify(state.eqPoints)){
      h.undo=[];h.redo=[];h.last=copy(state.eqPoints);
    }
    buttons();
    VoiceStudio.syncEQ();
  }
  function undo(redo=false){
    const h=stack(), from=redo?h.redo:h.undo, to=redo?h.undo:h.redo;
    if(!from.length)return;
    to.push(h.last);
    h.last=from.pop();
    state.eqByChannel[state.eqChannel]=state.eqPoints=copy(h.last);
    StudioProfiles.rememberAudio();
    renderEqRows();
  }
  function insert(frequency,gain){
    if(state.eqPoints.length>=10)return;
    state.eqPoints.push({filter_type:1,frequency,q:1.2,gain});
    saveEqBands();
    renderEqRows();
  }
  function init(){
    $('#eqUndo').onclick=()=>undo();
    $('#eqRedo').onclick=()=>undo(true);
    $('#eqCapture').onclick=()=>{
      stack().reference=copy(state.eqPoints);
      buttons();
      setText('#connectionText','Reference A stored');
    };
    $('#eqSwap').onclick=()=>{
      const h=stack();
      if(!h.reference)return;
      const before=copy(state.eqPoints);
      state.eqPoints=copy(h.reference);
      h.reference=before;
      saveEqBands();renderEqRows();
    };
    $('#eqCopy').onclick=async()=>{
      const channel=state.eqChannel,other=channel==='Music'?'Mic':'Music',id=state.selected;
      if(!await StudioProfiles.openConfirm('Replace EQ curve?',channel+' → '+other))return;
      if(state.selected!==id||channel!==state.eqChannel)return;
      stack(other);
      state.eqByChannel[other]=copy(state.eqPoints);
      remember(other);
      StudioProfiles.rememberAudio();
      $('[data-eq-tab='+other+']').click();
    };
    $('#eqPlot').ondblclick=e=>{
      if(e.target.closest('.eq-point'))return;
      const r=$('#eqPlot').getBoundingClientRect();
      const x=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width));
      const y=Math.min(1,Math.max(0,(e.clientY-r.top)/r.height));
      insert(Math.round(20*1000**x),Math.round((24-48*y)*10)/10);
    };
    $('#addEqPoint').onclick=()=>{
      const freq=[1000,250,4000,60,12000,500,2000,8000,125,32,16000].find(f=>!state.eqPoints.some(b=>b.frequency===f));
      insert(freq,0);
    };
    document.addEventListener('keydown',e=>{
      if(!$('[data-view-panel=eq].active')||!e.ctrlKey||$('#studioConfirm').open||e.target.matches('input,select,textarea'))return;
      if(e.code==='KeyZ'||e.code==='KeyY'){e.preventDefault();undo(e.shiftKey||e.code==='KeyY');}
    });
  }
  return {init,sync,remember};
})();

const VoiceStudio=(()=>{
  const defaults={trim:0,lowcut:75,gate:-58,deess:2,threshold:-18,ratio:2,attack:12,release:160,gain:2,ceiling:-1,eqOn:true};
  const presets={
    natural:defaults,
    podcast:{...defaults,trim:2,lowcut:90,gate:-52,deess:5,threshold:-22,ratio:3.5,attack:8,gain:4},
    stream:{...defaults,lowcut:110,gate:-46,deess:4,threshold:-24,ratio:4,attack:5,release:110,gain:5,ceiling:-2},
    quiet:{...defaults,trim:8,lowcut:95,gate:-62,deess:3,threshold:-28,ratio:3,attack:16,release:220,gain:5}
  };
  let current={...defaults},bypass=false,active=false,busy=false,listening=false,recording=false,ready=false,seconds=0;
  let revision=0,pollTimer,updateTimer,devicesRevision=0,playerUrl,playId=0,view;
  const points=[];
  const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
  const settings=()=>({...current});
  function params(dry=bypass){
    const {eqOn,...rest}=current;
    return {...rest,bypass:dry,bands:eqOn?state.eqByChannel?.Mic||[]:[]};
  }
  function message(text=''){
    $('#voiceMessage').hidden=!text;
    setText('#voiceMessage',String(text));
    if(text)setText('#connectionText',String(text));
  }
  function report(error){message(error.message||String(error));}
  function syncEQ(){
    if(!state.eqByChannel)return;
    const curve=$('#vEqCurve');
    curve.setAttribute('d',eqResponse(state.eqByChannel.Mic,140,1.8));
    curve.style.opacity=current.eqOn?'1':'.3';
    if(active){
      clearTimeout(updateTimer);
      updateTimer=setTimeout(()=>{
        if(active)invoke('voice_update',{settings:params()}).catch(report);
      },30);
    }
  }
  function widgets(){
    for(const [key,[min,,,,unit]] of Object.entries(voiceRanges)){
      const range=$('#v-'+key);
      if(!range)continue;
      range.value=current[key];
      const off=current[key]===min && ['lowcut','gate','deess','ratio'].includes(key);
      setText('#v-'+key+'-value',off?'Off':String(current[key])+(unit==='×'?unit:' '+unit));
    }
    $('#vEqOn').checked=current.eqOn;
    for(const el of document.querySelectorAll('[data-voice-preset]')){
      const p=presets[el.dataset.voicePreset];
      el.setAttribute('aria-pressed',String(Object.keys(p).every(k=>current[k]===p[k])));
    }
    syncEQ();
  }
  function restore(value){
    try{current=voiceParameters(value);}catch{current={...defaults};}
    widgets();
  }
  function commit(){
    widgets();
    StudioProfiles.rememberAudio();
    if(!selectedDevice()){
      try{localStorage.setItem('voice-no-device',JSON.stringify(current));}catch(e){report(e);}
    }
  }
  function draw(){
    const canvas=$('#voiceScope'),ctx=canvas.getContext('2d');
    const w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);
    const accent=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    ctx.fillStyle='#8094bc25';
    for(let i=0;i<101;i+=5)ctx.fillRect(i*w/100,0,1,h);
    for(let i=1;i<8;i++)ctx.fillRect(0,i*h/8,w,1);
    ctx.fillStyle='#8391ac75';ctx.fillRect(0,h/2,w,1);
    for(let i=0;i<points.length;i++){
      const p=points[points.length-1-i],x=w-9-i*10;
      for(const [key,color,offset] of [['input','#ad9aff',0],['output',accent,4]]){
        const y=Math.min(.46,Math.sqrt(p[key])*.46)*h;
        ctx.fillStyle=color;
        ctx.fillRect(x,h/2-y,3,Math.max(1,y*2));
      }
    }
  }
  function meters(m){
    for(const [key,id,text] of [['input','vBefore','vInput'],['output','vAfter','vOutput'],['reduction','vComp','vReduction']]){
      const value=m?.[key]||0;
      const ratio=key==='reduction'?Math.min(1,value/24):(60+WindowsMixer.db(value))/60;
      $('#'+id).style.setProperty('--level-width',100*ratio+'%');
      setText('#'+text,!m?'—':key==='reduction'?value.toFixed(1)+' dB':(value<.001?'−∞':WindowsMixer.db(value).toFixed(1))+' dBFS');
    }
    setText('#vDrops',m?.dropped||0);
    if(m){points.push(m);if(points.length>100)points.shift();}else points.length=0;
    draw();
  }
  function controls(){
    $('#voiceStart').disabled=busy;
    setText('#voiceStart',active?'Stop':'Start');
    $('#voiceStart').classList.toggle('v-danger',active);
    $('#voiceInput').disabled=$('#voiceRefresh').disabled=active||busy;
    $('#voiceOutput').disabled=listening||busy;
    $('#voiceListen').disabled=!ready||!$('#voiceOutput').value;
    $('#voiceListen').setAttribute('aria-pressed',String(listening));
    setText('#voiceListen',listening?'Stop monitor':'Listen');
    $('#voiceRecord').disabled=!ready;
    $('#voiceRecord').classList.toggle('v-danger',recording);
    setText('#voiceRecord',recording?'Stop take':'Record');
    $('#voicePlaceholder').hidden=active;
    $('#eqStopVoice').hidden=!active;
    setText('#eqStopVoice',recording?'Stop recording and voice':'Stop voice');
    $('#vBypass').setAttribute('aria-pressed',String(bypass));
    $('#voiceRoom').classList.toggle('v-dry',bypass);
    setText('#voiceMode',recording?'Recording':!active?'Stopped':!ready?'Connecting…':bypass?'Bypass':$('#voiceInput').value==='demo'?'Test signal':'Live');
    for(const id of ['vDry','vWet','vSave','vClear'])$('#'+id).disabled=recording||seconds<=0;
    setText('#voiceTime',seconds.toFixed(1)+' / 15 '+tr('s','с'));
  }
  async function devices(){
    const id=++devicesRevision;
    try{
      const data=await invoke('mixer_snapshot',{input:'',output:'',refresh:true});
      if(active||busy||id!==devicesRevision||view!=='voice'||!data)return;
      for(const side of ['input','output']){
        const select=$(side==='input'?'#voiceInput':'#voiceOutput');
        const options=data[side+'s'].map(d=>new Option((d.default?'● ':'')+d.name,d.id));
        const old=select.value;
        if(side==='input')options.unshift(new Option(tr('Test signal','Тестовый сигнал'),'demo'));
        else options.unshift(new Option(tr('Choose headphones','Выберите наушники'),''));
        select.replaceChildren(...options);
        if(options.some(o=>o.value===old))select.value=old;
      }
      controls();
    }catch(error){report(error);}
  }
  async function poll(token){
    if(!active||token!==revision)return;
    try{
      const m=await invoke('voice_meter');
      if(!active||token!==revision)return;
      if(!m)throw Error('Voice engine unavailable');
      if(m.error&&$('#voiceMessage').textContent!==m.error)message(m.error);
      if(!m.active){seconds=m.seconds;stop();return;}
      ready=m.ready;
      if(m.error&&!m.monitor)listening=false;
      const changed=recording!==m.recording||$('#voiceRecord').disabled===ready;
      if(seconds!==m.seconds)setText('#voiceTime',m.seconds.toFixed(1)+' / 15 '+tr('s','с'));
      recording=m.recording;
      seconds=m.seconds;
      meters(m);
      if(changed||m.error)controls();
      pollTimer=setTimeout(()=>poll(token),50);
    }catch(e){report(e);stop();}
  }
  async function start(){
    if(active||busy)return;
    const token=++revision;
    message();stopPlayback();
    busy=true;controls();
    try{
      await invoke('voice_start',{input:$('#voiceInput').value,settings:params()});
      if(token!==revision){await invoke('voice_stop');return;}
      active=true;
      poll(token);
    }catch(e){report(e);}
    finally{busy=false;controls();}
  }
  function stop(){
    ++revision;
    clearTimeout(pollTimer);clearTimeout(updateTimer);
    stopPlayback();
    if(active||busy){
      const token=revision;
      invoke('voice_stop').then(()=>invoke('voice_meter')).then(m=>{
        if(token===revision&&m){seconds=m.seconds;controls();}
      }).catch(report);
    }
    active=ready=recording=listening=false;
    controls();meters();
  }
  function visible(next){
    const wasOpen=view==='voice'||view==='eq';
    view=next;
    if(next==='eq')stopPlayback();
    if(next==='voice'){
      controls();widgets();
      if(!active)devices();
    }
    if(next!=='voice'&&next!=='eq'&&wasOpen)stop();
  }
  async function monitor(on){
    if(!active)return;
    try{
      await invoke('voice_output',{output:on?$('#voiceOutput').value:null,level:Number($('#voiceLevel').value)});
      listening=on&&active;
      message();
    }catch(e){report(e);}
    controls();
  }
  function stopPlayback(){
    playId++;
    const player=$('#vPlayer');
    player.pause();
    player.removeAttribute('src');
    if(playerUrl)URL.revokeObjectURL(playerUrl);
    playerUrl=null;
    for(const id of ['vDry','vWet'])$('#'+id).setAttribute('aria-pressed','false');
  }
  async function sample(dry,save=false){
    try{
      const button=$(dry?'#vDry':'#vWet');
      const playing=button.getAttribute('aria-pressed')==='true';
      stopPlayback();
      if(playing&&!save)return;
      const id=playId;
      if(listening)await monitor(false);
      const data=await invoke('voice_sample',{settings:params(dry),save});
      if(save){if(data?.byteLength)setText('#connectionText','WAV saved');return;}
      if(id!==playId||document.hidden)return;
      playerUrl=URL.createObjectURL(new Blob([data],{type:'audio/wav'}));
      const player=$('#vPlayer');
      player.volume=.25;
      player.src=playerUrl;
      button.setAttribute('aria-pressed','true');
      await player.play();
    }catch(e){stopPlayback();report(e);}
  }
  function init(){
    for(const node of document.querySelectorAll('[data-knob]')){
      const key=node.dataset.knob;
      const [min,max,step,label]=voiceRanges[key];
      node.innerHTML='<div class="v-line"><label for="v-'+key+'">'+label+'</label><output id="v-'+key+'-value"></output></div>'+
        '<input type="range" min="'+min+'" max="'+max+'" step="'+step+'" id="v-'+key+'">';
      const input=node.querySelector('input');
      input.oninput=()=>{current[key]=input.valueAsNumber;commit();};
      input.ondblclick=()=>{current[key]=defaults[key];commit();};
    }
    for(const button of document.querySelectorAll('[data-voice-preset]')){
      button.onclick=()=>{current={...presets[button.dataset.voicePreset]};commit();};
    }
    $('#vEqOn').onchange=e=>{current.eqOn=e.target.checked;commit();};
    $('#vEditEq').onclick=()=>{$('[data-eq-tab=Mic]').click();selectView('eq');};
    $('#vBypass').onclick=()=>{bypass=!bypass;controls();syncEQ();};
    $('#voiceRefresh').onclick=devices;
    $('#voiceStart').onclick=()=>active?stop():start();
    $('#eqStopVoice').onclick=stop;
    $('#voiceListen').onclick=()=>{stopPlayback();return monitor(!listening);};
    $('#voiceOutput').onchange=controls;
    $('#voiceLevel').oninput=e=>{
      e.target.nextElementSibling.textContent=e.target.value+'%';
      if(listening)monitor(true);
    };
    async function record(action){
      try{
        stopPlayback();
        await invoke('voice_record',{action});
        recording=action==='start';
        if(action!=='stop')seconds=0;
        controls();
      }catch(e){report(e);}
    }
    $('#voiceRecord').onclick=async()=>{
      if(recording)return record('stop');
      if(seconds>0 && !await StudioProfiles.openConfirm('Replace take?',tr('The current take will be cleared.','Текущая проба будет удалена.')))return;
      if(ready)return record('start');
    };
    $('#vClear').onclick=()=>record('clear');
    $('#vDry').onclick=()=>sample(true);
    $('#vWet').onclick=()=>sample(false);
    $('#vSave').onclick=()=>sample(false,true);
    $('#vPlayer').onended=stopPlayback;
    for(const id of ['vDry','vWet'])$('#'+id).title=tr('Play through the default Windows output','Воспроизвести на выходе Windows по умолчанию');
    window.addEventListener('pagehide',stop);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
    if(!selectedDevice())restore(readStoredJson('voice-no-device',defaults));
    controls();widgets();
  }
  return {settings,restore,init,visible,stop,syncEQ};
})();
