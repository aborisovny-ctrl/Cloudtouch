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
$('prepareScript').addEventListener('click',async()=>{const preset=warExport;clearPrepared();$('prepareScript').disabled=true;fileStatus('Fetching Cloud Touch…');try{const r=await fetch('./preview/Cloud-Touch.user.js',{cache:'no-store',credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const source=await r.text();const version=validateScriptDownload(source,verified?release?.previewVersion:undefined,$('installed').value.trim());let configured=embedLayouts(source,preset?{...state.layouts,wow:null}:state.layouts);if(preset){const marker='const warriorPreset = null; // CLOUD_TOUCH_WARRIOR';if(!configured.includes(marker))throw Error('Update Cloud Touch to 1.1.208 for this layout.');configured=configured.replace(marker,'const warriorPreset = '+JSON.stringify(preset)+';');}const blob=new Blob([configured],{type:'application/octet-stream'});prepared={source:configured,blob,version};$('downloadScript').disabled=false;try{$('saveScript').disabled=!(navigator.share&&typeof File==='function'&&navigator.canShare?.({files:[new File([blob],'Cloud-Touch.user.js',{type:blob.type})]}));}catch{$('saveScript').disabled=true;}fileStatus('Cloud Touch '+version+(preset?' · Warrior bar with '+(12-preset.hidden.length)+' buttons':'')+' ready. '+($('saveScript').disabled?'Download the file, then move it in Files.':'Choose Share / Save to Files or download.')+' Back up the old file before replacing.');}catch(err){fileStatus('Could not prepare script: '+err.message);}finally{$('prepareScript').disabled=false;}});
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

const euiCodes={test:'!EUI_TVvw3TTnw4)k9pq6rIIKII(jjBR4mXo2JetDAFPhisikoMcuLlXwXh)FFUlaCrsUXknPtMtZtw8cYlaUlF3fa)4Blg6)rzErsMsn4K3wy7xUDJe(ZYQ0u8XirP4X3w0FOFg8E5jrYIZFimTksgf82cxFruuMQaEdR((NNMklwlZLV)nJdlbworKJd1VVFXFujYLVjeEx4Z676xviNKM8PpjYJMxUnvofO6GupnvuuKewt01FDgqgN95RYUFCA6uCDTGz9q)Rej48q)wQelsPfgmLlQklZu3MevUsz5b7T(wAAxitIxvQjoqt8gyNKOIvwarpFv1AAXQ6JppeFEw29WJNq8olprQkf4ESOFp)vWZFkdiKsmmop7(ZsYLKmOWYVAdppI8FjPizrsAs5wu0LEVyBbTU4FErsuKuTZM(CEpHuTBOooDZkbVAS8dttcVlyvEwv8QPKUI5hkVMqBUIP0YEfO(ERC7IefjJC8VJFykS2NN8jjVBHLk(IxjcZZcKpugqKcZQuLnVOZj0Ymmllnk7EvZaEN0s6pFLGSMuzkjldYYJQ3t8AGjfSc2dkzrbAcUkr9wuUkvrNk2CPCzjV(5NNHApKGNFwv51lNjuXYtZsbLGkM5zusbodbWQRmztbl8IfRLBerGuwcgmSGkmB9crjsQLC2qgLFTi7w7c8UowhW81AaTzYtOrkmnw)WW87edt7Fyy22WCWpmm)HH53zgMo(F4gowUJ)9SzOfk2C9xXgGdp5a2fo(kjWT9mlcoSzHXbW(Xd(f)zCVTztWE2hgg78TIXUFRy8WVvm27BfJh9nGXoiJ737BaNh5pVuOcLhip1VcGCDbUTTpaWntCxGB79bQpKJ5xk(9ZaQEam0NbvEx43wbzgCYHHxgGWiU(3il)7qwtGt7fK055cs2iRFgqqRVxK1p9eVVe53KvKqt0ofB54VjlrvcYWtp)DbNpd1o5Y0B0eNCDqW1xbmX)bvpCg93Qg61jR4Vao0V3Oo5V8LWc7E7gPH5Xq)GRV5YZNg0HjTOICzKRMnVQ)iIpD9SpI1ZRSC808YZBhJ2Vm203g4dQ3g1U46ZG63XYWXWEDlr)9QKYP5qeEu1ocMYgfTR)MuXw5lyTyisRLr21sNE69uPipwwEC8zp2awImF(RXnxcCyG)MJLfVAxE44VmlSQ4i5sFpdB8Syn1r0geBTkzCvUq3wfp)eaZJ8QTSz8WiyuujIjH2j90Isb4UxtLabg6VrS48OKYRYIKZLsULoE(fagIjl2gwwde0ERUOA5YcyKpRF0aKklhSBuVwuUDrYIKyvaROJKlfvPLtqgVd(9E73(eHIBK5a6PYHqyxlEGGshsfLapfKbaNQbm(7gnAmf(ONpGKoFJiSMYUGRo(ZEZRViGKv4uDBUytZO2(ND9TV7OKyhRkYIy940usEqIOEGi6aIDpuaRxThwU)QwcEVDf82gb)zmZ)te9U7l6D7i6h0v0339Zi6TpKO32xJ6()ijVTrYRfiCiXbgzsnWPbQmObTlqdYeudueShggNMinitGBQzwbPKBH)cIQL4CXjC031LnlwjfPLR0zCmWMK4L17aT3XMS7L563XPXC6MS8YCrcvqiuLkScYwpjMkheNq)CvVFUVn9b(XWVTibI)c8Ne8hiCwetau0hvNzevwAx(4yxZg7H1SbwWprvJQ)K2SQByJ)jU9BIUSZUFqV)k7(Vl3RMOX7St7DODkT4AVt7V)oDW)hPN3pTM)5jfWSsDBNv6P62JDLqjIzeqh)WO1t6wkYO6(ODKzH1RjgOdUUg6xvsvd(fYgliE4teF4f5Uror1h2(mDsEb1ND1JOXpuDw7TcoOcdSmY)0gAdXpiapwUoVA9SmTt85bU7vv)q)Iwz545dfSa1ugK1PnJpt3nCjRiZQXeQTph4LBw40Ac6Yhbcw9QxQ430kGCiuARUVjWCojUP46HAlKzgtjdHxBmOmeMWMvnegde8C4mlykSVXjOqEr8SAJC8PxBmZXhMWg68diBgc5MxRBQToQ1md9FVHsJEP1R9CAfRFOv(QPvC46oQ1jo(t4NB0i1VYZOpS699G(47hzld0d5IcIk96RiyVvmbxpOnC9mzrwvo1)dg5BtEYAr(2DqbnTZNtGRUD(uPbWgadMnnlFTaRJjSc(XdB20nkhUGh5xPsZcVRBLphzNjgmI7BtKi)UGvY1y11USrFJqttOwUPFUw0PFMucd5WiHIId0ZXNBJ7rQs2e7dCpkmp(R8I8VW29VHDBSujZfPp2Ex8QdVn2VHMxC9S38Bx)UGXx(eltW0BAl4MYf6wCpE8ujRL7kv)ZMtYp6ze7UKufTOHApbbYxjtkh7V(c5980(3vYIYGCOsvoRil))OlLozD0Z)JhQp3E1T57Z36G2K5wnA1QXCN8uBZ5HAOPy(uwbmLrCjhLjLPYMMppI77u2I)dwj)hBnYqs1W5N(I6SXNF5bgEm)0nRNwKy2KeXRepCr7vp2tCAGxNND)73mT1RopmplnfZAR1jgyJ2TaS7o38LJOLEEA2)Bq0LUcIxkcEFuK)6Cre6EDENd6OM8zj5GS6xoFwWBoD8L85hxp4o1buN(odmtPVd6SN23A8mXAi98RKqsd0L)YpA9J7A2nYpr9785ctkdWBocdswPk1bCzkuUWh0Y8f1tENEn5033JBpR273XQZHh7A66kIaCbE4lTInpuJlittBFi4d9xfLFL5KGOdzIYKyzNlaWlvHTVlspK)hxbz6pXWhVr82YRT(5QefehEdblSU1VBJHc04DGR3jpJc4GaH755nYRXXRVUyVMdp7bO(ZjLKyJLXtVz(ugFNZzkpIK0w(aqmfJa7hnm1jQc8iPqfMzKwzSUiRe8DiJDZOZdfPW25NT15ffIi7gIdmnbrd3Z8bsXiJVEemEbTAmFIf3iqMy9Nme)e8gwqh1scM3SiKsCc2LD6o9rxJCp9CrcaD2LKU1PtjYReyZcGfg)JxcWpIUbV9nFH(ynN7fuiZtS3cOBEUJtDpZ8w(luM3WgkjcqbfTVfjE0seFjsADVAGh7zJEY8bbnO(ZotMk2QpRv3AQZlZLQyW1VhRSLrjLtYEOZ1xILet3D9OF1DIv13h0S7ChE6JxIM0eLKutdnprJG)W0x7(FhIKt(MWwAcK1qCoafh9srEWFs6tVgUGcg67htrZR5I3WAMm0QMj2UAMWyeU(Bekz6Kd4K8SFppZT(URrzD5w0fsh(nrbzMEum1SZq41N27ysFhEhOsfLu3(FURO8HI5pGkoL(uUfaSDgNTluPWfTRbAGP(H6Cs0MQavCf0ueK(vP0I7EkgiAQzKG6gaIKWWwbhQurWSJB(4(cSgtOHnMqdivNvp9xDbSwtX1RXzNJq1vaotK0CCjD7WPBp2FIizCs10cHaXT9KGTdAWUPZb25W0MTZ541NjJzYvUcYdHcwXhzeSaQujL6HmhKeF8t4xKerchUP6fz50HJcV3SRV8C6gOuRm03xgOqIYTtB112(6ZITzG2DQNo1vya8IAC7kPAoiYN28(i5as2wmvBRdunnXLSTA6hHnp67pqfmViu9(o1W6wMAyQ(AXm0oOtkj0jxxTC5mjKqsKu3VGOKc8SUEKeb5MHo)G9SXLQSRGJotzt9W1lxwib3fD)C2QF2Y1RPf4TsNR5adN2T9cwnhQPXsYXuuqoygmUSueUAkjIanr0ENpnDuGlaUxvgW1EC)kyBhKHAu2WpBJu973NLNs3jmEPGMaps2FzLW7xCvcGSOI58JsgVw)S(mAZLunFxRofV9ot3p1GjIy(MbSqepVwoHPIapNMXBw7ECEngAT9C6HubyGQ14D1S5fpJvtANHyWnHJ)iGcwXkVpnlhGDNAMRXvLz4Cn18wNkaCjOuWw4yU8u15oYIdyHTGmMUGPR3uUf(szm2aHIadZqr6)QsD3PGDyaFJx6uAsP5gsmcsH6bev9nrKGOP17wqkdAsuleHD5PPzvr)uqwv4QF6d3SFFl8VGKpPucg6uu5c4qvptwztHHgHxix(Y5Qppoiz3KpbszTauaYh81OSIy9evfJd8HY1sY3RGC2XRHg4rOqLQSkXa06QZeHh8yJH7nGlz4z7sqH4JYOVaqa7gmaDkT9zvacQOvciEFsAABsGPa(0UAMsUtUpSjxUbxiciwt7Z03M8)PC9SjxF6NWQxwwcY6ckj51nsCk6omSsS58Oydq6t6MF2UxlzxY)BlTCtXo3waBKgAaEju0r6vZN2M2TOZ9vZ13O6Q8Bf5TUTbd5Vxt)xnqx2euLN(gupovMx2a)namCKaOuKiF7CWsSy8If5YpMaofxkwitlO7DaJrT)jpbvqr3oTRvPB5fAg8leZP5Eo2tpXM3zqDgoKvfUgGCwEaMLPtpV3OX4KG4Mv5sucH3G8FxH9UnTbCgSWoHvyO16iTLnGBMsSlom6aD7dZQ50K8Wuz3b3V42POBzed)US1VB32vZczuZL5G2u1)lO5avcA2KygwfbDRBzKXVfVrL8fU)yks(WhxypDgMwDQvFlIwCO(C2vEYDUKGr5na(4zvQyzMc3bn9RF8YLjpilAQY(mPaY2jOwuCTPbCfnjkEUsUElGv2qHwsAkCttUjTQi4(mAao)KAQRYLsM((nlkxeNPMLG3)NdF8OVbGWqJqtfSaGVjxheXUPRTs(R4DXCYZ4w9)Bgd1butYHIWINxbjrnTvVG805vwG8WKLT(E4wC32CA1PP7rLNfl2yUrUqfJa7MJ1lnLtaUtNzbS(OCX9p294MGGcITq(aaRgp7u8zSwTQcLhNDzDIn2CYlI8qiwSsnWTxNeD04tCZYMFxI6YSS7qt)SC9Xp5z(334263bv(JOigH4z7rjfyCSN(26qxVGsU4BQaNx4L0gQvx)lEKDEjH8vIYWvpYO(Cp3AOmWhDRWlFakeHp7jQbYHPye2MnZt)xa',hide:'!EUI_TVvw3TTnw4)k9pq6rIIIII(jjBZ4mXo2JetDBFPhisikoMcuLlXwXh)FFUlaCrsU1YnPtMtZtw8cYlWDbF3fa)47lg59jzErsMsn4K3xy7vUDJe(ZYQ0u8XirP4X3x0FKxg8E5jrYIZFimTksgf8(chpruuMQaEdR(ENNMklwlZLF8DtclbwovKJd1VVxXVxjYLVleEx4Z674vviNMM85plYJMxUnv6duhIupnvuuKewt0XBDgqgN95RYUFsAQpUUwWSEK3vIeCEOFlvIfP0cdMYfvLLzQBtIkxPg0dKT(wAAxitIxvQjoqt8gqssuXklGORNQAnTyv9XNhHppl7E4XtiENLNivLcugl63ZBf88NZacPedJZZU)SKCjPdkS8Q2WZJi)NskswKKMuUTyONscYeTSeP3l2wCrsuKuf0vMpNfjuty3qDs6MvcEXy5fMMeExWQ8SQ4vbKPI5hQUMsYwHpTQxbwV3l3UirrQOHE3Xp4dl95jFwYclSsXx8kryEwG8HYaIuywLQS5fhEcTmdZYsJYUx1mG7jTu(ZxjiNjvMsYQGS8OAzIxdmPGvGmOKffOh4Qe17r1QufDQyZLYLL86NFEgA8qcUEzvLxVCMqflpnlfSbQyMNrjf4meaRUYKnKhNTxSyTCJic0YsWFXNuuHzRxikrsT0ZgYO(RfzN6DaFOJZbmFTgq7L8e6JctJ139l)2WV0(7(LT9lh8D)YV7x(TLF5qVF(goq(qV7jVqlluT54TI9)gDYFD3cJ)V9Jh8l(J4(UUnD9pmmE4xlg781IXJ(AXy3VwmE8xbgpezC)EFf48yV5LcvO8ajPUlFD0Z8Elc)NfKRlUTT9bWTzI7IBBVpo9H2y(AHVFgq1dGHEau5db)2kgZGtom8YaegXX7gz5Fh6AcCAxDnt8qXiB01pdiO13k66NEILlr(nzfj0eTtLwd92KLOkbD4PN)HGZNHwNCz6nAItVoi46RaM49GIYzWBRAKBNCIFfCOFVXDsF51Wc7E7gPH5XiVGRV5YZ9d6WKwurUm2rZM30FmXNU7SpI1ZBSg6Q5LR7ooTVo203g4dA3g3UY6ZGI3XAWXWEDRp)JQKs)CicpAAhdtzJH2XBtQyR8fSwmeP1Yy7ATtpTmvkYJLLhhF2JnGNiZN)ACZHahg4T5yzXB2Lhd9wMfwvCKCPVRHnUwSL6i6bIT2KmPkxO7PIRxcG5r7QTSz8Wiyu0iIjH2j90IsbSDVMkbcmYBJyX5rjLxLfjNlLC)CC9kametwSnSSgiOTOUOA5YcyK)09rdqQSEWUX8Ar52fjlsIvbSHosUuuLwofz8o437jV9jcf3iZb0t1qcHDT4bckDevtc8uqgaCQgW4VB0OXu4JEEas68nIWAk7cUo0B27E7fCbc4uDBUytZO2END9TF4O0yhRjYIy9K0usFqQOEGk6aQDxubRxThwV)MwkE3Dv82gf)zmZ)du9o7R6D6O6h0v1335pr1BFivVTNg19)rAEBJMxRq4qIdm6KAGtduzqdAxGgKjOgOiypmmonrAqMa3rZScYi3c)fuvlX5It4OVJd7wSskslxzQk3M04L1sGE3XMS7L563zyJ70nz5L5IeQGqOkvyfKTEAmvoioHE5QE)yFB6d8IHFBrkeVf4pj4pq5SiMaOOpQoZiQS0U8zODnBShvZgyb)evnQ(tAZQUHn(NO43eDzhP30sMxN0)nPSAIgVJK27qskT4AlP93xsh8)r259tR5FEAbmRuN2zLEQU9yxjuIygbCOxy06PDlfzCDF0oYSW61edCiUUg5vvsvd(kzJfep8jIp8IC3iNO5dBFMojVG6dU6r05hQoRTOGdQWalJ9oTH2i8dcWZKRZR(mXNh4Sxv9J8kALLJRhuWcutzqwN2m(Cvg7qUrMLJjwBFoYl3Tq)Ac66hbcw9QxR430kICiuBRUXjWKonUP66rAxKzgFjdH3A8OmeMY(vneMaeChYPwWu4nhNGA5fXZQ9YXNERXphFyk7PZpGSzeKCETXP29O20mY7JgkngMwV2ZzwS(Uz5lNzzix5rTrzO3u(5gts9RuBq87MhBVVagKMUa(kThF7OBzOEiBuqvPxFfb7TIja7bTbSNjlYQYPoGWyFBYtwlY3UdoOPH(CkC1n0NkoaeamCMFw(Abwjtyf8Jh2SPBCoCbp2RsLMfEx3AFoYEtmym35Mir(DbRKRX6RDyN(gLMMqTEt)CTQt)mzegXbscffhORJpNG7sMs2f7N5UuyE8x4f5FbX9VbPnwQK5I0hBlfV5WIX(T08IRN9UF96pem5YNyDcMGtBfNpxQBX94buLSwURw9pAoP9rpJA3H0QOhnu9jOq(c5sn0(lVsEVDA)7kzrzqouRkNxKL3V3LsN8o659Pdf4WTUrF)5npOnzUzJwTAn3jp12DEKgAkMpNvatzmx0rzszQSP9ZJ5opLT4)G1Y)PwJmImnCgQVOEB8NV8ahpMF621tlsmFsI4vIhUO9Qh7konWBZZU)JB8B9QZdZZstX82Afc2g9Bby3DU5lhrt9C1S)xHOlDveVue8(Ok)T5IiC715DoQJAYNLKd6QF68zbV70jxYNGC9G7ujqDc8mWmLapyZEAFVXZeRHe0Vscjnq39lVO1pURB3yVe1VXNmmzmGDZryqYkvPoGltHYg(GEMVOUYpSxtw99D5g0Q39p0QZXh7y67kIaCbE8lTInpsJlittnhdotEvu(vMZcIoMjktILDUcaVud2(Br6H8)4kjt)jg(4oMfl322NRsuqC4neSW6w)UngkqJLah3tEgdWbbc3BN3y3MnE91L71C8zpavGoTKuBSo2)M5(m(oNZuEePPT8aGykgb2rAyQtuf4HsHgmZiTYyDrwjS3HC2nJopuKcIZpARZlker2nehyAdIgUN5dKIrgFbjy8cA1y(elUvGmX6pze(j4DSGoSLemVzriL4eiLD6p9rxLCp9CrkaD2LKTDyNIKxjW2falm(hVeGFeDdE7BEL7XAo5lOsMN4DlGT55Qpzp38w7xOmVbbkjcqbfTVhjU0seFjsBDVAGlVZg3jZhf0G6p7mzQyR(0wDQPoVmxQIHT(6BQKmkPCAMbO3Y9KAnH)URh9RUtSQ(EGLDNBXtF8A0KMOKKzAK5jAe8hMoB3)BqKCAVjistHSgIZbO4OxkYd(tYE62WfuXqF)ekAEnxChvZKrw1mX2rZegJWXBJqjtNEGnjp73ZZCRV7AuxxUf3cPd)MOGmtpkMAKmeE9P9oO0pG3cQurj1V)N7gkFOy(dOItPpL7ba7NXz7cvkCr7AGgyQFOoNeTRkqfxbnfbPFvkT4UNJbIMAgjOUfGijmSvWHkveC742pUVcRXfAuJl0aY0z1t)vxaR1uC9A2SZrO6QaNjsAoWKU940PhVFIiz2KQPfcbIBVtceh0HDtNJSBitB2oNKxFMmMjx5kipekyfFOrWcOsLuQhYCus8bqHFrsePC42QxKLthpk8EZU(YZP7GsTXqFJzGcjk363QVT91NgBZaT7vpDURWa4v142vs1CqL738(i5as3w4R91bQM24s(wn9JWMh9JhOcMxeQE)H1W6wMAyQ(sXm0pOtkj0zxxTC5mjKqsKu3VGOKc80UEKub5MHo)G9SXHQSRGJotzt9W1lxwiHTl6(5Sv)SLJBttWBLoxZrg63T9cwnhRPXtAOPOGCWnyszPiCLpPIalr0ENqnDyGlaUxvgW1EC)kqSdYqlk74NTrQ(T7ZYtPBfgVuqxGhj)VSs49lUkbqwuXC(rjtwRFwFkT5sQMVRvNI3Fh)9tnyQiMVBaleXZR1tyQiWZPzSWA3JZRXqR9oNEivagOAnEBnBEXZyZKEZqmSnHJ)iGcwXkVpnlhGD9nZ1KQYmCU8nV1PcaxckfSfoMdpvDULS4awyliJPRy66nLBHVugJnqOiWWmuL(VQu3Dk4hgW35LoLMuAUJeJHuOEarvFxePiAA(UfKYGMe1crqkpnnRk6hcYQcx9d)8n733cVli9tkLGHofvUao00ZKv2uyOX4vYLVEU6tKds2n5ZGwwRafG(bFnkRi2orvXme(q5AjT3RG2SJxenyhHcnQYQedqRJoteEWJngU7aUKHNTlbfIpjJEfGa2nya6uA7ZMaeurBeq8(K002Kaxb8PDTmLCNCFytUCdUqeqSM2NQVnT)NY1ZM26t)ew9YYsqxxqjjVUrJtr3HHvInNhfBasFs38Z29Aj7s()APLBk25(cyJ0qhWlHIosVAUFBA3IBUVAU(ovxLFRiV19nye)9A6)Ib6YMGQC13H6jPY8Yg4VbGJJeaLIe5BNdEIftwSix(PeytXLIfY0c6MhWyu7F2tqfu09t7Av6wEHMb)cXCAUPJ90tS5DguNHd5vHRbiNLhGzX3)8EJNGtcIBwLlrneEhY)nf2720gWzWd7e2GHERJ1E2aUzkXU4WOd0TpmRMttYdtLDhC)IB9XTLrm87Yw)UDBxnlKXnxNdsOQ)pqBiujOriXmSkc6w3YyZ(w8ovYx5(JPi5dFGH90zyA1Pw9TiAXH6Zzx9j35scgLfa8XZQuXYmfkbn9RFYYLjpilAQY(mPaY2jOwvCTPbCfnjkEUsUElGv2qHwsAkCttUjTQi4(mAao)KAQRYLsM((nlkxeNPMLG3aOdFaPVdGWqNqtfSaGVjxheXUPRTs(RyPyoTZ4w9)DgJ0butYHIWINxbjr53QxqU68klqEyYYwFtClUBBoT600DPYZIfBm3jxOIrGDZX6L85eG70zwaRpkxC)JDpUjiOGylKpaWQjZofFgRvRQq5YzxwNyJnN8IipeIfRudC61jrhn(e3SS53LOUml7o01plxF8tUM)boUT(DqJ)ykIriE2EusbMn2(VVo01lOKl(UkW5fEjjqT66FXJ8MxsjFLOmC1JmQp3ZTgkd8WTv41pavIWN9e1a5WumcBJW80)f'};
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
