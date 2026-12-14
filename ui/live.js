// Device zones use percentages so the same layout works with static scenes and live sources.
const LiveSync=(()=>{
  const full=()=>({x:0,y:0,w:100,h:100,turn:0});
  function valid(z){
    return z && ['x','y','w','h','turn'].every(k=>Number.isInteger(z[k])) &&
      z.x>=0&&z.y>=0&&z.w>=5&&z.h>=5&&z.x+z.w<=100&&z.y+z.h<=100&&z.turn>=0&&z.turn<4;
  }
  function zone(device){
    const z=deviceData[device.id]?.zone;
    return valid(z)?{...z}:full();
  }
  function split(i,n,mode){
    const z=full(),start=Math.round(100*i/n),end=Math.round(100*(i+1)/n);
    if(mode==='cols'){z.x=start;z.w=end-start;}
    if(mode==='rows'){z.y=start;z.h=end-start;}
    return valid(z)?z:full();
  }
  function sample(frame,w,h,z,x,y,strip=null){
    if(strip===-1){
      let peak=[0,0,0];
      for(let r=0;r<6;r++){
        const rgb=sample(frame,w,h,z,x,r/5);
        if(Math.max(...rgb)>=Math.max(...peak))peak=rgb;
      }
      return peak;
    }
    if(strip!==null)y=strip/5;
    const [u,v]=[[x,y],[1-y,x],[1-x,1-y],[y,1-x]][z.turn];
    const col=Math.round((z.x+z.w*u)*(w-1)/100),row=Math.round((z.y+z.h*v)*(h-1)/100);
    return frame[row*w+col]||[0,0,0];
  }
  const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
  let visibleNow=false,source='demo',id=null,busy=false,frame=null,reading=false,revision=0;
  let selected,chosen=new Set(),attached=[],rows=[],timer,lastSeq=0,lastTime=0,tuning=false,dirty=false;
  const colours=['#50e5e3','#c49aff','#ffb16d','#71df99','#ff85b4'];
  const list=()=>state.devices.filter(isFifineDevice);
  const target=d=>chosen.has(d.id)&&d.status==='connected'&&d.id.startsWith('hid-');
  const current=()=>list().find(d=>d.id===selected);
  const notice=(value='')=>{setText('#lsMessage',value);$('#lsMessage').hidden=!value;};
  function tone(){
    const num=id=>Number($('#ls'+id).value);
    return {mode:$('#lsMode').value,colors:[$('#lsLow').value,$('#lsHigh').value].map(hexRgb),
      sensitivity:num('Sensitivity'),saturation:num('Saturation'),smooth:num('Smooth'),brightness:num('Brightness')};
  }
  function controls(){
    const on=id!==null;
    $('#lsStart').disabled=busy||(!on&&source!=='demo'&&!$('#lsEndpoint').value);
    setText('#lsStart',on?'Stop sync':'Start preview');
    $('#lsStart').classList.toggle('ls-stop',on);
    $('#lsSend').disabled=busy||!on||!frame||!list().some(target);
    setText('#lsSend',attached.length?'Update zones':'Sync devices');
    setText('#lsState',!on?'Stopped':!frame?'Connecting…':attached.length?'Live on devices':'Preview only');
    for(const button of document.querySelectorAll('[data-feed],#lsEndpoint,#lsRefresh'))button.disabled=busy||on;
    for(const row of rows){
      row.check.disabled=busy||row.d.status!=='connected';
      row.el.classList.toggle('ls-attached',attached.includes(row.d.id));
    }
    $('.rail-icon[data-view=live]').classList.toggle('ls-active',on);
  }
  function draw(){
    const ctx=$('#lsCanvas').getContext('2d');
    ctx.fillStyle='#080e18';ctx.fillRect(0,0,840,240);
    for(let i=0;i<504;i++){
      const p=frame?.[i];
      ctx.fillStyle=p&&Math.max(...p)>0?'rgb('+p.join(',')+')':'#131e2c';
      ctx.fillRect(i%42*20+1,Math.floor(i/42)*20+1,18,18);
    }
    for(const {d,strip} of rows){
      const ctx=strip.getContext('2d'),z=zone(d),c=deviceData[d.id]?.calibration||defaultCalibration();
      const [h,w]=deviceGeometry(d);
      ctx.clearRect(0,0,strip.width,strip.height);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const pos=x*20/Math.max(1,w-1),v=y/Math.max(1,h-1);
        // Strips are stretched from the same 21 columns as the HID packet.
        const column=k=>sample(frame,42,12,z,(c.reverse?20-k:k)/20,v,h===1?c.row:null);
        const rgb=frame?blendRgb(column(Math.floor(pos)),column(Math.ceil(pos)),pos%1).map((a,i)=>
          Math.min(255,Math.round((a/255)**c.gamma*255*c.gains[i]/100))):[20,32,49];
        ctx.fillStyle='rgb('+rgb.join(',')+')';
        ctx.fillRect(x*8,y*8,7,7);
      }
    }
  }
  function showZone(){
    const d=current();
    $('#lsZone').hidden=!d;
    if(!d)return;
    const z=zone(d);
    setText('#lsName',d.name);
    $('#lsTurn').value=z.turn;
    for(const el of document.querySelectorAll('[data-ls]'))el.value=z[el.dataset.ls];
    for(const row of rows){
      const active=row.d.id===selected;
      row.el.classList.toggle('ls-selected',active);
      row.box.classList.toggle('ls-selected',active);
      const r=zone(row.d);
      Object.assign(row.box.style,{left:r.x+'%',top:r.y+'%',width:r.w+'%',height:r.h+'%'});
    }
    draw();
  }
  function save(d,z){
    if(!d||!valid(z))return;
    configFor(d.id).zone=z;
    showZone();
  }
  function drag(e,row){
    if(e.button!==0)return;
    e.preventDefault();
    selected=row.d.id;showZone();
    const box=row.box,z=zone(row.d),rect=$('#lsMap').getBoundingClientRect();
    const resize=e.target.tagName==='I';
    box.setPointerCapture(e.pointerId);
    box.onpointermove=event=>{
      const dx=Math.round(100*(event.clientX-e.clientX)/rect.width),dy=Math.round(100*(event.clientY-e.clientY)/rect.height);
      const limit=(v,min,max)=>Math.min(max,Math.max(min,v));
      save(row.d,resize?{...z,w:limit(z.w+dx,5,100-z.x),h:limit(z.h+dy,5,100-z.y)}:
        {...z,x:limit(z.x+dx,0,100-z.w),y:limit(z.y+dy,0,100-z.h)});
    };
    box.onlostpointercapture=()=>{box.onpointermove=null;writeSettings();};
  }
  function focusDevice(key){
    if(!visibleNow)return;
    selected=key;
    if(id===null)chosen=new Set([key]);
    refresh();
  }
  function refresh(){
    if(!visibleNow)return;
    const devices=list();
    if(!current())selected=selectedDevice()?.id||devices[0]?.id;
    const root=$('#lsDevices'),boxes=$('#lsBoxes');
    root.replaceChildren();boxes.replaceChildren();
    rows=devices.map((d,i)=>{
      const el=document.createElement('div'),box=document.createElement('div');
      el.className='ls-row';box.className='ls-box';
      for(const node of [el,box])node.style.setProperty('--pin',colours[i%colours.length]);
      const check=document.createElement('input');check.type='checkbox';check.checked=chosen.has(d.id);
      check.setAttribute('aria-label',d.name);
      check.onchange=()=>{if(check.checked)chosen.add(d.id);else chosen.delete(d.id);controls();};
      const button=document.createElement('button');button.className='button subtle';
      const name=document.createElement('strong');name.textContent=(i+1)+' · '+d.name;
      const strip=document.createElement('canvas'),[h,w]=deviceGeometry(d);
      strip.width=w*8;strip.height=h*8;
      const size=document.createElement('small');size.textContent=w+' × '+h;
      const status=document.createElement('span');status.textContent=d.status==='connected'?'Connected':'Preview';
      button.append(name,strip,size,status);el.append(check,button);root.append(el);
      button.onclick=()=>{selected=d.id;showZone();};
      const number=document.createElement('b');number.textContent=i+1;
      box.append(number,document.createElement('i'));boxes.append(box);
      const row={el,box,strip,d,check};
      box.onpointerdown=e=>drag(e,row);
      return row;
    });
    if(!devices.length)root.textContent=tr('No devices','Нет устройств');
    showZone();controls();
  }
  async function sources(kind){
    if(id!==null||busy)return;
    const rev=++revision;
    source=kind;
    for(const b of document.querySelectorAll('[data-feed]'))b.setAttribute('aria-pressed',String(kind===b.dataset.feed));
    const screen=kind==='screen';
    $('#lsSound').hidden=screen;$('#lsScreen').hidden=!screen;$('#lsSource').hidden=kind==='demo';
    const select=$('#lsEndpoint');select.replaceChildren();notice();controls();
    setText('#lsSourceLabel',screen?'Display':'Windows output');
    setText('#lsHint',kind==='demo'?'Synthetic signal. No screen or audio capture.':screen?
      'Samples colours from the selected display. Move Studio off that display to avoid feedback.':
      'Analyses playback on the selected output. Audio is not saved.');
    if(kind==='demo')return;
    try{
      const data=screen?await invoke('live_displays'):(await invoke('mixer_snapshot',{input:'',output:'',refresh:true}))?.outputs;
      if(rev!==revision)return;
      if(!data?.length)throw Error(tr('Source unavailable','Источник недоступен'));
      data.forEach((v,i)=>select.add(new Option(screen?String(i+1)+' · '+v.width+' × '+v.height+' · '+v.id:v.name,v.id,false,!!v.default)));
    }catch(e){if(rev===revision)notice(String(e));}
    controls();
  }
  async function tune(){
    const t=tone();
    setText('.ls-palette label:first-child span',t.mode==='pulse'?'Quiet':'Low');
    setText('.ls-palette label:last-child span',t.mode==='pulse'?'Loud':'High');
    for(const key of ['sensitivity','saturation','smooth','brightness']){
      $('#ls'+key[0].toUpperCase()+key.slice(1)).previousElementSibling.querySelector('output').textContent=t[key]+'%';
    }
    if(id===null)return;
    dirty=true;
    if(tuning)return;
    tuning=true;
    try{
      while(dirty&&id!==null){
        dirty=false;
        await invoke('live_tune',{id,tone:tone()});
      }
    }catch(e){notice(String(e));}finally{tuning=false;}
  }
  function reset(){
    id=null;frame=null;attached=[];lastSeq=0;
    setText('#lsMeta','42 × 12 RGB');
    draw();controls();
  }
  async function poll(){
    if(reading||id===null||busy)return;
    const request=id;
    reading=true;
    try{
      const result=await invoke('live_read',{id:request});
      if(request!==id||busy)return;
      if(!result.active){reset();if(result.error)notice(result.error);return;}
      const changed=!!frame!==!!result.frame||attached.join()!==result.targets.join();
      attached=result.targets;frame=result.frame;
      if(changed)controls();
      const now=performance.now();
      if(lastSeq===null){lastTime=now;lastSeq=result.seq;}
      if(now-lastTime>=1000){
        setText('#lsMeta','42 × 12 RGB  ·  '+Math.round((result.seq-lastSeq)*1000/(now-lastTime))+' FPS');
        lastTime=now;lastSeq=result.seq;
      }
      if(visibleNow&&!document.hidden)draw();
    }catch(e){notice(String(e));}finally{reading=false;}
  }
  async function stop(){
    if(id===null)return;
    busy=true;controls();
    try{await invoke('live_stop',{id,previewOnly:false});reset();notice();}
    catch(e){notice(String(e));}finally{busy=false;controls();}
  }
  async function start(){
    if(id!==null)return stop();
    busy=true;controls();notice();
    try{
      id=await invoke('live_start',{source,endpoint:$('#lsEndpoint').value,tone:tone()});
      lastTime=performance.now();
    }catch(e){notice(String(e));}
    finally{busy=false;controls();}
    if(!visibleNow||document.hidden)return stop();
    await poll();
  }
  async function send(){
    const targets=list().filter(target);
    if(id===null||!frame||!targets.length||busy)return;
    busy=true;controls();notice();
    const failures=[],start_at_ms=Date.now()+250;
    const requests=targets.map(d=>({
      device_id:d.id,brightness:100,start_at_ms,
      render:{...(deviceData[d.id]?.calibration||defaultCalibration()),zone:zone(d),live:id},
      effect:{id:'live-'+id,name:'Live Sync · '+source,fps:source==='screen'?30:60,loop_mode:'loop',
        frames:[{pixels:Array.from({length:126},()=>[0,0,0])}]}
    }));
    try{
      for(const request of requests){
        try{await invoke('set_effect',{request});}
        catch(e){failures.push(String(e));}
      }
      if(!failures.length){
        const remove=attached.filter(key=>!requests.some(r=>r.device_id===key));
        if(remove.length)await invoke('live_detach',{id,devices:remove});
      }
      if(failures.length)notice(failures.join(' · '));
    }catch(e){notice(String(e));}
    finally{busy=false;controls();await poll();if(!visibleNow||document.hidden)leave();}
  }
  function leave(){
    if(id!==null&&!busy&&!attached.length)stop();
  }
  function visible(on){
    visibleNow=on==='live';
    clearInterval(timer);
    timer=setInterval(()=>{
      if((visibleNow&&!document.hidden)||attached.length)poll();
    },visibleNow?17:1500);
    if(!visibleNow){leave();return;}
    lastTime=performance.now();lastSeq=null;
    if(id===null){
      chosen=new Set(activeDevices().filter(d=>d.status==='connected').map(d=>d.id));
      selected=selectedDevice()?.id;
    }
    refresh();poll();
  }
  function init(){
    $('#lsStart').onclick=start;$('#lsSend').onclick=send;
    for(const b of document.querySelectorAll('[data-feed]'))b.onclick=()=>sources(b.dataset.feed);
    $('#lsRefresh').onclick=()=>sources(source);
    for(const b of document.querySelectorAll('[data-arrange]'))b.onclick=()=>{
      rows.forEach(({d},i)=>{configFor(d.id).zone=split(i,rows.length,b.dataset.arrange);});
      writeSettings();showZone();
    };
    for(const el of document.querySelectorAll('[data-ls],#lsTurn'))el.onchange=()=>{
      const d=current();if(!d)return;
      const z=zone(d),k=el.dataset.ls||'turn';
      z[k]=Math.round(Number(el.value));
      if(valid(z)){save(d,z);writeSettings();}else showZone();
    };
    for(const el of document.querySelectorAll('.ls-side input,#lsMode')){
      el.oninput=tune;
      el.onchange=()=>localStorage.setItem('ls-tone',JSON.stringify(tone()));
    }
    const saved=readStoredJson('ls-tone',null);
    if(saved&&typeof saved==="object"){
      for(const k of ['Sensitivity','Saturation','Brightness','Smooth'])$('#ls'+k).value=saved[k.toLowerCase()];
      if(['pulse','wave','spectrum'].includes(saved.mode))$('#lsMode').value=saved.mode;
      if(Array.isArray(saved.colors)&&saved.colors.length===2&&saved.colors.every(c=>Array.isArray(c)&&c.length===3&&c.every(Number.isFinite))){
        $('#lsLow').value=rgbHex(saved.colors[0]);$('#lsHigh').value=rgbHex(saved.colors[1]);
      }
    }
    tune();sources('demo');
    document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();else poll();});
  }
  return {init,visible,focusDevice,refresh,zone,sample,split,valid};
})();
if(typeof module!=='undefined')module.exports=LiveSync;
