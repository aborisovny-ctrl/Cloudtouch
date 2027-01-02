const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dir=path.join(__dirname,'../companion/wow'),source=fs.readFileSync(path.join(dir,'Cloud-Touch-WoW.user.js'),'utf8');
const prior=fs.readFileSync(path.join(dir,'releases/1.1.256.txt'),'utf8');
const extract=source.slice(source.indexOf('  const version='),source.indexOf('  const analysis=createGameplayAnalysis'));
function harness(initial={}){
  let now=0,expiry;
  const api=vm.runInNewContext(extract+'\n({createGameplayAnalysis,createLayoutResetGate})');
  const a=api.createGameplayAnalysis(()=>now,fn=>(expiry=fn,1),()=>{});
  a.start(initial);
  return {a,gate:api.createLayoutResetGate,set:t=>now=t,expire:()=>expiry(),report:()=>{a.stop();return JSON.parse(JSON.stringify(a.report));}};
}
const portrait={width:440,height:736,visualWidth:440,visualHeight:736};
test('layout gate skips repeated events, accepts real viewport changes and fails open on unknown geometry',()=>{
  const {gate}=harness(),accept=gate(portrait);
  assert.equal(accept(portrait),false);
  const landscape={width:736,height:440,visualWidth:736,visualHeight:440};
  assert.equal(accept(landscape),true);
  assert.equal(accept(landscape),false);
  const visual={...landscape,visualHeight:420};
  assert.equal(accept(visual),true);
  assert.equal(accept(visual),false);
  assert.equal(accept(null),true);
  assert.equal(accept(visual),true);
  assert.equal(accept(portrait),true);
});
test('duplicates counted without breaking polling or releasing input, genuine resize retains safety reset',()=>{
  const {a,gate,set,report}=harness(portrait),accept=gate(portrait);
  a.poll(true);set(10);
  const moved={...portrait,height:836,visualHeight:836};
  for(const [reason,geo] of [['orientationchange',portrait],['resize',moved],['orientationchange',moved],['resize',moved]])a.layoutReset(reason,geo,true,false,!accept(geo));
  a.poll(true);set(20);
  const r=report();
  assert.equal(r.counts.layoutResets,1);assert.equal(r.layoutDetail.events,4);
  assert.equal(r.layoutDetail.duplicateEventsSkipped,3);
  assert.equal(r.layoutDetail.duplicateWhileInputActive,3);
  assert.equal(r.layoutDetail.whileInputActive,1);
  assert.equal(r.summary.duplicateLayoutResetPercent,75);
  const reset=source.slice(source.indexOf('  function reset(reason='),source.indexOf('  function paintAuto'));
  assert.ok(reset.indexOf('if(!accepted)return;')<reset.indexOf('analysis.breakPoll()'));
  assert.ok(reset.indexOf('if(!accepted)return;')<reset.indexOf('clearScreenGesture()'));
  assert.ok(reset.includes("['blur','hidden','pagehide','bfcache-restore']"));
});
test('consecutive saturation tracks observed durations, individual axes and flick-only streaks',()=>{
  const {a,set,report}=harness();
  const sample=(t,dx,dy,x,y)=>{set(t);a.camera(false,false,Math.max(Math.abs(x),Math.abs(y))>.98,dx,dy,10,x,y);};
  sample(10,14,0,1,0);sample(20,15,0,1,0);
  sample(30,6,0,1,0);sample(40,0,14,0,1);
  sample(50,0,4,0,.4);sample(60,14,0,1,0);
  set(110);a.cameraStop('idle',true,50);
  set(130);const r=report(),runs=r.cameraDetail.saturationRuns;
  assert.deepEqual(runs.any,{runs:2,totalMs:90,averageMs:45,maxMs:50,maxConsecutiveSamples:4});
  assert.deepEqual(runs.horizontalAxis,{runs:2,totalMs:80,averageMs:40,maxMs:50,maxConsecutiveSamples:3});
  assert.equal(runs.verticalAxis.totalMs,10);assert.equal(runs.flick.runs,3);assert.equal(runs.flick.totalMs,80);
  assert.equal(r.summary.cameraSaturationPercent,83.3);assert.equal(r.summary.saturationPercentBySpeed.flick,100);
  assert.equal(r.summary.saturationPercentBySpeed.medium,0);
  assert.equal(r.cameraIdleDetail.unresolved,1);
});
test('idle stop outcomes distinguish normal release, delayed resume, quick resume, canceled and unresolved',()=>{
  const {a,set,report}=harness();
  const idle=t=>{set(t);a.cameraStop('idle',true,50);};
  const sample=t=>{set(t);a.camera(false,false,false,2,0,10,.2,0);};
  idle(100);set(120);a.cameraStop('end',true);
  idle(200);sample(240);idle(300);sample(370);
  idle(400);set(410);a.cameraStop('reset',true);
  idle(500);set(600);const r=report(),d=r.cameraIdleDetail;
  assert.equal(r.counts.cameraIdleStops,5);assert.equal(d.endedNormally,1);
  assert.equal(d.resumedAfterPause,1);assert.equal(d.quickResumes,1);
  assert.equal(d.interruptedBeforeResume,1);assert.equal(d.unresolved,1);
  assert.equal(d.averageResumeMs,55);assert.equal(d.maxResumeMs,70);
});
test('controller percentages use unrounded session time; empty denominators remain null',()=>{
  const {a,set,report}=harness({controllerConnected:false});
  set(100);a.connection(true);set(1000);let r=report();
  assert.equal(r.schema,3);assert.equal(r.summary.controllerUptimePercent,90);
  assert.equal(r.summary.cameraSaturationPercent,null);assert.equal(r.summary.duplicateLayoutResetPercent,null);
  const h=harness();h.set(500);r=h.report();assert.equal(r.summary.controllerUnknownPercent,100);
  assert.equal(r.summary.controllerUptimePercent,0);
});
test('analysis cutoff closes open saturation intervals and no session state leaks into a restart',()=>{
  const {a,set,expire}=harness({controllerConnected:true});
  set(1799980);a.camera(false,false,true,15,0,10,1,0);
  set(1801000);expire();assert.equal(a.report.ended,'30-minute limit');
  assert.equal(a.report.cameraDetail.saturationRuns.any.totalMs,20);
  assert.equal(a.report.elapsedSeconds,1800);assert.equal(a.report.summary.controllerUptimePercent,100);
  a.start();set(1801010);a.stop();assert.equal(a.report.counts.cameraSamples,0);
  assert.equal(a.report.cameraDetail.saturationRuns.any.runs,0);
});
test('v257 retains defaults, camera curve, input routing and EUI preset from v256',()=>{
  const between=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b));
  for(const [a,b] of [
    ['  const defaults =','  const settings='],
    ['  function precisionVector','  function stopScreen'],
    ['  function armScreenStop','  // The first camera touch'],
    ['  // The first camera touch','  function bindStick'],
    ['  function bindStick','    panel=make(\'div\',\'panel\')']
  ])assert.equal(between(source,a,b),between(prior,a,b),a);
});
