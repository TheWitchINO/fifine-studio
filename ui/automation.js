// Rules and target IDs stay on this computer, separate from portable profile data.
const Automation=(()=>{
  const storage='studio-rules-v1';
  const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
  let ready=false,editing=null,pausedFlag=false,rules=[],history=[],seen={},connected=new Set();
  let selected=new Map(),failed=[],queue=Promise.resolve(),configuring=Promise.resolve(),started=false;
  const profiles=()=>StudioProfiles.entries();
  const find=id=>profiles().find(p=>p.uid===id);
  const available=()=>state.devices.filter(d=>d.status==='connected');
  const current=()=>rules.find(r=>r.id===editing);
  const notice=text=>setText('#autoNotice',text);
  const value=id=>$('#auto'+id).value;
  const checked=id=>$('#auto'+id).checked;
  const soundAction=action=>['sound','silence'].includes(action);
  const automatic=kind=>['app','start','connect','time'].includes(kind);
  function minute(date){
    const digits=n=>String(n).padStart(2,'0');
    return [date.getFullYear(),digits(date.getMonth()+1),digits(date.getDate())].join('-')+' '+digits(date.getHours())+':'+digits(date.getMinutes());
  }
  function due(rule,date,previous){
    const stamp=minute(date);
    return rule.enabled&&rule.kind==='time'&&rule.days.includes((date.getDay()+6)%7)&&
      stamp.slice(-5)===rule.time&&previous!==stamp;
  }
  function resolveTargets(rule,devices){
    const targets=rule.targets.map(item=>devices.find(d=>d.id===item.id&&d.profile_id===item.profile_id&&d.status==='connected'));
    return targets.length&&targets.every(Boolean)?targets:null;
  }
  function validation(r,others,p){
    if(!r.name)return 'Enter a rule name';
    if(r.kind==='key'&&r.enabled&&others.some(a=>a.id!==r.id&&a.enabled&&a.kind==='key'&&a.combo===r.combo))return 'Shortcut already assigned';
    if(r.kind==='app'&&!/^[^<>:"/\\|?*\x00-\x1f]{1,96}\.exe$/i.test(r.exe))return 'Enter an executable filename without a path';
    if(r.kind==='time'&&(!r.days.length||!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)))return 'Choose a time and at least one day';
    if(soundAction(r.action)){
      if(!['key','tray'].includes(r.kind))return 'Sounds require a shortcut or tray action';
      if(r.action==='sound'&&(!Number.isInteger(r.pad)||r.pad<0||r.pad>=12))return 'Select a pad';
      return '';
    }
    if(r.action!=='stop'&&!p)return 'Select a saved profile';
    if(r.action==='editor')return automatic(r.kind)?'Editor access requires a shortcut or tray action':'';
    if(!r.targets.length)return 'Check at least one connected device';
    if(r.action==='send'){
      if(!r.light&&!r.mix&&!r.eq)return 'Choose at least one section';
      if((r.mix||r.eq)&&!r.targets.some(d=>d.profile_id==='am8-pro'))return 'Select an AM8 Pro for audio';
      if((r.mix||r.eq)&&!r.light&&r.targets.some(d=>d.profile_id!=='am8-pro'))return 'Audio only supports AM8 Pro';
      if(r.mix&&JSON.stringify(r.levels)!==JSON.stringify(p.levels))return 'Mixer values changed. Review and save the rule again.';
    }
    return '';
  }
  function save(next=rules,pause=pausedFlag){
    try{localStorage.setItem(storage,JSON.stringify({rules:next,paused:pause,seen}));}
    catch{notice('Storage full. Settings not saved.');return false;}
    rules=next;pausedFlag=pause;
    return true;
  }
  function log(rule,message,error=false){
    history.unshift({name:rule.name,time:Date.now(),message,error});
    history=history.slice(0,40);
    try{localStorage.setItem('studio-rule-log',JSON.stringify(history));}catch{}
    paintLog();
    setText('#connectionText',message);
  }
  function paintLog(){
    const list=$('#autoLog');
    list.replaceChildren();
    for(const entry of history){
      const row=document.createElement('div'),name=document.createElement('b'),msg=document.createElement('span');
      row.classList.toggle('auto-error',entry.error);
      name.dataset.verbatim='';
      name.textContent=new Date(entry.time).toLocaleString(document.documentElement.lang,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' · '+entry.name;
      msg.textContent=entry.message;row.append(name,msg);list.append(row);
    }
    if(!history.length)list.textContent=tr('No runs yet','Запусков пока нет');
  }
  function label(r){
    if(r.kind==='time')return r.time+' · '+r.days.map(i=>$('#autoDays').children[i].textContent).join(' ');
    if(r.kind==='app')return r.exe;
    if(r.kind==='key')return r.combo;
    return [...$('#autoKind').options].find(o=>o.value===r.kind)?.textContent||'';
  }
  function paint(){
    const list=$('#autoRules');
    list.replaceChildren();
    for(const rule of rules){
      const row=document.createElement('button'),name=document.createElement('strong'),meta=document.createElement('small');
      name.dataset.verbatim='';name.textContent=rule.name;
      row.setAttribute('aria-pressed',String(rule.id===editing));
      const issue=validation(rule,[],find(rule.profile))||(failed.includes(rule.id)?'Shortcut unavailable':'');
      row.className=!rule.enabled?'off':issue?'problem':'';
      meta.textContent=issue||label(rule);
      row.append(name,meta);
      row.onclick=()=>fill(rule);
      list.append(row);
    }
    if(!rules.length)list.textContent=tr('Create a rule to run a profile from Windows.','Создайте правило для запуска профиля из Windows.');
    const n=rules.filter(r=>r.enabled).length;
    setText('#autoSummary',pausedFlag?'Automatic triggers paused':tr('Enabled · ','Включено · ')+n+' / '+rules.length);
    setText('#autoPause',pausedFlag?'Resume automation':'Pause automation');
    $('#autoPause').setAttribute('aria-pressed',String(pausedFlag));
    $('#autoRun').hidden=!current();
    $('#autoRun').disabled=!current()?.enabled;
    $('#autoDelete').hidden=!current();
  }
  function configure(){
    if(!ready)return;
    configuring=configuring.then(async()=>{
      const items=profiles().filter(p=>p.pinned).map(p=>({id:p.uid,label:'★ '+p.name}));
      for(const rule of rules.filter(r=>r.enabled&&!validation(r,[],find(r.profile)))){
        items.push({id:rule.id,label:rule.name+(rule.kind==='key'?' · '+rule.combo:''),
          combo:rule.kind==='key'?rule.combo:null,exe:rule.kind==='app'?rule.exe:null});
      }
      failed=await invoke('automation_configure',{items,paused:pausedFlag,ru:document.documentElement.lang==='ru'})||[];
      paint();
      if(failed.includes(editing))notice('Shortcut unavailable');
    }).catch(e=>{notice(String(e));setText('#connectionText',String(e));});
    return configuring;
  }
  function profileOptions(id){
    $('#autoProfile').replaceChildren(...profiles().map(p=>new Option(p.name,p.uid)));
    if(id&&!find(id))$('#autoProfile').add(new Option(tr('Missing profile','Профиль удалён'),id));
    $('#autoProfile').value=id||profiles()[0]?.uid||'';
  }
  function targets(){
    const list=$('#autoTargets');
    list.replaceChildren();
    const all=new Map([...selected,...available().map(d=>[d.id,d])]);
    for(const d of all.values()){
      const row=document.createElement('label'),check=document.createElement('input'),name=document.createElement('span');
      check.type='checkbox';check.checked=selected.has(d.id);
      const online=connected.has(d.id);
      check.onchange=()=>{
        if(check.checked)selected.set(d.id,d);else selected.delete(d.id);
        fields();
      };
      name.dataset.verbatim='';
      name.textContent=d.name+(online?'':tr(' · Offline',' · Нет связи'));
      row.className='auto-check';row.append(check,name);list.append(row);
    }
    if(!all.size)list.textContent=tr('No connected devices','Нет подключённых устройств');
  }
  function fields(){
    const kind=value('Kind'),action=value('Action'),p=find(value('Profile'));
    $('#autoKeyRow').hidden=kind!=='key';$('#autoSchedule').hidden=kind!=='time';$('#autoExe').hidden=kind!=='app';
    $('#autoTargetBlock').hidden=action==='editor'||soundAction(action);
    $('#autoProfile').hidden=action==='stop'||soundAction(action);$('#autoPad').hidden=action!=='sound';
    $('#autoParts').hidden=action!=='send';
    const hints={
      key:'Works while Studio is in the tray. Choose an unused combination.',
      time:'Local time. Runs once on each selected day while Studio is running.',
      start:'Runs once after Studio loads, including startup in the tray.',
      connect:'Runs when all checked devices are back online.',
      app:'Use the exact .exe name. Runs when that application gains focus.',
      tray:'Run manually from Quick actions in the tray.'
    };
    setText('#autoHint',hints[kind]);
    let detail='';
    if(action==='send'){
      if(!p)detail='Select a saved profile';
      else{
        const parts=[];
        if(checked('Light'))parts.push('RGB · '+p.draft.brightness+'%');
        if(checked('Eq'))parts.push('AM8 Pro · EQ');
        if(checked('Mix'))parts.push('AM8 Pro · '+p.levels.join('% / ')+'%');
        detail=parts.join('   +   ');
      }
    }else if(action==='editor')detail='Editor only. No USB commands.';
    else if(soundAction(action))detail='Sound controls follow pad numbers.';
    else detail='Stops playback on the checked devices.';
    setText('#autoDetail',detail);
  }
  function fill(r,profile){
    editing=r?.id||null;
    setText('#autoHeading',r?'Edit rule':'New rule');
    $('#autoName').value=r?.name||find(profile)?.name||'';
    $('#autoEnabled').checked=r?.enabled??true;
    $('#autoKind').value=r?.kind||'key';
    const combo=r?.combo||'Ctrl+Alt+1';
    $('#autoMods').value=combo.slice(0,combo.lastIndexOf('+'));
    $('#autoKey').value=combo.split('+').pop();
    $('#autoTime').value=r?.time||'20:00';
    $('#autoExe').value=r?.exe||'';
    [...$('#autoDays').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(!r||r.days.includes(i))));
    $('#autoAction').value=r?.action||(available().length?'send':'editor');
    $('#autoPad').value=r?.pad??0;
    profileOptions(r?.profile||profile||StudioProfiles.selected()?.uid);
    $('#autoLight').checked=r?.light??true;
    $('#autoEq').checked=!!r?.eq;$('#autoMix').checked=!!r?.mix;
    selected=new Map((r?.targets||activeDevices().filter(d=>d.status==='connected')).map(d=>[d.id,d]));
    targets();fields();notice('');paint();
  }
  async function submit(event){
    event.preventDefault();
    fields();
    const p=find(value('Profile')),action=value('Action');
    const r={id:editing||'r-'+crypto.randomUUID(),enabled:checked('Enabled'),name:value('Name').trim(),kind:value('Kind'),
      combo:value('Mods')+'+'+value('Key'),exe:value('Exe').trim(),time:value('Time'),
      days:[...$('#autoDays').children].flatMap((b,i)=>b.getAttribute('aria-pressed')==='true'?[i]:[]),
      action,pad:Number(value('Pad')),profile:action==='stop'||soundAction(action)?null:p?.uid,light:checked('Light'),eq:checked('Eq'),mix:checked('Mix'),
      levels:checked('Mix')?p?.levels:null,
      targets:action==='editor'||soundAction(action)?[]:[...selected.values()].map(({id,profile_id,name})=>({id,profile_id,name}))};
    if(!editing&&rules.length>=40)return notice('Maximum 40 rules');
    const issue=validation(r,rules,p);
    if(issue)return notice(issue);
    if(r.enabled&&action!=='editor'&&!soundAction(action)){
      if(!resolveTargets(r,available()))return notice('Target offline');
      const detail=[r.name+' · '+label(r),p?.name,$('#autoDetail').textContent,r.targets.map(t=>t.name).join(' / ')].filter(Boolean).join('\n');
      if(!await StudioProfiles.openConfirm('Enable device commands?',detail))return;
    }
    if(save(editing?rules.map(item=>item.id===editing?r:item):[...rules,r])){
      fill(r);notice('Rule saved');await configure();
    }
  }
  async function execute(id,origin){
    const r=rules.find(item=>item.id===id);
    if(!r?.enabled)return;
    if(origin!=='manual'&&(r.kind!==origin||(automatic(origin)&&pausedFlag)))return;
    const p=find(r.profile);
    const issue=validation(r,[],p);
    if(issue)return log(r,issue,true);
    if(!soundAction(r.action)&&(StudioProfiles.busy()||StudioProfiles.merging()||$('#studioConfirm').open||state.sendingScene))return log(r,'Busy · skipped',true);
    try{
      if(soundAction(r.action)){
        if(r.action==='sound')await Soundboard.play(r.pad,true);else await Soundboard.stop();
        log(r,'Completed');return;
      }
      if(r.action==='editor')return await openProfile(p,r);
      const devices=resolveTargets(r,available());
      if(!devices)return log(r,'Target offline',true);
      if(r.action==='stop'){
        await invoke('stop_effect',{deviceIds:devices.map(d=>d.id)});
      }else{
        if(r.light){
          const scene=[...state.scenes,...state.media].find(s=>s.id===p.draft.scene);
          if(!scene)return log(r,'Missing scene',true);
          if(!await sendLighting(devices,p.draft,scene))return log(r,$('#connectionText').textContent,true);
        }
        for(const device of devices.filter(hardwareMixerReady)){
          const device_id=device.id;
          if(r.mix)for(const [i,command] of Object.values(mixerCommands).entries()){
            await invoke('send_config',{request:{device_id,command,value:p.levels[i]}});
          }
          if(r.eq)for(const channel of ['Music','Mic']){
            await invoke('send_eq',{request:{device_id,channel,points:p.eq[channel]}});
          }
        }
      }
      log(r,'Completed');
    }catch(error){log(r,String(error),true);}
  }
  async function openProfile(p,rule){
    if(!p)return;
    if(!StudioProfiles.recall(profiles().indexOf(p)))return log(rule,'Missing scene',true);
    selectView('profiles');
    await invoke('automation_show');
    log(rule,'Loaded in editor');
  }
  function run(id,origin='manual'){
    queue=queue.then(()=>execute(id,origin)).catch(error=>notice(String(error)));
    return queue;
  }
  function tick(now=new Date()){
    if(!ready||pausedFlag)return;
    for(const r of rules){
      if(!due(r,now,seen[r.id]))continue;
      seen[r.id]=minute(now);
      if(save())run(r.id,'time');
    }
    queue=queue.then(runSchedule).catch(e=>notice(String(e)));
    return queue;
  }
  function devicesChanged(){
    const old=connected;
    connected=new Set(available().map(d=>d.id));
    if(!ready)return;
    targets();
    if(!pausedFlag)for(const rule of rules){
      if(rule.kind==='connect'&&rule.enabled&&rule.targets.some(t=>!old.has(t.id))&&resolveTargets(rule,available()))run(rule.id,'connect');
    }
  }
  function profilesChanged(){
    if(!ready)return;
    const updated=rules.map(r=>r.enabled&&!soundAction(r.action)&&r.action!=='stop'&&!find(r.profile)?{...r,enabled:false}:r);
    if(updated.some((r,i)=>r!==rules[i]))save(updated);
    if(current())$('#autoEnabled').checked=current().enabled;
    profileOptions(value('Profile'));fields();paint();configure();
  }
  function toggle(){
    if(save(rules,!pausedFlag)){paint();return configure();}
  }
  async function dispatch(payload){
    if(payload==='tick'){
      if(document.hidden&&rules.some(r=>r.enabled&&r.kind==='connect')&&!pausedFlag)await refreshDevices();
      return tick();
    }
    if(payload==='pause-auto')return toggle();
    const [origin,id]=payload.split(':');
    if(origin==='quick'&&id?.startsWith('p-')){
      const p=find(id);
      if(p?.pinned&&!$('#studioConfirm').open&&!StudioProfiles.busy())return openProfile(p,p);
    }else if(['quick','app','key'].includes(origin))return run(id,origin==='quick'?'manual':origin);
  }
  function tab(on){
    setText('#profilesLead',on?'Schedule profile changes or trigger them with a shortcut, an app or a device.':'Keep lighting, three mixer levels and both EQ curves together.');
    $('#automation').hidden=!on;$('.set-layout').hidden=on;$('#autoPause').hidden=!on;
    $('#rulesTab').setAttribute('aria-pressed',String(on));$('#profileTab').setAttribute('aria-pressed',String(!on));
    if(on){paint();paintLog();fields();}
  }
  function open(uid){
    selectView('profiles');tab(true);if(uid)fill(null,uid);
  }
  function soundRule(slot){
    open();fill(null);
    $('#autoName').value='Soundboard · '+String(slot+1).padStart(2,'0');
    $('#autoAction').value='sound';$('#autoPad').value=slot;
    fields();
  }
  async function init(){
    $('#autoPad').replaceChildren(...Array.from({length:12},(_,i)=>new Option('Soundboard · '+String(i+1).padStart(2,'0'),String(i))));
    const data=readStoredJson(storage,{});
    rules=Array.isArray(data?.rules)?data.rules.filter(r=>r&&typeof r.id==='string'&&typeof r.name==='string'&&Array.isArray(r.days)&&Array.isArray(r.targets)):[];
    pausedFlag=!!data?.paused;seen=data?.seen&&typeof data.seen==='object'?data.seen:{};
    history=readStoredJson('studio-rule-log',[]).filter(row=>row&&Number.isFinite(row.time));
    $('#autoKey').replaceChildren(...[...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ',...Array.from({length:11},(_,i)=>'F'+(i+1))].map(k=>new Option(k,k)));
    for(let i=0;i<7;i++){
      const b=document.createElement('button');b.type='button';
      b.textContent=['Mo','Tu','We','Th','Fr','Sa','Su'][i];
      b.onclick=()=>b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
      $('#autoDays').append(b);
    }
    $('#profileTab').onclick=()=>tab(false);$('#rulesTab').onclick=()=>tab(true);
    $('#autoFromSettings').onclick=()=>open();
    $('#autoNew').onclick=()=>fill(null);
    $('#autoForm').onchange=fields;$('#autoForm').onsubmit=submit;
    $('#autoRun').onclick=()=>run(editing);
    $('#autoDelete').onclick=async()=>{
      if(!await StudioProfiles.openConfirm('Delete rule?',current().name))return;
      delete seen[editing];
      if(save(rules.filter(r=>r.id!==editing))){fill(rules[0]);configure();}
    };
    $('#autoPause').onclick=toggle;
    $('#autoClear').onclick=()=>{history=[];localStorage.removeItem('studio-rule-log');paintLog();};
    document.addEventListener('studio-language',()=>{paint();fields();configure();});
    devicesChanged();ready=true;fill(rules[0]);paintLog();
    await window.__TAURI__?.event?.listen('studio-action',event=>dispatch(event.payload).catch(e=>notice(String(e))));
    await configure();
    if(!pausedFlag&&!started){
      started=true;
      for(const rule of rules)if(rule.kind==='start')run(rule.id,'start');
    }
    tick();
    if(!window.__TAURI__?.event)setInterval(tick,5000);
  }
  return {init,open,tab,soundRule,devicesChanged,profilesChanged,paused:()=>pausedFlag,validation,resolveTargets,due,dispatch,tick};
})();
if(typeof module!=='undefined')module.exports=Automation;
