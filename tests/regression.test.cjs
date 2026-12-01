const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../Cloud-Touch.user.js'), 'utf8');
const names = ['wow','starfield','witcher','cyberpunk','cyberdrive','standard'];
const keys = names.map(p => p === 'wow' ? 'wow-touch-settings-v7' : 'cloud-touch-settings-v110-'+p);
const plain = x => JSON.parse(JSON.stringify(x));
function boot(selected='wow') {
  let now=1000, next=0;
  const timers=new Map(), listeners=new Map();
  const storage=new Map([['cloud-touch-profile-v110',selected],...keys.map((k,i)=>[k,JSON.stringify({opacity:.25+i*.1,positions:{move:[10+i,75]}})])]);
  class Navigator { getGamepads(){return [];} }
  const window={addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);}};
  window.top=window;window.navigator=new Navigator();
  const document={body:null,hidden:false,addEventListener(){}};
  const context={window,document,Navigator,navigator:window.navigator,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},performance:{now:()=>now},setTimeout(fn,ms){timers.set(++next,{fn,at:now+ms});return next;},clearTimeout:id=>timers.delete(id),Element:class {}};
  const anchor='  if(document.body)mount();';
  assert.ok(source.includes(anchor),'test hook location changed');
  const hook="globalThis.api={analyzeRecent,profiles,configs,profileStore,loadProfile,read,btn,reset,driveSteering,get profile(){return profile;},get settings(){return settings;},activate(){enabled=true;dragMode=true;panel={hidden:true};root={};hitBounds={left:0,top:0,right:500,bottom:300};hitAt=Infinity;},suspend(){sessionBlocked=true;},resume(){sessionBlocked=false;},setMode(mode){settings.axisMode=mode;},setAxis(x){axes[0]=x;}};\n";
  vm.runInNewContext(source.replace(anchor,hook+anchor),context);
  function advance(ms){now+=ms;for(const [id,t] of [...timers])if(t.at<=now){timers.delete(id);t.fn();}}
  function touch(type,x=100,y=100,id=1){const t={identifier:id,clientX:x,clientY:y};const e={type,changedTouches:[t],touches:type==='touchend'||type==='touchcancel'?[]:[t],cancelable:true,composedPath:()=>[],preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const fn of listeners.get(type)||[]){fn(e);if(e.stopped)break;}return e;}
  return {api:context.api,advance,touch};
}
test('valid JavaScript and matching diagnostics version',()=>{new vm.Script(source);const version=source.match(/@version\s+([\d.]+)/)[1];assert.ok(source.includes("scriptVersion:'"+version+"'"));assert.ok(source.includes('Cloud-Touch-v'+version+'-diagnostics.json'));});
for(const [i,p] of names.entries())test('profile and independent saved settings: '+p,()=>{const {api}=boot(p);assert.deepEqual(plain(api.profiles),names);assert.equal(api.profile,p);assert.equal(api.profileStore(p),keys[i]);assert.equal(api.settings.opacity,.25+i*.1);assert.deepEqual(plain(api.settings.positions.move),[10+i,75]);const controls=api.configs[p];assert.ok(controls.length>=4);assert.ok(controls.some(c=>c[0]==='move'));assert.equal(new Set(controls.map(c=>c[0])).size,controls.length);});
test('reset releases controller buttons and axes',()=>{const {api}=boot();api.activate();api.btn(0,1);api.setAxis(.8);api.reset();const pad=api.read().find(Boolean);assert.deepEqual(plain(pad.axes),[0,0,0,0]);assert.ok(pad.buttons.every(b=>!b.pressed&&b.value===0));});
test('WoW hand mode: first tap native, second tap sends one RB pulse',()=>{const {api,advance,touch}=boot();api.activate();const rb=()=>api.read().find(Boolean).buttons[5].pressed;assert.ok(!touch('touchstart').prevented);advance(40);touch('touchend');assert.equal(rb(),false);advance(80);assert.ok(touch('touchstart').prevented);advance(40);touch('touchend');assert.equal(rb(),true);advance(121);assert.equal(rb(),false);});
test('WoW hand mode: distant, late or dragged second tap does not use item',()=>{for(const kind of ['distant','late','drag']){const {api,advance,touch}=boot();api.activate();touch('touchstart');advance(40);touch('touchend');advance(kind==='late'?400:80);touch('touchstart',kind==='distant'?160:100);if(kind==='drag')touch('touchmove',150);advance(40);touch('touchend',kind==='drag'?150:kind==='distant'?160:100);assert.equal(api.read().find(Boolean).buttons[5].pressed,false,kind);}});
test('driving steering is neutral at center and symmetric at full lock',()=>{const {api}=boot('cyberdrive');const steer=x=>api.driveSteering(x,0,.035,1.65,0,true).output;assert.equal(steer(0),0);assert.equal(steer(.02),0);assert.equal(steer(1),1);assert.equal(steer(-1),-1);assert.ok(steer(.3)>0&&steer(.3)<steer(.7));});

