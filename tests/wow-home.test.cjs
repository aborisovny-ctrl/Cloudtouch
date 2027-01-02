const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const dir=path.join(__dirname,'../companion/wow');
const read=file=>fs.readFileSync(path.join(dir,file),'utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
const source=read('Cloud-Touch-WoW.user.js');
const info=(file,version,eui)=>({file,version,eui,sha256:hash(read(file))});
const current=info('Cloud-Touch-WoW.user.js','1.1.256','v35');
const previous=info('releases/1.1.223.txt','1.1.223','v19');
// Older Node CI versions need a raw DEFLATE adapter.
try{new CompressionStream('deflate-raw');}catch{
 const z=require('node:zlib'),{Duplex}=require('node:stream');
 globalThis.CompressionStream=class{constructor(){return Duplex.toWeb(z.createDeflateRaw());}};
 globalThis.DecompressionStream=class{constructor(){return Duplex.toWeb(z.createInflateRaw());}};
}
const layout=import('../companion/wow/layout.mjs');
test('EUI validates the stock profile and preserves all untouched parts',async()=>{
 const {preset,generate,unpack}=await layout,model=await preset(source);
 const initial=await generate(model,{});
 assert.deepEqual(initial.map(c=>c.code),model.codes);
 assert.equal(model.frames.length,14);
 const codes=await generate(model,{chat:[18,8]});
 assert.deepEqual(codes.filter(c=>!c.id.startsWith('3')),initial.filter(c=>c.id!=='3'));
 const profiles=await Promise.all(codes.map(c=>unpack(c.code)));
 const chat=profiles.find(p=>p.data.addons.EllesmereUIChat).data.addons.EllesmereUIChat.chat;
 assert.equal(chat.chatPosition.x,50);assert.equal(chat.chatPosition.y,-40);
 await assert.rejects(unpack(model.codes[0].slice(0,400)));
 await assert.rejects(generate(model,{chat:[9999,1]}));
});
test('Moved frames round trip through checked clipboard-sized codes',async()=>{
 const {preset,generate,unpack}=await layout,model=await preset(source);
 const offsets=Object.fromEntries(model.frames.map(f=>[f.id,[-2,-5]]));
 const codes=await generate(model,offsets);
 assert.ok(codes.every(c=>c.code.length<2000));
 const profiles=await Promise.all(codes.map(c=>unpack(c.code)));
 const names=profiles.flatMap(p=>Object.keys(p.data.addons));
 assert.equal(names.length,17);assert.equal(new Set(names).size,17);
 assert.ok(!names.includes("EllesmereUIDamageMeters"));
 const addons=Object.assign({},...profiles.map(p=>p.data.addons));
 assert.equal(addons.EllesmereUIResourceBars.primary.unlockPos.x,-96);
 assert.equal(addons.EllesmereUIResourceBars.general.anchorX,-96);
 assert.equal(addons.EllesmereUIQuestTracker.questTracker.position.x,-204);
 assert.equal(addons.EllesmereUIQuestTracker.questTracker.customPos.x,-204);
 assert.equal(addons.EllesmereUIUnitFrames.playerAuraBars.defaultBuffs.blacklist[12966],true);
 assert.equal(profiles.filter(p=>p.data.unlockLayout).length,1);
});
async function boot({corrupt=false,standalone=false,canShare=true}={}){
 const html=read('index.html'),nodes={};
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]={hidden:html.includes('id="'+id+'" hidden'),removeAttribute(k){delete this[k];}};
 let shared,updated;
 const document={getElementById:id=>nodes[id]};
 const navigator={standalone,userAgent:'iPhone',canShare:()=>canShare,share:async data=>shared=data.files[0]};
 const fetch=async url=>url==='./versions.json'?{ok:true,json:async()=>({current,older:[previous]})}:new Response(read(url)+(corrupt?'!':''));
 const location={href:'https://example.test/companion/wow/?update=1',replace:u=>updated=u};
 await vm.runInNewContext(read('home.mjs'),{document,navigator,fetch,File,Blob,URL,TextDecoder,crypto:require('node:crypto').webcrypto,location});
 return {nodes,shared:()=>shared,updated:()=>updated};
}
test('Minimal WoW companion verifies and shares only the current script, updates and launches Safari',async()=>{
 const h=await boot({standalone:true}),n=h.nodes;
 assert.equal(n.latest.textContent,current.version);
 assert.equal(n.status.textContent,'Verified download');
 assert.equal(n.launch.href,'x-safari-https://play.geforcenow.com/');
 assert.equal(n.download.hidden,false);assert.equal(n.share.hidden,false);
 await n.share.onclick();assert.equal(await h.shared().text(),source);
 assert.equal(h.shared().name,'Cloud-Touch-WoW.user.js');
 n.update.onclick();const u=new URL(h.updated());assert.equal(u.pathname,'/companion/wow/');
 assert.notEqual(u.searchParams.get('update'),'1');
 for(const id of ['known','release','confirm','editor','builder','codes','token','after'])assert.equal(n[id],undefined);
 const blocked=(await boot({corrupt:true})).nodes;
 assert.equal(blocked.download.hidden,true);assert.equal(blocked.share.hidden,true);assert.equal(blocked.latest.textContent,'Unavailable');
 const noShare=(await boot({canShare:false})).nodes;assert.equal(noShare.share.hidden,true);assert.equal(noShare.download.hidden,false);
});
test('v21 changes only XP, chat and the always-visible party meter in parts 2 and 3',async()=>{
 const {preset,unpack}=await layout;
 const before=await preset(read('releases/1.1.224.txt')),after=await preset(read('releases/1.1.225.txt'));
 assert.equal(before.grouping,after.grouping);
 assert.deepEqual(after.codes.map((v,i)=>v!==before.codes[i]),[false,true,true,false]);
 const mods=async m=>Object.assign({},...(await Promise.all(m.codes.map(unpack))).map(p=>p.data.addons));
 const old=await mods(before),next=await mods(after);
 assert.deepEqual(Object.keys(next).filter(k=>JSON.stringify(next[k])!==JSON.stringify(old[k])).sort(),
 ['EllesmereUIChat','EllesmereUIDamageMeters','EllesmereUIDataBars']);
 const dm=next.EllesmereUIDamageMeters.dm,win=dm.windows[1];
 assert.equal(dm.visibility,'always');assert.equal(dm.bgAlpha,0);assert.equal(dm.hdrBgAlpha,0);
 assert.ok(dm.barFillAlpha>0&&dm.barFillAlpha<.5);
 assert.ok(win.height>=dm.hdrHeight+5*(dm.barHeight+dm.barSpacing)+10);
 const chat=next.EllesmereUIChat.chat;
 assert.equal(chat.chatPosition.x,32);assert.equal(next.EllesmereUIDataBars.bars[1].savedPos.x,32);
 assert.equal(chat.chatPosition.x+chat.chatSize.w,win.position.x+win.width);
 assert.ok(win.position.x>=160&&-win.position.y>185);
});

