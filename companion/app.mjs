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
function currentPage(){const hash=location.hash.slice(1);return hash==='forever-preset'?'eui':pages.includes(hash)?hash:hash==='installer'?'setup':'play';}
window.addEventListener('hashchange',()=>{showPage(currentPage());if(location.hash==='#installer')requestAnimationFrame(()=>$('installer').scrollIntoView({block:'start'}));else if(location.hash==='#forever-preset')requestAnimationFrame(()=>$('forever-preset').scrollIntoView({block:'start'}));else window.scrollTo(0,0);});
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
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.206 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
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

const euiCodes={test:'!EUI_TR1w3Pnss4)kZFGmhqacq(jm2moRnXEaL1z2xMtJuBqRfDZ0TuWeF8)9TU06gxMn2BYUZEo5jJk1Q6QRRFv1(5RT9d(S0yt0kvNZU22niB3gj8NhYttXhJfzINV22UFGgwNjjwAV8PO08yzC41w)arCSwzHv41o4Y0uPDT0i)47hfLbS8CHbFv72b2)ixyKVpcwl8zT9dYTYZtt(YxeM45z7sLtaQ9qQJtfwBsujr)G1AGmU7ZxP3oknDckxlyw3pyQib3h63sLyrkjyWwUipltRUpjoBLYBaC2A75ODLmz5QmhXooI3bNKe1sLhqCqGkFnjSQ24Z9XNNP3cpEgXBTjrQYe4z02UvWk45VObcPedxA0BViXijDG1liFdVpcZFpXMSijnjBhQ6s3k2zj5I)5vjXXs1Eh6l5ZesTBf1rPBwjyPXliknj6XWvgD(YvtiBfZpuFDoD4StiXEfy(UwUBrII0r9cEKFyci7Zt(IKpTGOIlCQiYOdLpLfsKI05QSQf27msmJ060y9wv1lgCwnT)8vcYBsPvswhOnXLNjwgysHRGZGsATOl4Qe11OEvQIhl2CJ8Hmw(5NNHwpKWGaDE2TpmtOwkhRtbJGAjZZ4elUdHG0LLSXYkVLI1YnIyqllbhgwrfPxVqKHKQPNliJ6VAK9ldb(qdVdy)Q9cNBYlOtkSnE)WX8VioMD)HJzDhZo)WX8hoM)fZXSxWNUJRL3lyl7g6HQn)GvSdy)ZoIFrVaLe42bUfHh3TOiaO7Zh9l(Z4ED3MWd8pkyCVVxm2)7fJ7)9IXd(EX4HFhyCpKXTB9DGZddMNjurYJGt9BqsUMjU706ijUzIhlX9EjQpwG5Bn)9jsQEKCONiR8b6r)G7Kz)3qjszDoO6xV)9kXtKDZ7VmkXx4ZLWCN2MqB0EDr1lyJorLb6WXx(HWlNH12nY07Cep)2WWBNcmj4jf5ufSt1Fqd4UVbo0U1WgatElSOBR9lHW8OFq4T3DZLtcBWKAurUm03XM31EiXNMHSVc55DEDh0qVuZP9vXg)UfNSoqXr0UnSExZxanMJ9xJ1ZA279hvjztmqPB00oe2YkdTFWMuXo5xHSuqKKLHfNO313JpszcZsz2RJn7ZfWpKzZ)zmZRlYSobBETS4D7ZJEbpOJYTVsU0UFPHYRfBOEfJ3ORZImk3iCJlzqqcavIcQ96YGgJH3I2qeCzdyN2mbeTxJ6lezxUXsVGc7EyLTl0PZclp3Hhys4Iz0lzc8Ox0wlNnU0zcsM9aUxC2Z2((CUOvsrA2QIAqDP(eYkfwhU3n6TsJBn92Z76BkFRmV7X2IsMVn2w45ThtBDmM61EpM2(qM254XgFdzpMXWVEgJXUEsMkuILSbTxqu86ZBwMyyzZlVYyKwLjxhqbA9dYZOk1Vr24HXReFyH0UpGapQOxreyy5adFgnxqLZ6hf8LkmozyW4kA9XpieNfAJLwUltAeNsolnHs1pWUreHie6qgfOycuVpu3O3UtaP0pWcL7lKMIokBtuDDOnPKGR0oqWRvPOIFtPPdA6eGD4aRc755ll7fQuHuAskvh9d(ybLkLrTLDkvr7)FxvanyN)Wdv(fqFb8ZvQHYLCcLGxR)3ReOkrDXkeG85iAdp6Y86upBWmPvNBiOpCG1gtYAHz3EbzLTO3Aq9w0Bt5OBrjHMOnRfzWHnkh(XtB20m7eQiamnQuD0JGf6TMtPDzYaH9iDhCk5CazuyZWNuTQ90VbmTtVVnchWhw4wkvsJi95)SnTOgZE9jC1TZE))42peo6Mx4daMYV(PeXacRZUfhNtYA5(QGtVJ9qBWj0q(Kga9vMVryEm8BI(Ohw)5axUFnxAZcnawgU6JxWF0KsJS7Tc(8X61Bqju3Ac3aeN)S3)lx1e(FDYmkUHEfYyNUN9sDhfpFsPTyjpcXw)CpxJGzjzaiUMZXRFGEX)eBH7Z1Ed7OJOO0RBQ7EZIh4LW8Z1WARECNNmXPINUQU0J9fsV4xGEm)4Mj1w68iJonfRowRR5UOtwS0S3H7Rfx7Hg4leRbKftLqQx6YcdIx)8PTKWHdCLJXuE5Qmx6tMcvd)Ow6VQ(866x6k2XJbfY((T751yqJ(fi5r))RW(5RLOTVlQqMMwFGP9dwfBMwmCbAENCw4b1vfttuq60nKt96A)UE4kqZbOV3zN44E0OUd8Bgu0BY7g2)mwuQM(Xtzqphz0af4t0K7MpHZKWLBmqbd6a0RbAXvceqA3Gi(hFnXMOdiS67EJMTQ2ZzRgAbaaENAQpncwzC8p08ck7fKedoQIYPytBpkI4IqxZGTaQoEBrVJwUoRk(SlKqVpUrc5xsDEMrQwwoajOrS4KSZ1pvD)jVCq76FahYEQiJAu7u3b(XI76qWtOpLrEXhmU8auh8Q6fK7uuDSGAFxAbGkkbvjQClLQJ0Sxt0PO4nmk7csOVoB957MG)ooFi3bZ5eD6ohiTRHFDWsWe1NvZlGF2HUhaa9g)vxbYAkkVfwtpQ7OMkWzIKQoDB2MehT3MjvyeC0IGO35oizUzNT0OZ3mVgmnqDs0Mr1aRi3MjJztZwbP2PqUlU9(pqcqUkjZ9QUboQDk(IKys5WELwTjBQogVWNz3EZL09OvAmCdKfQ9MTBsTw)kYfx9I6TScAC6f4adVFLunhu5tQwpsoK0Tw(cHiQ3bYHrKKr(wvis7YV9JhPO)xvyB7E(vTS5gRw(3kMH(bnsSsJqbGLptcPvJLoWRXjwCmfptQatXRQh1xHA3NadzJePsxrNNUfG5lZOr7GpVZ9SNV7(rRbb3s9aqeqSVnX66MamTxopPEffMnGBWiOt)OvtiveyjIPwoQNCLMIZcG75zHC9)TRGJDOgTOSJVEJu97B1MuAy5SOGUapt(F6my92PjqMf1sonFYO1UNd5Mfmsc31TQX4uKNCyU)Zfl5ruTqSCEPEcNEo8CQMpSDPiSUL0Qh50cPcPbYxJxgy1cVGntUGHLqycFvNILJiWQJ1ga)8KI9AuEMg3RjfRASaYlbWXQLhZN3Qgxcl(cpSZVL0nyUEt2o4lLlre32WcMHQ0)wU6XXGFyip51gyzYkgv3qOfTNWSQVpMuevJzWdQj4irnrcNYXP684FkuNhT6N(0Dhc0p4ks)KsvqifHVdJgA6zYUAsdXB8LV9xh0mOMDYxaTStbka9dUmQShBNOjg1d(q5Ajf7zPGDOgvEcArH)uKL1VhBuxdmZOQN0U1p3YVFzI7IFVO2VXVFi30ZPbQBfFwg)gYbCWy6bHKSayofNnat3NKMwNe4jGpTVHjJBL)Png5guqeqPgvnGvDPWFQ5LUuKp9tq6LzzGQ2sGGwxPWPgBGxReBUmEzrE0xCnIxVDh9n8)wCpSXU3iD7I0q)VB0GzB68j1PDpgBpDU7g7Zn3lm1gjCF(7D0)TImx81rmWDd9JsLMSQ79Qd43iHCsXq)9Zbhr7OflmYpNaXe3iwitT0eJ5uuhoKTeLLUKKBvP7ybvd)ct5uDDBTCBCXA6ucWH8RqzaGS8eSltMCzRHJWnbtBMBKOgc)pu43v4CesRYn36NhCgBWq)1HohBiTzkXULrXhP7yeuZ4etuQS5lpeH(emQmMZ((qTFxFMcfcYqwPtaHWdv5)IJq)vLhseGLnSjU0HfHT4f7X)dD8Aq6F8(RB5AU2Rrdh7WKfhBUan1NCV(uwu(aGpErUAPuRWtq1SJg9WdjpjTv9kCHuaGDclvf3w0dSTcN4Lk56DqQYkkKi5OWnADxAUnCRMEbdpPK6kJuY0pS5sJyPwnlbVp2Jpj43djXqNWIouG89fqDWe2vZ5qYFfFkMtrg37(F)PVREAIjf2N55agQj16FCGdwPf5rzZ3meo7J7mK05OJABWnvSP4IHHgpa2nhQvrERa(3gdhbs1hBeBFU58gHAcIDaCaGvJMngF2iItYTQbm4YsCnDDt9XebLIvQo(TAGZXLFI7VE(JjQB06hrxFTXn)Xbf)7bDF5AqJ)qQMreorvctqrG9KRlRCvw2yqvvJQAgD9oZDH0mQWBOZtTrKzFMJDjD8urw0QN5K(CB6vu6eGrvWgEoQdHp7fAeorPy91QZYl)la',hide:'!EUI_TRvBZPnss4)k7FGSfiabi)jm2ADoBh7duoV79LTgKgd6Syg2zKcM4Y)3V(LrVHHTIDsUkxv5tg1Aup90V(094NU0om4tsJnvRu9o5sB)G8DBKWFUVildFmrKlE6sB3HbAyDM0eP98hJZksKjrxA9dejjALfwHx3GZZYK21sJ8JVFsCoWYtfg8vD7gy)RcHr((yyTWN11pOWkpnl9ZFwysMNVltgcuhGuNMjS204kI(bR1azC3NVsVDswwikxlywpm4ArkUp0VLkXImsWGTCrrEUwDxAs(kvVoWzRRNJ2fY0LRYDe75iElCssvlvEaXrbQI1KWQ6IppeFEMEl84jeV1MuPkxGNrB3obRGN)SgiKrmCPrV9SuJK0bwVGIn8(im)RuB6I0S08D2bbkjCMiXsKTvSZErAsIuf1(mFoFKqnr)AQtY2SsWcJxqCwA8drRm6ILRIitfZpuDDkD2SHKuVcSExk3TivrQObbpWpecI(80pl5dliP4cVweB0rYhZJisX6cvE9chCcjMXADwIERQ(fJoPHYF(kb5mP0kjRc0MKQZeldmPOvWzqjTw0dCvQ6suTkvjtfBUsEFol)8ZZqJhsyuGUi)M7NjulLt1zGnqTK5zsQf3Hiq6Yt3qEC9dwkwl3isaTSe8xcjfvSE9crosQHEUKmQ)Aq2Vkc4dTCoG9RXlCEjpJ(OW249t)YFm8l7)t)YM(L9(PF5p9l)XYVCqWVFlxiFqWwYl0ZdvB(bRy)VHN817wu6)3)Pd(f)DCFF3M2(hLmEW3lg7)9IXd)EX4rFVy84VdmEaY4UD(oW5XbZZfQy5baPUpF9D78leIWJMK7RkV9E5PpuG5Bn99rsQEGCOhiRC4H0J(b3kZ)FHsKY6SVsKj(3Reps2nVFyuIpZNlH5wTnL2O9AHAqWgDQkh0Htp)drNpdlTBKz36iE6nrr3CnWKGhvKtvWo1WrTa7(g4q3oJBHl5TWI(D2VecZJHbr3C7vNhg1IjnOICzSVJnVR7yIpTdzFfYZ786pQLEPHt7RIn(9lpz9GIJODBCZwMpd6khBUgRN1UX7pQsZdnqPB00og2YAdTFWMmXo5xGSusKKLXLNO3n0Jps5cZsz(RJn7ZfWpKzZxhZ86JmRxWMxllE3(8yqW964c7RKlDhwzO86WgQxXSn67Sitkmc3SsgfKcqLOGAV(mOXe4TOnebx2c2Pnxar7nO(mr2LBSYlO0UhvB7IC6SOQZD0lmjCXm6LmbEUlARLZgx5mbjZUh3lo7zxFFox0kPilFvznO(uBc5vcRd37g9wPXTMb75D9nLV1M39yBzjZ3gBl982JPDoet96Uht7(sM27WXgFdzpMXWVzgJPUEsUwOelzd6GG4K1N2UmX4QMxELXiDQsUoIc0gguKtvQFJSXdJxj(WcPDFabEurVYiWOQPf(eAUGkNnpk4lvyCY4GP10gIFqeoi0wlT5U0ioLCwAdLAyGDJigri0JmkqXeOEFKUvVDhd1IFGfQ3xkoLTu2LO6ArlSIGR2oqWRtLSIFtLTd66eWD4qRcB6PlRAgQsJuztQ0hdd(yjLATrJLDmDr3)VxxaTyxC)91EgqNb8Z16HQLuPfcBN5UZ3aTqDtgVjLavlQpwJaKphrB0bxMxVM5dMjT6cdb(HdT2ysxlm72lmRQj9oJA2KExklDhknuO2SwKdh24c4hpUzt78tOIaq1OY0XpawO3AwLUvPde2d0FWXKZrKrHnd)UQtJN(dGP9g8Tr4a(Wc3sPsAezp93TPLvz2RtHlUz27)338HOjx9mFaWK(npLikqyD2T4aDsxl3xfC8DCaAdoIgYN0aOVY8ncZdrFt0hdWkqVWL7FwiT5rgandx)Xl4VAtPv(9obF6q5kgvb2THWncr6p79)2fTBaOjzgh3yVszSx)tEUPJINpP0wSKhIyNFDGRvW80Cagx7j5nmqV4)GnX9PgVHD0rCu61T1DVzXd8sy(5AzTZaU3tM41IhVOP0JDgsV43GUm)4MWglDESrNLH1hBK1Tp6KLin7D4(sr2(sd8zI1a2IRLqQx6Ucdsw)0XTKWHdCLtWuEfQCx6tMcvf)Gw6VOo967x5k2ZJHfY((Dh41AuJ(Ly5r))lWo6BKODOlQqMLvoYuM8QeZ1LJxGM4jNfEutvX1PkiD6gYPEDJF3mCfO5G0p4KJCCpyu3l8Bgv2DY7gp8ewuQN)XJ5qxh50if4tu4TZd5mjC5gduWGoadAHxCLaHK2piM)XxsSj6acR(23OzRUbD2QHwaaI3Xqn0kyLrYFF7lOCqqAc4OkQMJnT9OiIlcDnd2c464Tf9o646TQ8ZotcD)4gkKFf155gPAz1iKGwXssZpvxgm6nIHF3QH9pGJzptKtTQDSRa)qXD9i4j0NYqV4dgxEaQdErZcY9kRowsDOlTaqfLG6evULs1rA3Tj6uu(ggNDjj0xNT(8TtWFhNpK7H5uIoDRdK21WVoyjyIgYQ5fWp7r3eaGEJ)QlazndL3sRPh1FuBf4mrADVUTBuIJ27YKkncoAXq07ChKm30ZwA0fBM3aMgOojAZOAG1K7YKXSP5RGu7ui3z3C3hibOqLM7Ev)ah1ELFrAcPCyVsR2KFTobVYNz3C150fPvzmCJKfQ9MVlSrZFL5IRFrZMwbno9cCKH3TsQMdQ8W61JKJiDRLVsiI6TGCyeP5KVvnI0(8B)4bk6)ff22DGFDtBUbRv8TIzOFqReR0quay5ZKqA1ePd8AsQfhuXtKkWu(QZpuVluPYbb2yrM0v05XBay(YCA4o4Z7Cp75p6KQiGg1agXeqSVTX66MbmTxopPbLfMnGBWeOx)4vHKkcSejulhntUsZXzbW9I8iU()2vWXosJwu2XxVrQ(ZTAtgnUCwuqxGNi)pDoSE71PqMf1sonF6K1UNJ4Mfmsc31nQP4CKdFzU)tfl5HuTqSCELEcNFo8CMMpS9PiS(v0Ag50bPcPbkwJxhy9cpJntUGHLqycFzNILtiWQt1ga)Cy5EnPixJ7vy5QMkG8saCSg5X85TQ11WIVWd78BjDhMR3KVd(s5seXTnQKzOk9FuOEyk4hgXZETfwM8YH1ngAr7rmR67tifr9Gg8GAcosutKWPCAMUi5xI0fXR(LF)2xc0p4cs)KrvqifHVdJgA6zYUAsJX78LV)xh0mOMD6NbTStbka9dUmQShBNOzgna(q5Ajf7zPGDOgvrkArH)uML1FaBuxdmZOAM0UZV2XFyvI7YFVOXVXVFm30ZXbQBfFsM8gYb8Ib1dcjzbWCkoBaMUpnlRjjWtaFAFdto3k)JBmYnOGiGsnQgaR6tH)uZl9PiF6NG0lZZbvTLabTUwHtn2aVwj2CEYYY8Op7AeVz7o6R4)R4UFJDVH62hPH(FxPbZ21ZdBs7om2(65U7SVWCNW0yOWd5V3r)pkZCXxiXi3D0pjtAYRV5REGFJeYjLa93phCeTtwSWi)uketCLyHmZsZmMtr9YXSLQS01KCJkBhlOA4xykN6lCRJBJlxtVkaoKFfkdaKLhHDjm88oJNGBcM2SWirne()OWFQW5iKvNBUZVo6e2GH(RJDo2qAZmIDlJtoq3XiOMPPM4mz7x(se6HyuzcN99(g)U5mfkfKXSsNacHhQQ)dhH(RQoKialBuBCPJldBXR2J)x641G0)W9x3X1CTxRgo2Hjlo0CbARp5E9PSO8baF8Sc1sPwHNG6zhn5(7tFuAR7v4mPaa7evPkUPShyBnoXZvY17GuL1uirYrHB062ScB0wn9cgEsf1vgPKP)YMlnILA1Su8gzp8SGFpKedDcl7qbY3xc1btyxpNdj)v8PyofzCN7)(NHU6PPMmyFMxayOcB0)4ihSslYJQMVziC2h2ziPZrh12GBQyt5vddnEaSBouRI8wb8VTgocKQpXi2(u75nc1ee7a4aaRMmBk(SrKKwyvJyWLv4A67M6JjgkfRu9870cNJl)e3F98hsvxP1pGU(AJB(JJk)he6UQ1Gg)XunJyCIQeMGYa7WlRQCvv2yuDvJ6Ag99oXDL0mQWROZtJrKzFIJDjD81I84vpXj9520RP0laJQGn8uuhcF2Z0iCIZW6R1NLN)Va'};
for(const [id,code] of Object.entries(euiCodes)){
  $(id+'Copy').addEventListener('click',async()=>{
    const field=$('profileCode');field.value=code;field.hidden=true;
    try{await navigator.clipboard.writeText(code);$('copyResult').textContent=(id==='test'?'Visible':'Hidden')+' layout copied.';}
    catch{field.hidden=false;field.focus();field.select();$('copyResult').textContent='Select the entire code and tap Copy.';}
  });
}

  const warArt=[
    ["Heroic Strike","#ffd08a","M3 26 9 19 13 23 6 30ZM5 15 17 27 20 26 6 12ZM10 15 23 3 30 2 28 10 17 21M14 17 26 6M2 11Q7 4 17 3M2 17 5 18M23 21 29 15"],
    ["Charge","#b5dcff","M3 9 11 11M1 15 9 16M3 21 10 20M6 27 15 23M12 17Q10 7 21 6L17 2Q26 3 29 11L24 10 27 14 30 15 26 17 26 23 22 21 21 17 17 16 19 22 15 27 11 26 15 20ZM15 12 24 10M23 24 27 28"],
    ["Rend","#ff9687","M14 3Q8 11 3 22L9 17ZM23 2Q14 10 7 29L16 20ZM30 6Q23 11 17 26L24 20ZM25 22Q19 30 25 30Q30 30 25 22Z"],
    ["Thunder Clap","#8fddff","M4 5 10 4 13 14 9 17 8 11 4 10ZM28 5 22 4 19 14 23 17 24 11 28 10ZM16 3V10M15 13 11 22 16 20 14 29 22 17 17 18 19 13M8 19 2 17 6 22 2 24 11 26M24 19 30 17 26 22 30 24 21 26"],
    ["Battle Shout","#ffce7e","M3 26 9 20 7 16 4 13 7 12 5 7Q12 0 20 7L18 11 21 13 17 15 14 14 12 18 18 17 19 21 14 24 14 29ZM10 9 16 10 13 12ZM8 15 10 17M23 9 27 5M24 14 30 13M23 19 29 22M20 24 24 29"],
    ["Hamstring","#e4b7ff","M9 2 19 4 16 12 20 17 16 22 25 24 28 28 10 29 8 23 11 19 7 14ZM8 9 17 11M18 21 10 23M2 25 13 13 12 17 30 7 18 19M23 5 21 10M26 17 30 18"],
    ["Overpower","#ffdb83","M6 22 3 14 6 10 9 11 11 6 16 7 19 4 24 7 24 10 28 12 24 20 19 23 17 29 5 26ZM5 14 14 12 18 15 13 18 13 21M9 11 8 13M16 7 14 12M24 10 21 15 24 17M6 22 18 26M2 7 5 8M10 2 12 4M28 5 30 3"],
    ["Execute","#ffab8a","M3 28 22 5 25 7 6 30ZM19 9 12 4 6 11 14 15M21 12Q24 15 30 9Q31 21 17 26L18 21 15 19M22 21 27 16M3 4 7 5M3 17 6 15"],
    ["Shield Bash","#a4cbff","M4 10 16 5 27 9Q27 22 15 29Q6 24 4 10ZM8 12 16 9 23 12Q22 20 15 25Q9 20 8 12ZM12 15 16 12 19 16 15 20ZM2 3 7 7 8 2 11 5M27 4 30 2M27 19 30 18"],
    ["Sunder Armor","#ffa573","M12 4Q16 10 21 4L28 7 25 13 29 16 24 20 25 26 17 29M12 4 5 7 7 13 3 16 8 20 7 26 12 28M20 3 11 17 17 15 12 29 23 12 17 13ZM5 8 10 10M7 20 11 21M21 22 24 20"],
    ["Cleave","#9affd3","M2 20Q16 12 13 3Q26 9 2 20ZM4 27Q24 14 22 4Q33 16 4 27ZM15 29Q26 22 30 14Q30 24 15 29ZM3 10 7 14M5 5 10 10"],
    ["Mortal Strike","#ffe1c6","M7 19Q2 7 15 4Q29 4 25 17L21 20 20 26 11 26 11 22ZM9 13 14 15Q10 20 9 13ZM23 12 18 15Q23 19 23 12ZM14 21 16 18 17 21M14 24V26M17 24V26M2 29 9 22M23 8 28 3 30 3 29 7 26 10M3 22 9 29"]
  ];
  function spellOutline([,color,d]){
    return '<svg class="spell-outline" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="'+color+'" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  }
const barPreview=$('warPreview'),barTray=$('warTray');
let warExport=null;
const off=new Set();
function warLayout(){
 const ids=warArt.map((_,i)=>i).filter(i=>!off.has(i)),compact=$('warShape').value==='2';
 const n=ids.length,cols=compact?(n>9?4:n>4?3:2):Number($('warShape').value)||0;
 barPreview.style.maxWidth=compact?cols*58+'px':'';
 barPreview.style.gridTemplateColumns='';
 barPreview.replaceChildren();barTray.replaceChildren();
 barPreview.className=cols?'war-matrix':'war-circle';
 const inner=n===12?3:n>=10?2:n>=7?1:0,outer=n-inner;
 const r=n<2?0:Math.max(.5/Math.sin(Math.PI/outer),inner===3?1.6:inner===2?1.53:inner===1?1.02:0);
 const unit=Math.min(28,98/(2*r+1));

 for(const [j,i] of ids.entries()){
  const [name]=warArt[i],b=document.createElement('button');
  b.type='button';b.setAttribute('aria-label','Hide '+name);b.title=name;
  b.innerHTML=spellOutline(warArt[i]);

  if(compact&&n%cols&&j===n-n%cols)b.style.gridColumnStart=String(cols-n%cols+1);
  if(!cols){
    const radius=j<outer?r:inner===3?.58:inner===2?.5:0;
    const a=j<outer?2*Math.PI*j/outer:2*Math.PI*(j-outer)/inner+Math.PI/2;
    b.style.width=unit*.91+'%';b.style.left=50+unit*radius*Math.sin(a)+'%';b.style.top=50-unit*radius*Math.cos(a)+'%';
  }else barPreview.style.gridTemplateColumns='repeat('+cols+',1fr)';
  b.addEventListener('click',()=>{off.add(i);warLayout();});barPreview.append(b);
 }
 for(const i of off){
  const b=document.createElement('button');b.textContent='+ '+warArt[i][0];b.type='button';
  b.addEventListener('click',()=>{off.delete(i);warLayout();});barTray.append(b);
 }
 $('warCount').textContent=ids.length+' of 12 visible';
 $('warCount').setAttribute('aria-live','polite');
 $('warPrepare').disabled=n===0;
 $('warLegend').textContent=ids.map(i=>warArt[i][0]).join('  ·  ');
}
$('warShape').addEventListener('change',warLayout);
$('warReset').addEventListener('click',()=>{off.clear();warLayout();});
$('warPrepare').addEventListener('click',()=>{
 const c=Number($('warShape').value);
 warExport={revision:Date.now(),cols:[2,3,4,6].includes(c)?c:0,hidden:[...off]};
 $('layoutPrepare').click();warExport=null;
});
warLayout();
if(location.hash==='#forever-preset')requestAnimationFrame(()=>$('forever-preset').scrollIntoView({block:'start'}));
