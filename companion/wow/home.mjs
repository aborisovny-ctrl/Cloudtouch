import {verify,preset,generate,place} from './layout.mjs';
const $=id=>document.getElementById(id);
const name='Cloud-Touch-WoW.user.js',key='cloudtouch.wow.manager.1';
let state={};
try{state=JSON.parse(localStorage.getItem(key)||'{}')||{};}catch{}
function save(){
  try{localStorage.setItem(key,JSON.stringify(state));}
  catch{$('storage').textContent='Storage unavailable. Changes will last for this session only.';}
}
let releases=[],current,serial=0,downloadId=0,url,file,model,codes=[],all=false,draft={},applied={},busy=false;
// EUI replaces the entire font table on import and omits the fixed tooltip anchor.
const finishCommands={
  meterEdge:'/run local e=EllesmereUI local d=e.GetFontsDB() local m=d.moduleFonts or {} d.moduleFonts=m local q=e.GetModuleFontEntry("damageMeters") if not q then q={folder="EllesmereUIDamageMeters"} m[#m+1]=q end q.outline="thick"',
  questEdge:'/run local e=EllesmereUI local d=e.GetFontsDB() local m=d.moduleFonts or {} d.moduleFonts=m local q=e.GetModuleFontEntry("questTracker") if not q then q={folder="EllesmereUIQuestTracker"} m[#m+1]=q end q.outline="thick"',
  worldTip:'/run local p=EllesmereUI.GetActiveProfileData() if p then p.tooltipFixedPos={centerX=280,centerY=-34} end'
};
for(const [id,command] of Object.entries(finishCommands)){
  $(id).onclick=async()=>{
    const field=$('finishText'),status=$('finishStatus');
    field.value=command;field.hidden=false;
    try{await navigator.clipboard.writeText(command);status.textContent='Copied. Paste into WoW chat.';}
    catch{status.textContent='Select and copy the command below.';field.select();}
  };
}
function versionInfo(){
  $('known').textContent=state.version||'Unknown';
  if(!current)return;
  $('latest').textContent=current.version;$('preset').textContent=current.eui;
  const diff=state.version&&current.version.split('.').map((n,i)=>Number(n)-Number(state.version.split('.')[i])).find(Boolean);
  $('installed').textContent=!state.version?'Confirm your installed version below.':!diff?'Up to date':diff>0?'Update available':'Your confirmed build is newer.';
}
function confirmVersion(v){
  if(!v){$('feedback').textContent='Enter a version such as 1.1.224.';return;}
  state.version=v;save();versionInfo();$('feedback').textContent='Confirmed '+v+' on this device.';
}
$('confirm').onclick=()=>confirmVersion($('token').value.trim().match(/^(?:Cloud Touch WoW )?(\d{1,5}\.\d{1,5}\.\d{1,5})$/)?.[1]);
$('local').onchange=async e=>{
  const chosen=e.target.files[0];if(!chosen)return;
  try{
    const header=await chosen.slice(0,4096).text();
    const v=header.match(/^\/\/\s*@version\s+([0-9]+\.[0-9]+\.[0-9]+)\s*$/m)?.[1];
    if(!v||!/^\/\/\s*@namespace\s+local\.cloudtouch\.forever\s*$/m.test(header))throw Error();
    const known=releases.find(r=>r.version===v);
    if(known)await verify(await chosen.arrayBuffer(),known);
    $('token').value=v;confirmVersion(v);
  }catch{$('feedback').textContent='Could not confirm this file. Choose an unmodified Cloud Touch WoW userscript.';}
};
async function fetchFile(path){
  const r=await fetch('./'+path,{cache:'no-store'});
  if(!r.ok)throw Error('Release unavailable');return r;
}
function clearFile(){
  downloadId++;file=null;
  if(url)URL.revokeObjectURL(url);url=null;
  $('download').hidden=$('share').hidden=$('after').hidden=true;
  $('download').removeAttribute('href');
}
async function fetchScript(r){
  const bytes=await (await fetchFile(r.file)).arrayBuffer();
  return {bytes,source:await verify(bytes,r)};
}
async function offer(r,verified){
  clearFile();const id=downloadId;
  $('integrity').textContent='Checking file…';
  try{
    const {bytes}=verified||await fetchScript(r);
    if(id!==downloadId)return;
    const rollback=r.version!==current.version;
    $('integrity').textContent='✓ SHA-256 verified · '+r.version+(rollback?' · Older build uses '+r.eui+'. Your in-game EUI remains unchanged. Check item positions.':'');
    url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    $('download').href=url;$('download').hidden=false;
    $('download').textContent=(rollback?'Download rollback ':'Download controller ')+r.version;
    for(const type of ['text/javascript','text/plain']){
      try{
        const candidate=new File([bytes],name,{type});
        if(navigator.share&&navigator.canShare?.({files:[candidate]})){
          file=candidate;$('share').hidden=false;break;
        }
      }catch{}
    }
  }catch{if(id===downloadId)$('integrity').textContent='Verification failed. File blocked. Check again.';}
}
$('release').onchange=()=>offer(releases[$('release').selectedIndex]);
$('download').onclick=()=>{if(url)$('after').hidden=false;};
$('share').onclick=async()=>{
  const selected=file;if(!selected)return;
  try{await navigator.share({files:[selected]});if(selected===file)$('after').hidden=false;}
  catch(e){if(e.name!=='AbortError')$('installStatus').textContent='Use Download and move the file to your Userscripts folder.';}
};
function showCodes(){
  const pending=codes.filter(c=>state.done[c.id]!==c.hash);
  const count=codes.length-pending.length;
  $('meter').max=codes.length;$('meter').value=count;
  $('progress').textContent=count+' of '+codes.length+' confirmed · '+(pending.length?'Next part '+pending[0].id:'Complete');
  $('hint').textContent=state.regrouped?'Parts were regrouped. Import the full set in order.':count===0?'First import on this device? Save your WoW profile and import all parts.':pending.length?'Only changed or unconfirmed parts are pending.':'All current parts are marked imported.';
  $('show').hidden=count===0;$('show').textContent=all?'Show pending only':'Show all parts';
  $('codes').replaceChildren();
  for(const c of codes){
    const ok=state.done[c.id]===c.hash;if(ok&&!all)continue;
    const card=document.createElement('article'),title=document.createElement('strong'),desc=document.createElement('small');
    title.textContent='Part '+c.id;desc.textContent=c.modules.join(' · ')+' · '+c.code.length+' characters';
    const row=document.createElement('div'),copy=document.createElement('button'),label=document.createElement('label'),box=document.createElement('input');
    row.className='row';copy.textContent='Copy '+c.id;box.type='checkbox';box.checked=ok;
    box.setAttribute('aria-label','Imported part '+c.id);
    if(c===pending[0])copy.className='ready';
    copy.onclick=async()=>{
      const area=document.querySelector('textarea');area.hidden=true;
      try{await navigator.clipboard.writeText(c.code);$('status').textContent='Copied part '+c.id+'. Confirm after importing.';}
      catch{area.value=c.code;area.hidden=false;area.focus();area.select();$('status').textContent='Copy the selected code for part '+c.id+'.';}
    };
    box.onchange=()=>{
      if(box.checked)state.done[c.id]=c.hash;else delete state.done[c.id];
      if(codes.every(q=>state.done[q.id]===q.hash)){state.last={...applied};state.regrouped=false;paint();}
      $('status').textContent='';save();showCodes();
    };
    label.append(box,'Imported');row.append(copy,label);card.append(title,desc,row);$('codes').append(card);
  }
}
$('show').onclick=()=>{all=!all;showCodes();};
$('clear').onclick=()=>{
  if(!confirm('Clear import checkmarks on this device?'))return;
  state.done={};state.regrouped=false;all=false;save();showCodes();
};
function setCodes(next){
  if(state.grouping&&state.grouping!==model.grouping){state.done={};state.regrouped=true;}
  const done={};
  for(const c of next)if(state.done?.[c.id]===c.hash)done[c.id]=c.hash;
  state.done=done;state.grouping=model.grouping;codes=next;all=false;
  state.applied=applied;save();
  $('opts').hidden=false;$('status').textContent='✓ All codes decoded and checked.';
  document.querySelector('textarea').hidden=true;showCodes();
}
const nodes=new Map();
function selected(){return model.frames.find(f=>f.id===$('frame').value);}
function position(f,layout){const [dx,dy]=layout[f.id]||[0,0];return [f.x+dx,f.y+dy];}
function paint(){
  $('basis').textContent=state.last?'Last confirmed layout':'Stock layout';
  for(const f of model.frames){
    const [x,y]=position(f,draft),[bx,by]=position(f,state.last||{});
    const [a,b]=nodes.get(f.id);
    for(const [node,cx,cy] of [[a,bx,by],[b,x,y]]){
      node.style.left=cx/13.6+'%';node.style.top=cy/6.4+'%';
    }
    b.classList.toggle('active',f===selected());b.classList.toggle('changed',x!==bx||y!==by);
    if(f===selected()){$('x').value=x;$('y').value=y;}
  }
  const count=model.frames.filter(f=>String(draft[f.id]||[0,0])!==String(applied[f.id]||[0,0])).length;
  $('editState').textContent=count?count+' unsaved frame changes. Generate codes to apply.':'Ready to edit.';
}
function move(f,x,y){
  if(busy||![x,y].every(Number.isFinite))return;
  draft[f.id]=place(f,x,y);paint();
}
function buildEditor(){
  nodes.clear();
  for(const k of ['before','draft','frame'])$(k).replaceChildren();
  for(const f of model.frames){
    $('frame').add(new Option(f.name,f.id));
    const twins=['before','draft'].map(id=>{
      const el=document.createElement('span');el.dataset.key=f.id;el.textContent=f.id==='StanceBar'?'S':f.name;
      el.style.width=f.w/13.6+'%';el.style.height=Math.max(f.h/6.4,4)+'%';$(id).append(el);return el;
    });
    nodes.set(f.id,twins);
    const el=twins[1];let drag;
    el.onpointerdown=e=>{
      if(busy||e.button!==0||drag)return;e.preventDefault();
      $('frame').value=f.id;paint();const [x,y]=position(f,draft);
      drag={x,y,id:e.pointerId,left:e.clientX,top:e.clientY};el.setPointerCapture(e.pointerId);
    };
    el.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const r=$('draft').getBoundingClientRect();
      move(f,drag.x+(e.clientX-drag.left)*1360/r.width,drag.y+(e.clientY-drag.top)*640/r.height);
    };
    el.onlostpointercapture=el.onpointerup=el.onpointercancel=e=>{if(drag?.id===e.pointerId)drag=null;};
  }
  $('frame').value=model.frames[0].id;$('editor').hidden=false;paint();
}
$('frame').onchange=paint;
$('x').onchange=$('y').onchange=()=>move(selected(),$('x').valueAsNumber,$('y').valueAsNumber);
$('undo').onclick=()=>{if(!busy){delete draft[selected().id];paint();}};
$('reset').onclick=()=>{if(!busy){draft={};paint();}};
$('apply').onclick=async()=>{
  if(busy)return;
  busy=true;$('apply').disabled=true;$('editState').textContent='Checking generated codes…';
  try{
    const next=await generate(model,draft);
    applied={...draft};setCodes(next);paint();
    $('editState').textContent='Verified. Your codes are ready above.';
    $('progress').scrollIntoView({block:'center'});
  }catch{$('editState').textContent='Unable to validate these positions. Previous codes retained.';}
  finally{busy=false;$('apply').disabled=false;}
};
async function check(){
  if(busy)return;
  const id=++serial;clearFile();current=null;releases=[];
  $('installed').textContent='Checking releases…';$('release').disabled=true;
  $('editor').hidden=$('opts').hidden=true;
  $('checkState').textContent='Checking release manifest…';$('integrity').textContent='';
  $('progress').textContent='Checking import codes…';$('hint').textContent='';
  $('known').textContent=state.version||'Unknown';$('latest').textContent='…';$('preset').textContent='—';
  try{
    const catalog=await (await fetchFile('versions.json')).json();
    const latest=await fetchScript(catalog.current);
    if(id!==serial)return;
    current=catalog.current;releases=[current,...catalog.older];
    $('release').replaceChildren();
    for(const r of releases)$('release').add(new Option(r.version+(r===current?' · Latest':' · Rollback'),r.version));
    $('release').disabled=false;versionInfo();
    $('checkState').textContent='Checked '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
    await offer(current,latest);
    const next=await preset(latest.source);
    const layout=state.grouping===next.grouping?state.applied||{}:{};
    const generated=await generate(next,layout);
    if(id!==serial)return;
    if(state.grouping!==next.grouping)delete state.last;
    model=next;applied=layout;draft={...layout};
    setCodes(generated);buildEditor();
  }catch{
    if(id!==serial)return;
    if(!current){
      $('installed').textContent='Update check failed. Open Install or roll back to retry.';
      $('checkState').textContent='Release unavailable or checksum mismatch. Download blocked.';
    }
    $('progress').textContent='EUI checks failed. Copying is disabled. Check again in Safari.';
  }
}
$('retry').onclick=check;
check();