test('Mulgore v22 keeps part 2, timestamps, bindings and other frame settings',async()=>{
 const {preset,unpack}=await layout;
 const a=await preset(read('releases/1.1.225.txt')),b=await preset(read('releases/1.1.227.txt'));
 assert.equal(a.grouping,b.grouping);
 assert.deepEqual(b.codes.map((v,i)=>v!==a.codes[i]),[true,false,true,true]);
 const decode=m=>Promise.all(m.codes.map(unpack));
 const expected=await decode(a);
 const mods=Object.assign({},...expected.map(p=>p.data.addons));
 Object.assign(mods.EllesmereUIActionBars.bars.Bar2,{countOffsetX:-9,countOffsetY:8});
 mods.EllesmereUIChat.chat.tabFontSize=11;
 const u=mods.EllesmereUIUnitFrames;
 u.player.leftTextNameFormat='first';
 Object.assign(u.playerAuraBars.buffsPos,{x:82,y:-18});
 assert.deepEqual(JSON.parse(JSON.stringify(await decode(b))),JSON.parse(JSON.stringify(expected)));
 assert.ok(source.includes('M5 7H27M5 16H27M5 25H27'));
 assert.ok(source.includes('right:env(safe-area-inset-right,0px);top:env(safe-area-inset-top,0px);width:44px;height:44px'));
 const h=await boot();
 for(const id of ['questEdge','bagTip','meterEdge','worldTip','finishText'])assert.equal(h.nodes[id],undefined);
 assert.ok(!read('home.mjs').includes('finishCommands'));

});
test('Inventory v23 changes only swing, meter and target of target',async()=>{
 const {preset,unpack}=await layout;
 const a=await preset(read('releases/1.1.227.txt')),b=await preset(read('releases/1.1.232.txt'));
 assert.equal(a.grouping,b.grouping);
 assert.deepEqual(b.codes.map((v,i)=>v!==a.codes[i]),[false,true,true,true]);
 const decode=m=>Promise.all(m.codes.map(unpack));
 const expected=await decode(a),mods=Object.assign({},...expected.map(p=>p.data.addons));
 const swing=mods.EllesmereUIResourceBars.swingTimer;
 swing.anchorY-=9;swing.unlockPos.y-=9;
 mods.EllesmereUIUnitFrames.targettarget.leftTextNameFormat='first';
 Object.assign(mods.EllesmereUIDamageMeters.dm,{rightFontSize:16,rightTextColor:{r:1,g:1,b:1},barBgAlpha:.26,barFillAlpha:.42});
 assert.deepEqual(JSON.parse(JSON.stringify(await decode(b))),JSON.parse(JSON.stringify(expected)));
});

