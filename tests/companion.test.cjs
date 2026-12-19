const test=require('node:test'),assert=require('node:assert/strict');
const core=import('../companion/core.mjs');
test('version comparison uses numeric components and rejects malformed values',async()=>{const c=await core;assert.equal(c.compareVersions('1.1.69','1.1.9'),1);assert.equal(c.compareVersions('1.1.28','1.1.28'),0);assert.equal(c.compareVersions('1.1.9','1.1.28'),-1);assert.equal(c.compareVersions('latest','1.1.28'),null);});
test('backup retains all four active profiles and archived notes and ignores unknown fields',async()=>{const c=await core;const s=c.initial();for(const p of c.profiles)s.notes[p]=p;s.notes.extra='not retained';s.installed='1.1.28';const r=c.validateBackup(JSON.parse(JSON.stringify(s)));assert.equal(Object.keys(r.notes).length,4);assert.equal(r.notes.cyberpunk,'cyberpunk');assert.throws(()=>c.validateBackup({...s,profile:'unknown'}));assert.throws(()=>c.validateBackup({...s,installed:'bad'}));assert.throws(()=>c.validateBackup({...s,notes:{wow:'x'.repeat(12001)}}));});
test('release manifest separates stable and preview and validates commits',async()=>{const c=await core;const v={scriptVersion:'1.1.28',appVersion:'0.1.0',channel:'stable',commit:'a'.repeat(40)};assert.deepEqual(c.validateRelease(v),v);assert.equal(c.validateRelease({...v,channel:'preview'}).channel,'preview');assert.throws(()=>c.validateRelease({...v,commit:'not a sha'}));assert.throws(()=>c.validateRelease({...v,channel:'latest'}));});
test('diagnostic summary is local, bounded and tolerant of unknown schemas',async()=>{const c=await core;assert.match(c.summarizeDiagnostic({version:'1.1.28',events:[1,2]}),/events: 2 entries/);assert.throws(()=>c.summarizeDiagnostic([]));});

test('preview manifest is distinct from stable and archived backup survives',async()=>{const c=await core;const v={scriptVersion:'1.1.28',previewVersion:'1.1.72',appVersion:'0.2.1',channel:'stable',commit:'a'.repeat(40)};assert.deepEqual(c.validateRelease(v),v);assert.throws(()=>c.validateRelease({...v,previewVersion:'1.1.27'}));const old=c.validateBackup({...c.initial(),profile:'wowretail',notes:{wowretail:'test'}});assert.equal(old.profile,'wowretail');assert.equal(old.notes.wowretail,'test');assert.deepEqual(c.profiles,['wow','cyberpunk','cyberdrive','wowretail']);});
test('diagnostic summary reports only available local metrics',async()=>{const c=await core;const s=c.summarizeDiagnostic({format:'cloud-touch-diagnostics-v2',scriptVersion:'1.1.72',initial:{profile:'wow'},durationMs:4000,complete:true,recentAnalysis:{samples:2,axisMeanMs:12.34,videoFps:null,findings:[{evidence:'Example'}]}});assert.match(s,/Initial profile: wow/);assert.match(s,/Local axis-to-poll mean: 12.3 ms/);assert.doesNotMatch(s,/Observed video FPS:/);});


test('file installer accepts only matching Cloud Touch metadata and blocks recorded downgrades',async()=>{const c=await core;const s='// ==UserScript==\n// @namespace local.wow.touch\n// @version 1.1.72\n// ==/UserScript==\n(()=>{})();';assert.equal(c.validateScriptDownload(s,'1.1.72','1.1.70'),'1.1.72');assert.throws(()=>c.validateScriptDownload(s,'1.1.73'));assert.throws(()=>c.validateScriptDownload(s,'1.1.72','1.1.73'));assert.throws(()=>c.validateScriptDownload('<html>404</html>'));assert.throws(()=>c.validateScriptDownload(s.replace('local.wow.touch','other')));});

