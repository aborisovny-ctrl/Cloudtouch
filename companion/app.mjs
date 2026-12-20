import {initial,validateBackup,validateRelease,compareVersions,parseVersion,summarizeDiagnostic,validateScriptDownload,layoutCatalog,embedLayouts,safariLaunchURL,applyWowPreset,previewGeometry,previewOverlaps} from './core.mjs';
import {build} from './build-info.mjs';
const $=id=>document.getElementById(id),key='cloud-touch-companion-v1';
let state=initial(),release=null,registration=null,busy=false,verified=false,wasControlled=!!navigator.serviceWorker?.controller;
try{const raw=localStorage.getItem(key);if(raw)state=validateBackup(JSON.parse(raw));}catch{$('storageStatus').textContent='Saved data unavailable; export a backup before closing.';}
function save(){try{localStorage.setItem(key,JSON.stringify(state));$('storageStatus').textContent='';}catch{$('storageStatus').textContent='Local storage unavailable. Export a backup to preserve changes.';}}
function render(){$('profile').value=state.profile;$('notes').value=state.notes[state.profile]||'';$('installed').value=state.installed;showVersion();}
const pages=['play','controls','setup','eui'];
function showPage(name){
  if(!pages.includes(name))name='play';
  for(const id of pages)$(id).hidden=id!==name;
  for(const link of document.querySelectorAll('.tabs a')){
    if(link.getAttribute('href')==='#'+name)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
}
function currentPage(){const hash=location.hash.slice(1);return pages.includes(hash)?hash:hash==='installer'?'setup':'play';}
window.addEventListener('hashchange',()=>{showPage(currentPage());if(location.hash==='#installer')requestAnimationFrame(()=>$('installer').scrollIntoView({block:'start'}));else window.scrollTo(0,0);});
showPage(currentPage());
function showVersion(){
  $('recordedVersion').textContent=state.installed||'Not recorded';
  if(!release||!verified){$('playStatus').textContent='Latest version not verified; check Setup when online.';return;}
  const v=state.installed,cmp=compareVersions(release.previewVersion,v);
  $('updateStatus').textContent=!release.previewVersion?'No gameplay preview available.':cmp===null?'Enter your installed version to compare (optional).':cmp>0?'Update available.':cmp===0?'Recorded version is current.':'Your recorded version is newer; do not downgrade.';
  $('playStatus').textContent=cmp===null?'Install the extension and script, then record the version shown in the game.':cmp>0?'A newer gameplay script is available. Open Setup to update.':cmp===0?'Recorded version matches the latest published script. Verify the overlay in Safari.':'Recorded version is newer than the published build; do not downgrade.';
}
$('appBuild').textContent='App '+build.appVersion;
$('profile').addEventListener('change',()=>{state.profile=$('profile').value;save();render();});
$('notes').addEventListener('input',()=>{state.notes[state.profile]=$('notes').value;save();});
$('installed').addEventListener('change',()=>{const v=$('installed').value.trim();if(v&&!parseVersion(v)){$('updateStatus').textContent='Enter a version such as 1.1.28.';return;}state.installed=v;save();showVersion();});
async function check(){if(busy)return;busy=true;verified=false;$('check').disabled=true;try{const r=await fetch('./release.json',{cache:'no-store',credentials:'same-origin'});if(!r.ok)throw Error('HTTP '+r.status);release=validateRelease(await r.json());verified=true;$('previewVersion').textContent=release.previewVersion||'None';showVersion();if(registration){try{await registration.update();}catch{}showWaiting();}}catch{verified=false;showVersion();$('updateStatus').textContent='Could not verify the latest build. Sign in to the host or check your connection. Previously displayed versions may be stale.';}finally{busy=false;$('check').disabled=false;}}
function showWaiting(){$('apply').hidden=!registration?.waiting;}
$('check').addEventListener('click',check);
window.addEventListener('offline',()=>{verified=false;showVersion();$('updateStatus').textContent='Offline; latest version not verified.';});
$('apply').addEventListener('click',()=>registration?.waiting?.postMessage({type:'ACTIVATE'}));
if('serviceWorker'in navigator){navigator.serviceWorker.addEventListener('controllerchange',()=>{if(wasControlled)location.reload();wasControlled=true;});navigator.serviceWorker.register('./sw.js').then(r=>{registration=r;showWaiting();r.addEventListener('updatefound',()=>{const worker=r.installing;worker?.addEventListener('statechange',showWaiting);});return check();}).catch(()=>{$('storageStatus').textContent='Offline installation unavailable on this host.';check();});}else check();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check();});window.addEventListener('online',check);
function download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
let prepared=null;
const isStandalone=navigator.standalone===true||window.matchMedia?.('(display-mode: standalone)').matches;const isIOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(/Mac/.test(navigator.platform||'')&&navigator.maxTouchPoints>1);$('launchGame').href=safariLaunchURL(isStandalone,isIOS);if(isStandalone&&isIOS){$('launchHint').textContent='Opens regular Safari when iOS supports it. If blocked, copy the URL and paste it into Safari.';$('copyGameURL').hidden=false;}$('copyGameURL').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('https://play.geforcenow.com/');$('launchHint').textContent='URL copied. Paste it into Safari.';}catch{$('launchHint').textContent='Open Safari and enter https://play.geforcenow.com/';}});
const fileStatus=message=>{$('fileInstallStatus').textContent=message;};
function clearPrepared(){prepared=null;$('saveScript').disabled=true;$('downloadScript').disabled=true;}
function currentPrepared(){if(!prepared)return null;const entered=$('installed').value.trim();try{validateScriptDownload(prepared.source,verified?release?.previewVersion:undefined,entered);return prepared;}catch(err){clearPrepared();fileStatus(err.message);return null;}}
$('installed').addEventListener('input',()=>{if(prepared)currentPrepared();});
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.198 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
$('saveScript').addEventListener('click',async()=>{const p=currentPrepared();if(!p)return;try{await navigator.share({files:[new File([p.blob],'Cloud-Touch.user.js',{type:p.blob.type})]});fileStatus('Share sheet closed. Confirm the file was saved in the correct Userscripts folder.');}catch(err){fileStatus(err.name==='AbortError'?'Save canceled. You can try again or download.':'File sharing unavailable; use Download .user.js file.');}});
$('downloadScript').addEventListener('click',()=>{const p=currentPrepared();if(!p)return;const url=URL.createObjectURL(p.blob),link=document.createElement('a');link.href=url;link.download='Cloud-Touch.user.js';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);fileStatus('Download requested. Check Files → Downloads, then move the file into the Userscripts directory.');});
$('backup').addEventListener('click',()=>download(state,'cloud-touch-companion-backup.json'));
async function readJSON(file,limit){if(!file||file.size>limit)throw Error('Missing or oversized JSON file');return JSON.parse(await file.text());}
$('restore').addEventListener('change',async e=>{try{const next=validateBackup(await readJSON(e.target.files[0],256*1024));if(confirm('Replace your companion notes, recorded version and saved control layouts?')){state=next;save();render();clearPrepared();layoutProfile=state.layoutProfile;selectedControl=layoutCatalog[layoutProfile][0].id;renderLayout();$('backupStatus').textContent='Backup restored.';}}catch(err){$('backupStatus').textContent='Not restored: '+err.message;}finally{e.target.value='';}});
$('diagnostics').addEventListener('change',async e=>{try{$('diagnosticStatus').textContent=summarizeDiagnostic(await readJSON(e.target.files[0],20*1024*1024));}catch(err){$('diagnosticStatus').textContent='Could not inspect file: '+err.message;}finally{e.target.value='';}});
render();
let layoutProfile=state.layoutProfile||'wowretail',selectedControl=layoutCatalog[layoutProfile][0].id,drag=null;
const board=$('layoutBoard');
function activeRow(){return layoutCatalog[layoutProfile].find(v=>v.id===selectedControl)||layoutCatalog[layoutProfile][0];}
function entry(id){return state.layouts?.[layoutProfile]?.controls?.[id]||{};}
function layoutValue(row){const v=entry(row.id);return {x:v.position?.[0]??row.x,y:v.position?.[1]??row.y,scale:v.scale??1};}
function updateControl(patch){state.layouts??={};const prev=state.layouts[layoutProfile]||{revision:'0',controls:{}};state.layouts[layoutProfile]={revision:String(Math.max(Date.now(),Number(prev.revision)+1)),controls:{...prev.controls,[selectedControl]:{...entry(selectedControl),...patch}}};save();clearPrepared();$('layoutStatus').textContent='Layout saved in this app. Prepare and replace the script to apply it in Safari.';}
function syncLayout(){
  const row=activeRow(),v=layoutValue(row);$('layoutControl').value=row.id;
  for(const [id,value] of [['layoutX',v.x],['layoutY',v.y],['layoutSize',v.scale*100]]){$(id).value=value;$(id+'Value').textContent=Math.round(value)+'%';}
  const aspect=Number($('layoutAspect').value);
  board.style.aspectRatio=String(aspect);
  const geometry=previewGeometry(layoutCatalog[layoutProfile],state.layouts?.[layoutProfile]?.controls,aspect,$('showOptional').checked);
  const overlaps=previewOverlaps(geometry),overlapping=new Set(overlaps.flat());
  for(const el of board.children){
    const q=geometry.find(x=>x.id===el.dataset.control);if(!q)continue;
    el.hidden=q.hidden;el.style.left=q.x+'%';el.style.top=q.y+'%';el.style.width=q.w+'%';el.style.height=q.h+'%';
    el.classList.toggle('selected',q.id===row.id);el.classList.toggle('overlap',overlapping.has(q.id));
  }
  const status=$('layoutOverlap');status.dataset.warning=String(overlaps.length>0);
  status.textContent=overlaps.length?'Possible overlay overlap: '+overlaps.slice(0,3).map(pair=>pair.map(id=>layoutCatalog[layoutProfile].find(r=>r.id===id)?.label||id).join(' / ')).join('; '):'No visible overlay overlaps in this approximate preview.';
  $('foreverHelp').hidden=layoutProfile!=='wow';
  $('wowPreset').hidden=!['wow','wowretail'].includes(layoutProfile);
}
function renderLayout(){const rows=layoutCatalog[layoutProfile];if(!rows.some(r=>r.id===selectedControl))selectedControl=rows[0].id;$('layoutProfile').value=layoutProfile;$('layoutControl').replaceChildren();board.replaceChildren();for(const row of rows){const o=document.createElement('option');o.value=row.id;o.textContent=row.label;$('layoutControl').append(o);const el=document.createElement('button');el.type='button';el.dataset.control=row.id;el.textContent=({move:'Move',look:'Look',jump:'Jump',interact:'Use',autorun:'Run',cd_combined:'Pedal'}[row.id]||row.label.split(' / ')[0].slice(0,9));el.title=row.label;el.setAttribute('aria-label',row.label);if(row.extra)el.classList.add('extra');if(row.id==='look')el.classList.add('extra');el.addEventListener('click',()=>{selectedControl=row.id;syncLayout();});el.addEventListener('pointerdown',e=>{if(drag)return;selectedControl=row.id;const v=layoutValue(row),r=board.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:v,r};try{el.setPointerCapture(e.pointerId);}catch{}syncLayout();});el.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId||!drag.r.width||!drag.r.height)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<3&&!drag.moved)return;drag.moved=true;const x=Math.round(Math.max(3,Math.min(97,drag.start.x+(e.clientX-drag.x)*100/drag.r.width))),y=Math.round(Math.max(6,Math.min(94,drag.start.y+(e.clientY-drag.y)*100/drag.r.height)));updateControl({position:[x,y]});syncLayout();});for(const type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(drag?.id===e.pointerId)drag=null;});board.append(el);}syncLayout();}
$('layoutProfile').addEventListener('change',()=>{layoutProfile=$('layoutProfile').value;state.layoutProfile=layoutProfile;save();selectedControl=layoutCatalog[layoutProfile][0].id;renderLayout();});$('layoutControl').addEventListener('change',()=>{selectedControl=$('layoutControl').value;const row=activeRow();if(row.id==='look'||row.extra)$('showOptional').checked=true;syncLayout();});
for(const axis of ['X','Y'])$('layout'+axis).addEventListener('input',()=>{const v=layoutValue(activeRow());updateControl({position:[axis==='X'?Number($('layoutX').value):Math.round(v.x),axis==='Y'?Number($('layoutY').value):Math.round(v.y)]});syncLayout();});
$('layoutSize').addEventListener('input',()=>{updateControl({scale:Number($('layoutSize').value)/100});syncLayout();});$('layoutReset').addEventListener('click',()=>{const row=activeRow();updateControl({position:[row.x,row.y],scale:1});syncLayout();});$('layoutAspect').addEventListener('change',syncLayout);
$('showOptional').addEventListener('change',syncLayout);
$('applyWowPreset').addEventListener('click',()=>{
  const previous=state.layouts?.[layoutProfile];
  if(previous&&!confirm('Replace this profile’s movement, jump, interact and auto-run positions?'))return;
  const revision=String(Math.max(Date.now(),Number(previous?.revision||0)+1));
  state.layouts=applyWowPreset(state.layouts,layoutProfile,revision);
  save();clearPrepared();syncLayout();$('layoutStatus').textContent='Right-thumb positions saved. Prepare and replace the script to apply them in Safari.';
});
$('layoutPrepare').addEventListener('click',()=>{
  location.hash='installer';showPage('setup');
  requestAnimationFrame(()=>$('installer').scrollIntoView({block:'start'}));$('prepareScript').click();
});
renderLayout();