test('230 only offsets PiP artwork and adds a targeted damage outline command',async()=>{
 assert.equal(read('releases/1.1.230.txt'),read('releases/1.1.229.txt').replaceAll('1.1.229','1.1.230').replace('.pip-toggle svg{width:22px;height:22px}', '.pip-toggle svg{width:22px;height:22px;transform:translate(9px,-9px)}'));
 const cmd=read('releases/1.1.241.txt').match(/meterEdge:'([^']+)'/)[1];
 assert.ok(cmd.length<=255&&cmd.includes('GetModuleFontEntry("damageMeters")')&&cmd.includes('folder="EllesmereUIDamageMeters"')&&cmd.endsWith('q.outline="thick"'));
});

test('v24 disables only the EUI cursor ring in part 2',async()=>{
 const {preset,unpack}=await layout;
 const a=await preset(read('releases/1.1.232.txt')),b=await preset(read('releases/1.1.234.txt'));
 assert.deepEqual(b.codes.map((v,i)=>v!==a.codes[i]),[false,true,false,false]);
 const expected=await unpack(a.codes[1]);
 assert.equal(expected.data.addons.EllesmereUIQoL.cursor.enabled,true);
 expected.data.addons.EllesmereUIQoL.cursor.enabled=false;
 assert.deepEqual(await unpack(b.codes[1]),expected);
});

test('v26 adds only the has-data rule to the meter',async()=>{
 const {preset,unpack}=await layout;
 const a=await preset(read('releases/1.1.235.txt')),b=await preset(read('releases/1.1.236.txt'));
 assert.deepEqual(b.codes.map((v,i)=>v!==a.codes[i]),[false,false,true,false]);
 const expected=await unpack(a.codes[2]);
 expected.data.addons.EllesmereUIDamageMeters.dm.visOnlyHasData=true;
 assert.deepEqual(structuredClone(await unpack(b.codes[2])),structuredClone(expected));
});

test('Compact v28 keeps the four v27 recovery strings intact',async()=>{
 const {preset}=await layout;
 const before=await preset(read('releases/1.1.237.txt'));
 const v28=await preset(read('releases/1.1.238.txt'));
 assert.deepEqual(v28.codes,before.codes);
});
test('v29 keeps the meter-enabled recovery codes intact',async()=>{
 const {preset}=await layout;
 const before=await preset(read('releases/1.1.238.txt')),after=await preset(read('releases/1.1.241.txt'));
 assert.deepEqual(after.codes,before.codes);
});

