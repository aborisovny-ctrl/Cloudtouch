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
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.203 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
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

const euiCodes={test:'!EUI_TR12YnUns0FL8dmtrsrQlqpjPXkEwBp2RfN1j7lPGiHiXAkaUaGwwJl)VVvJg8MKC2XoUsYdZBIniB03XPBONUqpI8atP5sHyW0l0HeZ(sMoKSPQOaEmLAOpDH2Fer(atP4Pm9zpMuuLYsJVqpKqttLc9txOd8jNvuW0Bzk2x)8SedxkMtvWs((e9)TIQyFork0XxO9hsQ0S5f8V9nQkDLzFbB5fA)iG6IcQwZtAioKSvwPzWUVkxUBwrXsqUwJSEe5kkh2h7Vzc66cRG57twxzmsXD8utUiy80l0(boANZ4z5ghXboI3qtt5ImrW0l0JjIQTwHv4dppcE(w5oTWFQL3sfNjmuqh1(EKCPI)nPWqlSmmtj39jUIzTb6asvjUpu1)IR5R5fCZEW0vSJUxBLl8NNZttzIdu6ZqDcOg2sDwrzofLMassbp5(4CLSklFP1xH8dSxZTkNgnj58u2fS9R5Iu0EFV7bPWSI)ngQT(dSV4v0eLmM9Oj2skrwjmTVy0uRyMiLfPYDI2fgpTJ1Fvo1gnjKcgAdKQ0gDk2kdiP4CEY9cMwdHG5CXfGDLjsxqlVKTXS0Yu85BbVhqymrwzUEZTurgBHSqQ4ImKNPCnSdXszHHxQrJxgDlRKMEopLnNQqdvIC7AQbi1XoxtgSFDipSjf4l9Io8J6UGlm5ziiDovf8JaZF3aZL)Pfyg(JaZUbMd(rG5pcm)BwGze5xUbplpISddddaZ2qsogaoA6jIlIic2dm1rHfXNoSOobi8Pt(f)ECVBytCnFIEN4ZW3j(m6DIpJFN4ZK)48jc4JV3FCgnHSYqfjStay8DOAt)kOd8orfuK4PQGEqfZtLH8wlK(cv3orXStvE8zi)7gM5pdBwWWtDQZW))2SxOQsWFv2SNr1GQUrQ5w(EqZkrKsjxy0djlo7lXNDlCeQIvCJJ48RJJV(Ql0(Khf2qgYEXOX9qv(g4GV3KEN))wyrO3HvQrEmIeF9nxE2Y4EmPdvGl(y7bK9Ip4pmy6rzKVcb6dbHJ7zy6eK(QyZOOAvBG)uRJBs3Ut)e1qH(yH8G(94(vb3Sur3YaF7eszhp9qszbDp77qwQjALfW46mpJcqDYqvzmZRJphXg)ahF(dYTGqGBdiLVwE8HJysezJmPs)kztRp3pWdDwVIrje68kZQuu3Ojgt4jsHnroiebOLwPSvkaGC9G4Pn0K77s9zlzx9WMiHAFFCR7l2z0IB074JCkieC7IibCmhsTo(5Ebu(EKnWEHvm9h5kzMZOfM86JzcTyYnncRdJzPCht5ENOdcWEx5BR79a2wFQ4BJT1HEhWuVtX0a)dyQ)XmDWPZoEhzpu1yy3QglC4)VIkOzOdnIKKUDE)ZkM00OWRmhPnpZBSD7h54U(WtVdSnTuN6e3mvTNa789S9DLbyrbeGpHSOL2i4dIHbg27vB2LL9tWgEemNreDjnbooFG1Asfj5svSSxdqVa6UHeDUCxT0u32LVLQRnMLneC9Wf)CJYnIuzSSSr1gr(AnLwfRZR9sQvWF5Q1Yw1kISUAZMw)vezo(CRk18kVKc593af6zB9ATbKphrDSnBAq3SPBzAzLYcFaJVlv8Tu1(dI1BAN0BC32j9T148SjXlLQTuJEmjPsTL(yzz)SBqVNqQefYK7Vr(wZj99dRZjP6tGO(LKZXwFaA1)fHxNN(vXh8he9(iCdICcxgtWu0IN(9206A0hGT(8RV9Z)7R)s8SlFgvaOKzxTeWr57r07GrpW3Yo0e8Y7ye4dEbl0qRfaIGwvsv3h)UypIG63hfY9pRyAtSIMCpw9oG8F7tPxrwpYdNQ)OXnWf7iCJbWY3(5F(8(yO7sgbtnjOwgheo95UbkUASRZWXD59XOie8IHBkyhmZPre56)d02ZdDwbd0buiYT9TDVzXZ33XpxtEEry3AiXROpEExPh6LYUWpRK7(A5YoV6QeLSOaoKQtNMHqqwktDGY99Il8yh8NOBPzSRygMTMsajD7tVSN03NSJlsHkCvcJRAjsXEu6j90FxnlnyYW(2X6yF)XHDJ9h3GegI)ph6bUtD1rUScwrr3H7nIKNQUQUHC7S5WIUJ7AkUIl4BPL2G6TD(D301T0shG4OPVG6EYSUJIBSALvDNmAkkkTtm4rJIo3yBch1OL3SAjwjbpDr5oFWpQhARCkaOlKKG)47j3ecaZPMBEJUTo94gABmfCb8u2lnQKUzRdqt4M(HYreEAbBjTzKR29hKr4LGytYorqiA(q8QyDRETR(fyyUfuJTjLx6UwpvoZalsc7NAfQbOmHL2NtRb767gtJ7KTAQJCP0uTbKG2ImUx1Egq)(SahA9kiq1AsqCk65WzGJFhwldrVp3s3oBBRHrHltYeEFeBPHSgm025nh45(QZ5z5fG8w7icSDg03aElL32Lx)weg5om0sQUbb3WNsyffRCONCZkktjRkx1brLFes7w75xTK9rYqLqtUEcXMU8PRV7lwbOsWnULcjoQdQ)cEQ14GDwPLkZvYu4IfU96lpZEFnnod38glPkZ(LDA7PUoA7cDBxZFeUamGS7YzIvYc5Y23hihBTTA8IhSuVrQmkk3yJTAbpgIR(1tCG93xk3W2MEIWPkv9M514E8cIc6vs0o8GQnBULTLlszoyNPCn0G(twdGQEPUPR9BdkIOtOfm3XfpE9MnAg0tzK9591pBRh4I)7u9EmsaHs3fLQlKZUxU4OO6JuvAPAMXqtSJ0Dcrr5P2Ed6ww0o)I16CzLjgp5ExotXILG)ed7LLmXVTtQksH3affia4jB0N0KZu6R4AnxKHfO5Z26Eogr1RywetxlwaZmD5XvTNtZWHZSMMTQXobZkMMTQqIklorPWgADZB8aQlKfvBHRCQ9f)e6MCPczkEkEHA0SzwyMlKkbtTSEVMvzKWETS(TwqnXaqQovXgIBvVR6dwiag)BM9EY2wA2VGAyzawzDCnZat6)OsC)cjxeJZDShket9qQMqeShHAQFo1AiA7tpGWRjz72ZpKSOqwL(tXYQK8F6xU5yi6KZT2NcMiZKBnedDORaxps2DyYe4EfX7ySPvjn)BCrMZasRms41SNxH(j7SsIiMC2wMn1tBt1hqyvCWJYQ411yhgHo1TYuMs0TKT3h9goQPSD9Vx353W3pbtpFzi2A6dS03sjGJMsTVp6cGAkoNauTNxu0L0qYA4Pd9mgSP7hlvSsqsOf8mrhmrH28FBFhH2uF7pht0mJHlSzcHwJKZIBpBFmrlOLNLMvxg9zxlZD7urEj(VVAtP(GPzgc0GaWlLj0IRwTSlT7GK7Rw5Uy4k1DuvNPHoc)Eh9F1vQYhNm7y3fbpRGPmTxZZapIMLifPu1(vgQrpB9Af7bo1WUKUMvOTdlfRrD8yQ4cT9ocUwuShfuPOypuZP92L8CBC97mObFJnWcKbso7r9qYYLN5nzgSjqDZkfdSqWfH)BcyeafTfN9(44POddcyN4ISvuEHLDzjPNOXwatZcUkPG1FXJbxVesltXYVB687UJdOwqMGgDloiqPA(N0frsAusaFLoUpIYjHtBqjJyJIFnG0pDRX14ld61RWEOAXPAPVV9eBt3wgfva4XpvjYysbObTthA2Mn8hz6wy(FIrn5w1gnfxx3(QUfM4zc229ZPDaoAfjhfShPBkQ0X7K2fq0jnuZvmgs)4(cv0mP4woC9JNEwQFwSWgew3CrMuvJ0bQy3oIcg(vOwSYMzChmEYM(1UlNRk4ISvvQm44N2w)8WApAGhn9nJi403VxzLohDWApGKrlRVh0KCar2kzLWgTg41FUg8K7tv0Dp1FYGdjf09YkJEaz2TlGNv0uELwmgXw2aSj0nWgvYQsQqmyOxpGoU6tyRXRUNlUukVhc9Lk3Kchx)Vq5UM3bC(tShAKKWeglOG6e7Lx0C0vZ5gJBp2O9qJWGPUlKfrfEPvF6mDl9tyUR1gFf1KK)ew0h7WULYacKvzKBNd2q9t20GHWD)YShJ40LN)Fa',hide:'!EUI_TRv3wnoos4xL5fO7JTJDCI4QqGm0lqddX9Ym7nZrXwXwlosEKKjKMdV77Pkj)xsy2UP5I5IMRIljxQQs1pFvzE(sDm5rMsZLcXOtUuhsm7Qy6qY66Ys4XmQH(8LA)yI8rMsXZy6ZFkTSoJLLCPEmHMLjf6NVuh4toVSKP3WuSV8PzPgUuCkvbl57t0)vnvX(uQuOtUu7pMuRzNwY)6xPQSLMDLSfxQ9JaQZlPAnpTL4yYgzTMbN(Yc52zLLla5ALL1XKRPC4CWFZe0vLOG57twvBmsX98mtHyK3jxQ9dC0UGXZlmoIJCeVLMLXf5IGtUupHiQ3GcRWhEogE(o5wTW)eK3sfNjmuqh1(EKcPI)vPWqlrgMRKBpJRyOnqhqQRSNdv9V5A(kEj3SthreShzkuSOLBP70xWZYyIKH685wvcSeHDuNvwvqTctajTKN(qsHswNxKGxvw(bMRtrDtVaL6cEg7s2UvCrM1C)G7bPWSK)vMvz9hHB8AAQsMWEYKGKsL1ct3gJobfZuPSmtUv0TWKt6z8xwqrNjHuWSMaPkRvNsqzWskPGN(GGP1GhybxCjywzIS50QRyRnw53(8DWLhqycrwBUz9DuroBUSuQ4IClpZ4A4esKYsdVc94cj50nSkA2f8m2Pu1c0qLk3SIAas9SZnKb7xpYJBJa(8aNd)O(l48sEb8rpLQc(PF5)m8ld)PFzF)Yr)0V8N(L)ZYVmI873AlKhr2IEHbbGzBmPW6)fFYpUBrJ)F4Zh9n(74(a3Mg(e9oXNXVt8j(DIptEN4Z0FC(eb8X37hLrVytOrv3k1CmrZEWhJivsUWOhtMF(Nto)oiTMIvERJ4P3KKCZ1xQ9jpjWeHKDIrJhuO)nWHyVbPKFdCW3lC)ONQ92()FP4e08mTpQ8ZOgkGFhczgIT)lcUzHIUHbwWPKQE2ZXKQs6o23G5SHiigFWpSrs(WKyqBgtmuvoZ89XNdyJFGJp)GCBeAIhrQ(E5XhoGjrK1Y0A93jBcIBVUhfyVS(oAHk0DRmRwrDTKnHWtLcSeuqOT2uwTclqd1WguDtBOPp0N6lizh4HwpHM7(KURVeNrlPvVto4sXc(ax0sW2ENuRtEzGdLVhznCwwek(XJTvZly0strdeLqenIPvyDLxRKBzk3EI2Zb7DLVDxV7X2gevVn2246Tht9ogtd83JP(hY0rhp64DK9qwJX9ZAm3b95AQGMBVqJiPzBoDyg5PTyK(oJrAJZc8MGhFSJ769H6gG41AcDsANMWZGD(b2U(YaSOaCWNsM3rlgEHeyqjd2A)tPFa24dGeht0v0ua(8i0AsfPfsvICa2Vbf2g7k9HHQ6c52gXPbYPps1bHBrlbh(1KxA1UysTb5zRUft(sdLonR32A1Rfd1RG3b9QRG9BrTw0PwrKv1Rx3DHfro1(CNk1ULxtH8(hGc9cMWwBa5ZruJOxcg1pC6oMwwRszTo4vk(gQA3Eo7TqP9M0hkTpMKZdJIxivBOg9esATAd9PQQHH3GEpLulkLPpCR8Tgu2u2kMKs1MdNx3RjNtW7aRv)3fE9E6peFWpA87JWfn2jC5mbtrlF(V7qhfC0EAV4M7(0)5MpNm7QxSkaKZSVwcaP89i6TqBx8nS9nbV(jgdD(8kwiRfa8GwwrvpK8UypIbaHh4Y9B1mTjrrtFWM(oG8xdPmilRh5XJL9AslEXEc3esYn3E3N(1lsgiE9jBrtf3jJto5L(okUKSRYTT679XOil6fd3uY2RF7yIC1)fg3WJ9wX6OdWqKBgA7EZINVVJF37U6IS9)AjEn9Pl6l9qll4c)QsU9lvl6T1LPkzzjuLQxDGqWjlJP2t5(wbgE4f8z0n0C21mddZPeqY288RFt67t2YfzqgUAHXLT0sbRLE0B6yWMD15lgAj7r1I8oS1ogyrvz999Ne233FIxduyW))cOp)E5vJDrfSYYMbByjxKPUUzUa4CjSjDN03uCnxW3qRqN6n9(D)W1n0khI4OtEf19OrDh43epTTTfShb)j9gCXtgf9udoskRgT42LlSzsSvxuU6d(rdGBvqbeDHKu7p(wInbhWcQ52361MD4)41MNTlHyIMNXEnKm9dxhzTHRh6lhr4zLSf025nHcaiKWMaNtYwrWymJmPqmjWL3Aq)QFggKvj1GDP8AFKPJfZmcrsGVkktJSIKn1(P0g0U2IPJAQS1qn2fst1gqc6sY42kwdyyJwWfAZkwKQnKa)u7nND(F23ZMlZcF)uKooxp0UOSltYfEF02tdzfyNXzTf45ERl45fLG82CpeGTgm0aEhL31M3WEeIDDSGKA6qWvGmLvwU0HEYn61CLSUAzpev(rwA3H1V6i7Bjdzcnf6PemC5SBU)ZOaul4g3sHeh1rnVbpdno2wR0sL5Azgmu17U5QZXrv3Ez4BfGkQYSBrV(EAYJ2Tq)(18JTlaJ78(cMyPSuUOB)a5e02QTdDfPERuzuuUb9T6apgAx9lhPG93wi34UUEWgfpEX)VnEnzaVaVGbPeXPhuVE9DSnCrgZb7mJRHo0FgnaQMLo)v7dkIOtPLmx5INUz9AndcHS9sSZ9CaMoW5)3l79elblu6(OuDUC4z58JIAkPQ0s1mJHMwSaTqkkpd7nOFArCagR0fYAtITY92cMILiH7tRBVSIj(ZTsvzgSdROaoapJEFstbtPVMR1CrUnbnF2g3Zjwu9kgIy6gXCy0KlomR9P0C70zwrZx2ANGVpanFzP0QS2rkf2sRFCJhqDUSSEdmU9UnEM9AYfkKR4z2pManFgcZCUujyQfnN1SAJeoRfn7Ao1KaaP6LfBS9Og8zoGfcGPSMJFJGnvMDZPgwoGvwN0WmWK(VQfpmxYfj2bpoafIPzkvtjc2tqo1pLHgIUg1di8gsy3E(HK5LY6SFjrwNw8l)(ThcrNCbAFkzICtbAig7qxbx9wYIr4mpMcFtf73xPTvjn)RCrUZasRnsyBy5k79e(IretbBddd90yO(icRMd3OSAEto2Xr2l1nYmMs0pLT3h9gh3M2U53R69B49NAdpFDi2A6JSS9X))npn4ah0v02djtCwFinpVSSpPXKvWt7FLySDB)uLIvbIaTKNl6bgked8XdmeJ5XFoHOzgdxGHaHO1XzQFb)d9L73pI8k7)CjRR07n0YqGg4MDLmLwE9Yf9PDpecF9s3N(QwDpv1BONX233r)pAsqfIzhN4(uxZkzkt336AKhrZsLImQA3sd1ONTALI9iNAyxrxXk14mrTzIoCAuCH2qfPSBeL7ScQuuUdYSy)oh2Kj2dUzpJArXGUpGmqkypPhtwS4CVPZGdbYowRyGfc(uF)PaA0VSlfS3hNCI92bClN68FvuEjYU80SJ0(kGCzoxLwYgU4HqOxabFz2KSR797(n93iitTgDeTdOuT)JcfrsBvsafLoziSXPHN0If2Iak57bk(XBa2ZHImyqhb7GCchRX9H2tBZ4yYsRcapEwTiNjfGg0ndOzRxZFIP7aZFgJAkCF9v45BAAsv3bg8CbBZUtP9GhIIKJITtOBlR1jBL4cwmiTulumML(HD)PO5sXDC4R6F8rM(jXC0jSPfICPQbpdKxUBqem7Bz1ILyKX9WqiB7k7(cUQKlYxwRYHImDn45zt0ObE02DSfNM(HDku6C0bR9isoTs0a4SaWDTuwlqV1aVHtVGN(qMIU95HZ)BmPKUtwB0JiZUBo8SIMXR1IjweKTWxcDJLrLUSIkeJg7naoJl)KTb4LpWfxjLpaU(sLBEGtA(o733Uh4YFkwAinLjmyP)Ma7fx2wGQT6WKUIdDLgcDD9mg(INmeyN7qF5)b'};
for(const [id,code] of Object.entries(euiCodes)){
  $(id+'Copy').addEventListener('click',async()=>{
    const field=$('profileCode');field.value=code;field.hidden=true;
    try{await navigator.clipboard.writeText(code);$('copyResult').textContent=(id==='test'?'Visible':'Hidden')+' layout copied.';}
    catch{field.hidden=false;field.focus();field.select();$('copyResult').textContent='Select the entire code and tap Copy.';}
  });
}

  const warArt=[
    ["Heroic Strike","#ffd08a","M5 25 12 18 10 16 15 11 24 4 29 3 28 9 16 22 14 20 7 27ZM6 15 17 26M4 24 8 28M17 16 25 8M4 7Q12 4 17 6M4 11 9 10"],
    ["Charge","#b5dcff","M3 11H10M1 16H8M4 21H9M10 25 14 20Q8 11 19 6L15 3Q26 3 28 14L19 16 27 18 25 26 21 23 21 19 17 17 18 23 13 26ZM14 12 26 9"],
    ["Rend","#ff9687","M11 4 6 17 3 21 5 12ZM21 3 15 19 8 28 12 15ZM29 7 24 21 17 27 22 16Z"],
    ["Thunder Clap","#8fddff","M17 3 8 17H15L12 25 25 10H18L22 3ZM8 21C-6 25 11 30 23 27Q35 24 22 21M4 14 2 10M26 17 30 15"],
    ["Battle Shout","#ffce7e","M4 21Q13 20 21 6Q17 15 25 23Q17 21 6 26ZM21 6Q27 8 25 23M8 20 10 24M26 4 28 2M28 9 31 8M29 14 31 15"],
    ["Hamstring","#e4b7ff","M8 4 21 5 17 15M16 20Q19 23 26 23L28 27H7V23M9 17 10 9 8 4M10 9 19 10M3 24 16 12 14 17 29 9 15 22 17 17Z"],
    ["Overpower","#ffdb83","M9 26 8 21 4 15 5 9 10 8 11 5 16 5 17 4 22 6 23 8 27 10 25 19 21 23 21 27ZM5 13 15 12 18 15 12 17 14 21M10 8 10 12M16 5 15 12M22 6 20 14 25 16M9 22 21 24"],
    ["Execute","#ffab8a","M5 25 21 5 24 7 8 28ZM20 12Q25 14 29 9Q30 22 17 25L19 20 16 17M16 9 11 6 7 11 12 14M6 6 3 10"],
    ["Shield Bash","#a4cbff","M5 8 16 4 27 8Q27 21 16 28Q5 21 5 8ZM9 11 16 8 23 11Q22 19 16 23Q10 19 9 11ZM16 12 19 15 16 18 13 15ZM3 4 6 6M1 14 4 14M27 4 29 2"],
    ["Sunder Armor","#ffa573","M12 4Q15 10 20 4L26 6Q22 12 28 15L24 19 25 25 18 27M12 4 6 6Q10 12 4 15L8 19 7 25 13 27M18 8 13 15 19 14 12 24 16 16 11 17ZM8 19 12 19M21 19 24 19"],
    ["Cleave","#9affd3","M3 24Q19 12 13 4Q28 10 3 24ZM9 28Q27 15 22 5Q36 17 9 28Z"],
    ["Mortal Strike","#ffe1c6","M8 20Q1 6 16 4Q31 6 24 20L20 22 20 26 12 26 12 22ZM9 13 14 15Q9 20 9 13ZM23 13 18 15Q23 20 23 13ZM15 21 16 19 17 21M16 24V26M3 25 8 22M24 9 28 5"]
  ];
  function spellOutline([,color,d]){
    return '<svg class="spell-outline" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="'+color+'" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  }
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
  const [name]=warArt[i],b=document.createElement('button');
  b.type='button';b.setAttribute('aria-label','Hide '+name+' · '+key[i]);b.title=name;
  b.innerHTML=spellOutline(warArt[i])+'<b>'+key[i]+'</b>';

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
if(location.hash==='#forever-preset')requestAnimationFrame(()=>$('forever-preset').scrollIntoView({block:'start'}));
