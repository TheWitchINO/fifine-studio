const StudioUpdates=(()=>{
  const storage='studio-release-source-v1';
  const labels={
    idle:['Ready to check','Проверка обновлений'],
    checking:['Checking the signed release…','Проверяю подпись выпуска…'],
    current:['No newer version in this source','В этом источнике нет более новой версии'],
    available:['Update available','Доступно обновление'],
    installing:['Verifying the installer…','Проверяю установщик…'],
    error:['Update unavailable','Обновление недоступно'],
    hint:['Use a signed local release or enter an HTTPS address.','Выберите локальный выпуск с подписью или укажите HTTPS-адрес.'],
    url:['Use an HTTPS address ending in /latest.json without credentials, query or fragment.','Укажите HTTPS-адрес с окончанием /latest.json без логина, параметров и якоря.'],
    invalid:['Unsupported release file.','Файл выпуска не подходит для этой версии Studio.'],
    signature:['Signature mismatch. Nothing was installed.','Подпись не совпадает. Установка отменена.'],
    read:['Could not read the file. Check both files and try again.','Ошибка чтения. Проверьте наличие обоих файлов.'],
    network:['Check the address and connection. Redirects are disabled.','Проверьте адрес и подключение. Перенаправления отключены.'],
    oversize:['File exceeds the expected size.','Размер файла превышает допустимый.'],
    checksum:['Installer checksum mismatch. Nothing was installed.','Контрольная сумма установщика не совпадает. Установка отменена.'],
    write:['Could not save the installer. Check free disk space.','Не удалось сохранить установщик. Проверьте свободное место.'],
    stale:['Check for updates again.','Повторите проверку обновлений.'],
    launch:['Could not start the installer.','Не удалось запустить установщик.'],
    busy:['Please try again later.','Повторите попытку позже.'],
    portable:['The Windows installer will open. The portable copy will remain in its folder. Save your work before Studio closes.','Откроется установщик Windows. Переносимая копия останется в своей папке. Сохраните изменения перед закрытием Studio.'],
    confirm:['Studio will close and the Windows installer will open. Save your work first.','Studio закроется и запустит установщик Windows. Сохраните изменения перед продолжением.'],
  };
  const t=k=>(labels[k]||labels.busy)[document.documentElement.lang==='ru'?1:0];
  let installed=false;
  let status='idle',result=null,reason='hint';
  function paint(){
    const busy=['checking','installing'].includes(status);
    const ready=status==='available';
    $('.release-status').dataset.state=status;
    $('.rail-icon[data-view=settings]').classList.toggle('has-release',ready);
    $('#releaseUrl').disabled=$('#releaseLocal').disabled=busy;
    const online=$('#releaseUrl').value.trim().length>0;
    $('#releaseCheck').disabled=$('#releaseAuto').disabled=busy||!online;
    $('#releaseInstall').hidden=!ready;
    setText('#releaseStatus',t(status));
    setText('#releaseDetail',result?result.version+' · '+(result.size/1048576).toFixed(1)+' MiB':t(reason));
  }
  function failed(e){status='error';reason=Object.hasOwn(labels,String(e))?String(e):'busy';result=null;}
  async function check(local){
    if(['checking','installing'].includes(status))return;
    status='checking';reason='hint';result=null;paint();
    try{
      result=await invoke('check_release',{address:local?null:$('#releaseUrl').value.trim()});
      status=!result?'idle':result.newer?'available':'current';
    }catch(e){failed(e);}
    paint();
  }
  async function install(){
    if(status!=='available')return;
    const picked=result;
    if(!await StudioProfiles.openConfirm('Install update?',picked.version+'\n'+t(installed?'confirm':'portable'))||picked!==result)return;
    status='installing';paint();
    try{await invoke('install_release',{version:picked.version});}
    catch(e){failed(e);paint();}
  }
  function init(){
    invoke('installed_build').then(value=>{
      installed=value===true;
      setText('#releaseEdition',installed?'Installed':'Portable');
    }).catch(()=>{});
    const saved=readStoredJson(storage,{});
    const url=$('#releaseUrl'),auto=$('#releaseAuto');
    url.value=typeof saved?.address==='string'?saved.address:'';
    auto.checked=!!url.value&&saved?.auto===true;
    function remember(){
      let address='';
      try{
        const parsed=new URL(url.value.trim());
        if(parsed.protocol==='https:'&&!parsed.password&&!parsed.username&&!parsed.search&&!parsed.hash&&parsed.pathname.endsWith('/latest.json'))address=parsed.href;
      }catch{}
      if(!address&&auto.checked){auto.checked=false;failed('url');}
      try{localStorage.setItem(storage,JSON.stringify({address,auto:auto.checked}));}
      catch{auto.checked=false;failed('write');}
      paint();
    }
    url.oninput=()=>{auto.checked=false;result=null;status='idle';reason='hint';remember();};
    auto.onchange=remember;
    $('#releaseCheck').onclick=()=>check(false);
    $('#releaseLocal').onclick=()=>check(true);
    $('#releaseInstall').onclick=install;
    document.addEventListener('studio-language',paint);
    paint();
    if(auto.checked)check(false);
  }
  return {init};
})();