test('v32 compact and fallback hide selected frames and separate group and boss frames',async()=>{
 const source=read('releases/1.1.248.txt');
 const {preset,unpack}=await layout;
 const fullCodec=await import('data:text/javascript;base64,'+Buffer.from(read('layout.mjs').replace('code.length<2000','code.length<10000')).toString('base64'));
 const compact=async s=>(await fullCodec.unpack('!EUI_'+s.split("const fullProfile='!EUI_'+'")[1].split("'")[0])).data.addons;
 const previousSource=read('releases/1.1.243.txt'),before=await compact(previousSource),after=await compact(source);
 const m=await preset(source);
 const fallback=Object.assign({},...(await Promise.all(m.codes.map(unpack))).map(p=>p.data.addons));
 assert.equal(Object.keys(after).length,13);
 assert.equal(Object.keys(fallback).length,17);
 for(const profile of [after,fallback]){
   assert.equal(profile.EllesmereUIDamageMeters,undefined);
   const a=profile.EllesmereUIActionBars,u=profile.EllesmereUIUnitFrames,r=profile.EllesmereUIRaidFrames,b=profile.EllesmereUIResourceBars;
   for(const id of ['MainBar','Bar2','Bar3','StanceBar'])assert.equal(JSON.stringify(a.barPositions[id]),JSON.stringify(before.EllesmereUIActionBars.barPositions[id]));
   assert.equal(a.bars.Bar3.buttonWidth,36);assert.equal(a.barPositions.QueueStatus.relPoint,'TOPRIGHT');
   for(const id of ['focus','pet','targettarget','focustarget'])assert.equal(u.enabledFrames[id],false);
   assert.equal(a.bars.PetBar.barVisibility,'never');assert.equal(a.bars.PetBar.alwaysHidden,true);
   assert.equal(u.positions.boss.relPoint,'TOPRIGHT');assert.equal(u.positions.boss.x,-515);assert.equal(u.playerAuraBars.debuffsPos.x,-215);assert.equal(u.playerAuraBars.debuffsPos.y,-219);assert.equal(u.positions.targetCastbar.y,95);
   assert.equal(u.playerAuraBars.defaultDebuffs.iconsPerRow,6);
   assert.equal(r.partyFrameWidth,136);assert.equal(r.frameHeight,17);assert.equal(r.partyUnlockPos.x,170);assert.equal(r.unlockPos.x,325);
   assert.equal(b.castBar.unlockPos.y,195);
   assert.equal(profile.EllesmereUIAuraBuffReminders.display.yOffset,174);
 }
 for(const k of ['EllesmereUIChat','EllesmereUIQuestTracker','EllesmereUIMinimap'])assert.deepEqual(after[k],before[k]);
 assert.ok(source.includes('tooltipFontScale=.9'));
 assert.ok(source.includes('d.flightTimer.width=230'));assert.ok(source.includes('shardTransferPos={centerX=-290,centerY=291}'));assert.ok(source.includes('tooltipFixedPos={centerX=485,centerY=-35}'));
});

test('v32 FTA imports are small and alter only the quest tracker enabled flag',async()=>{
 const {unpack}=await layout;
 const model=await (await layout).preset(source);
 const original=(await Promise.all(model.codes.map(unpack))).find(v=>v.data.addons.EllesmereUIQuestTracker).data.addons.EllesmereUIQuestTracker;
 const get=async name=>{
  const code='!EUI_'+source.split(name+"='!EUI_'+'")[1].split("'")[0];
  assert.ok(code.length<2000);
  const p=await unpack(code);
  assert.deepEqual(Object.keys(p.data.addons),['EllesmereUIQuestTracker']);
  return p.data.addons.EllesmereUIQuestTracker.questTracker;
 };
 const off=(await unpack('!EUI_'+read('releases/1.1.250.txt').split("trackerOff='!EUI_'+'")[1].split("'")[0])).data.addons.EllesmereUIQuestTracker.questTracker,on=await get('trackerOn');
 assert.equal(off.enabled,false);assert.equal(on.enabled,true);
 assert.deepEqual({...off,enabled:true},{...on});
 assert.equal(on.customWidth,original.questTracker.customWidth);
});

