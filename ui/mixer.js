// Windows controls stay separate from the HID draft, profile and lighting clocks.
const WindowsMixer=(()=>{
  const sides=['input','output'];
  const selected={input:'',output:''};
  const rows=new Map();
  let active=false,reading=false,force=false,revision=0,last,tab;
  let timer;
  const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
  const write=(node,value)=>{if(node.textContent!==String(value))node.textContent=value;};
  function caption(node,en,ru){write(node,tr(en,ru));}
  function notice(message=''){
    const el=$('#mixNotice');
    el.hidden=!message;
    write(el,message);
  }
  function db(peak){
    return peak>0?Math.max(-60,Math.min(0,20*Math.log10(peak))):-60;
  }
  function paintBar(bar,peak){
    const value=(60+db(peak))/60,now=performance.now();
    if(value>=(bar.hold||0)||now>=bar.until||!bar.until){
      bar.hold=value;
      bar.until=now+800;
    }
    bar.style.setProperty('--level-width',value*100+'%');
    bar.style.setProperty('--hold-width',bar.hold*100+'%');
    bar.classList.toggle('has-peak',bar.hold>0);
  }
  function meter(root,channel){
    const bars=root.querySelectorAll('.mix-track');
    const stereo=channel?.stereo;
    paintBar(bars[0],stereo?.[0]??channel?.peak);
    if(!bars[1]){
      const absent=channel?.peak==null;
      bars[0].classList.toggle('unavailable',absent);
      write(bars[0],absent?tr('No meter','Нет данных'):'');
    }
    if(bars[1]){
      bars[1].hidden=!stereo;
      if(stereo)paintBar(bars[1],stereo[1]);
      const peak=channel?.peak;
      write(root.querySelector('.win-db'),peak==null?'—':(peak<.001?'−∞':db(peak).toFixed(1))+' dBFS');
    }
  }

  // The target belongs to the gesture, even if a default changes while dragging.
  // Coalesce slider moves and only reconcile from a newer Windows read.
  function queue(root,action){
    const bound=root.binding;
    if(!bound)return;
    notice();
    const pending=bound.pending;
    pending.set(action.kind,action);
    const flush=async()=>{
      if(bound.busy || root.binding!==bound)return;
      bound.busy=true;
      try{
        while(pending.size && root.binding===bound){
          const next=pending.values().next().value;
          pending.delete(next.kind);
          await invoke('mixer_change',{request:{...bound.target,action:next}});
        }
      }catch(error){
        pending.clear();
        notice(tr('Could not update audio. ','Не удалось изменить звук. ')+String(error));
        force=true;
      }finally{
        bound.busy=false;
        revision++;
        schedule(0);
      }
    };
    if(action.kind==='mute'){
      clearTimeout(bound.timeout);
      bound.timeout=null;
      flush();
    }else if(!bound.busy && !bound.timeout){
      bound.timeout=setTimeout(()=>{bound.timeout=null;flush();},40);
    }
  }
  function bind(root,target){
    const key=target?JSON.stringify(target):'';
    const slider=root.querySelector('input[type=range]');
    const button=root.querySelector('.win-mute');
    if(root.binding?.key===key || (!target&&root.binding===null))return;
    clearTimeout(root.binding?.timeout);
    root.binding=target?{key,target,pending:new Map()}:null;
    for(const bar of root.querySelectorAll('.mix-track'))bar.hold=0;
    slider.disabled=button.disabled=!target;
    slider.onpointerdown=()=>{slider.gesture=root.binding;};
    slider.onlostpointercapture=slider.onpointercancel=slider.onpointerup=()=>{slider.gesture=null;};
    slider.oninput=()=>{
      if(!root.binding || (slider.gesture && slider.gesture!==root.binding))return;
      write(root.querySelector('.win-pct'),slider.value+'%');
      queue(root,{kind:'volume',value:Number(slider.value)});
    };
    button.onclick=()=>{
      if(!root.binding)return;
      const mute=button.getAttribute('aria-pressed')!=='true';
      showMute(root,mute);
      queue(root,{kind:'mute',value:mute});
    };
  }
  function showMute(root,muted){
    const button=root.querySelector('.win-mute');
    button.setAttribute('aria-pressed',String(muted));
    caption(button,muted?'Unmute':'Mute',muted?'Включить':'Отключить');
    root.classList.toggle('silenced',muted);
  }
  function level(root,channel,target){
    bind(root,target);
    const slider=root.querySelector('input[type=range]');
    if(!root.binding?.busy && !root.binding?.pending.size && !slider.matches(':active')){
      slider.value=channel?.volume??0;
      write(root.querySelector('.win-pct'),channel?channel.volume+'%':'—');
      showMute(root,!!channel?.muted);
    }
    meter(root,channel);
  }
  function master(side,data){
    const list=data[side+'s']||[], channel=data[side];
    const select=$('#mix-'+side);
    const root=$('#win-'+side);
    const lang=document.documentElement.lang;
    const key=JSON.stringify([list,lang,selected[side]]);
    if(select.signature!==key){
      select.signature=key;
      const name=list.find(d=>d.default)?.name;
      const follow=tr('Default','По умолчанию')+(name?' · '+name:'');
      const options=[new Option(follow,''),...list.map(d=>new Option(d.name,d.id))];
      if(selected[side]&&!list.some(d=>d.id===selected[side])){
        options.push(new Option(tr('Disconnected','Нет подключения'),selected[side]));
      }
      select.replaceChildren(...options);
      select.value=selected[side];
      select.title=select.selectedOptions[0].textContent;
    }
    level(root,channel,channel?{endpoint:channel.id,session:null}:null);
    const status=root.querySelector('.win-state');
    if(!channel)caption(status,'Device unavailable','Устройство недоступно');
    else if(channel.muted)caption(status,'Muted','Звук отключён');
    else if(channel.peak==null)caption(status,'No meter','Индикатор недоступен');
    else if(channel.stereo)caption(status,'Stereo · L / R','Стерео · Л / П');
    else caption(status,'Peak level','Пиковый уровень');
  }
  function appRow(){
    const row=document.createElement('div');
    row.className='mix-row';
    row.innerHTML='<div class="app-id"><b data-verbatim></b><div><strong></strong><small></small></div></div>'+
      '<div class="mix-track"></div><label><input type="range" min="0" max="100" step="1"><output class="win-pct" data-verbatim></output></label>'+
      '<button class="button subtle win-mute"></button>';
    return row;
  }
  function applications(data){
    const list=data.apps||[], container=$('#mixRows');
    const live=new Set(list.map(s=>s.id));
    for(const [key,row] of rows){
      if(!live.has(key)){
        clearTimeout(row.binding?.timeout);
        row.binding=null;
        row.remove();
        rows.delete(key);
      }
    }
    const query=$('#mixSearch').value.toLowerCase().trim();
    let count=0;
    for(const app of list){
      let row=rows.get(app.id);
      if(!row){
        row=appRow();
        rows.set(app.id,row);
        container.append(row);
      }
      const title=app.name==='System sounds'?tr('System sounds','Системные звуки'):app.name;
      if(row.title!==title){
        row.title=title;
        const name=row.querySelector('strong');
        name.dataset.verbatim='';
        write(name,title);
        write(row.querySelector('b'),Array.from(title)[0]?.toUpperCase()||'♪');
        row.querySelector('input').setAttribute('aria-label',title);
      }
      row.classList.toggle('sounding',app.active);
      const state=app.active?tr('Active','Активно'):tr('Idle','Неактивно');
      write(row.querySelector('small'),state+(app.pid?' · PID '+app.pid:''));
      row.hidden=($('#mixActive').checked&&!app.active)||!(title+' '+app.pid).toLowerCase().includes(query);
      if(!row.hidden)count++;
      level(row,app,data.output?{endpoint:data.output.id,session:app.id}:null);
    }
    write($('#mixCount'),count);
    $('#mixTable').hidden=!count;
    $('#mixEmpty').hidden=!!count;
    if(count)return;
    const heading=$('#mixEmpty strong'),note=$('#mixEmpty small');
    if(!data.output || !data.apps){
      caption(heading,'Audio sessions unavailable','Аудиосеансы недоступны');
      caption(note,'Choose an available output above.','Выберите доступный выход Windows.');
    }else if(!list.length){
      caption(heading,'No applications on this output','На этом выходе нет приложений');
      caption(note,'Play audio in an application to see its controls.','Запустите воспроизведение звука в приложении.');
    }else{
      caption(heading,'No matches','Нет совпадений');
      caption(note,'Clear the search or show inactive applications.','Очистите поиск или покажите неактивные приложения.');
    }
  }
  function paint(data){
    last=data;
    for(const side of sides)master(side,data);
    applications(data);
  }
  function section(value){
    tab=value;
    $('#mixHardware').hidden=$('#hardwareTools').hidden=tab!=='hardware';
    $('#mixApps').hidden=$('#appTools').hidden=tab!=='apps';
    document.querySelectorAll('[data-mix-view]').forEach(button=>{
      button.setAttribute('aria-pressed',String(button.dataset.mixView===tab));
    });
  }
  function schedule(ms){
    clearTimeout(timer);
    if(active && !document.hidden)timer=setTimeout(read,ms);
  }
  async function read(){
    if(!active||document.hidden||reading)return;
    const token=revision;
    const refresh=force;
    force=false;
    reading=true;
    let delay=110;
    try{
      const data=await invoke('mixer_snapshot',{...selected,refresh});
      if(!data)throw Error('Windows Audio');
      if(token===revision && active){
        paint(data);
        if($('#mixNotice').dataset.offline){
          delete $('#mixNotice').dataset.offline;
          notice();
        }
      }
    }catch(error){
      if(token===revision && active){
        paint({});
        $('#mixNotice').dataset.offline='1';
        notice(tr('Windows Audio unavailable. ','Нет связи с Windows Audio. ')+String(error));
        delay=2000;
      }
    }finally{
      reading=false;
      schedule(token===revision?delay:0);
    }
  }
  function refresh(){
    force=true;
    revision++;
    notice();
    schedule(0);
  }
  function visible(on){
    active=on;
    if(on){
      // A cached endpoint may have disappeared while the view was hidden.
      if(last)paint({inputs:last.inputs,outputs:last.outputs});
      refresh();
    }
    else{
      revision++;
      clearTimeout(timer);
    }
  }
  function init(){
    for(const side of sides){
      const key='fifine-windows-'+side;
      selected[side]=localStorage.getItem(key)||'';
      $('#mix-'+side).onchange=e=>{
        selected[side]=e.target.value;
        localStorage.setItem(key,selected[side]);
        // Disable the old fader until Windows confirms the new target.
        if(last)paint({...last,[side]:null,...(side==='output'?{apps:null}:{})});
        refresh();
      };
    }
    $('#mixRefresh').onclick=refresh;
    $('#mixSearch').oninput=$('#mixActive').onchange=()=>{if(last)applications(last);};
    document.querySelectorAll('[data-mix-view]').forEach(b=>b.onclick=()=>{
      section(b.dataset.mixView);
      localStorage.setItem('fifine-mixer-tab',tab);
    });
    section(localStorage.getItem('fifine-mixer-tab')==='hardware'?'hardware':'apps');
    $('#mixCenter').onclick=()=>{
      const fader=$('#outputVolume');
      fader.value=50;
      fader.dispatchEvent(new Event('input'));
    };
    document.addEventListener('visibilitychange',()=>{
      if(active)visible(true);
    });
  }
  return {init,visible,db};
})();
if(typeof module!=='undefined')module.exports=WindowsMixer;
