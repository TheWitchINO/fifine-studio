// PCM is little-endian, stereo and interleaved at 48 kHz. Only edited pads need storage.
const Soundboard=(()=>{
  const rate=48000,keys='1234QWERASDF';
  const colors=['#48e2dd','#75b7ff','#b299ff','#ff91bc','#ffb46e','#7de6a8'];
  const names=['Chime','Lift','Spark','Drop','Pulse','Echo','Orbit','Bell'];
  const tunes=[[784,1046,1318],[392,494,587,784],[1480,1864,2217],[494,392,294],[196,247,196,330],[659,880,659,880],[440,554,659,880,1108],[1046,1568]];
  const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
  let bank=[],slot=0,positions=[],db,loaded=false,busy=false,compact=false,resizing=false,inputSlot=0,seq=0;
  let settings={master:35,exclusive:false,output:'',pin:false,obs:false,deck:false};
  const cards=[];
  function make(name,pcm,i){
    return {name,pcm,level:85,repeat:false,color:colors[i%colors.length],start:0,end:pcm.byteLength/4};
  }
  function factory(i){
    if(!tunes[i])return null;
    const steps=tunes[i],interval=[.14,.11,.08,.2,.17,.22,.115,.24][i];
    const frames=Math.round((interval*steps.length+.52)*rate);
    const data=new Int16Array(frames*2);
    for(let n=0;n<frames;n++){
      let x=0;
      for(let j=0;j<steps.length;j++){
        const t=n/rate-interval*j;
        if(t<0)break;
        const phase=2*Math.PI*steps[j]*t;
        x+=(Math.sin(phase)+.23*Math.sin(2*phase)+.08*Math.sin(3*phase))*
          Math.min(1,t*260)*Math.exp(-t*(i===7?6:9))*(i===5 ? .78**j : 1);
      }
      data[n*2]=data[n*2+1]=Math.round(11500*x*Math.min(1,(frames-n)/500));
    }
    return make(names[i],data.buffer,i);
  }
  function convert(audio){
    if(audio.length>rate*30||audio.length<2||audio.sampleRate!==rate)throw Error('Use a clip up to 30 seconds.');
    const data=new Int16Array(audio.length*2);
    for(let ch=0;ch<2;ch++){
      const channel=audio.getChannelData(Math.min(ch,audio.numberOfChannels-1));
      for(let n=0;n<audio.length;n++)data[2*n+ch]=Math.round(Math.max(-1,Math.min(1,channel[n]))*32767);
    }
    return data.buffer;
  }
  function packet(i,pad){
    const bytes=new Uint8Array(1+(pad?.pcm.byteLength||0));
    bytes[0]=i;
    if(pad)bytes.set(new Uint8Array(pad.pcm),1);
    return bytes;
  }
  function peaks(pad){
    const source=new Int16Array(pad.pcm);
    return Array.from({length:96},(_,i)=>{
      const start=Math.floor(i*source.length/96),end=Math.floor((i+1)*source.length/96);
      let peak=0;
      for(let k=start;k<end;k++)peak=Math.max(peak,Math.abs(source[k]));
      return peak/32768;
    });
  }
  const waves=new WeakMap();
  function draw(canvas,pad,trim=false){
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);
    if(!pad)return;
    if(!waves.has(pad))waves.set(pad,peaks(pad));
    const total=pad.pcm.byteLength/4;
    waves.get(pad).forEach((v,i)=>{
      const height=Math.max(2,Math.min(1,v*1.7)*(h-4));
      ctx.fillStyle=trim&&(i/96<pad.start/total||i/96>=pad.end/total)?'#405064':pad.color;
      ctx.fillRect(i*w/96,h/2-height/2,w/96*.66,height);
    });
  }
  function message(text=''){
    $('#sbNotice').hidden=!text;
    setText('#sbNotice',String(text));
    if(text)setText('#connectionText',String(text));
  }
  function openDb(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('fifine-soundboard',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('pads');
      req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result);
    });
  }
  function store(i,pad){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('pads','readwrite'),data=tx.objectStore('pads');
      if(pad===undefined)data.delete(i);else data.put({i,pad},i);
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });
  }
  async function restore(){
    db=await openDb();
    const records=await new Promise((resolve,reject)=>{
      const req=db.transaction('pads').objectStore('pads').getAll();
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    for(const record of records){
      const {i,pad}=record||{};
      if(!Number.isInteger(i)||i<0||i>=12)continue;
      if(pad===null){bank[i]=null;continue;}
      if(!(pad?.pcm instanceof ArrayBuffer)||pad.pcm.byteLength%4||pad.pcm.byteLength>rate*30*4||
        typeof pad.name!=='string'||pad.name.length>80||!Number.isInteger(pad.start)||!Number.isInteger(pad.end)||
        pad.start<0||pad.start>=pad.end||pad.end>pad.pcm.byteLength/4)continue;
      bank[i]=pad;
    }
  }
  function saveSettings(){localStorage.setItem('fifine-board-settings',JSON.stringify(settings));}
  function setup(){
    return invoke('sound_setup',{output:settings.output,exclusive:settings.exclusive,master:settings.master});
  }
  async function outputs(){
    const token=++seq,select=$('#sbOutput');
    try{
      const data=await invoke('mixer_snapshot',{input:'',output:'',refresh:true});
      if(token!==seq)return;
      const available=data?.outputs||[];
      select.replaceChildren(new Option(tr('Windows default','По умолчанию в Windows'),''),
        ...available.map(d=>new Option(d.name,d.id)));
      if(settings.output&&!available.some(d=>d.id===settings.output)){
        select.add(new Option(tr('Selected output offline','Выбранный выход отключён'),settings.output));
      }
      select.value=settings.output;
    }catch(e){message(e);}
  }
  function progress(data){
    positions=data.positions;
    if(data.error)message(data.error);
    let count=0;
    cards.forEach((card,i)=>{
      const running=positions[i]!=null;
      if(running)count++;
      card.classList.toggle('playing',running);
      card.firstElementChild.setAttribute('aria-pressed',String(running));
      card.style.setProperty('--pos',(positions[i]||0)*100+'%');
    });
    setText('#sbPlaying',count?tr('Playing · ','Играет · ')+count:tr('Ready','Готово'));
    $('.rail-icon[data-view=sound]').classList.toggle('ls-active',!!count);
  }
  function paint(i){
    const pad=bank[i],card=cards[i];
    card.style.setProperty('--tone',pad?.color||'var(--muted)');
    card.classList.toggle('vacant',!pad);
    card.classList.toggle('picked',i===slot);
    const name=card.querySelector('strong');
    name.textContent=pad?.name||tr('Add audio','Добавить');
    card.firstElementChild.title=name.textContent;
    card.querySelector('small').textContent=pad?(pad.repeat?'↻  ':'')+seconds(pad.end-pad.start):'+';
    draw(card.querySelector('canvas'),pad);
  }
  function seconds(n){return (n/rate).toFixed(2)+' '+tr('s','с');}
  function editor(){
    const pad=bank[slot];
    setText('#sbSlot',String(slot+1).padStart(2,'0')+'  ·  '+keys[slot]);
    for(const selector of ['#sbTitle','#sbSwatches','#sbClip','#sbRemove','#sbShortcut'])$(selector).hidden=!pad;
    setText('#sbReplace',pad?'Replace sound':'Add audio');
    if(!pad)return;
    $('#sbTitle').value=pad.name;
    document.querySelectorAll('#sbSwatches button').forEach((b,i)=>b.setAttribute('aria-pressed',String(colors[i]===pad.color)));
    const duration=pad.pcm.byteLength/4;
    $('#sbIn').max=duration-1;$('#sbOut').max=duration;
    for(const [id,n,label] of [['In',pad.start,seconds(pad.start)],['Out',pad.end,seconds(pad.end)],['Gain',pad.level,pad.level+'%']]){
      const input=$('#sb'+id);
      input.value=n;
      input.previousElementSibling.querySelector('output').textContent=label;
    }
    $('#sbLoop').checked=pad.repeat;
    setText('#sbTotal',seconds(duration));setText('#sbLength',seconds(pad.end-pad.start));
    draw($('#sbWave'),pad,true);
  }
  function select(i){
    const old=slot;slot=i;paint(old);paint(slot);editor();
  }
  function choose(i){inputSlot=i;$('#sbFile').click();}
  async function stop(i=null){
    await invoke('sound_stop',{slot:i});
    if(i===null)progress({positions:[]});
  }
  async function play(i,trigger=false){
    if(!loaded||!Number.isInteger(i)||i<0||i>11||!bank[i])throw Error(tr('Pad is empty or loading','Пэд пуст или загружается'));
    const p=bank[i];
    if(positions[i]!=null&&(!trigger||p.repeat))return stop(i);
    message();
    await invoke('sound_play',{spec:{slot:i,title:p.name,start:p.start,end:p.end,level:p.level,repeat:p.repeat}});
  }
  function click(i){
    select(i);
    if(!bank[i])return choose(i);
    play(i).catch(message);
  }
  async function replace(i,value){
    const next=value===undefined?factory(i):value;
    if(bank[i]&&!await StudioProfiles.openConfirm('Replace pad?',bank[i].name))return false;
    await stop(i);
    await store(i,value);
    try{await invoke('sound_load',packet(i,next));}
    catch(e){await store(i,bank[i]);throw e;}
    bank[i]=next;select(i);
    message();return true;
  }
  async function loadFile(i,file){
    if(!file||busy||!loaded)return;
    busy=true;
    try{
      if(file.size>16*1024*1024)throw Error(tr('File exceeds 16 MB','Файл больше 16 МБ'));
      message('Decoding audio…');
      const ctx=new OfflineAudioContext(2,1,rate);
      const audio=await ctx.decodeAudioData(await file.arrayBuffer());
      message();
      const name=file.name.replace(/\.[^.]+$/,'').trim().slice(0,48)||'Pad '+(i+1);
      await replace(i,make(name,convert(audio),i));
    }catch(e){message(e.name==='EncodingError'?'Unsupported audio file':e.message||e);}
    finally{busy=false;}
  }
  function edit(k,v,save=true){
    const pad=bank[slot];
    if(!pad)return;
    pad[k]=v;
    if(save){
      if(positions[slot]!=null)stop(slot).catch(message);
      store(slot,pad).catch(message);
    }
    editor();paint(slot);
  }
  function tools(on){
    $('.sb-tabs .control-note').hidden=on;
    $('#sbTools').hidden=!on;$('#sbStudio').hidden=on;
    $('#sbShowTools').setAttribute('aria-pressed',String(on));
    $('#sbShowPads').setAttribute('aria-pressed',String(!on));
  }
  async function mini(active){
    if(resizing)return;
    resizing=true;
    try{
      if(active){
        selectView('sound');tools(false);
      }
      await invoke('compact_window',{active,pin:settings.pin});
      compact=active;
      document.body.classList.toggle('sb-mini',active);
    }catch(e){compact=false;document.body.classList.remove('sb-mini');message(e);}
    finally{resizing=false;}
  }
  function visible(view){
    if(view!=='sound'&&compact)mini(false);
    if(view==='sound'&&loaded){outputs();cards.forEach((_,i)=>paint(i));editor();progress({positions});}
  }
  async function integrate(id,on){
    const key=id.toLowerCase(),box=$('#sb'+id);
    box.disabled=true;
    try{
      const value=await invoke('sound_'+key,{enabled:on});
      if(id==='Obs'){
        $('#sbObsPath').value=value||'';$('#sbObsPath').hidden=!on;
      }else{
        $('#sbLinks').disabled=!on;
        if(!on)$('#sbFolder').hidden=true;
      }
      box.checked=on;settings[key]=on;saveSettings();message();
    }catch(e){box.checked=!on;message(e);}
    finally{box.disabled=false;}
  }
  function initCards(){
    for(let i=0;i<12;i++){
      const el=document.createElement('div');
      el.className='sb-pad';
      el.innerHTML='<button class="sb-trigger"><span class="sb-id"></span><kbd></kbd><canvas width="300" height="70"></canvas><strong data-verbatim></strong><small></small></button><button class="sb-edit" title="Edit pad" aria-label="Edit pad">✎</button>';
      el.querySelector('kbd').textContent=keys[i];
      el.querySelector('.sb-id').textContent=String(i+1).padStart(2,'0');
      el.firstElementChild.onclick=()=>click(i);
      el.lastElementChild.onclick=()=>select(i);
      el.ondragover=e=>{e.preventDefault();el.classList.add('over');};
      el.ondragleave=()=>el.classList.remove('over');
      el.ondrop=e=>{e.preventDefault();el.classList.remove('over');loadFile(i,e.dataTransfer.files[0]);};
      cards.push(el);$('#sbPads').append(el);
    }
    colors.forEach(c=>{
      const b=document.createElement('button');b.title=c;b.style.background=c;
      b.onclick=()=>edit('color',c);$('#sbSwatches').append(b);
    });
  }
  async function init(){
    initCards();
    bank=Array.from({length:12},(_,i)=>factory(i));
    Object.assign(settings,readStoredJson('fifine-board-settings',{}));
    settings.master=Math.max(0,Math.min(100,Number(settings.master)||0));
    $('#sbMaster').value=settings.master;setText('#sbLevel',settings.master+'%');
    $('#sbExclusive').checked=settings.exclusive;
    $('#sbPin').setAttribute('aria-pressed',String(settings.pin));
    $('#sbPin').onclick=()=>{settings.pin=!settings.pin;saveSettings();$('#sbPin').setAttribute('aria-pressed',String(settings.pin));mini(true);};
    $('#sbShowTools').onclick=()=>tools(true);$('#sbShowPads').onclick=()=>tools(false);
    $('#sbMini').onclick=()=>mini(true);$('#sbFull').onclick=()=>mini(false);
    $('#sbHide').onclick=()=>controlWindow('close');
    $('#sbStop').onclick=()=>stop().catch(message);
    $('#sbMaster').oninput=e=>{settings.master=e.target.valueAsNumber;setText('#sbLevel',settings.master+'%');setup().catch(message);saveSettings();};
    $('#sbOutput').onchange=e=>{settings.output=e.target.value;setup().catch(message);saveSettings();};
    $('#sbRefresh').onclick=outputs;
    $('#sbExclusive').onchange=e=>{settings.exclusive=e.target.checked;setup().catch(message);saveSettings();};
    $('#sbFile').onchange=e=>{const file=e.target.files[0];e.target.value='';return loadFile(inputSlot,file);};
    $('#sbImport').onclick=()=>{const free=bank.indexOf(null);choose(free<0?slot:free);};
    $('#sbReplace').onclick=()=>choose(slot);
    $('#sbRemove').onclick=()=>replace(slot,null).catch(message);
    $('#sbDefault').onclick=()=>replace(slot,undefined).catch(message);
    $('#sbTitle').onchange=e=>edit('name',e.target.value.trim()||bank[slot].name);
    $('#sbLoop').onchange=e=>edit('repeat',e.target.checked);
    for(const [id,key] of [['In','start'],['Out','end'],['Gain','level']]){
      const el=$('#sb'+id);
      el.oninput=el.onchange=e=>{
        const p=bank[slot];
        let n=el.valueAsNumber;
        if(key==='start')n=Math.min(n,p.end-1);
        if(key==='end')n=Math.max(n,p.start+1);
        edit(key,n,e.type==='change');
      };
    }
    $('#sbHotkey').onclick=$('#sbShortcut').onclick=()=>Automation.soundRule(slot);
    for(const id of ['Obs','Deck'])$('#sb'+id).onchange=e=>integrate(id,e.target.checked);
    $('#sbLinks').onclick=async()=>{
      try{$('#sbFolder').value=await invoke('sound_shortcuts');$('#sbFolder').hidden=false;}
      catch(e){message(e);}
    };
    for(const id of ['sbFolder','sbObsPath'])$('#'+id).onclick=e=>e.target.select();
    document.addEventListener('keydown',e=>{
      if(!$('#soundRoom').classList.contains('active')||$('#sbStudio').hidden||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||$('#studioConfirm').open)return;
      if(e.key==='Escape'){stop().catch(message);return;}
      if(e.target.matches('input,textarea,select'))return;
      const index=keys.indexOf(e.code.replace(/^(Key|Digit)/,''));
      if(index>=0&&/^(Key|Digit)/.test(e.code)&&bank[index]){e.preventDefault();click(index);}
    });
    try{await restore();}catch(e){message(e);}
    cards.forEach((_,i)=>paint(i));select(slot);progress({positions:[]});
    const events=window.__TAURI__?.event;
    try{
      await events?.listen('sound-progress',e=>progress(e.payload));
      await events?.listen('sound-pad',e=>{
        if(settings.deck)(e.payload===0?stop():play(e.payload-1,true)).catch(message);
      });
      await setup();
      for(const [i,p] of bank.entries())if(p)await invoke('sound_load',packet(i,p));
      loaded=true;
      if($('#soundRoom').classList.contains('active'))outputs();
      if(settings.obs)await integrate('Obs',true);
      if(settings.deck)await integrate('Deck',true);
    }catch(e){message(e);}
  }
  return {init,visible,play,stop,mini,loadFile,convert,packet,factory,peaks};
})();
if(typeof module!=='undefined')module.exports=Soundboard;
