// Studio profiles keep logical settings. USB destinations and calibration stay local.
const StudioProfiles = (() => {
  const key = 'fifine-studio-sets';
  const levels = () => Object.keys(mixerCommands).map(id => $('#'+id));
  const tr = (en,ru) => document.documentElement.lang==='ru' ? ru : en;
  let sets=[], current=0, defaults, previous, busy=false, merging=false;
  const staged = new Set();
  const identify=p=>({...p,uid:'p-'+crypto.randomUUID(),pinned:false});
  const entries=()=>sets;
  const selected=()=>sets[current];
  const status = text => {
    setText('#setFeedback',text);
    setText('#connectionText',text);
  };
  function capture(){
    const draft=snapshot();
    draft.scene=currentSourceScene().id;
    const eq=structuredClone({...state.eqByChannel,[state.eqChannel]:state.eqPoints});
    return {draft,levels:levels().map(input=>Number(input.value)),eq,voice:VoiceStudio.settings()};
  }
  function rememberAudio(){
    if(!defaults || !selectedDevice())return;
    const data=configFor(state.selected);
    data.levels=levels().map(input=>Number(input.value));
    data.voice=VoiceStudio.settings();
    data.eq=structuredClone({...state.eqByChannel,[state.eqChannel]:state.eqPoints});
    writeSettings();
  }
  function loadAudio(data, mix=true, eq=true) {
    if(mix)levels().forEach((input,i)=>{
      clearTimeout(input.sendTimer);
      input.value=(data.levels || defaults.levels)[i];
      updateDial(input);
    });
    if(eq){
      const bands=data.eq || defaults.eq;
      state.eqByChannel={Music:sanitizeEqBands(bands.Music), Mic:sanitizeEqBands(bands.Mic)};
      state.eqPoints=state.eqByChannel[state.eqChannel];
      VoiceStudio.restore(data.voice || defaults.voice);
      renderEqRows();
    }
  }
  function updateRead(){
    const held=staged.has(state.selected) && $('#readHardware').checked;
    $('#resumeRead').hidden=!held;
    if(held)setText('#micStatus','Profile levels in editor');
    else if(!$('#readHardware').checked)setText('#micStatus','—');
  }
  function release(id){
    staged.delete(id);
    if(id===state.selected)updateRead();
  }
  function restoreAudio(){
    if(defaults)loadAudio(configFor(state.selected));
  }
  function openConfirm(title,text,name=null) {
    const dialog=$('#studioConfirm');
    if(dialog.open)return Promise.resolve(false);
    setText('#confirmTitle',title);
    setText('#confirmText',text);
    const input=$('#confirmName');
    input.hidden=name===null;
    input.value=name||'';
    dialog.returnValue='cancel';
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>resolve(dialog.returnValue==='ok' ? (name===null || input.value.trim()) : false),{once:true});
      dialog.showModal();
      if(name!==null){input.focus();input.select();}
    });
  }
  const lookup = id=>[...state.scenes,...state.media].find(s=>s.id===id);
  function paint() {
    if(!defaults)return;
    updateRead();
    const p=sets[current] || capture();
    const d=p.draft;
    const list=$('#setList');
    const scroll=list.scrollTop;
    list.replaceChildren();
    const query=$('#setSearch').value.trim().toLowerCase();
    sets.forEach((s,i)=>{
      if(query&&!s.name.toLowerCase().includes(query))return;
      const button=document.createElement('button');
      button.setAttribute('aria-pressed',String(i===current));
      const stripe=document.createElement('i');
      stripe.style.background='linear-gradient('+s.draft.colors.join(',')+')';
      const name=document.createElement('span');
      name.dataset.verbatim='';
      name.textContent=(s.pinned?'★  ':'')+s.name;
      const kbd=document.createElement('kbd');
      kbd.textContent=i<9?'Ctrl '+(i+1):'';
      button.append(stripe,name,kbd);
      button.onclick=()=>{current=i;setText('#setFeedback','');paint();};
      list.append(button);
    });
    list.scrollTop=scroll;
    if(sets.length&&!list.childElementCount)list.textContent=tr('No matches','Совпадений нет');
    setText('#setPin',p.pinned?'Unpin from tray':'Pin to tray');
    $('#setPin').setAttribute('aria-pressed',String(!!p.pinned));
    $('#setUp').disabled=current<=0;
    $('#setDown').disabled=current>=sets.length-1;
    if(!sets.length){
      const hint=document.createElement('p');
      hint.className='control-note';
      hint.textContent='Save your first profile to switch between setups.';
      list.append(hint);
    }
    const scene=lookup(d.scene);
    setText('#setKind',sets.length?'SAVED PROFILE':'CURRENT SETTINGS');
    setText('#setTitle',p.name || selectedDevice()?.name || 'Studio');
    setText('#setScene',LightStudio.label(d.animationMode) || (d.source==='solid'?'Solid':scene?.name||'Missing scene'));
    setText('#setSpeed',d.brightness+'%  ·  '+d.speed/100+'×  ·  '+d.frameRate+' FPS');
    const palette=$('#setPalette');
    palette.replaceChildren();
    palette.dataset.motion='';
    if(LightStudio.label(d.animationMode)) LightStudio.paintPoster(palette,d);
    else if(scene && d.source!=='solid' && d.colorMode==='original'){
      drawSceneTile(palette,scene);
    }
    palette.style.background=d.source==='solid'?d.colors[0]:'linear-gradient(110deg,'+d.colors.join(',')+')';
    $('#setGains').replaceChildren(...p.levels.map((v,i)=>{
      const row=document.createElement('div');
      const name=document.createElement('span');
      name.textContent=['Mic','Headphones','Mix'][i];
      const meter=document.createElement('meter');
      meter.min=0;meter.max=100;meter.value=v;
      row.append(name,meter,v+'%');
      return row;
    }));
    for(const channel of ['Music','Mic'])$('#set'+channel).setAttribute('d',eqResponse(p.eq[channel],100,2));
    $('#setActions').hidden=!sets.length;
    $('#setUndo').disabled=!previous || previous.id!==state.selected;
    $('#setLoad').disabled=!scene;
    const device=selectedDevice();
    const real=device?.status==='connected' && device.profile_id==='am8-pro';
    const targets=activeDevices();
    setText('#setDevices',targets.map(d=>d.name+(d.status==='connected'?'':' · Preview')).join('  /  '));
    for(const [key,allowed] of [['Light',scene && targets.length && targets.every(d=>d.status==='connected')],['Mixer',real],['Eq',real]]){
      const box=$('#set'+key+'Check');
      if(!allowed)box.checked=false;
      box.disabled=!allowed;
    }
    $('#setSend').disabled=busy || !$('.set-target input:checked');
  }
  function commit(next,index=0) {
    try{localStorage.setItem(key,JSON.stringify(next));}
    catch{status('Storage full. Settings not saved.');return false;}
    sets=next;
    current=index;
    $('#setSearch').value='';
    paint();
    Automation.profilesChanged();
    return true;
  }
  function load(p,parts={light:true,mix:true,eq:true}){
    if(parts.light && !lookup(p.draft.scene)){status('Missing scene');return false;}
    if(parts.light){loadDraft(p.draft);remember();}
    if(parts.mix || parts.eq){
      if(parts.mix)staged.add(state.selected);
      loadAudio(p,parts.mix,parts.eq);
      rememberAudio();
    }
    updateRead();
    return true;
  }
  function recall(index){
    const p=sets[index];
    if(!p || busy)return;
    const before={id:state.selected,data:capture(),held:staged.has(state.selected)};
    if(!load(p))return;
    previous=before;
    current=index;
    paint();
    status(tr('Loaded in editor · ','Загружен в редактор · ')+p.name);
    return true;
  }
  async function send(){
    if(busy || state.sendingScene || $('#setSend').disabled)return;
    const device=selectedDevice();
    const targets=activeDevices();
    const p=sets[current] || capture();
    const parts={light:$('#setLightCheck').checked,mix:$('#setMixerCheck').checked,eq:$('#setEqCheck').checked};
    const details=[p.name || device.name];
    if(parts.light) details.push('RGB → '+targets.map(t=>t.name).join(' / '));
    if(parts.mix) details.push(tr('Mixer','Микшер')+' → '+device.name+' · '+p.levels.join('% / ')+'%');
    if(parts.eq) details.push('EQ (Music + Mic) → '+device.name);
    if(!await openConfirm('Apply settings?',details.join('\n')))return;
    if(device.id!==state.selected || targets.map(t=>t.id).join()!==activeDevices().map(t=>t.id).join() || state.sendingScene){
      status('Device selection changed');return;
    }
    busy=true;
    $('#setSend').disabled=true;
    const done=[];
    try{
      const before={id:device.id,parts,data:capture(),held:staged.has(device.id)};
      if(!load(p,parts))return;
      previous=before;
      if(parts.light){
        if(!await applyScene())throw new Error($('#connectionText').textContent);
        done.push('RGB');
      }
      if(parts.mix){
        for(const [i,command] of Object.values(mixerCommands).entries()){
          await invoke('send_config',{request:{device_id:device.id,command,value:p.levels[i]}});
          done.push(['Mic','Monitor','Mix'][i]);
        }
        pendingVolumeUntil=Date.now()+1000;
        staged.delete(device.id);
      }
      if(parts.eq){
        for(const channel of ['Music','Mic']){
          await invoke('send_eq',{request:{device_id:device.id,channel,points:p.eq[channel]}});
          done.push('EQ '+channel);
        }
      }
      status(tr('Sent · ','Отправлено · ')+done.join(' / '));
    } catch(error){
      status((done.length?done.join(' / ')+' · ':'')+String(error));
    } finally {busy=false;paint();}
  }
  const maxBytes=96*1024*1024;
  function library(){
    return {version:4,exportedAt:new Date().toISOString(),scenes:state.scenes.filter(s=>s.kind==='Custom'),
      media:state.media,studio:sets.map(({uid,pinned,...p})=>p),lights:profiles,favorites:state.favorites};
  }
  async function backup(){
    try{
      const data=library();
      decodeLibrary(data,state.scenes.filter(s=>s.kind==='Preset').map(s=>s.id));
      const json=JSON.stringify(data);
      const blob=new Blob([json],{type:'application/json'});
      if(blob.size>maxBytes)throw new Error('Library exceeds 96 MB');
      if(tauriInvoke){
        if(!await invoke('export_library',{json}))return;
      }else{
        const link=document.createElement('a');
        link.href=URL.createObjectURL(blob);
        link.download='fifine-studio-library.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),10000);
      }
      status('Library exported');
    }catch(error){status(String(error));}
  }
  async function merge(file){
    if(!file || merging || state.mediaImport || StudioMedia.editing())return;
    try{
      merging=true;
      if(file.size>maxBytes)throw new Error('Library exceeds 96 MB');
      const data=decodeLibrary(JSON.parse(await file.text()),[...state.scenes,...state.media].map(s=>s.id));
      const summary=tr('Profiles / Lighting / Scenes / Media','Профили / Подсветка / Сцены / Медиа')+'\n'+[data.studio,data.lights,data.scenes,data.media].map(items=>items.length).join('   /   ');
      if(!await openConfirm('Merge library?',summary+'\n'+tr('Your existing items will be kept.','Существующие записи сохранятся.')))return;
      const next=[...sets,...data.studio.map(identify)];
      const media=[...state.media,...data.media];
      const fav=[...new Set([...state.favorites,...data.favorites])];
      const updates=[
        [key,next],['studio-profiles',[...profiles,...data.lights]],
        ['fifine-favorite-scenes',fav]
      ];
      const old=updates.map(([k])=>[k,localStorage.getItem(k)]);
      try{
        for(const [k,v] of updates)localStorage.setItem(k,JSON.stringify(v));
        if(data.media.length || data.scenes.length)await mediaStore(media,undefined,[...state.scenes.filter(s=>s.kind==='Custom'),...data.scenes]);
      }catch(error){
        for(const [k,value] of old.reverse())value===null?localStorage.removeItem(k):localStorage.setItem(k,value);
        throw error;
      }
      sets=next;
      profiles.push(...data.lights);
      state.scenes.push(...data.scenes);
      state.media=media;
      state.favorites=fav;
      renderLibrary();renderScheduleScenes();renderProfiles();paint();Automation.profilesChanged();
      status('Library imported');
    }catch(error){
      status(error.name==='QuotaExceededError'?'Storage full. Settings not saved.':'Invalid library');
    }finally{merging=false;}
  }
  function init(){
    $('#resumeRead').onclick=()=>{
      release(state.selected);
      setText('#micStatus','—');
      pollMic();
    };
    defaults=capture();
    restoreAudio();
    const stored=readStoredJson(key,[]);
    const seen=new Set();
    sets=stored.filter(p=>p&&typeof p.name==='string'&&p.draft).map(p=>{
      const item=/^p-[0-9a-f-]{36}$/.test(p.uid)&&!seen.has(p.uid)?p:identify(p);
      seen.add(item.uid);return item;
    });
    if(sets.some((p,i)=>p!==stored[i])){
      try{localStorage.setItem(key,JSON.stringify(sets));}catch{status('Storage full. Settings not saved.');}
    }
    $('#setSearch').oninput=paint;
    $('#setCopy').onclick=async()=>{
      const p=selected();
      const name=await openConfirm('Duplicate profile',p.name,(p.name.slice(0,39)+tr(' copy',' копия')));
      if(name)commit([...sets,identify({...p,name})],sets.length);
    };
    $('#setPin').onclick=()=>{
      if(!selected().pinned&&sets.filter(p=>p.pinned).length>=12)return status('Up to 12 pinned profiles');
      commit(sets.map((p,i)=>i===current?{...p,pinned:!p.pinned}:p),current);
    };
    for(const [id,delta] of [['#setUp',-1],['#setDown',1]])$(id).onclick=()=>{
      const next=[...sets],i=current+delta;
      if(!next[i])return;
      [next[i],next[current]]=[next[current],next[i]];
      commit(next,i);
    };
    $('#setRule').onclick=()=>Automation.open(selected()?.uid);
    $('#captureSet').onsubmit=event=>{
      event.preventDefault();
      const name=$('#setName').value.trim();
      if(!name)return;
      if(commit([...sets,identify({name,...capture()})],sets.length)){
        $('#setName').value='';
        status('Profile saved');
      }
    };
    $('#setRename').onclick=async()=>{
      const name=await openConfirm('Rename',sets[current].name,sets[current].name);
      if(name)commit(sets.map((p,i)=>i===current?{...p,name}:p),current);
    };
    $('#setUpdate').onclick=async()=>{
      const name=sets[current].name;
      if(await openConfirm('Update from editor?',name)){
        if(commit(sets.map((p,i)=>i===current?{...p,name,...capture()}:p),current))status('Profile saved');
      }
    };
    $('#setDelete').onclick=async()=>{
      if(await openConfirm('Delete profile?',sets[current].name))commit(sets.filter((_,i)=>i!==current));
    };
    $('#setUndo').onclick=()=>{
      if(previous?.id!==state.selected || !load(previous.data,previous.parts))return;
      if(!previous.held)staged.delete(state.selected);
      previous=null;
      paint();status('Editor restored');
    };
    $('#setLoad').onclick=()=>recall(current);
    $('#setSend').onclick=send;
    $('.set-target').onchange=paint;
    document.addEventListener('keydown',event=>{
      if(!event.ctrlKey || event.altKey || event.repeat || !/^[1-9]$/.test(event.key) ||
        event.target.matches('input,textarea,select') || $('#studioConfirm').open || !sets[event.key-1])return;
      event.preventDefault();
      recall(event.key-1);
    });
    $('#backupStudio').onclick=$('#exportLibrary').onclick=backup;
    $('#importStudio').onclick=$('#importLibrary').onclick=()=>$('#libraryInput').click();
    $('#libraryInput').onchange=event=>{
      const file=event.target.files?.[0];event.target.value='';
      return merge(file);
    };
    paint();
  }
  return {entries,selected,recall,busy:()=>busy,openConfirm,init,paint,rememberAudio,restoreAudio,library,merge,
    held:id=>staged.has(id),release,updateRead,merging:()=>merging};
})();
