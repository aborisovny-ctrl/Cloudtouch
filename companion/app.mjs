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
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.207 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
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

const euiCodes={test:'!EUI_TR1w3TTns4)k9pq7rIIIsI(j5lQoBSJ9AXSUDFPhisyjUMcqfam2k(4)77Cb8MKC3y3KD7Eo5jloeCWG563mWp9E7O4pjn2CTsn4O3BdJDB3iH)Cxzrb(yMWjE692(JI1W6m5zs7zpMwuMjZsEVnkwKLPvwyfb9JpROqAxlnYp(UPPoGLhlm4R63p2(7LcJ8DPWAHpRFuCPvECr(N)SWKn3TTqodOoePEsHWAZtRjgfVwdKXDF(k9dtlkMHY1cM1JIVuKJ7d9BPsSOGemylxu6CA1T5zUvQGXWzRFGN25Y8LRCEId8eVgoj5QLQaG44yv5Asyv9XNhHpFJ(b4XJiERn5sLtGNrB)EXRGN)SgiuqmCPr)WP5gjPdSbXLB49ry(h528f5f5UTOQR4bXwljx8ppppltQ25qFgFMqQHnuNwSzLGLMG40I807twz0LlxnJSvm)q91X0HZoJe7vG579YTlYvKoAy898dZazFE(NL8PfevCHxksn6e5JUeIuQUu5Aw4WJiXmvRlY0pOAEX4JAP9NVsqEtkTsY6aTjR(mXYatkzfCgusRfDbxLREpQxLQSteBUqENJLF(5BqRhsyCSU0D1D3iulLNOlaJGAjZZSClUdjG05Y3yzL3sXA5grgOLLGddROs1RxiCiPw65kYO(Rf5O6qGp0X7a2VwVW7M8m6KcBtW3Dm)lIJz43DmB7yo47oMF3X8VyoMdJ)LR5A5dJFGDddq1wu8k2bC0rhWVyySscCBp3IKd7wufae(0b)I)iU32Tjzp)Jkgp8BfJJ(wX4rFRy84VvmEY3agpezC)EFd48K45oHkvEaCQFfsY1nX9GEhiXnt8qjU3jr9HcmFR5VFHKQhih6lKvEp9yu81s3)nuIuwN9Q(n8)Ss8fYUf8xgL4Z85syUwBZPnANUOggVrNRCGo8KZ(qYz3G12nYIR9ep(QKKRUeys8JkYPkERA04oWDFdCOFVjDaM8wyryVDlHW8yuCYvxFXzZs6WKwurUmjYZMFS)eIpDdzFfYZpgeo0ZRXbh11P9vXMOWQt2aO4iA3M0UR5tHgZX(RX6zD79(JQC3mdu6gnTtGTSXqhfVPqSv(filvejzPF)E1QNEJ5dLtywkDVognE8oSbCfz(8NJBrdqMniEZRLfTpzmtggFNoT0(AzZOAJvqp2y9kgXrO3QmT0i8JmzCCoaxIcSdczGJzWBr7icWSd0tRtar8TO(mr2NFS2tOY2N0y9s8kTK6ZDYE2eUGg9sMap(fT1YzKRDOGeA3H7fNbTFueNpALuu4wvvhkK6vWvlSESVB0pin(1mCh)RVQ8TX8UdBRkB(2yBLR3omT3HyAq)DyA)9z6GdhC8vK9ywJO2znoX3xYLcLyjBqhgNMT(4ULkMu3aZRmgPjdY4q80nkU0rvRFJSjiiGofJ8cPDxqbbuHVQiWK6Hg(eAUGQNTpk4lvyCYK4tAOnc)GeCEODwA9UmRtCk5S0fo1Oy7grkIsyazuGckqn)eDN(7EbyLrXwOKFL0u1vzFIQVlTz1e8L3bcb9Qfv8BQnDqJNa0dpGvyppEzD)q1kKAtsT6yu8hRO0OmATSxsv0))3vfqt2L3DxJFb0Ba)CJAOEjVGsiO3)7vcuLOqScbiFEI2KdUSGbTZgCJ0Qlne8hoWAJjFTWSDNGSQ205SY1TP3NYr3JscntBwlCWHnTe(XJB20n7eQiaCnQcD69Gf6pbWKbtQYhiShOjHxsuht2f2s8lmMIQh)vMR)jeWwaEQfVLsL0ikEQ926pi7TX73ZW5xDZ7(Nx9HKPx8mFkWu)TpQiEqyD2hWr7KVwURE4pCthI5WEbnvePiq3M5BeM7t(Az3G9859Da)7LsRlXaiB4ArbX)ExkDY13l(thQ7VX1GFBjFJrK)38UF(8Une0MmlJtcQKXbHh9CBFMbrKEBXsEOI9(Pq)GrD5oasx3r(nkwV4FHn19jz3z(bfvamv61DvFVzXd8vy(5BHT3qUxuM4LIhpVT0JDksV4NHUo)4MzTw68uJUOaRv2Qp6q0vltA2zSLFPOC33aFQynGZ4sjKiMU(W4S1pTRLCsCU634jlsNpWNodZbwQC(8PmfQO(bn2Frn)fgnSwvgWOe9radd6m9XOkO9yuW5yt(TY8oYhBilkApf1rXRYmxwnXbAiOuDI7AnbzIRJBRDUmxb5B3q(5RB972XXanpdgE0lC8pyS4EUsJRAE5hNm6iwuAgrYJoOPehj08jC21ZNXPy46rgOIcDag2bo5kbIynmoL)Xxs4k6tcR(63OzSPhE2kIweab4lnAOoXV8DyCx3BXCyCEg47kQh1nT9OiIlc9wJFaG9XBl6T0Z36v1NDQeAoYp3OOAQZDgPAj4Ef6NkNml3DS(XMlz5596P)d4K4leoQtUx6IYpuO4ac)c9Pm0m(GX1nGQKN3UI9GQANvuh5ZuaurjOPKTFPubMUnJIofvVHHHxrc99zRpFbg83XPi5wCoMOtxmbPDn8RJxcMOrSAEb8Zb0LfaW74V6Cqwlq5TYAgqTp1vbEJiVPv4U9rf1JR0sKQmcEAPq08CpMn)a2wA0LBM3chhOojA3qvgBi3NjJjyDRGCzui3PxD7hibOuL78Vkm2tDq1xKNrkhU9tR24UuNH3k0nxDXz0LTvBm8tTfQi72oRvVHvPNBEr7EAbno9cCQI3UsQMdQ8znRhjNq6wlFRre1Rb5WiYDKVvdK1q(TF8aqb(IcB7pSoUnyyip7TYVwmd9d6KyLMXcGB)gjKwnt6r3MLBX5y8ePcmvVQDuFdS(icIKnvui9fHE8kOpaPJM9d(8w)Zbr(lrTfgDo5prabh3fmSFmX0E59KgwvR2aUbtDor6QzKkcSezupjTtUsJ5zbW9sxcdj4HvWXorJwu2XxVrQ(Th0McAI6SOGUapr(FAhSE7L5qMf1sonF(01(Nt4Ujmsck2vQtWrnpB)C)hlwYZWAHy58A9eoID45cnFy5KFH10Ah50dPcPbkxJ3yyZcpLnt(GHLqycFFOILtjiSNOna26zv710sNg3RzvR6ebKxcqO1kpweVvDUPw8fbyRHlPR5C9g3w4lLlrO42KkMHQ0)wP6(ta)WeE8SDG34QML3eOhUhXSQVlJuenZHiaQj4jrDzcNYtk0Lz)qIUmD1p8lxVFhaXNt6NcQccPiI8W2qtpt2xtAcETW8ve7rRb1SZ)mOL9kqbOFWLrL9y7ensPHWhkxlPyplfSd1OkZrlk8NQSSmOP(aubiwr1oPDVFQx0O6e3v)ErRFJF)KHmUNxe7Uv8jz2BihqdoGGGjEKXKfaZP4Tby6(8II2Kapb8PDnmoUx)h3yKBqbraLAuTawfsH)0CPcPiF6NG0lDoqvBjqqRBu4uVoWRvInNLTSkp6Z(o1B3bK(c()DU72y3zMVHin0)7cny2UC(S20UfJTVCU)A9ln3kmTMz8i(790)1QmxCdmJ9xJ)0cPX1C5yda)gjKtkty2ohCeTtxSWi)uoetCHyHSWsJuMtrT)u4Yvw6MuUsvSLfun8lmLtZDY1ZVXvRzqnahYVcLbaYYJWUmB2z9Mmf3emTzPrIAi8FJHFtHdAOOj3CVFA8rSbd9xN4DSH0Mfe7wMMDG2MrqnNKBslKDF5(i0NHrLzC237A972tCOsqMWkDcieEOQ))GeA5Q(qIaSSjDXLoPkSfV9p()6Jxds)dp60E((Td60WXwmzXHgyqx9jpbaklkFaWhpTuTuQv4jOz4stV7U8hL2MEfovkaWoj1QIRQAl22Gt8mLC9wivzdfsK8u4gVUUO0M8GMEbdpPM6kJuY03VFtJyPwDtoEPThEuXVdsIHoHvDOa57RG6GjSBM(HK)k(umNImU1)pi0iF90CtbSpZlbmuZA1p5ypSslYJkq2(7m2E)wdjDE6O2gCtfBQU9yOXdGDZHAvK3kG)TZ8sGu9zgXdp1DGKqnbXwaoaWQP3Cc(SrKLxAvJzWL14Ac9ZcYKcLIvQbr96GZXNFI73E(95Ql067rxFTXpGYXv)peDB9AqJ)eQMrkoYvctqvG9S3xx5QUSX4MQgn1mc99hh4rfEbDEAn(m7tCSlPJVu4sx9eN0NBBVHYGymQc2WJrDi8zptt1jTaRV2CwE(Fd',hide:'!EUI_TR12YTnos0FL5hitjrrrjr)K8fnoRTJ9AXSEM9LPGiHL4AkanaGXwXL)33(c4nz5uXojBnBv5jl2eSrJ(6PB4hpZok(tsJnxRudo4mBySB7gj8NBllkWhZeoXJNz7pkwdRZKNjTN8qArzMml5mBuSiltRSWkc6hFsrH0UwAKF89ttDalpuyWx1VFS9Vkfg57tH1cFw)O4sR8WI8p)zHjBUBBHCgqDis9OcH1MNwtmkETgiJ7(8v67NwumdLRfmRhfFHih3h63sLyrbjyWwUO050QBYZCRud6bNT(bEANkZxUY5joWt8k4KKRwQcaIJJvLRjHv1hFEe(8167HhpG4T2KlvobEgT97fVcE(ZAGqbXWLg99hNBKKoWgexUH3hH5FLBZxKxK72AhgRKWzIelrX9IT2tZZYKQKUN5t4JeQjcBOoTyZkblmbXPf5P3LSYOlxUkHmvm)q11H0zZoJK6vG17m52f5ksfnm(o(HzGOpp)Zs(WcskUWlePgDI8bxcrkvxQCnlC4bKyMQ1fz67vnVy8bTu(ZxjiNjLwjzvG2KvFMyzGjLScodkP1IEGRYvNHQvPk7iXMZL36y5NF(A04HeghRlDxE71c1s5r6cWgOwY8ml3I7qciDU8nKhxy8sXA5grgOLLG)YmsrLQxVq4qsT0ZvKr9xlYr1raFOJZbSFTEH3l5j0hf2MGF6x(3d)YWF6x22VCWp9l)PF5FV8lhg)7xXfYhgFp5fgeGQTO4vS)3Od(2DlQ8)dFCVFXxI776201)OIXd)rX4OFumE0pkgp(hfJN8dGXdrg3V3paopjEUtOsL7bK6U8nYVZptiM9Ij5(MYBVtE69fy(wtF)cjv3to09KvE2(0JrXxjD)VqjszD2vjYe)YkXxi7wWFBuIpXNlH5kTnN2ODAHAy8gDUYb6WJo5djNCnwA3ilUYt8WltsU8cGjXpOiNQ4TQrJ7a29nWH(9M0bxYBHfH92TecZJrXjxE15NmlPdtArf5YKipBEx)jeF6gY(kKN3feo0ZRXbh01P9vXMOWQt2aO4iA3M0UL5JHUYXMRX6zDB8(JQC3mdu6gnTtGTSXqhfVPqSv(vilvejzPF)E1QNEJ5dLtywkDVognE8oSbCfz(8TXTObiZgeV51YI2NmMjdJVvNwAFTSzuTXkOhBSEfZ3i0BvMwAe(5LmoohGlrb2bHmWXm4TODeby2b6P1jGi(wuFIi7Zpw7juz7tASEjELws95o5z2eUGg9sMap7fT1YzKRDOGeA3I7fNbTFueNpALuu4wvvhkKAvWvlSESVB03ln(1mCh)RVR8TX8UdBRkB(2yBLR3omT3(yAq)DyA)NZ0b7p447i7XSgrTZACKVVKlekXs2GomonB9HDlvmPUbMxzmstgKXH4PBuCPJQw)gztqqaDkg5fs7UGccOcFvrGj1tm8r0CbvpBFuWxQW4KjXh1qBe(bj4Wq7S027sR4uYzPlCQrX2nIueLWaYOafuGA(j6o939sixIITqn)kXPQTY(evFBAZQj4RVdec6vlR43uB7GopbShEeRWME4Y6gIQ1i12KA9XO4pwrPrB0AzVKUO))3RlG2SlV92gpdO7a(5g9q9sQ1cZ6M5U33bTqtJgVjLavlkeRraYNNOnzVllyq78bxlT6sdbaIdT2yYxlmB3jmRQrDoVCDJ69PS09O0qZ0M1chCytlHF8WMnDZpHkcazJQqNEhyH(gGMmysvgbHDpTj8sI6yYUWwIFNrvu94FWC9BqaBb5Pw8wkvsJO4X2BR)G8Sn(5DnC6Lx)()9LFiz65pXNcm5F7JkIiewN9EC4o5RL7Qh(IB6qml2lOPIifb62mFJWCxY3l7gSNp9ChW)zP06sma2gUAuq8F1LsNS99I)0(YCmUg(Bl5BmI9)63)BN2TLG2KzzCsqLmoi8GNA7ZmiI0BlwYJvS3VgoMbJ5YDaOUUd9BuSEX)bBR7tYUt9dkRaOQ0R7Q(EZIh4RW8Z3eBVHC3OmXlepCABPh7vKEXVb9D(XnZAT05PgDrbwTSvo4q0vltA2zWLFT4CFUb(yXAaPXfsirmD7HXzRFCxl5K4C1FYZwKoFGpDgMdSu585tzkuz99AS)QA)lmAyTQmGXj6Jagg0z(JrvG7XOGtX28BL5DKp2qwuunhvM8QmZfvZCGgdkvN42wZqM4642ANlYvq(2nKF(6w)UDCmqZZGHh8ch)9gl(mxPXvTV8UjJoGfLMHK8GdAlXrcnFcND18zCkgUEKbQOqhGHDauUsGywdJt5F81eUI(KWQV6nAgB6INTIOfbWa(sWk6e)YxIXTDVfZHX5zGVROEy302JIiUi0Bn(Ea4hVTO3spFZxvF2XsO9i)KJIQPo3zKQLG7vOFUCYSC3H6Q4ZGXm(8oD1)bCw8fch1l3lDp57luCaHFH(ugBgFW46gqvYtBxXEqvTZkQJ8zkaQOe0uY2VuQat32rrNIQ3WaXRiH((S1NVcd(74uKCtohs0PRMG0Ug(1Xlbt0iwnVa(5a66ca4D8xDkiRfO8wzndOgO6QaVwK30mC3oPI6XvAjsvgbpTuiAEUhZMFeBln6YnZBHJduNeTRPkJnK7ZKXeSUvqUmkK74lV5dKauQYD(xfg7PoO6lYZiLd3aQvBCxOZW7f66lp)e622Qng(52cvKDBN1Q7WQ0ZnVODxTGgNEboxXBwjvZbv(SM1JKtiDRLV3iI6vGCye5oY3QbYAi)2pUhOaFvHT9hwh3gmmKN(w53lMH(bDsSstzbWTFTesRMj9OBZYT4KmEKubMQxDY(AUjiIGiztffsFrOhUe6dq6OP)GpV1)Cq04dQJaAvtymtabh3fmSFqX0E59KgwvR2aUbtDor6QzKkcSezupjTtUsd6zbW9sxcdj4(vWXorJwu2XxVrQ(Z71McAM6SOGUaps(FAhSE7f5qMf1sonF(01(Nt4Ujmsck2LQJWHnp755(puSKNI1cXY516jCi7WZfA(WYj)cRP1oYPhsfsduUgVZWMfEmBM8bdlHWe(grflNsqypsBaS1ZQ2RPLonUxZQw1rciVeGqRvESiER6CxT4lcWwdxsx056nUTWxkxIqXTjvmdvP)Js1Dhb(Hj8aA7aVXvnnVjqpCpGzvFFgPiAMerautWtI6YeoLhvOlZ(LeDz6QF53V65DaeFkPFkOkiKIiYdBdn9mzFnPj4fdZxsShTguZo)ZGw2RafG(bxgv2JTt0qLgcFOCTKI9SuWouJQmhTOWFQYYYGM6dqfGyfv7K29(1ErJQtCx97fT(n(9tgY4EErS7wXNKzVHCan4accM4rgtwamNI3gGP7ZlkAtc8eWN21W44E9FyJrUbfebuQr1cyvif(ttMkKI8PFcsV05avTLabTUrHt96aVwj2Cs2YQ8Op57uVDhq6Z5)15UDJDNP(gI0q)VZ1Gz7I5ZAt7gm2(I5(l2V0CJW0AQXJ4V3t)pQYCXnWm2Fr(tlKgxZ1Jna8BKqoPmHz7CWr0oDXcJ8t5qmX5IfYclnuzof1ZNdxUYs3LYLQITSGQHFHPCAUvUE(nUAndQb4q(vOmaqwEa2LzZoP3KP4MGPnlnsudH)Jm8NkCqdfn5M79RJpGnyO)6eVJnK2SGy3Y0S902mcQ5OCtAHS7lFoc9zyuzgN992w)U9ehQeKjSsNacHhQ6)niHwUQpKialBsxCPtQcBX7)J))(41G0F)dpTNVF7GonCSftwSVbg0vFYtaGYIYha8XJlvlLAfEcAgU00BVn)bPTPxHJLcaStsTQ4YQ2ITn4eprjxVfsv2qHejpfUXRRkkTj3RPxWWtQPUYiLm9N3VPrSuRUohV229pS43djXqNWQouG89vqDWe2nt)qYFfFkMtrg34)xeAKVEAUPa2N5LagQzT6NCShwPf5rfiB)TgBVBRHKopDuBdUPInv3Fm04bWU5qTkYBfW)2zEjqQ(mJ4(h7oqsOMGylahay10RpcF2iYYlTQXm4YACnH(zbzsHsXk1GOEDW54ZpX9Bp)UC15A9DORV24hq54Q)lIUPEnOXFcvZifh5kHjOkWE2z1vUQlBmUPQrtnJqF)XbEuHNtNNwJpZ(ih7s64leU0vpYj9522BOmigJQGn8quhcF2t0uDslW6RnNLN(Va'};
for(const [id,code] of Object.entries(euiCodes)){
  $(id+'Copy').addEventListener('click',async()=>{
    const field=$('profileCode');field.value=code;field.hidden=true;
    try{await navigator.clipboard.writeText(code);$('copyResult').textContent=(id==='test'?'Visible':'Hidden')+' layout copied.';}
    catch{field.hidden=false;field.focus();field.select();$('copyResult').textContent='Select the entire code and tap Copy.';}
  });
}

  const warArt=[
    ["Heroic Strike","#ffd08a","M4 25 10 19 13 22 7 29 3 29ZM6 13Q10 20 20 25L17 27 4 15ZM10 16Q20 4 30 2Q28 12 17 21M14 18 26 6M2 10Q9 3 18 3M3 6 7 4M21 20Q27 16 30 10"],
    ["Charge","#b5dcff","M2 10 9 11M1 15 8 16M3 21H9M5 27 12 24M10 18Q9 8 20 7L15 3Q26 2 29 11L24 10 27 14 30 16 26 17 25 24 22 21 21 17 16 15Q19 22 13 27L10 26 14 21ZM13 12Q21 9 25 11M23 25 27 28"],
    ["Rend","#ff9687","M15 3Q5 10 3 22L8 17Q8 13 15 3ZM23 2Q10 13 8 29L15 20Q15 15 23 2ZM30 6Q21 12 18 23L24 18ZM25 20Q17 30 25 30Q32 29 25 20Z"],
    ["Thunder Clap","#8fddff","M4 4 10 6 11 12 15 14 9 17 3 11 7 11ZM28 4 22 6 21 12 17 14 23 17 29 11 25 11ZM16 2V8M15 13 10 23 16 20 14 30 22 17 17 19 19 13M7 18Q-4 23 11 26M25 18Q36 23 21 26M4 28 9 29M23 29 28 28"],
    ["Battle Shout","#ffce7e","M3 27 8 20 5 17 6 14 3 11 7 10 5 7Q12 0 20 6L18 10 22 13 18 14 14 13Q9 14 12 19L18 17 19 21Q17 24 13 24L15 29M9 8 16 10 13 11ZM7 15 9 18M22 8 27 4M24 13 30 12M23 18 30 21M20 23 25 28"],
    ["Hamstring","#e4b7ff","M8 2 19 4 16 11 20 16Q17 19 18 22L26 24 28 28 9 29 8 23 11 19Q7 16 8 10ZM9 8 17 10M17 21 10 23M2 25Q7 17 15 13L12 17 30 7Q26 14 18 18M23 5 21 10M26 17 30 18"],
    ["Overpower","#ffdb83","M6 22 3 15Q2 9 9 10Q9 5 15 7Q17 2 23 6L24 10Q31 10 25 19L19 23 17 29 5 26ZM5 14 14 12Q20 14 14 17L11 18 13 21M9 10 8 13M15 7 14 12M24 10 21 15 24 17M6 22 18 26M2 7 5 8M10 2 12 4M28 5 30 3"],
    ["Execute","#ffab8a","M3 28Q13 17 22 5L25 7 6 30ZM19 9Q14 8 12 4L6 11Q10 11 14 15M21 12Q25 16 30 8Q31 22 16 27L18 21 15 19M21 22Q26 19 27 16M3 4 7 5M3 17 6 15"],
    ["Shield Bash","#a4cbff","M4 10Q11 9 16 5Q20 8 27 9Q27 22 15 29Q6 24 4 10ZM8 12 16 9 23 12Q22 20 15 25Q9 20 8 12ZM12 15 16 12 19 16 15 20ZM2 3 7 7 8 2 11 5M27 4 30 2M27 19 30 18"],
    ["Sunder Armor","#ffa573","M12 4Q16 10 21 4L28 7Q23 13 29 16L24 20 25 26 17 29M12 4 5 7Q10 13 3 16L8 20 7 26 12 28M20 3 11 17 17 15 12 29 23 12 17 13ZM5 8 10 10M7 20 11 21M21 22 24 20"],
    ["Cleave","#9affd3","M2 20Q16 12 13 3Q26 9 2 20ZM4 27Q24 14 22 4Q33 16 4 27ZM15 29Q26 22 30 14Q30 24 15 29ZM3 10 7 14M5 5 10 10"],
    ["Mortal Strike","#ffe1c6","M6 18Q2 5 15 4Q29 3 25 16L21 20 20 26 11 26 11 22ZM9 12 14 15Q9 20 9 12ZM23 11 18 15Q23 19 23 11ZM14 21 16 18 17 21M14 24V26M17 24V26M2 29 9 22M23 7 28 3 30 3 29 7 26 10M3 22 9 29"]
  ];
  function spellOutline([,color,d]){
    return '<svg class="spell-outline" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="'+color+'" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  }
const barPreview=$('warPreview'),barTray=$('warTray');
let warExport=null;
const off=new Set();
const warDraftKey='cloud-touch-warrior-draft-v1';
try{
 const draft=JSON.parse(localStorage.getItem(warDraftKey));
 if(Array.isArray(draft?.off))for(const i of draft.off)if(Number.isInteger(i)&&i>=0&&i<12)off.add(i);
 if(['0','2','3','4','6'].includes(draft?.shape))$('warShape').value=draft.shape;
}catch{}
$('warChoose').addEventListener('click',()=>{warArt.forEach((_,i)=>off.add(i));warLayout();});
function warLayout(){
 try{localStorage.setItem(warDraftKey,JSON.stringify({off:[...off],shape:$('warShape').value}));}catch{}
 const ids=warArt.map((_,i)=>i).filter(i=>!off.has(i)),compact=$('warShape').value==='2';
 const n=ids.length,cols=compact?(n>9?4:n>4?3:2):Number($('warShape').value)||0;
 barPreview.style.maxWidth=compact?cols*56+'px':'';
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

  if(compact&&Math.ceil(n/cols)===3&&Math.floor(j/cols)===1)b.style.transform='translateX(-33%)';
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
 $('warCount').textContent=n?n+' of 12 visible':'Choose at least one ability below';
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
