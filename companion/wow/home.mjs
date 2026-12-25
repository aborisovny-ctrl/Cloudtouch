const $=id=>document.getElementById(id);
const name='Cloud-Touch-WoW.user.js';
const safari='https://play.geforcenow.com/';
let file,url;
const launch=$('launch');
if(navigator.standalone&&(/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)){
  launch.href='x-safari-'+safari;
  launch.removeAttribute('target');
}
$('update').onclick=()=>{
  const next=new URL(location.href);
  next.searchParams.set('update',String(Date.now()));
  location.replace(next.href);
};
$('share').onclick=async()=>{
  if(!file)return;
  try{await navigator.share({files:[file]});}
  catch(e){if(e.name!=='AbortError')$('status').textContent='Save unavailable. Use Download script.';}
};
async function fetchFile(path){
  const response=await fetch('./'+path,{cache:'no-store'});
  if(!response.ok)throw Error('Release unavailable');
  return response;
}
async function check(){
  $('download').hidden=$('share').hidden=true;
  try{
    const {current}=await (await fetchFile('versions.json')).json();
    if(current?.file!==name||!/^\d+\.\d+\.\d+$/.test(current.version)||!(/^[a-f0-9]{64}$/.test(current.sha256)))throw Error('Invalid release');
    const bytes=await (await fetchFile(name)).arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    const source=new TextDecoder().decode(bytes);
    if(hash!==current.sha256||source.match(/^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m)?.[1]!==current.version||!/^\/\/\s*@namespace\s+local\.cloudtouch\.forever\s*$/m.test(source))throw Error('Invalid script');
    $('latest').textContent=current.version;
    $('status').textContent='Verified download';
    if(url)URL.revokeObjectURL(url);
    url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    $('download').href=url;$('download').hidden=false;
    for(const type of ['text/javascript','text/plain']){
      try{
        const candidate=new File([bytes],name,{type});
        if(navigator.share&&navigator.canShare?.({files:[candidate]})){file=candidate;$('share').hidden=false;break;}
      }catch{}
    }
  }catch{
    $('latest').textContent='Unavailable';
    $('status').textContent='Release check failed. Tap Update app to retry.';
  }
}
check();
