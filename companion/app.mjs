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
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.204 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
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

const euiCodes={test:'!EUI_TR12YnUns0FL8dmtrsrQlqpjPXkEwBp2RfN1j7lPGiHiXAkagaqlRXL)33QrdEtso7yhxBYdZBIniB03XPBONUqpI8atP5sHyW0l0HeZ(sMoKSPQOaEmLAOpDH2Fer(atP4Pm9zpMuuLYsJVqpKqttLc9txOd8jNvuW0Bzk2x)8SedxkMtvWs((e9VxrvSpNif64l0(djvA28c(3(gvLUYSVGT8cTFeqDrbvR5jnehs2kR0my3xLl3nROyjixRrwpICfLd7J93mbDDHvW89jRRmgP4oEQjxemE6fA)ahTZz8SCJJ4ahXBOPPCrMiy6f6Xer1wRWk8HNhbpFRCNw4p1YBPIZegkOJAFpsUuX)MuyOfwgMPK7(exXS2aDaPQe3hQ6FX1818cUzpy6k2r3RTYf(ZZ5PPmXbk9zOobudBPoROmNIstajPGNCFCUswLLV06Rq(b2R5wLtV0k258u2fS9R5Iu0EFV7bPWSI)ngQT(dSV4v0eLmM9Oj2skrwjmTVy0uRyMiLfPYDI2fgpTJ1Fvo1gnjKcgAdKQ0gDk2kdiP4CEY9cMwdHG5CXfGDLjsxqlVKTXGYp(8TG3dimMiRmxV5wQiJTqwivCrgYZuUg2HyPSWWl1OXlJULvstpNNYMtvOHkrUDn1aK6yNRjd2VoKh2Kc8LErh(rDxWfM8meKoNQc(rG5Ftcmd)rGz3aZb)iW8hbM)nlWmI8l3GNLhr2HHHbGzBijhdahn9eXfreb7bM6OWI4thwuNae(0j)I)iU3nSjUMprVt8z47eFg9oXNXVt8zYFE(eb8X37ppJMqwzOIe2jam(ouTPFf0bENOcks8uvqpOI5PYqERfsFHQBNOy2Pkp(mK)DdZ8)dBwWWtDQZW)32SxOQsWFv2SNr1GQUrQ5w(EqZkrKsjxy0djlo7lXNDlCeQIvCJJ48RJJV(Ql0(Khf2qgYEXOX9qv(g4GV3KEN))wyrO3HvQrEmIeF9nxE2Y4EmPdvGl(y7bK9Ip4pmy6rzKVcb6dbHJ7zy6eK(QyZOOAvBG)uRJBs3Ut)e1qH(yH8G(94(vb3Sur3YaF7eszhp9qszbDp77qwQjALfW46mpJcqDYqvzmZRJphXg)ahF(tYTGqGBdiLVwE8HJysezJmPs)kztRp3pWdDwVIrje68kZQuu3Ojgt4jsHnroiebOLwPSvkaGC9G4Pn0K77s9zlzx9WMiHAFFCR7l2z0IB074JCkieC7IibCmhsTo(5Ebu(EKnWEHvm9h5kzMZOfM86JzcTyYnncRdJzPCht5ENOdcWEx5BR79a2wFQ4BJT1HEhWuVtX0a)dyQ)XmDWPZoEhzpu1yy3QglC4)VIkOzOdnIKKUDE)ZkM00OWRmhPnpZBSD7h54U(WtVdSnTuN6e3mvTNa789S9DLbyrbeGpHSOL2i4dIHbg27vB2LL9tWgEemNreDjnbooFG1Asfj5svSSxdqVa6UHeDUCxT0u32LVLQRnMLneC9Wf)CJYnIuzSSSr1gr(AnLwfRZR9sQvWF5Q1Yw1kISUAZMw)vezo(CRk18kVKc593af6zB9ATbKphrDSnBAq3SPBzAzLYcFaJVlv8Tu1(dI1BAN0BC32j9T148SjXlLQTuJEmjPsTL(yzz)SBqVNqQefYK7Vr(wZj99dRZjP6tGO(LKZXwFaA1)fHxNN(vXh8he9(iCdICcxgtWu0IN(J206A0hGT(8RV9Z)7R)s8SlFgvaOKzxTeWr57r07GrpW3Yo0e8Y7ye4dEbl0qRfaIGwvsv3h)UypIG63hfY9pRyAtSIMCpw9oG879P0RiRh5Ht1F04g4IDeUXay5B)8pFEFm0DjJGPMeulJdcN(C3afxn21z44U8(yuecEXWnfSdM50iIC9)bA75HoRGb6ake52(2U3S45774NRjpViSBnK4v0hpVR0d9szx4NvYDFTCzNxDvIswuahs1PtZqiilLPoq5(EXfESd(t0T0m2vmdZwtjGKU9Px2t67t2XfPqfUkHXvTePypk9KE6VRMLgmzyF7yDSV)4WUX(JBqcdX)Nd9a3PU6ixwbROO7W9grYtvxv3qUD2Cyr3XDnfxXf8T0sBq92o)UB66wAPdqC00xqDpzw3rXnwTYQUtgnffL2jg8OrrNBSnHJA0YBwTeRKGNUOCNp4h1dTvofa0fssWF89KBcbG5uZnVr3wNECdTnMcUaEk7Lgvs3S1bOjCt)q5icpTGTK2mYv7(dYi8sqSjzNiienFiEvSUvV2v)cmm3cQX2KYlDxRNkNzGfjH9tTc1auMWs7ZP1GD9DJPXDYwn1rUuAQ2asqBrg3RApdOFFwGdTEfeOAnjiof9C4mWXVdRLHO3NBPBNTT1WOWLjzcVpIT0qwdgA78Md8CF158S8cqERDeb2od6BaVLYB7YRFlcd9WddTKQBqWrlHvuSYHEYnROmLSQCvhev(riTBTNF1s2hjdvcn56jeB6YNU(UVyfGkb34wkK4OoO(l4PwJd2zLwQmxjtHlw42RV8m79104mCZBSKQm7x2PTN66OTl0TDn)r4cWaYUlNjwjlKlBFFGCS12QXlEWs9gPYOOCJn2Qf8yiU6xpXb2FFPCd701teowPQ3lMbXb9kkAhFq1Mn3Y2YfPmhWZuUgAr)jRjqvVu3e2(ncfr0j0cM7aJhVEZgnZyhRb88E3ZbdD3dxh0YAlCDlba3AFCQUjEA3lxKuu9HQkTunZyOj2H6oHOO8uB3bDlmANGXADUSYeJNDVlNPyXsWJIb(YsM432jvfPWBGIcec8Kn(tAYzk9vCTMlYWs08zBDphJ46vmlMPRflGPMU8462ZPz44zwtZw1yNGPftZwvirLfNPuydTUzoEa1fYIQTWLo1(IFcDtUKHmfpfVsnA2mlqZfsLGPwwVxZQmsyVww)wlOMyakvN6ydXTQ3L9bleadaoZEtzBln7xqnSmaTSoUMzGj9FujUFHKlIXjp2dhIPEmvtic2Jqv1pNAneTDQhq41KS975hswuiRs)Pyzvs(p9l3CmiDY5w7tbtKzYTgIHo8vGRhj7oozcCZI4Tm20SKM)nUiZzaPvgj8A2tSq)KDAjretoBlZM7PTj7diSko4rzv86QSdJqN6wzktj6w027JEdh1u4U(3R78B47NGPNVmiBn9bw6BPgWrZP23hDbqrfNtaQ3Zlk6sAizn80HEgd229JLkwjij0cEMOdQOqB(VTZJqBQV9NJjAMXWf2mHqRrYzXTNUpMOf0YZsZQlK(SRP5U9QiVe))xTPuFW8mdbAqa4LYeAXvRw2L2DqY9vRCxnCL6oQQZ8qhHFVJ(Vwx6cNn7y3vbpRGPmTx0ZapIMLifPu1(vgQrpB9Af7bo1WUKUMvOTJlfRrD8GQ4cT9wcUwuShfuPOypuZP9(L8CBC97mObHJnWcKbso7r9qYYLN5nzgSjqDZkfdSqWvH)BcyiafTfN9(44POddcyN4ISvuEHLDzjPNO1wavZcUkPG1FXJHxVesltXYVB687UdeOwqMGgDlsiqPA(V0frsAusaHLoUpMYjHtBWjJOJIFnW0pDZX1imd61TWEOAXPAQVV9eBu3wgfva4XpvjYysbObTZhA2Mn8hz6wG(FIrn5w1gnfxx3aRUfO4zc229ZPDGoAfjhfSlPBkQ0X7K2fq8jnuZvmgs)4odv0mP4woCbKNEAQFwSWgew3ErMuvJ1bQy3oKcg(vOwSYMzChmGYMo2UlNRk4ISvvQm44N2M)C4k1apA6CgXWPVFVYkDo6G1EajJwwFtOj5aMSvYkHnAnWR)Kn4j3NQO7EQ)SbhskO7Lvg9aYSBxapROP8kTymIUSbytOBKnQKvLuHyWqVEaDC1NWMJxDpxCPuEpe6lvUzfoU()HYDnVd48Nyp0ijHjmwqb1j2lVO5ORMZng3ESr7HgHbtDxjlcl8sR(0z(w6NWCxRn(kQjj)jSOp2JDlLbeiRYi3ohSH6NSPbdHB)LzpgXPlp)Fb',hide:'!EUI_TRvZYTnos4xL5fiPiPiPKGozRynoRTJ9AXSEM9YuqKqKynfahaqlR4YV7B1na)tsEQyhx7ohYnXgKn6)Xx3qpDHEm5bMsZLcXOzxOdjMDvmDizDDzj8yg1qF6cT)yI8bMsXZy6ZEmTSoJLLCHoMqZYKc9txOd8jNvwY0Byk2x)8jPgUuCkvbl57t0)znvX(CQuOtUq7htQ1Stl5F7Buv2sZUs2Il0(ra15LuTMN2smMSrwRzWUVSqU9KYYfGCTYY6XKROCyFWFZe0vLOG57twvBmsXD8mtHyK3Sl0(boANZ45fghXroI3qZY4ICrWSl0tiI6nOWk8HNhdpFRCRw4pd5TuXzcdf0rTVhPqQ4Ftkm0sKH5k52pXvm0gOdi1v29HQ(xCnFfVKB2PJic2dmfkw0YT0D6Z5zzmrYqD(mRkbwIWoQNuwvqTctajTKNEFsHswNxKGUkl)aZ1POUPxGsDbpJDbB3kUiZAUV39GuywY)gZQS(JWx8kAQsMWE0KGKsL1ct3lgndfZuPSmtUv0TWKz9m(llOyWKqkywtGuL1QtjOmyjLuWtVxW0AicSGlUamRmr2CA1LS1gR8BF(wW5beMqK1MRxFlvKZMllLkUi3YZmUg2HePS0WRWiUqsoDdRIMDopJDkvTanuPYnROgGup7CdzW(1JCCBgWxgeC4h1FbxuYZqm6PuvWpJl)7rCz4pJl7hxo6NXL)mU8VxXLrKF7g7b5rKTyuyqay2Ijf24VXZ(XdlAI)dF6OFXFf3he20WNO3j(e)oXNXVt8zY7eFM(JZNiGp(E)4mAkzPHkszhbT4(Sj2TrhSNlEXQn)qfq3RG5XYqER1rFHQBhPy2rkpc5lXKByM)xyZcIpInZs8V2M9cvvc()Ln7zRAqv3i1CKV71PsePsYfgDmz(zFj5SBHtqvSYBCep96KKRV6cTp5rbgYq2jgpzaMY3ah89Mo44)3clc92VsTLhJjjxFZLNTizat6rf4IVT5aYoXh8JdMDqg5RqG(qq4KbgMEbPVk2moQr1g5pdDCt73A6NOgk0elKhmSb3Vk4Mfk6gg4BNsQ65PJjvL0DSVdzPHiklGX1zEghy1jdvLZmVo(CaB8dC85hKBbHa3grQET84dhWKiYAzAT(vYMoFUFGN1z9kMJqOZRCsTI6MlXecpvkWe5GqlaTSAfwPaaYnaIN2qtVVp1NrYU6HTrcn((Ko3xIZOL0Q3jh4uSiWXfTeSZ4qQ1jppiGY3JSg2lBft)XUsMfmAPPO5yMqesUPvyDymRKBzk37eTxa27kF7CV7X2MtfFBSTj0BpM6DmMg4Vht9pKPJoE2X7i7HQgX9RAm3H))kQGMBDOrK0SnNo8SIPTnk8kZr6YZ8MGB)yh317F6Da20stQts7i1EcSZ3Z21xgGffqa(uY8oAJHpibMw4GxT)U0pbl(ayoJj6kAkCC(i0AsfPfsvICqdqVeeJyIUqUTrCA67YhP66JzrlbxtCjp3QDJj1gKNT62yYxBO0Pz9ETw9AXq9k4DqV6qT(wuRfDQvezv961DoSiYP2N7uP2x5LuiV)gOqpJfS1gq(Ce1jy60O(Pt3Y0YAfIFWgGxP4BOQD7fS32pP3K(9t6Jf58WS4fs1gQrpHKwR2qFSQAy6nO3tj1Isz693iFRjL((HnjLu9rGu)sY5e0hyT6)MWR3t)U4d(JIEFeUrroHlNjykA5t)vBAtr69axF(13(5)91Fj5KlF2QaqnZ(AjaKY3JO3cZEGVHTVj4L3XiWh8cwOy0carqlROQ7tExShrqb8dc5(N1mTjrrtV3w(oG8NdPmOkRh5HJv9AslEXEc3eaT8TF(xpFii6(KTOPMg0iJJcN9C)afxr2v525D59XOil6fd3uY2BOtJjYv)hOVNh6TInqhGHi3m029MfpFFh)CD55fzBxZs8k6JN3x6HMPWf(vLC7xRw07vxMQKLLWPu9ohiecYYyQ9uUVxGHh6G)eDdnNDfZWWAkbKSnp9YEsFFYwUidQWvlmUQLwk4zPh1t)D1T0OPXdTJnX((tc7h7pPfkme)Fo0eCV6QJDzfSYYMP7zjxKPUQPJCC4C2IUt6BkUIl4BOvyq9ME)UF66gALdrC0SxqDpAw3bXnOwHQ70XZSIs3idE0OONAWUWTA0IBwUWwjXE6IYD(GF0a4wfuarxij1(JVNCtiaSGAU5n6261KBi2zk4c4zSxcit)S1rwt46HHYreEwjBbTDMR4(dYi8sqSjzRii0A(SawT1Tg0V6xGP5wsnyxkV0nTESCMrisc8trHAKvMSL2pL2G213nNg3jBnuh7sPPAdibDfzCVkEgWWgTahAZkwKQnKG4uRNZoeC73zRLzHVFkshhUnAyu2Lj5cVpA7PHScm04aNd8CF1588IsqEBCebyRbdnG3s5DT5nShHyp7HHiPMoeC0szLLlDONCdlkxjRRw2drLFKL2T45xDK9TKHkHMc9ucMU8PRV7lOaul4g3sHeh1rnFbpdno2wR0sL5kzgCZc3E9LNH3xtRZWnWXkQYSBrV(EAQJ2Tq)(18hBxaMq2DfmXszPCr37dKtqBR2EZdi1BKkJIYnySvh4Xq7QF9ihy)9LYf3RTNi7CLQFVygehmOOio)G61RVLTHlYyoGNzCn0J(tOjq1S0zVyNqreDkTK5oW4XRxVwZm4CnGN35EoiEYS2mGE1VNyja4whIt1nYtCVCrsrnhQQ0s1jgdnfNQ7uIIYZWUd6xyehHXkDHS2Kyp7EBbtXsKGh1g4lRyI)yRuvMbVHvuGqGNW4pPPGP0xX1AUi3wIMFYg3ZjwC9kgIz6AXCySPloSU9P0C78zwrZx2ANGXftZxwkTkRDOsHT06N54buNllR3a36u3l(jRBYLmKR4z27uJMFcc0CUujyQfn71j1gjSxlAER5utcaLQxDSy7wn42(GfcGjaNJxv2MkZU5udlhqlRtAygys)h1I7Nl5Ie7OhhGdX0mNQPeb7rOQ6NZqdrxR6beEdjSFp)qY8szD2VKiRtl(LF7MdbPtohTpLmrUPaneXo8vGR3s2DCYu4QfTxZyBZsA(34ICNbKwBKWRHNyz9t44sIiMc2ggM7PXK9rewnh8OSAEtv24iRtDJmJPe9lA79rV4XTfUB(9QE)g((P20ZxgKTM(al7Tud4Gbv77BDbqrfNtaQ3Zll7tkMScEAFpJX229Jvkwfij0sEUOhQOqm)h78iet9XFoHOzgdxGzcHOrYzXXt3Nq0cA1zz5nfsF210C)EvKxA)3xTUsV3andbAqa4LYuA5vlx0N2DqY9vlD3nCT6oQQ3arhB)Eh9FVP0LD4StC3f8jLmLP7MEg5r0SuPiJQ2T0qn6twTsXEGtnSlPRyLACEP2AuhoPkUqJxtW1IYDwbvkk3b1C6UGjp3g38oJAr4GbwGmqkypQJjlwCM30tGnbQBwRyGfcUl8)qadbOSR4S3hNmZ6WGa2PUiBfLxISlpn7iT2cOAMZvPLSHlEi86fqAzMT876E)U)abAeKPwJoIecuQ2)jDrK0wLeqyPtgIPCA4SwCYw0rjVgy6hV54geMbd6wyhuT4yn1p0EABuhlJAva4XpvlYzsbObDZh6K1R5pY0Da9)eJAkC)9eGNVUPbwDhqXZeSn7oL2d6iksok2UKUPSwNSvIlyXN0sTqXyw6h2zOIMlf3YHBG84Jt9ZI5yqyt7f5svdwhOID3qky2VYQflXmJ7Gbu22X2DfCvjxKVSwLdh)018NdxPg4rBNZwmC673PqPZrhS2Ji50QMRcnTaWKTuwlWO1aVHt2GNEFMIU9PHZgmMus3jRn6rKtUDo8SIMXR1Ijw0LTaBcDJSrLUSIkeJI9ga0XvFY2C8Y75IlLY7HqFPYnRWjn)ruUR9DaN)u8qJ0uMWGGcAsSxCr7rxTNBmP7yJUdncdM5UtwlSWlr9P38T0pzZDrB8vutAXt2I(2ES7OmIazvg5MtbBO(jmnigU(xgEmItxE()c'};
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
let warPage=0;
$('warFlip').addEventListener('click',()=>{warPage=1-warPage;warLayout();});
function warLayout(){
 const all=warArt.map((_,i)=>i).filter(i=>!off.has(i)),compact=$('warShape').value==='2';
 if(!compact||all.length<=6)warPage=0;
 $('warFlip').hidden=!compact||all.length<=6;
 $('warFlip').textContent=warPage?'Page 2 of 2 · Back to first six':'Page 1 of 2 · Show next skills';
 const ids=compact?all.slice(6*warPage,6*warPage+6):all;
 const cols=compact?3:Number($('warShape').value)||0,n=ids.length;
 barPreview.style.maxWidth=compact?'224px':'';
 barPreview.style.gridTemplateColumns='';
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
 $('warCount').textContent=all.length+' of 12 visible';
 $('warCount').setAttribute('aria-live','polite');
 $('warPrepare').disabled=n===0;
 $('warLegend').textContent=ids.map(i=>key[i]+' '+warArt[i][0]).join('  ·  ');
}
$('warShape').addEventListener('change',warLayout);
$('warReset').addEventListener('click',()=>{off.clear();warPage=0;warLayout();});
$('warPrepare').addEventListener('click',()=>{
 const c=Number($('warShape').value);
 warExport={revision:Date.now(),cols:[2,3,4,6].includes(c)?c:0,hidden:[...off]};
 $('layoutPrepare').click();warExport=null;
});
warLayout();
if(location.hash==='#forever-preset')requestAnimationFrame(()=>$('forever-preset').scrollIntoView({block:'start'}));
