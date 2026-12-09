import {initial,validateBackup,validateRelease,compareVersions,parseVersion,summarizeDiagnostic} from './core.mjs';
import {build} from './build-info.mjs';
const $=id=>document.getElementById(id),key='cloud-touch-companion-v1';
let state=initial(),release=null,registration=null,busy=false,wasControlled=!!navigator.serviceWorker?.controller;
try{const raw=localStorage.getItem(key);if(raw)state=validateBackup(JSON.parse(raw));}catch{$('storageStatus').textContent='Saved data unavailable; export a backup before closing.';}
function save(){try{localStorage.setItem(key,JSON.stringify(state));$('storageStatus').textContent='';}catch{$('storageStatus').textContent='Local storage unavailable. Export a backup to preserve changes.';}}
function render(){$('profile').value=state.profile;$('notes').value=state.notes[state.profile]||'';$('installed').value=state.installed;showVersion();}
function showVersion(){if(!release)return;const cmp=compareVersions(release.scriptVersion,state.installed);const prefix=release.channel==='preview'?'Preview only. ':'';$('updateStatus').textContent=prefix+(cmp===null?'Enter the installed version to compare.':cmp>0?'A newer build is available.':cmp===0?'Recorded version matches this channel.':'Your recorded version is newer than this channel.');}
$('appBuild').textContent='App '+build.appVersion;
$('profile').addEventListener('change',()=>{state.profile=$('profile').value;save();render();});
$('notes').addEventListener('input',()=>{state.notes[state.profile]=$('notes').value;save();});
$('installed').addEventListener('change',()=>{const v=$('installed').value.trim();if(v&&!parseVersion(v)){$('updateStatus').textContent='Enter a version such as 1.1.28.';return;}state.installed=v;save();showVersion();});
async function check(){if(busy)return;busy=true;$('check').disabled=true;try{const r=await fetch('./release.json',{cache:'no-store',credentials:'same-origin'});if(!r.ok)throw Error('HTTP '+r.status);release=validateRelease(await r.json());$('available').textContent=release.scriptVersion;$('channel').textContent=release.channel;showVersion();if(registration){try{await registration.update();}catch{}showWaiting();}}catch{$('updateStatus').textContent='Could not verify the latest build. Sign in to the host or check your connection. Previously displayed versions may be stale.';}finally{busy=false;$('check').disabled=false;}}
function showWaiting(){$('apply').hidden=!registration?.waiting;}
$('check').addEventListener('click',check);
$('apply').addEventListener('click',()=>registration?.waiting?.postMessage({type:'ACTIVATE'}));
if('serviceWorker'in navigator){navigator.serviceWorker.addEventListener('controllerchange',()=>{if(wasControlled)location.reload();wasControlled=true;});navigator.serviceWorker.register('./sw.js').then(r=>{registration=r;showWaiting();r.addEventListener('updatefound',()=>{const worker=r.installing;worker?.addEventListener('statechange',showWaiting);});return check();}).catch(()=>{$('storageStatus').textContent='Offline installation unavailable on this host.';check();});}else check();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check();});window.addEventListener('online',check);
function download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
$('backup').addEventListener('click',()=>download(state,'cloud-touch-companion-backup.json'));
async function readJSON(file,limit){if(!file||file.size>limit)throw Error('Missing or oversized JSON file');return JSON.parse(await file.text());}
$('restore').addEventListener('change',async e=>{try{const next=validateBackup(await readJSON(e.target.files[0],256*1024));if(confirm('Replace your companion profile notes and recorded version?')){state=next;save();render();$('backupStatus').textContent='Backup restored.';}}catch(err){$('backupStatus').textContent='Not restored: '+err.message;}finally{e.target.value='';}});
$('diagnostics').addEventListener('change',async e=>{try{$('diagnosticStatus').textContent=summarizeDiagnostic(await readJSON(e.target.files[0],20*1024*1024));}catch(err){$('diagnosticStatus').textContent='Could not inspect file: '+err.message;}finally{e.target.value='';}});
render();