test('v33 XP-only import, compact and four recovery codes agree; every other setting remains intact',async()=>{
 const source=read('releases/1.1.248.txt');
 const {preset,unpack}=await layout;
 const fullCodec=await import('data:text/javascript;base64,'+Buffer.from(read('layout.mjs').replace('code.length<2000','code.length<10000')).toString('base64'));
 const oldSource=read('releases/1.1.246.txt');
 const decodeNamed=(s,name)=>fullCodec.unpack('!EUI_'+s.split("const "+name+"='!EUI_'+'")[1].split("'")[0]);
 const oldModel=await preset(oldSource),model=await preset(source);
 const before=await Promise.all(oldModel.codes.map(unpack)),after=await Promise.all(model.codes.map(unpack));
 const bar=after[1].data.addons.EllesmereUIDataBars.bars[1];
 const normalized=x=>JSON.parse(JSON.stringify(x));
 assert.equal(bar.orientation,'V');assert.equal(bar.thickness,240);assert.equal(bar.length,44);
 assert.equal(bar.fontScale,130);assert.equal(bar.blocks[1].settings.textFormat,'plain');
 assert.equal(bar.blocks[1].settings.textDisplay||'percentage','percentage');
 assert.equal(bar.savedPos.y,-170);assert.equal(bar.visibility,'always');
 const xp=model.frames.find(f=>f.id==='xp');assert.deepEqual([xp.w,xp.h,xp.x,xp.y],[240,44,152,192]);
 for(let i of [0,2,3])assert.equal(model.codes[i],oldModel.codes[i]);
 before[1].data.addons.EllesmereUIDataBars=after[1].data.addons.EllesmereUIDataBars;
 assert.deepEqual(normalized(after),normalized(before));
 const oldFull=await decodeNamed(oldSource,'fullProfile'),full=await decodeNamed(source,'fullProfile');
 const mini=await decodeNamed(source,'xpProfile');
 assert.deepEqual(Object.keys(mini.data.addons),['EllesmereUIDataBars']);assert.equal(mini.data.partialImport,true);
 assert.deepEqual(normalized(mini.data.addons.EllesmereUIDataBars),normalized(full.data.addons.EllesmereUIDataBars));
 oldFull.data.addons.EllesmereUIDataBars=full.data.addons.EllesmereUIDataBars;
 assert.deepEqual(normalized(full),normalized(oldFull));
 assert.ok(model.codes.every(c=>c.length<2000));
});

test('v34 updates only the approved layout fields and matches compact with recovery',async()=>{
 const {preset,unpack}=await layout;
 const eq=(a,b,k)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)),k);
 const fullCodec=await import('data:text/javascript;base64,'+Buffer.from(read('layout.mjs').replace('code.length<2000','code.length<10000')).toString('base64'));
 const compact=async s=>(await fullCodec.unpack('!EUI_'+s.split("const fullProfile='!EUI_'+'")[1].split("'")[0])).data.addons;
 const previous=read('releases/1.1.253.txt');
 const before=await compact(read('releases/1.1.248.txt')),after=await compact(previous);
 const model=await preset(previous);
 const fallback=Object.assign({},...(await Promise.all(model.codes.map(unpack))).map(p=>p.data.addons));
 assert.equal(fallback.EllesmereUIDataBars.bars[1].blocks[1].settings.mode,'xp');
 assert.equal(fallback.EllesmereUIQuestTracker.questTracker.enabled,false);
 for(const k of ['buffsPos','debuffsPos'])eq(fallback.EllesmereUIUnitFrames.playerAuraBars[k],after.EllesmereUIUnitFrames.playerAuraBars[k]);
 for(const k of ['partyUnlockPos','unlockPos'])eq(fallback.EllesmereUIRaidFrames[k],after.EllesmereUIRaidFrames[k]);
 for(const key of ['RepBar','QueueStatus'])eq(fallback.EllesmereUIActionBars.barPositions[key],after.EllesmereUIActionBars.barPositions[key]);
 eq(fallback.EllesmereUIChat.chat.toastPosition,after.EllesmereUIChat.chat.toastPosition);
 eq(fallback.EllesmereUIUnitFrames.positions.boss,after.EllesmereUIUnitFrames.positions.boss);
 for(const k of Object.keys(before))if(!['EllesmereUIActionBars','EllesmereUIDataBars','EllesmereUIChat','EllesmereUIQuestTracker','EllesmereUIUnitFrames','EllesmereUIRaidFrames'].includes(k))eq(before[k],after[k],k);
 const a=after.EllesmereUIActionBars,u=after.EllesmereUIUnitFrames;
 assert.equal(a.barPositions.RepBar.y,-220);assert.equal(a.bars.RepBar.alwaysHidden,false);
 assert.equal(a.barPositions.QueueStatus.x,-102);
 assert.equal(after.EllesmereUIChat.chat.toastPosition.x,365);
 assert.equal(after.EllesmereUIDataBars.bars[1].blocks[1].settings.mode,'xp');
 assert.equal(after.EllesmereUIQuestTracker.questTracker.enabled,false);
 assert.equal(after.EllesmereUIRaidFrames.partyUnlockPos.x,32);
 assert.equal(after.EllesmereUIRaidFrames.unlockPos.x,186);
 assert.equal(u.positions.boss.x,-410);
 assert.equal(u.playerAuraBars.defaultBuffs.maxRows,2);
 assert.equal(u.playerAuraBars.defaultDebuffs.maxRows,3);
 for(const id of ['MainBar','Bar2','Bar3','StanceBar'])eq(a.barPositions[id],before.EllesmereUIActionBars.barPositions[id]);
 for(const id of ['target','player','playerCastbar','targetCastbar'])eq(u.positions[id],before.EllesmereUIUnitFrames.positions[id]);
 assert.ok(read('releases/1.1.250.txt').includes('shardTransferPos={centerX=-180,centerY=235}'));
 assert.ok(read('releases/1.1.250.txt').includes('tooltipFixedPos={centerX=466,centerY=-15}'));
 assert.ok(model.codes.every(c=>c.length<2000));
});