const euiCodes={test:'!EUI_TJ1wtTnou4FrDNy74yJYtnuCHHMswIzB3hvSvI1ISKRKCdbM8FVhjz7yhGzlSDMTpWty9jLJox(oxepCPkc9DIurfCEW0lvJr6Dve4pRRzmZYCSg)WLkVaufwQPy2fLvcPofGIqc4NkP5e1z3LXQZj5a8eeopxWvWpY3dDgJruLej5MlEFMgULzyPzlppK6B1yj5Im4SgPnbvRiZy07VhlZxQ3XijaAOb9ugwPOzDGtqLca2C7lleBFpJLyu1vorhHMJPM7X(nHJxXSkgCLRQ1Ab)l0CDbpyeyUE(nyNtOBk0nGbnGlalHY3W9bWyeVU0QSCpZ6iZ6RfBHLtTYwiPeUgBSrL3iubS(EbaWScCJuS9dujX6du(O6k39GL)fvrxrzu9oJRJTfVtz1l3NNtZZj8Jm6ZC2KbD8b03ZQkWoTXhLXOz3Mwif1BksSXkN8m(RzwJtLyv7ci8Djz3kkp35VVTzbO7lP3tCwlOQMdohNjfPK7SH)auMOMRpCWWPw1mtiy5IT8dBepTN3Fzb2sW4coX5deY8oBk1QdoO0cWg4eLYWklO8ln(vcp)uC1NiR1o93T(At0ZaeJe16RwFnMVHCQGbbb(gNmZPkZnKcANMwzPCJrBWLKkCo4LjaHX5OYeLRWAdup)ClSX)1dEsxkWNhWoG7R3gn0K9gskCn(Vrm)nHyo(nIzFIzWBeZ3iM)MrmdrFDHRxEiARLg67BCBtqfocy00Fb8I97DmBSCHqrTmUJMKievjOCni5tp7ZPNDTHFljSfnGZUkn9Q5Gqq3XTzeOD8Gjdk5)kKq0Ob5MVcj4nA8XEXQJo()Uwm16EoP)aAFagl0mkxY(JhZ7govNibwIXdEcCBh8Ntqvm8oYpH7Sf0OgVZBCRM8U4iJ1mbPXYne9ltopsmqa3jN)JslW6IHbKFPY4DpsiHO1ISA1lumbJcBd3qjL9MOL)K(XKtBkWmhZXBS(FiDllVC2q((jDvIEHAqNv4fFILSe1iD1XDu8TvfBzrPhgBhY2FW4eHIP91dZb4gY0jOtpGfz(rPMhQm4OD3uIrxPqXfB1u)jpQ7tesvHZmDQcSDQW8mO9tQyqv2bvucrCcuWWw(qbL0A1M2A7Ew0MALjDannks3Fj0tSZaJq1ARy7mVi0nTihmUEh75mn))3nnOcaCtDMg0kQE96dXTq0m36dMv3rEoJA0VbgLllkOFw01eLOwMr641vsAjwU7ioExFQrX97t5zyHq7ynOajczjwd2rwn8XDvvgBYSHR7VXgHQTCMi7wi)81Mlg43MlIv6h)E4NtpJT(BNh(R8r9w93GqdN8Rr5a58eU4)SMO0PsC2TUQu(OVnezqXKrOV)uT8J7A60t5IrPxT46l(45PduV(WUsYr9kM5A206yAQJSAJBUXr)ryOB2dnvZihn8wesS6FmdV(9E74cSqbETOCOV7vREaV1jVV0emdDdt5aNJV78(AVzox7gFeMU(MQKEhDjmOkJzkg36jFC45d4sO)XCIMyZa8r5Lp88Xbq12c5sMCpyQ3M8yhsxb)NmwfzS6pDwYqFrpuBd4WWoprtVthF2lECF(C8i34lUYaNBM6RxwFKfDzfHXANZ1bxKlN3oLODmv3mIX9DhZPCOaqLLww277duuahx18OGWPpJ5(K5npkYhDs30lwZfuLdJXENwINPTVqXzrjlwMyJmn1(K5QuRbeoyUGcSzKLXOm3h)mzxgkeC6fVYWMFCxuBKJadkmmsWZn)E)8TaNlC9WmTqenhs)WDV(i1wybERcmSj82MU)3K73)da',hide:'!EUI_TJ1sxTnou4FrmNyN4hrzv5HlCOPKHyM2zPITsSguKCLKje4W)95kjBhBsyMcLfDbRW(ZkxDF8DFXJxQIq3rKkQGZho5s1iKEBjb(ZYkgZ8AowJF8sL3qujwQPy2fRlfsDkafHeWpvsZjQZUpJvLtYb4qeopxWvWpY3dDgJruRjsYnx8PmnClhJLMp55Hu)OcljxKbN1iTquLICmJ(Wdyz(C9wgjbqdmONWWkfnRfmeTwaWMBFEHyZNySeJQUWj6i0um1Cp2NjC8cMvXGRCrLwl4FJMRl4dhaMRNFn25e6QcDn4WAWzGLq5R4(aymIxT2QSCpZ7rM3VwSbEDIv2cjLW1yJnQ8gGkG3FqaamRaxjfBoLkjwFGYhvv6UhS8VOk6ckJQ3QcqCcytw1cZ2G3QoNMNt4P9T5ZCMKXtmAh6NyLfyNY4JYy0SBtlKIQvfUqLtEg31XwBtLy16ci6Djz7ckp35UVT(fq1NtFG4mwqtnhCkotksj3BJ(drzIkUE3bdMyvZmHGLl2W39H4jDC(ZlWw(fxWjoxGqM3AtPwDWbLwa2aNOugszbLFPXTs45NGl)czP2P)U3V2e8maXirL(QLxJ5RiNiyqmGVYjZCQYCdPG2PPLwg3i0k8Asjoh8YeGVKyDuzI1lWAduh)CdSX)1boSnd4R9ihW915d1SKNmCu4A8)Gx(7bVC0h8YU8YHFWl)Gx(7fVma99zUg5bOnwwOVVXTfIkC8VOjhGwewh82JxKCyErtcWOhpit6)I11J30iNG3j5e(ojNO3j5e)ojNX)6YjWihVb)Qc6jxfnSCMqrTvAE28JbOsbLRbk1jN910ZU2uxtsyZQbp(Q00RMccbDp3wjeTLpmSxN(3GeIg0RM8BqcEdg980NYND8)FTyI19mU7y5NcldygG3KY0F4(B4uDIekpy8GJHBBN)mevYWBj)eUZgqJACK3Ogn5O4iJ1eI0y5kI(1jN9edeWDY5xuAdTUyyTOxRmoApHeGwkYQuVsXmCqqt4g6L8KjA5h2nMCsDNLPyoEL1)d1zZYxFCF((42wqVsnO1k8IhBjlr1sx98jj8TTdByrP7wwdkZ)OXjcDr7QhMdWnKPXOt2Hfz(rPM1t7D0U3umIcDvSTr9d3BQJiKQeNzMqzODcfmpdg7iv0R96l1kjePGMznQttxDplADxYKwG6reGsvWWqTwyeQsBLBR9fHUPbzN115yT2wsFBZ)DW22vw8TyAqja4MAnnyiKQLl3f4Gc0U33zwTh5LmQb)gyuU0OHDtJUMOevYmslXUusxJLBFgjVDcLbXDNqXZqdHbX0GcKiKRXAWoYQGhUVS0ytMp4M7ZyJq5wotKDlKG(wtgh63KmIv69)3G8s6zS1F78WFNpOZB)ni0GW3hLdKZbCX)zfrPtL4SBDLP8r)OpsVQjdq3DOm042UoDuUyu6vZU(IpFEAp1RlSRMCuNQzUUnnoM6cjlw52yyWFee4M6ut1mYZgBpcjw8pMTwURZxCbwOcVwSUVV7nREaV1jVVvhmdCJr7aNIV)8UAVzWh7h(mSw1nLjDo6CyffgZunUXtUF45u8AObYuIMyZa8r5RF8LJdGQTbYLm5EW(o15XoK2k(hmwfzS6VCwsFFrhuBh4GGwprDZthF2lEux(C8a38lUYaNBM3VtwFKfDEjHXA2WXbxKlN2SFGDbLeRuI76oMs5qbGslTCDNN3rrbCCz96GbtEbZ9G5n7f5Jg3o(I1Cbvz3cm3RL4J12DtDwuYS5j2itDTpzUYnLBqVbdkWMzwgHYCp8ZKDzOqWPN9gdB(XTrTbocmOWWmbVu72U5BdDUWL9Z0cq0Ci9d3U3zQTWcSLkmTjSvB7)s6NE6Fb'};
for(const [id,code] of Object.entries(euiCodes)){
  $(id+'Copy').addEventListener('click',async()=>{
    const field=$('profileCode');field.value=code;field.hidden=true;
    try{await navigator.clipboard.writeText(code);$('copyResult').textContent=(id==='test'?'Visible':'Hidden')+' layout copied.';}
    catch{field.hidden=false;field.focus();field.select();$('copyResult').textContent='Select the entire code and tap Copy.';}
  });
}

  const warArt=[
    ['Heroic Strike','#cf5525','M3 21l6-6m-4-3 7 7M8 14 17 3l5-1-1 5-11 9M7 4l1 3m-5 1 3 1'],
    ['Charge','#19779c','M3 6h8M1 11h6m-4 5h5m3-12 10 8-10 8 4-8z'],
    ['Rend','#a51d35','M8 3 3 16l5-5 3-8m4 1L9 21l6-7 3-10m3 2-3 13 4-5'],
    ['Thunder Clap','#3769c6','M14 2 6 13h6l-2 9 9-12h-7zM3 6l2 2m15 8 2 2M2 19l4-2'],
    ['Battle Shout','#c08b28','M3 10h5l8-5v14l-8-5H3zM6 15l2 6m11-13q4 4 0 8'],
    ['Hamstring','#9c4e36','M6 2l6 7-3 7 8 2v3H5l2-11-4-5m11 8 7-4m-7 5 7 1'],
    ['Overpower','#994595','M3 21 15 9m-5-5 4-2 8 8-2 4zM4 6l2 2m-4 4h3m11 6 2 3'],
    ['Execute','#ae2520','M5 21 18 3M8 6l8-4 6 6-2 8-6-3 1-4-4 1z'],
    ['Shield Bash','#227c89','M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM12 6v11m-5-7h10'],
    ['Sunder Armor','#99702f','M10 3 3 6v6l3 5m8-14 7 3v6q-1 6-9 10l-3-2m5-17-5 9h6l-6 8'],
    ['Cleave','#b34634','M4 3q18 1 17 18L12 9zM4 9q10 3 11 12L9 15z'],
    ['Mortal Strike','#822842','M4 20 19 5m-5-2 7 7M4 4l16 16M3 10l7-7M3 15l6 6m6 0 6-6']
  ];