test('companion exposes one Files installation flow with no retired installer controls',()=>{const fs=require('node:fs'),path=require('node:path');const h=fs.readFileSync(path.join(__dirname,'../companion/index.html'),'utf8'),a=fs.readFileSync(path.join(__dirname,'../companion/app.mjs'),'utf8');for(const id of ['prepareScript','saveScript','downloadScript','previewVersion','installed','check','apply'])assert.ok(h.includes('id="'+id+'"'));for(const id of ['shortcutInstall','shortcutSetup','copySource','previewInstall','previewNote']){assert.ok(!h.includes('id="'+id+'"'));assert.ok(!a.includes("$('"+id+"')"));}for(const m of a.matchAll(/\$\('([^']+)'\)/g))assert.ok(h.includes('id="'+m[1]+'"'),'Missing element: '+m[1]);});

test('Layout backup preserves valid sparse edits and rejects unknown control IDs and invalid values',async()=>{const c=await core;const layouts={wow:{revision:'100',controls:{jump:{position:[90,60],scale:1.4},move:{scale:8},bad:{scale:1.2}}}};const clean=c.validateBackup({...c.initial(),layouts}).layouts;assert.deepEqual(clean,{wow:{revision:'100',controls:{jump:{position:[90,60],scale:1.4}}}});});
test('Layout export replaces one marker only and does not alter the source when no edits exist',async()=>{const c=await core;const s='const companionLayout = null; // CLOUD_TOUCH_LAYOUT_PAYLOAD';const layouts={wow:{revision:'100',controls:{jump:{scale:1.3}}}};assert.equal(c.embedLayouts(s,{}),s);assert.match(c.embedLayouts(s,layouts),/"jump":\{"scale":1\.3\}/);assert.throws(()=>c.embedLayouts('old script',layouts));});
test('Direct Safari launch is used only on standalone iOS',async()=>{const c=await core;assert.equal(c.safariLaunchURL(true,true),'x-safari-https://play.geforcenow.com/');assert.equal(c.safariLaunchURL(false,true),'https://play.geforcenow.com/');assert.equal(c.safariLaunchURL(true,false),'https://play.geforcenow.com/');});

test('Retail layout and notes are independently retained in companion backups',async()=>{const c=await core;const r=c.validateBackup({...c.initial(),profile:'wowretail',notes:{wow:'Forever',wowretail:'Retail'},layouts:{wow:{revision:'1',controls:{jump:{position:[80,70]}}},wowretail:{revision:'2',controls:{jump:{position:[90,65],scale:1.2}}}}});assert.equal(r.profile,'wowretail');assert.deepEqual(r.layouts.wowretail.controls.jump,{position:[90,65],scale:1.2});assert.deepEqual(r.layouts.wow.controls.jump,{position:[80,70]});assert.notEqual(c.layoutCatalog.wowretail,c.layoutCatalog.wow);});

test('right-thumb WoW preset changes only the four intended controls and only the chosen profile',async()=>{
  const c=await core;
  const old={wow:{revision:'100',controls:{move:{position:[7,80]},look:{scale:1.2}}},wowretail:{revision:'50',controls:{jump:{scale:.8}}}};
  const next=c.applyWowPreset(old,'wow','101');
  assert.deepEqual(next.wowretail,old.wowretail);
  assert.deepEqual(next.wow.controls.look,old.wow.controls.look);
  assert.equal(next.wow.controls.move.position[0],11);
  for(const id of ['jump','interact','autorun'])assert.ok(next.wow.controls[id].position[0]>50);
  assert.throws(()=>c.applyWowPreset(old,'cyberpunk','101'));
  assert.throws(()=>c.applyWowPreset(old,'wow','100'));
  assert.deepEqual(old.wow.controls.move.position,[7,80]);
});
test('layout preview is clamped, aspect-aware and excludes hidden controls from overlap',async()=>{
  const c=await core;
  const rows=c.layoutCatalog.wow;
  const hidden=c.previewGeometry(rows,{jump:{position:[97,94],scale:1.6}},7/3);
  assert.ok(hidden.find(v=>v.id==='look').hidden);
  const jump=hidden.find(v=>v.id==='jump');
  assert.ok(jump.x+jump.w/2<=100.0001&&jump.y+jump.h/2<=100.0001);
  assert.ok(c.previewGeometry(rows,{},16/9)[0].w>c.previewGeometry(rows,{},7/3)[0].w);
  const controls={jump:{position:[80,55]},look:{position:[80,55]}};
  const without=c.previewOverlaps(c.previewGeometry(rows,controls,7/3));
  assert.ok(!without.some(p=>p.includes('look')));
  const withCamera=c.previewOverlaps(c.previewGeometry(rows,controls,7/3,true));
  assert.ok(withCamera.some(p=>p.includes('look')&&p.includes('jump')));
});
test('layout profile persists in backward-compatible backup and rejects unsupported selection',async()=>{
  const c=await core;
  assert.equal(c.validateBackup({...c.initial(),layoutProfile:'wowretail'}).layoutProfile,'wowretail');
  assert.equal(c.validateBackup({...c.initial(),layoutProfile:'invalid',profile:'wow'}).layoutProfile,'wow');
  const legacy=c.initial();delete legacy.layoutProfile;
  assert.equal(c.validateBackup(legacy).layoutProfile,'wow');
});
test('browser hub has working navigation targets, explicit extension setup and non-native launch wording',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const html=fs.readFileSync(path.join(__dirname,'../companion/index.html'),'utf8');
  for(const name of ['play','controls','setup']){
    assert.match(html,new RegExp('href="#'+name+'"'));
    assert.match(html,new RegExp('data-page="'+name+'" id="'+name+'"'));
  }
  assert.match(html,/apps\.apple\.com\/us\/app\/userscripts\/id1463298887/);
  assert.match(html,/Custom gameplay controls still require the standard Safari extension/);
  assert.match(html,/GeForce NOW without custom controls/);
});
test('1376 × 640 Forever preset keeps the wheel clear and Retail independent',async()=>{
 const c=await core,layout=c.applyWowPreset({},'wow','111').wow.controls;
 assert.deepEqual(layout.spellwheel.position,[81,68]);
 assert.deepEqual(c.previewOverlaps(c.previewGeometry(c.layoutCatalog.wow,layout,1376/640)),[]);
 assert.equal(c.applyWowPreset({},'wowretail','112').wowretail.controls.spellwheel,undefined);
});