test('v35 compact and five recovery codes match selected EUI changes, preserving Questie setup and all unselected modules',async()=>{
 const {preset,unpack}=await layout;
 const fullCodec=await import('data:text/javascript;base64,'+Buffer.from(read('layout.mjs').replace('code.length<2000','code.length<10000')).toString('base64'));
 const code=s=>'!EUI_'+s.split("const fullProfile='!EUI_'+'")[1].split("'")[0];
 const old=JSON.parse(JSON.stringify((await fullCodec.unpack(code(read('releases/1.1.253.txt')))).data.addons));
 const compact=JSON.parse(JSON.stringify((await fullCodec.unpack(code(source))).data.addons));
 const model=await preset(source);assert.equal(model.codes.length,5);assert.ok(model.codes.every(c=>c.length<2000));assert.ok(code(source).length<6000);
 const fallback=JSON.parse(JSON.stringify(Object.assign({},...(await Promise.all(model.codes.map(unpack))).map(p=>p.data.addons))));
 for(const k of Object.keys(old)){
  if(!['EllesmereUIActionBars','EllesmereUIDataBars','EllesmereUIUnitFrames','EllesmereUINameplates','EllesmereUIResourceBars'].includes(k))assert.deepEqual(compact[k],old[k],k);
 }
 for(const mods of [compact,fallback]){
  assert.equal(mods.EllesmereUIQuestTracker.questTracker.enabled,false);
  assert.equal(mods.EllesmereUIDamageMeters,undefined);
  const a=mods.EllesmereUIActionBars,u=mods.EllesmereUIUnitFrames,n=mods.EllesmereUINameplates,r=mods.EllesmereUIResourceBars;
  assert.equal(a.bars.XPBar.barVisibility,'always');assert.equal(a.bars.XPBar.textSlotCenter,'pct');
  assert.equal(mods.EllesmereUIDataBars.bars[1].visibility,'never');
  assert.equal(a.bars.XPBar.height,22);
  assert.equal(u.player.healthHeight,32);assert.equal(u.player.healthColorMode,'customDynamic');assert.equal(r.primary.height,20);assert.equal(r.castBar.spellTextSize,15);
  assert.equal(n.levelDifficultyColor,true);assert.equal(n.stackingEnabled,true);assert.equal(n.nonTargetAlpha,76);assert.equal(n.targetGlowBorderColor,true);
  for(const k of ['MainBar','Bar2','Bar3','StanceBar'])assert.deepEqual(a.barPositions[k],old.EllesmereUIActionBars.barPositions[k]);
  assert.equal(u.playerAuraBars.defaultBuffs.durationTextSize,17);
 }
 assert.deepEqual(compact.EllesmereUIQuestTracker,old.EllesmereUIQuestTracker);
 assert.deepEqual(fallback.EllesmereUIQuestTracker,old.EllesmereUIQuestTracker);
 assert.ok(source.includes('tooltipFixedPos={centerX=-440,centerY=30}'));
});