for(const mode of ['snapshot','live','fresh'])test('suspended controller reports neutral: '+mode,()=>{const {api}=boot();api.activate();api.setMode(mode);api.btn(5,1);api.setAxis(.8);const before=api.read().find(Boolean);assert.equal(before.axes[0],.8);assert.equal(before.buttons[5].pressed,true);api.suspend();const suspended=api.read().find(Boolean);assert.equal(suspended.connected,true);assert.deepEqual(plain(suspended.axes),[0,0,0,0]);assert.ok(suspended.buttons.every(b=>!b.pressed&&!b.touched&&b.value===0));api.reset();api.resume();const after=api.read().find(Boolean);assert.deepEqual(plain(after.axes),[0,0,0,0]);assert.ok(after.buttons.every(b=>!b.pressed&&b.value===0));});
test('WoW native double tap: cancellation, hold and reset never emit RB',()=>{for(const kind of ['cancel','hold','reset','suspend']){const {api,advance,touch}=boot();api.activate();touch('touchstart');advance(40);touch('touchend');advance(80);if(kind==='reset')api.reset();if(kind==='suspend')api.suspend();touch('touchstart');advance(kind==='hold'?240:40);touch(kind==='cancel'?'touchcancel':'touchend');assert.equal(api.read().find(Boolean).buttons[5].pressed,false,kind);}});

function activeSample(overrides={}){return {profile:'wow',enabled:true,axisMode:'fresh',cameraMode:'screen',dragMode:false,menuMode:false,swipeGain:2.2,intervalMs:2000,polls:120,axisReadSamples:10,axisReadMean:45,buttonReleases:[5],missedPresses:[2],cameraChanges:20,cameraSaturated:15,pollGapMax:160,video:{fpsSampleValid:true,intervalFrames:120,intervalDropped:6,observedFps:60},...overrides};}
test('live analysis identifies local input and video symptoms without changing settings',()=>{const {api}=boot();const rows=[activeSample(),activeSample()];const before=JSON.stringify(rows);const a=api.analyzeRecent(rows);assert.equal(a.pollsPerSecond,60);assert.equal(a.axisMeanMs,45);assert.equal(a.videoDropPct,5);assert.equal(a.findings.length,5);assert.equal(JSON.stringify(rows),before);});
test('live analysis ignores background, reset, settings and mixed profile windows',()=>{const {api}=boot();for(const overrides of [{pageHidden:true},{sessionBlocked:true},{settingsOpen:true},{resetEvents:1},{intervalMs:8000}])assert.equal(api.analyzeRecent([activeSample(),activeSample(overrides)]).samples,0);assert.equal(api.analyzeRecent([activeSample(),activeSample({profile:'cyberpunk'})]).samples,1);});
test('live analysis does not flag sparse or unavailable evidence',()=>{const {api}=boot();const a=api.analyzeRecent([activeSample({video:null,axisReadSamples:0,polls:0,buttonReleases:[],missedPresses:[],cameraChanges:0}),activeSample({video:null,axisReadSamples:0,polls:0,buttonReleases:[],missedPresses:[],cameraChanges:0})]);assert.equal(a.videoFps,null);assert.equal(a.axisMeanMs,null);assert.equal(a.findings.length,0);});
