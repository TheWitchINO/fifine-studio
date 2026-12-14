const LightStudio=(()=>{
  const modes=new Map([["aurora","Aurora"],["comet","Comet"],["gradient","Soft gradient"],["scanner","Scanner"],["ripple","Ripple"],["vortex","Vortex"],["twinkle","Twinkle"],["fireworks","Fireworks"]]);
  const generated=()=>modes.has(state.animationMode);
  const pattern=(mode=state.animationMode)=>({
    mode,colors:currentColors().map(hexRgb),density:state.density,width:state.spread,
    direction:state.direction,rate:Math.max(60,Math.min(240,Math.round(state.frameRate)))
  });
  const label=mode=>modes.has(mode)?$('#animationSelect option[value="'+mode+'"]').textContent:null;
  const title=()=>label(state.animationMode)||state.activeScene?.name;
  function paintPoster(el,d){
    const spec={mode:d.animationMode,colors:d.colors.map(hexRgb),density:d.density??45,width:d.spread??55,direction:d.direction,rate:60};
    const key=JSON.stringify(spec);
    el.dataset.motion=key;
    invoke('generate_motion',{pattern:spec,poster:true}).then(bytes=>{
      if(el.dataset.motion!==key)return;
      el.replaceChildren();
      drawSceneTile(el,{frames:unpack(bytes,1)});
    }).catch(console.warn);
  }
  let cache, pending='', failed='', posters='', timer, generation=0, player, stroke;
  function unpack(raw,count){
    const data=new Uint8Array(raw);
    if(data.length!==count*378)throw new Error('Invalid RGB data');
    return Array.from({length:count},(_,i)=>Array.from({length:126},(_,j)=>{
      const p=i*378+j*3;
      return [data[p],data[p+1],data[p+2]];
    }));
  }
  function preview(){
    const spec=pattern(),key=JSON.stringify(spec);
    if(cache?.key===key)return cache;
    if(pending!==key && failed!==key){
      pending=key;
      const token=++generation;
      invoke('generate_motion',{pattern:spec,poster:false}).then(bytes=>{
        if(token!==generation)return;
        const frames=unpack(bytes,spec.rate*3);
        cache={key,frames};
        pending=failed='';
        state.transformedSignature='';
        if(generated()){renderStagePreview();if($('[data-view-panel=home].active'))renderHome();}
      }).catch(e=>{
        if(token!==generation)return;
        failed=key;pending='';
        setText('#connectionText',String(e));
      });
    }
    return null;
  }
  function refreshTiles(){
    if($('#patternGrid').parentElement.hidden)return;
    const spec=pattern('aurora'),key=JSON.stringify(spec);
    if(key===posters)return;
    posters=key;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      for(const [mode] of modes){
        invoke('generate_motion',{pattern:{...spec,mode},poster:true}).then(bytes=>{
          if(posters!==key)return;
          const el=$('[data-pattern="'+mode+'"] .motion-tile');
          el.replaceChildren();
          drawSceneTile(el,{frames:unpack(bytes,1)});
        }).catch(console.warn);
      }
    },75);
  }
  function sync(){
    $('#patternA').value=currentColors()[0];
    $('#patternB').value=currentColors()[1];
    for(const id of ['density','spread']){
      $('#'+id).value=state[id];
      setText('#'+id+'Out',state[id]+'%');
    }
    $('#bakePattern').disabled=!generated();
    $('.frame-editor-section').hidden=generated();
    if(generated() && player)stop();
    document.querySelectorAll('[data-pattern]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pattern===state.animationMode)));
    if(generated()){
      setText('#sceneName',title());
      setText('#activeEffectLabel','FX');
    }
    refreshTiles();
  }
  function change(mode){
    state.animationMode=mode;
    if(generated())setSourceTab('effect');
    state.previewFrame=0;state.transformedSignature='';
    persistLightSettings();remember();updateStageColors();
    setPreviewPlaying(true);
  }
  function raw(){
    state.animationMode='ambient';
    state.colorMode='original';
    state.direction='horizontal';
    setSourceTab('effect');
    state.transformedSignature='';
  }
  function scrollEditor(){
    $('.frame-editor-section').scrollIntoView({block:'start'});
    $('#brushTool').focus({preventScroll:true});
  }
  function saveAs(name,frames,durations){
    const scene={id:'custom-'+crypto.randomUUID(),name,kind:'Custom',colors:[...currentColors()],frames,frameDurations:durations};
    raw();
    state.scenes.unshift(scene);
    selectScene(scene);persistUserContent();renderScheduleScenes();scrollEditor();
  }
  function open(){
    if(!generated())return scrollEditor();
    const data=preview();
    if(!data){setText('#connectionText','Preparing effect');return;}
    saveAs(title()+' · FX',data.frames.slice(),data.frames.map(()=>3000/data.frames.length));
  }
  function stop(){
    if(player)cancelAnimationFrame(player);
    player=null;
    setText('#playFrames','Play');
  }
  function seek(index){
    const n=state.activeScene.frames.length;
    state.editorFrameIndex=Math.max(0,Math.min(n-1,Math.trunc(index)||0));
    renderFrameEditor();
  }
  function play(){
    if(player)return stop();
    const scene=state.activeScene;
    const length=scene.frameDurations.reduce((a,b)=>a+b,0);
    let last=performance.now(),elapsed=0;
    setText('#playFrames','Pause');
    function step(now){
      if(state.activeScene!==scene || !$('#frameEditorCanvas').clientWidth || document.hidden)return stop();
      elapsed=(elapsed+now-last)%length;last=now;
      let i=state.editorFrameIndex;
      while(elapsed>=scene.frameDurations[i]){
        elapsed-=scene.frameDurations[i];
        i=(i+1)%scene.frames.length;
      }
      if(i!==state.editorFrameIndex)seek(i);
      player=requestAnimationFrame(step);
    }
    player=requestAnimationFrame(step);
  }
  function timeline(){
    const root=$('#frameTimeline'),scene=state.activeScene;
    const n=scene.frames.length,i=state.editorFrameIndex;
    // Reuse thumbnail canvases when stepping or playing. Frames are replaced on edit.
    const oldStart=Number(root.firstElementChild?.dataset.frame);
    const start=i>=oldStart && i<oldStart+32 && oldStart+32<=n ? oldStart : Math.max(0,Math.min(n-32,i-16));
    const nodes=new Map(Array.from(root.children,b=>[Number(b.dataset.frame),b]));
    for(const [j,b] of nodes)if(j<start || j>=start+32 || j>=n)b.remove();
    for(let j=start;j<Math.min(n,start+32);j++){
      let b=nodes.get(j);
      if(!b){
        b=document.createElement('button');
        b.className='frame-thumb';
        b.dataset.frame=j;
        const label=document.createElement('span');
        label.textContent=j+1;
        b.append(label);
        b.onclick=()=>{stop();seek(j);};
        root.insertBefore(b,root.children[j-start]||null);
      }
      b.classList.toggle('selected',i===j);
      if(b.frame!==scene.frames[j]){
        b.querySelector('canvas')?.remove();
        b.frame=scene.frames[j];
        drawSceneTile(b,{frames:[b.frame]});
      }
      if(b.duration!==scene.frameDurations[j]){
        b.duration=scene.frameDurations[j];
        b.title=(j+1)+' · '+Number(b.duration.toFixed(2))+' ms';
      }
    }
    const selected=root.querySelector('.selected');
    if(selected && (selected.offsetLeft<root.scrollLeft || selected.offsetLeft+selected.offsetWidth>root.scrollLeft+root.clientWidth)){
      root.scrollLeft=selected.offsetLeft-(root.clientWidth-selected.clientWidth)/2;
    }
    $('#frameIndex').max=n;
    $('#undoFrame').disabled=!state.history.length;
    $('#redoFrame').disabled=!state.future.length;
    $('#moveEarlier').disabled=i===0;
    $('#moveLater').disabled=i===n-1;
    $('#deleteFrame').disabled=$('#between').disabled=$('#playFrames').disabled=n===1;
    setText('#editorName',scene.name);
    setText('#frameCountLabel',(i+1)+' / '+n+'  ·  '+(scene.frameDurations.reduce((a,b)=>a+b,0)/1000).toFixed(2)+' s');
  }
  function finish(){
    state.transformedSignature='';
    persistUserContent();renderFrameEditor();renderStagePreview();renderLibrary();
  }
  function edit(operation){
    stop();
    const scene=ensureEditableScene();
    if(!scene)return;
    pushHistory(scene);
    operation(scene.frames,scene.frameDurations,state.editorFrameIndex);
    finish();
  }
  const cell=e=>{
    const rect=$('#frameEditorCanvas').getBoundingClientRect();
    const axis=(p,span,n)=>Math.max(0,Math.min(n-1,Math.floor(p*n/span)));
    return axis(e.clientX-rect.left,rect.width,21)+21*axis(e.clientY-rect.top,rect.height,6);
  };
  function paint(e){
    const i=cell(e),frame=state.activeScene.frames[state.editorFrameIndex];
    setText('#cellInfo',(i%21+1)+' × '+(Math.floor(i/21)+1)+'   '+rgbHex(frame[i]).toUpperCase());
    if(!stroke || stroke.pointer!==e.pointerId || stroke.last===i || stroke.scene!==state.activeScene)return;
    const s=stroke;
    const drag=['paint','erase'].includes(s.tool);
    const base=drag?frame:s.base;
    const from=drag?s.last??s.from:s.from;
    s.scene.frames[s.index]=PixelTools.draw(base,s.tool,from,i,s.color,s.end,s.size,s.opacity);
    s.last=i;
    state.transformedSignature='';
    renderFrameEditor(false);
  }
  function bindCanvas(){
    const canvas=$('#frameEditorCanvas');
    canvas.oncontextmenu=e=>e.preventDefault();
    canvas.onpointerdown=e=>{
      if(stroke || !e.isPrimary)return;
      stop();
      const tool=$('#brushTool').value,from=cell(e);
      if(tool==='picker' || e.button===2){
        $('#brushColor').value=rgbHex(state.activeScene.frames[state.editorFrameIndex][from]);
        return;
      }
      const scene=ensureEditableScene(),index=state.editorFrameIndex;
      pushHistory(scene);
      stroke={tool,from,scene,index,base:scene.frames[index],pointer:e.pointerId,
        color:hexRgb($('#brushColor').value),end:hexRgb($('#brushEnd').value),
        size:Number($('#brushSize').value),opacity:Number($('#brushAlpha').value)};
      canvas.setPointerCapture(e.pointerId);
      paint(e);
    };
    canvas.onpointermove=paint;
    canvas.onpointerup=e=>{if(stroke?.pointer===e.pointerId)paint(e);};
    canvas.onlostpointercapture=e=>{
      if(stroke?.pointer!==e.pointerId)return;
      stroke=null;finish();
    };
  }
  function init(){
    for(const [mode,label] of modes){
      const b=document.createElement('button');
      b.dataset.pattern=mode;
      const art=document.createElement('span');
      art.className='motion-tile';
      b.append(art,label);b.onclick=()=>change(mode);
      $('#patternGrid').append(b);
    }
    for(const id of ['density','spread']){
      $('#'+id).oninput=e=>{state[id]=Number(e.target.value);updateStageColors();};
    }
    ['patternA','patternB'].forEach((id,i)=>{
      $('#'+id).oninput=e=>{state.activeScene.colors[i]=e.target.value;updateStageColors();};
    });
    $('#swapColors').onclick=()=>{state.activeScene.colors.reverse();remember();updateStageColors();};
    $('#patternReset').onclick=()=>change('ambient');
    $('#animationSelect').onchange=e=>change(e.target.value);
    $('#bakePattern').onclick=$('#openFrames').onclick=open;
    $('#newEffect').onclick=()=>saveAs('New scene',[PixelTools.empty()],[100]);
    $('#renameEffect').onclick=async()=>{
      stop();
      const scene=state.activeScene;
      const name=await StudioProfiles.openConfirm('Rename',scene.name,scene.name);
      if(!name || state.activeScene!==scene)return;
      const copy=ensureEditableScene();
      copy.name=name;
      await persistUserContent();
      renderFrameEditor();renderLibrary();renderScheduleScenes();updateStageColors();
    };
    $('#editScene').onclick=()=>{
      const index=state.editorFrameIndex,s=state.activeScene;
      saveAs(s.name+' copy',s.frames.slice(),s.frameDurations.slice());
      seek(index);
    };
    $('#alphaValue').value=$('#brushAlpha').value+'%';
    $('#brushAlpha').oninput=e=>setText('#alphaValue',e.target.value+'%');
    $('#onion').onchange=()=>renderFrameEditor(false);
    $('#playFrames').onclick=play;
    $('#backToStage').addEventListener('click',stop);
    $('#prevFrame').onclick=()=>{stop();seek(state.editorFrameIndex-1);};
    $('#nextFrame').onclick=()=>{stop();seek(state.editorFrameIndex+1);};
    for(const id of ['frameIndex','frameDuration','betweenCount'])$('#'+id).onfocus=stop;
    $('#frameIndex').onchange=e=>{stop();seek(Number(e.target.value)-1);};
    const duration=()=>Math.min(60000,Math.max(1,Number($('#frameDuration').value)||100));
    $('#frameDuration').onchange=()=>{const ms=duration();edit((f,d,i)=>{d[i]=ms;});};
    $('#setAllTime').onclick=()=>{const ms=duration();edit((f,d)=>d.fill(ms));};
    for(const [id,delta] of [['moveEarlier',-1],['moveLater',1]]){
      $('#'+id).onclick=()=>edit((f,d,i)=>{
        const j=i+delta;
        [f[i],f[j]]=[f[j],f[i]];[d[i],d[j]]=[d[j],d[i]];
        state.editorFrameIndex=j;
      });
    }
    $('#deleteFrame').onclick=()=>edit((f,d,i)=>{
      f.splice(i,1);d.splice(i,1);state.editorFrameIndex=Math.max(0,i-1);
    });
    for(const id of ['addFrame','duplicateFrame','between']){
      $('#'+id).onclick=()=>{
        const n=id==='between'?Math.min(120,Math.max(1,Math.trunc(Number($('#betweenCount').value))||1)):1;
        if(state.activeScene.frames.length+n>18000){setText('#connectionText','Frame limit reached');return;}
        edit((f,d,i)=>{
          const extra=id==='between'?PixelTools.tween(f[i],f[(i+1)%f.length],n):[id==='addFrame'?PixelTools.empty():f[i]];
          f.splice(i+1,0,...extra);d.splice(i+1,0,...Array(n).fill(d[i]));
          state.editorFrameIndex++;
        });
      };
    }
    $('#saveFrameEdit').onclick=async()=>{
      stop();
      if(await persistUserContent())setText('#connectionText','Frame saved');
    };
    bindCanvas();
    sync();
  }
  return {init,generated,pattern,title,label,paintPoster,preview,refreshTiles,sync,timeline,stop};
})();
