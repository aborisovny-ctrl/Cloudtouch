const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../Cloud-Touch.user.js'),'utf8');
function boot(opts={}){
  let now=1000, id=0, draws=0, ended=0, made=0;
  const timers=new Map(), events=new Map(), window={addEventListener(){}};
  const last={};
  const clone={stop(){ended++;}};
  const original={readyState:'live',stop(){throw Error('Never stop original track');},clone:()=>clone};
  class Stream{constructor(tracks){this.tracks=tracks;}getTracks(){return this.tracks;}}
  const video={isConnected:true,readyState:4,videoWidth:1920,videoHeight:1080,getBoundingClientRect:()=>({left:0,top:0,right:900,bottom:500}),srcObject:opts.canvas?null:{getVideoTracks:()=>[original]}};
  const doc={body:null,hidden:false,querySelectorAll:()=>opts.noVideo?[]:[video],addEventListener:(name,fn)=>events.set(name,[...(events.get(name)||[]),fn]),
    createElement:()=>({getContext:()=>({drawImage(){draws++;},getImageData(){if(opts.blocked)throw Error('SecurityError');}}),captureStream(){return new Stream([clone]);}})};
  class Recorder{
    static isTypeSupported(type){return type===(opts.webm?'video/webm':'video/mp4');}
    constructor(s,c){made++;last.encoder=this;this.stream=s;this.mimeType=c.mimeType;this.state='inactive';}
    start(){if(opts.fail)throw Error('start');this.state='recording';}
    part(n){this.ondataavailable({data:new Blob([new Uint8Array(n)],{type:this.mimeType})});}
    stop(){this.state='inactive';}
    done(n){if(n)this.part(n);this.onstop();}
  }
  window.top=window;window.navigator={getGamepads:()=>[]};window.MediaRecorder=opts.noApi?undefined:Recorder;window.MediaStream=Stream;
  const begin=(fn,ms,repeat)=>{timers.set(++id,{fn,at:now+ms,ms,repeat});return id;};
  const clear=i=>timers.delete(i);
  const clock=ms=>{const end=now+ms;for(;;){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;const [i,t]=due;now=t.at;if(t.repeat)t.at+=t.ms;else timers.delete(i);t.fn();}now=end;};
  const store=new Map();
  const globals={document:doc,window,navigator:window.navigator,innerWidth:900,innerHeight:500,getComputedStyle:()=>({}),Blob,
    performance:{now:()=>now},setTimeout:(f,m)=>begin(f,m,false),clearTimeout:clear,setInterval:(f,m)=>begin(f,m,true),clearInterval:clear,
    localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)}};
  const hook="globalThis.api={zipClip,startGameplayClip,stopGameplayClip,startRecording,stopRecording,markProblem,get clip(){return clip;},get file(){return clipFile;},get status(){return clipStatus;},get report(){return report;},get recording(){return recording;}};\n";
  vm.runInNewContext(source.replace('  if(document.body)mount();',hook+'  if(document.body)mount();'),globals);
  return {api:globals.api,last,video,clock,counts:()=>({made,draws,ended}),hide(){doc.hidden=true;for(const f of events.get('visibilitychange')||[])f();}};
}
test('opt-in clip clones video only, aligns existing JSON and exports matching names',()=>{
  const {api,last,counts,clock}=boot();
  assert.equal(counts().made,0);
  api.startRecording();clock(420);
  assert.equal(api.startGameplayClip(),true);
  assert.equal(api.clip.meta.startMs,420);
  assert.equal(api.clip.meta.source,'video-track');
  assert.equal(last.encoder.stream.getTracks().length,1);
  clock(1000);api.markProblem('movement');api.stopRecording();
  assert.equal(api.report.gameplayClip.status,'recording');
  last.encoder.done(100);
  assert.equal(api.report.gameplayClip.status,'ready');
  assert.equal(api.report.gameplayClip.stopMs,1420);
  assert.equal(api.report.markers[0].tMs,1420);
  assert.equal(api.file.filename,api.report.clipName+'.mp4');
  assert.equal(counts().ended,1);
});
test('canvas fallback records gameplay frames, stops at six seconds, keeps JSON active',()=>{
  const {api,last,clock,counts}=boot({canvas:true,webm:true});
  assert.equal(api.startGameplayClip(),true);
  assert.equal(api.clip.meta.source,'video-canvas');
  assert.equal(api.clip.meta.startMs,0);
  clock(6000);
  assert.ok(counts().draws>50);
  assert.equal(api.clip.meta.reason,'time-limit');
  last.encoder.done(20);
  assert.equal(api.file.blob.type,'video/webm');
  assert.ok(api.recording);
});
test('blocked canvas or unsupported encoder never starts JSON or touches game input',()=>{
  for(const flags of [{canvas:true,blocked:true},{noApi:true},{noVideo:true},{fail:true}]){
    const {api,counts}=boot(flags);
    assert.equal(api.startGameplayClip(),false);
    assert.equal(api.recording,null);
    assert.equal(api.clip,null);
    assert.equal(counts().ended,flags.fail?1:0);
  }
});
test('backgrounding takes down clip without ending JSON and has a finalization watchdog',()=>{
  const {api,hide,clock,counts}=boot();
  api.startGameplayClip();clock(500);hide();
  assert.equal(api.clip.meta.reason,'hidden');
  clock(3500);
  assert.equal(api.clip,null);
  assert.equal(api.file,null);
  assert.ok(api.recording);
  assert.equal(counts().ended,1);
});
test('empty, oversized or errored recordings do not offer bogus files',()=>{
  for(const mode of ['empty','oversize','error']){
    const {api,last}=boot();
    api.startGameplayClip();
    if(mode==='error')last.encoder.onerror();
    else{api.stopGameplayClip();last.encoder.done(mode==='empty'?0:2500001);}
    assert.equal(api.file,null);
    assert.equal(api.recording.gameplayClip.status,'unavailable');
  }
});

test('short capture stops at the soft size bound and retains final chunks only under hard bound',()=>{
  const {api,last}=boot();
  api.startGameplayClip();
  last.encoder.part(1550000);
  assert.equal(api.clip.meta.reason,'size-limit');
  last.encoder.done(320000);
  assert.equal(api.file.blob.size,1870000);
});
test('video ZIP round-trips through a standard unzip implementation',async ()=>{
  const {api}=boot();
  const original=Buffer.from('small clip test payload');
  const blob=await api.zipClip({filename:'clip.mp4',blob:new Blob([original])});
  assert.equal(blob.type,'application/zip');
  const {spawnSync}=require('node:child_process');
  const r=spawnSync('unzip',['-p','/dev/stdin','clip.mp4'],{input:Buffer.from(await blob.arrayBuffer())});
  if(r.status===0){assert.deepEqual(r.stdout,original);return;}
  const os=require('node:os'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ct-clip-test-'));
  try{
    const filename=path.join(dir,'clip.zip');
    fs.writeFileSync(filename,Buffer.from(await blob.arrayBuffer()));
    const extracted=spawnSync('unzip',['-p',filename,'clip.mp4']);
    assert.equal(extracted.status,0,extracted.stderr?.toString());
    assert.deepEqual(extracted.stdout,original);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
