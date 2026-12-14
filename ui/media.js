// Compact RGB records are shared by IndexedDB, native import and playback.
// A frame is expanded only when the editor or preview needs its pixels.
const StudioMedia = (() => {
  const size=382, cache=new WeakMap();
  function compact(scene){
    const {frames,frameDurations,...meta}=scene;
    let records=cache.get(frames);
    if(!records){
      if(frameDurations?.some(ms=>ms>4294967))return scene;
      records=new Uint8Array(size*frames.length);
      const view=new DataView(records.buffer);
      frames.forEach((frame,i)=>{
        view.setUint32(i*size,Math.round((frameDurations?.[i]||100)*1000),true);
        frame.forEach((rgb,j)=>records.set(rgb,i*size+4+3*j));
      });
    }
    return {...meta,records};
  }
  function inflate(data){
    if(!data.records)return data;
    const {records,...meta}=data;
    const count=records.length/size;
    if(!Number.isInteger(count)||count<1||count>18000)throw Error('Invalid RGB data');
    const view=new DataView(records.buffer,records.byteOffset,records.byteLength);
    const frames=new Array(count),frameDurations=[];
    for(let i=0;i<count;i++){
      const offset=i*size;
      frameDurations.push(view.getUint32(offset,true)/1000);
      Object.defineProperty(frames,i,{enumerable:true,get(){
        return Array.from({length:126},(_,j)=>{
          const p=offset+4+3*j;
          return [records[p],records[p+1],records[p+2]];
        });
      }});
    }
    cache.set(frames,records);
    return {...meta,frames,frameDurations};
  }
  function unpack(buffer){
    const view=new DataView(buffer);
    const [width,height,count,n]=[0,4,8,12].map(i=>view.getUint32(i,true));
    if(buffer.byteLength!==16+n+count*size)throw Error('Incomplete clip');
    let jpg='';
    const bytes=new Uint8Array(buffer,16,n);
    for(let i=0;i<n;i+=8192)jpg+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return inflate({width,height,poster:'data:image/jpeg;base64,'+btoa(jpg),
      records:new Uint8Array(buffer,16+n),engine:'native'});
  }
  function packet(header,records){
    const json=new TextEncoder().encode(JSON.stringify(header));
    const data=new Uint8Array(4+json.length+records.length);
    new DataView(data.buffer).setUint32(0,json.length,true);
    data.set(json,4);
    data.set(records,4+json.length);
    return data;
  }
  async function decode(file,kind,signal,report){
    if(file.size>1073741824)throw Error('Maximum file size is 1 GiB');
    const id=await invoke('media_begin',{gif:kind==='GIF'});
    const cancel=()=>invoke('media_cancel',{id}).catch(console.warn);
    signal.addEventListener('abort',cancel,{once:true});
    let off;
    try{
      signal.throwIfAborted();
      off=await window.__TAURI__.event.listen('clip-progress',e=>{
        if(e.payload[0]===id)report(e.payload[1]+' '+kind);
      });
      const block=2**21;
      for(let pos=0;pos<file.size;pos+=block){
        signal.throwIfAborted();
        const chunk=await file.slice(pos,pos+block).arrayBuffer();
        const data=new Uint8Array(4+chunk.byteLength);
        new DataView(data.buffer).setUint32(0,id,true);
        data.set(new Uint8Array(chunk),4);
        await invoke('media_upload',data);
        report(Math.min(100,Math.floor((pos+block)*100/file.size))+'%');
      }
      signal.throwIfAborted();
      const raw=await invoke('media_decode',{id});
      signal.throwIfAborted();
      return unpack(raw);
    }finally{
      off?.();
      signal.removeEventListener('abort',cancel);
      await cancel();
    }
  }

  function clock(ms){
    const n=Math.floor(ms);
    return Math.floor(n/60000)+':'+String(Math.floor(n/1000)%60).padStart(2,'0')+'.'+String(n%1000).padStart(3,'0');
  }
  function timeline(durations){
    let total=0;
    const ends=durations.map(d=>total+=d);
    return {total,ends,index(ms){
      let l=0,r=ends.length-1;
      while(l<r){
        const m=(l+r)>>>1;
        if(ms<ends[m])r=m;else l=m+1;
      }
      return l;
    }};
  }
  function segment(scene,start,end){
    if(start<1||end<start||end>scene.frames.length||!Number.isInteger(start)||!Number.isInteger(end))throw Error('Invalid range');
    const packed=compact(scene);
    const copy=packed.records ? inflate({...packed, records:packed.records.slice((start-1)*size,end*size)})
      : {...scene,frames:scene.frames.slice(start-1,end),frameDurations:scene.frameDurations.slice(start-1,end)};
    return {...copy,id:'media-'+crypto.randomUUID(),name:scene.name.slice(0,480)+' ['+start+'–'+end+']',colors:[...scene.colors],createdAt:Date.now()};
  }
  let chosen=null,track,raf=0,from=0,until=0,editing=false;
  const length=s=>s.frameDurations.reduce((a,b)=>a+b,0);
  function status(message){
    $('#clipStatus').hidden=!message||message==='Import complete';
    setText('#clipStatus',message);
    if(message)setText('#connectionText',message);else setText('#connectionText','Media library');
  }
  function stop(){
    cancelAnimationFrame(raf);
    raf=0;
    setText('#clipPlay','▶');
  }
  function draw(index){
    const ctx=$('#clipScreen').getContext('2d');
    ctx.fillStyle='#080d17';
    ctx.fillRect(0,0,840,240);
    chosen.frames[index].forEach((pixel,i)=>{
      ctx.fillStyle='rgb('+pixel.join(',')+')';
      ctx.fillRect(i%21*40+2,Math.floor(i/21)*40+2,36,36);
    });
    $('#clipSeek').value=index+1;
    setText('#clipCounter',(index+1)+' / '+track.ends.length);
    setText('#clipTime',clock(track.ends[index-1]||0));
  }
  function play(){
    if(raf)return stop();
    const i=Number($('#clipSeek').value)-1;
    const base=track.ends[from-2]||0,duration=track.ends[until-1]-base;
    const origin=performance.now()-(i<from-1||i>=until-1?base:track.ends[i-1]||0);
    setText('#clipPlay','Ⅱ');
    function next(now){
      const index=track.index(base+Math.max(0,now-origin-base)%duration);
      if(Number($('#clipSeek').value)!==index+1)draw(index);
      raf=requestAnimationFrame(next);
    }
    raf=requestAnimationFrame(next);
  }
  function range(event){
    stop();
    from=Number($('#clipStart').value);
    until=Number($('#clipEnd').value);
    const valid=Number.isInteger(from)&&Number.isInteger(until)&&from>=1&&until>=from&&until<=track.ends.length;
    $('#clipTrim').disabled=$('#clipPlay').disabled=!valid;
    setText('#clipCutTime',valid?clock(track.ends[until-1]-(track.ends[from-2]||0)):'—');
    if(valid)draw((event?.target.id==='clipEnd'?until:from)-1);
  }
  function inspect(scene){
    stop();
    chosen=scene;
    $('#clipPanel').hidden=!scene;
    if(!scene)return;
    track=timeline(scene.frameDurations);
    setText('#clipFormat',scene.kind+(scene.width?' · '+scene.width+' × '+scene.height:'')+' → 21 × 6');
    setText('#clipTitle',scene.name);
    setText('#clipLength',clock(track.total));
    setText('#clipStar',state.favorites.includes(scene.id)?'★':'☆');
    $('#clipStar').setAttribute('aria-label','Favorites');
    $('#clipStar').setAttribute('aria-pressed',String(state.favorites.includes(scene.id)));
    for(const id of ['clipStart','clipEnd','clipSeek'])$('#'+id).max=scene.frames.length;
    $('#clipStart').value=1;
    $('#clipEnd').value=scene.frames.length;
    range();
  }
  function render(preferred=chosen?.id){
    const query=$('#clipSearch').value.toLowerCase().trim(), kind=$('#clipType').value;
    const order=$('#clipOrder').value;
    const items=state.media.filter(s=>s.name.toLowerCase().includes(query)&&
      (!kind||(kind==='fav'?state.favorites.includes(s.id):s.kind===kind)));
    items.sort((a,b)=>order==='name'?a.name.localeCompare(b.name):order==='duration'?length(b)-length(a):(b.createdAt||0)-(a.createdAt||0));
    const grid=$('#clipGrid');
    grid.replaceChildren();
    $('#clipEmpty').hidden=!!items.length;
    setText('#clipEmpty',state.media.length?'No matches · Clear filters':'Import your first clip');
    const active=items.find(s=>s.id===preferred)||items[0];
    for(const s of items){
      const tile=document.createElement('button');
      tile.className='clip-tile';
      tile.title=s.name;
      tile.setAttribute('aria-pressed',String(s===active));
      tile.innerHTML='<div><img alt=""><b></b><small></small></div><strong data-verbatim></strong>';
      const img=tile.querySelector('img');
      img.loading='lazy';
      if(s.poster)img.src=s.poster;else {img.hidden=true;tile.querySelector('div').style.background='linear-gradient(120deg,'+s.colors.join(',')+')';}
      tile.querySelector('b').textContent=(state.favorites.includes(s.id)?'★ ':'')+s.kind;
      tile.querySelector('small').textContent=clock(length(s));
      tile.querySelector('strong').textContent=s.name;
      tile.onclick=()=>{
        grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        tile.setAttribute('aria-pressed','true');
        inspect(s);
      };
      grid.append(tile);
    }
    inspect(active);
  }
  function reveal(scene){
    $('#clipType').value=$('#clipSearch').value='';
    render(scene.id);
  }
  function open(scene){
    selectScene(scene);
    setPreviewPlaying(true);
  }
  async function edit(action){
    if(editing||state.mediaImport||StudioProfiles.merging()||!chosen)return;
    const scene=chosen;
    editing=true;
    try{
      stop();
      let next=state.media, selected=scene;
      if(action==='star'){
        state.favorites=state.favorites.includes(scene.id)?state.favorites.filter(id=>id!==scene.id):[...state.favorites,scene.id];
        await persistUserContent();
      }else if(action==='trim'){
        selected=segment(scene,from,until);
        // Original poster may be outside the chosen interval.
        const still=document.createElement('canvas');
        still.width=315;still.height=90;
        const ctx=still.getContext('2d');
        selected.frames[Math.floor(selected.frames.length/2)].forEach((rgb,i)=>{
          ctx.fillStyle='rgb('+rgb.join(',')+')';
          ctx.fillRect(i%21*15,Math.floor(i/21)*15,15,15);
        });
        selected.poster=still.toDataURL('image/jpeg',.9);
        next=[selected,...state.media];
      }else if(action==='rename'){
        const name=await StudioProfiles.openConfirm('Rename',scene.name,scene.name);
        if(!name)return;
        selected={...scene,name};
        next=state.media.map(s=>s===scene?selected:s);
      }else if(action==='delete'){
        const {studio,lights}=StudioProfiles.library();
        if([...studio,...lights].some(p=>p.draft.scene===scene.id)||localStorage.getItem('fifine-schedule-scene')===scene.id)
          return status('Used by a profile or schedule. Change the linked scene first.');
        if(!await StudioProfiles.openConfirm('Delete clip?',scene.name))return;
        next=state.media.filter(s=>s!==scene);
        selected=null;
      }
      if(next!==state.media){
        await mediaStore(next);
        state.media=next;
        if(!selected){
          state.favorites=state.favorites.filter(id=>id!==scene.id);
          await persistUserContent();
          if(state.activeScene===scene)selectScene(state.scenes[0]);
        }else if(selected.id===scene.id && state.activeScene===scene)state.activeScene=selected;
        renderScheduleScenes();
        updateStageColors();
      }
      status('');
      renderLibrary();
      if(action==='trim'||action==='rename')reveal(selected);
      else render(selected?.id);
    }catch(error){status(String(error));}finally{editing=false;}
  }
  function init(){
    $('#clipSearch').oninput=$('#clipOrder').onchange=$('#clipType').onchange=()=>render();
    $('#clipPlay').onclick=play;
    $('#clipSeek').oninput=e=>{stop();draw(Number(e.target.value)-1);};
    $('#clipStart').oninput=$('#clipEnd').oninput=range;
    $('#clipOpen').onclick=()=>{open(chosen);selectView('studio');};
    $('#clipImport').onclick=()=>$('#mediaInput').click();
    $('#clipCancel').onclick=()=>$('#cancelMedia').click();
    $('#clipEmpty').onclick=()=>state.media.length?reveal(state.media[0]):$('#clipImport').click();
    for(const key of ['Star','Rename','Delete','Trim'])$('#clip'+key).onclick=()=>edit(key.toLowerCase());
    const room=$('#mediaRoom');
    room.ondragover=e=>{e.preventDefault();room.classList.add('receiving');};
    room.ondragleave=e=>{if(!room.contains(e.relatedTarget))room.classList.remove('receiving');};
    room.ondrop=e=>{e.preventDefault();room.classList.remove('receiving');importMedia([...e.dataTransfer.files]);};
  }
  return {compact,inflate,unpack,packet,decode,timeline,segment,init,render,reveal,open,stop,status,editing:()=>editing};
})();
if(typeof module!=='undefined')module.exports=StudioMedia;