const barPreview=$('warPreview'),barTray=$('warTray');
let warExport=null;
const off=new Set();
function warLayout(){
 const ids=warArt.map((_,i)=>i).filter(i=>!off.has(i));
 const cols=Number($('warShape').value)||0,n=ids.length;
 barPreview.replaceChildren();barTray.replaceChildren();
 barPreview.className=cols?'war-matrix':'war-circle';
 const inner=n===12?3:n>=10?2:n>=7?1:0,outer=n-inner;
 const r=n<2?0:Math.max(.5/Math.sin(Math.PI/outer),inner===3?1.6:inner===2?1.53:inner===1?1.02:0);
 const unit=Math.min(28,98/(2*r+1));
 const key='1234567890-=';
 for(const [j,i] of ids.entries()){
  const [name,color,path]=warArt[i],b=document.createElement('button');
  b.type='button';b.setAttribute('aria-label','Hide '+name+' · '+key[i]);b.title=name;
  b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg><b>'+key[i]+'</b>';
  b.style.background='radial-gradient(at 38% 25%,'+color+',#281811 80%)';
  if(!cols){
    const radius=j<outer?r:inner===3?.58:inner===2?.5:0;
    const a=j<outer?2*Math.PI*j/outer:2*Math.PI*(j-outer)/inner+Math.PI/2;
    b.style.width=unit*.91+'%';b.style.left=50+unit*radius*Math.sin(a)+'%';b.style.top=50-unit*radius*Math.cos(a)+'%';
  }else barPreview.style.gridTemplateColumns='repeat('+cols+',1fr)';
  b.addEventListener('click',()=>{off.add(i);warLayout();});barPreview.append(b);
 }
 for(const i of off){
  const b=document.createElement('button');b.textContent='+ '+key[i]+' '+warArt[i][0];b.type='button';
  b.addEventListener('click',()=>{off.delete(i);warLayout();});barTray.append(b);
 }
 $('warCount').textContent=n+' of 12 visible';
 $('warCount').setAttribute('aria-live','polite');
 $('warPrepare').disabled=n===0;
 $('warLegend').textContent=ids.map(i=>key[i]+' '+warArt[i][0]).join('  ·  ');
}
$('warShape').addEventListener('change',warLayout);
$('warReset').addEventListener('click',()=>{off.clear();warLayout();});
$('warPrepare').addEventListener('click',()=>{
 const c=Number($('warShape').value);
 warExport={revision:Date.now(),cols:[3,4,6].includes(c)?c:0,hidden:[...off]};
 $('layoutPrepare').click();warExport=null;
});
warLayout();
